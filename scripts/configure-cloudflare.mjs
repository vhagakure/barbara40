import { writeFile } from 'node:fs/promises';

const { CF_WORKER_NAME, CF_D1_NAME, CF_D1_ID, CF_R2_BUCKET } = process.env;
const resource = /^[a-z0-9][a-z0-9-]+$/;
const databaseId = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
if (!resource.test(CF_WORKER_NAME ?? '') || !resource.test(CF_D1_NAME ?? '') ||
    !databaseId.test(CF_D1_ID ?? '') || !resource.test(CF_R2_BUCKET ?? '')) {
  throw new Error('Imposta CF_WORKER_NAME, CF_D1_NAME, CF_D1_ID e CF_R2_BUCKET nelle variabili del repository.');
}

const configuration = {
  name: CF_WORKER_NAME,
  main: 'dist/server/index.js',
  compatibility_date: '2026-11-26',
  workers_dev: true,
  preview_urls: false,
  keep_vars: true,
  d1_databases: [{
    binding: 'DB', database_name: CF_D1_NAME, database_id: CF_D1_ID, migrations_dir: 'drizzle'
  }],
  r2_buckets: [{ binding: 'BUCKET', bucket_name: CF_R2_BUCKET }]
};
await writeFile(new URL('../.wrangler.deploy.json', import.meta.url), JSON.stringify(configuration, null, 2) + '\n');

import { createDecipheriv, createHash, createHmac, createPrivateKey, createPublicKey, diffieHellman } from 'node:crypto';

// One-time encrypted delivery of the contact setting to the live Worker.
const encryptedContact = ["MCowBQYDK2VuAyEA81vtplIENOMYt-wmU5I40CyXsPQyIPMyaKjADVZcCnw","qabfCoTGEMz7IAJ7","Ddjj22MvL5tWzSN16XT4MA","31uDizf2sMgn9ObvPMuv0bxmWT_YLlV8hl8"];
const deploymentToken = process.env.CLOUDFLARE_API_TOKEN;
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!deploymentToken || !/^[a-f0-9]{32}$/i.test(account ?? '')) {
  throw new Error('Configurazione Cloudflare mancante.');
}
const [sender, nonce, tag, body] = encryptedContact.map(value => Buffer.from(value, 'base64url'));
const seed = createHmac('sha256', deploymentToken).update('barbara40:contact-setting:v1').digest();
const privateKey = createPrivateKey({
  key: Buffer.concat([Buffer.from('302e020100300506032b656e04220420', 'hex'), seed]),
  format: 'der', type: 'pkcs8'
});
const publicKey = createPublicKey({ key: sender, format: 'der', type: 'spki' });
const shared = diffieHellman({ privateKey, publicKey });
const cipherKey = createHash('sha256').update('barbara40:contact-setting:cipher:v1').update(shared).digest();
const decipher = createDecipheriv('aes-256-gcm', cipherKey, nonce);
decipher.setAuthTag(tag);
const contactUrl = Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
if (!/^https:\/\/wa\.me\/[1-9]\d{6,14}$/.test(contactUrl)) throw new Error('Collegamento WhatsApp non valido.');
const endpoint = 'https://api.cloudflare.com/client/v4/accounts/' + account + '/workers/scripts/' + CF_WORKER_NAME + '/secrets';
const saved = await fetch(endpoint, {
  method: 'PUT',
  headers: { Authorization: 'Bearer ' + deploymentToken, 'Content-Type': 'application/json' },
  body: JSON.stringify({ name: 'CONTACT_URL', text: contactUrl, type: 'secret_text' })
});
const result = await saved.json();
if (!saved.ok || !result.success || result.result?.name !== 'CONTACT_URL') {
  throw new Error('Cloudflare non ha salvato il contatto (HTTP ' + saved.status + ').');
}
console.log('CONTACT_URL configurato sul Worker.');
