import { headSeatKeys, imperialSeatLayout, loadSeating, recordedCompanionNames, saveSeating, sizeTable, tableOccupants } from './seating-plan.js';
import { guestWorkbook } from './guest-workbook.js';
import { readGiftRegister, saveGift } from './gift-register.js';
import { renderGiftRegister } from './gift-register-view.js';

const maxVideoSize = 64 * 1024 * 1024;
const videoTypes = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  m4v: 'video/x-m4v',
  '3gp': 'video/3gpp',
  '3g2': 'video/3gpp2',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  mpg: 'video/mpeg',
  mpeg: 'video/mpeg',
  ogv: 'video/ogg'
};
const videoKeyPattern = /^video\/[a-f0-9]{64}\/[a-f0-9-]{36}\.([a-z0-9]+)$/;

const privateHeaders = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'X-Robots-Tag': 'noindex, nofollow'
};

const inviteCookie = '__Host-barbara-invito';
const inviteLifetime = 90 * 24 * 60 * 60;
const inviteEncoder = new TextEncoder();
const hex = /^[a-f0-9]{64}$/;
const organizerAssetPrefix = '/organizzazione/risorse';
const adminAssets = standaloneHosting ? organizerAssetPrefix : '';

function standaloneOrganizer(request, password) {
  if (!request.url.startsWith('https://') || typeof password !== 'string' || !hex.test(password)) return false;
  const credentials = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1];
  if (!credentials || credentials.length > 120) return false;
  let decoded;
  try {
    decoded = atob(credentials);
  } catch {
    return false;
  }
  const expected = 'barbara:' + password;
  if (decoded.length !== expected.length) return false;
  let difference = 0;
  for (let i = 0; i < expected.length; i++) difference |= decoded.charCodeAt(i) ^ expected.charCodeAt(i);
  return difference === 0;
}

function organizerSignIn() {
  if (!standaloneHosting) {
    return new Response(null, { status: 302, headers: { ...privateHeaders, Location: '/signin-with-chatgpt?return_to=%2Forganizzazione' } });
  }
  return new Response('Area riservata all’organizzazione.', {
    status: 401, headers: { ...privateHeaders, 'Content-Type': 'text/plain; charset=utf-8',
      'WWW-Authenticate': 'Basic realm="Organizzazione Barbara", charset="UTF-8"' }
  });
}

function toHex(bytes) {
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, '0')).join('');
}

function fromHex(value) {
  return Uint8Array.from(value.match(/../g), pair => Number.parseInt(pair, 16));
}

function invitationKey(secret) {
  return crypto.subtle.importKey('raw', fromHex(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

function verifyInvitation(key, code, contents) {
  return hex.test(code) && crypto.subtle.verify('HMAC', key, fromHex(code), inviteEncoder.encode(contents));
}

async function guestIdentity(request, key) {
  const item = (request.headers.get('Cookie') ?? '').split(';').map(value => value.trim())
    .find(value => value.startsWith(inviteCookie + '='));
  const match = /^([a-f0-9-]{36})\.(\d{1,12})\.([a-f0-9]{64})$/.exec(item?.slice(inviteCookie.length + 1));
  if (!match || Number(match[2]) <= Math.floor(Date.now() / 1000)) return null;
  const [, id, expiry, signature] = match;
  return await verifyInvitation(key, signature, 'barbara:guest:v1:' + id + ':' + expiry) ? 'invito:' + id : null;
}

function invitationRequired() {
  return new Response(`<!doctype html><html lang="it"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta name="robots" content="noindex,nofollow"><title>Invito riservato</title>
<body style="margin:0;padding:2rem;background:#fbf6ee;color:#50101e;font:1.06rem/1.5 system-ui">
<main style="max-width:30rem;margin:12vh auto"><h1>Un invito riservato</h1>
<p>Per aprirlo usa il link che hai ricevuto con l’invito.</p></main></body></html>`, {
    status: 403,
    headers: { ...privateHeaders, 'Content-Type': 'text/html; charset=utf-8' }
  });
}

async function acceptInvitation(request, key, code) {
  if (!await verifyInvitation(key, code, 'barbara:invite:v1')) return invitationRequired();
  const headers = { ...privateHeaders, Location: '/', 'Referrer-Policy': 'no-referrer' };
  if (!await guestIdentity(request, key)) {
    const id = crypto.randomUUID();
    const expiry = Math.floor(Date.now() / 1000) + inviteLifetime;
    const signature = toHex(await crypto.subtle.sign('HMAC', key, inviteEncoder.encode('barbara:guest:v1:' + id + ':' + expiry)));
    headers['Set-Cookie'] = inviteCookie + '=' + id + '.' + expiry + '.' + signature +
      '; Path=/; Max-Age=' + inviteLifetime + '; HttpOnly; Secure; SameSite=Lax';
  }
  return new Response(null, { status: 303, headers });
}

function json(data, status = 200) {
  return Response.json(data, { status, headers: privateHeaders });
}

function reject(message, status) {
  return json({ error: message }, status);
}

function staticFile(path) {
  const asset = assets[path === '/' ? '/index.html' : path];
  if (!Array.isArray(asset)) return new Response('Pagina non trovata', { status: 404 });
  const [contentType, encoded] = asset;
  return new Response(Uint8Array.from(atob(encoded), character => character.charCodeAt(0)), {
    headers: {
      'Content-Type': contentType,
      ...(contentType.startsWith('text/calendar') ? { 'Content-Disposition': `attachment; filename="${path.slice(1)}"` } : {}),
      ...privateHeaders
    }
  });
}

function giftDetails(env) {
  if (!env.GIFT_RECIPIENT || !env.GIFT_IBAN) return null;
  return {
    recipient: env.GIFT_RECIPIENT,
    iban: env.GIFT_IBAN,
    reference: env.GIFT_REFERENCE || 'Regalo di compleanno da parte di {NOME}'
  };
}

function textInput(value, length) {
  return typeof value === 'string' && value.trim().length <= length ? value.trim() : null;
}

function dietarySelection(value, group) {
  const options = dietaryOptions[group];
  if (!Array.isArray(value) || value.length > Object.keys(options).length ||
      value.some(key => typeof key !== 'string' || !Object.hasOwn(options, key))) return null;
  return Object.keys(options).filter(key => value.includes(key));
}

const mealPeople = { guest: 'Ospite', companion: 'Accompagnatore adulto', 'child-1': 'Bambino 1', 'child-2': 'Bambino 2' };
const allergyKinds = { allergy: 'Allergia', intolerance: 'Intolleranza', unknown: 'Da precisare' };

function parsePeople(value, companions, children) {
  if (!Array.isArray(value) || value.length > 4) return null;
  const seen = new Set();
  const people = [];
  for (const entry of value) {
    const { person, allergens } = entry ?? {};
    if (!Object.hasOwn(mealPeople, person) || seen.has(person) ||
        (person === 'companion' && !companions) ||
        (person.startsWith('child-') && Number(person.at(-1)) > children)) return null;
    seen.add(person);
    if (!Array.isArray(allergens) || allergens.some(item => !item || !Object.hasOwn(allergyKinds, item.kind))) return null;
    const keys = dietarySelection(allergens.map(item => item.key), 'allergens');
    const restrictions = dietarySelection(entry.restrictions ?? [], 'restrictions');
    const notes = textInput(entry.notes ?? '', 500);
    if (!keys || !restrictions || notes === null) return null;
    if (keys.length || restrictions.length || notes) {
      people.push({ person, allergens: keys.map(key => ({ key, kind: allergens.find(item => item.key === key).kind })), restrictions, notes });
    }
  }
  return people;
}

function parseDietary(value, companions, children) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const allergens = dietarySelection(value.allergens ?? [], 'allergens');
  const restrictions = dietarySelection(value.restrictions ?? [], 'restrictions');
  const notes = textInput(value.notes ?? '', 500);
  if (!allergens || !restrictions || notes === null) return null;
  if (!Object.hasOwn(value, 'people')) return { allergens, restrictions, notes };
  const people = parsePeople(value.people, companions, children);
  return people ? { allergens, restrictions, notes, people } : null;
}

const rsvpColumns = `guest_name AS name, guest_given_name AS givenName, guest_family_name AS familyName,
  attendance, companions, companion_names AS companionNames, companion_given_name AS companionGivenName,
  companion_family_name AS companionFamilyName, children, song, dietary`;

function decodeRsvp(row) {
  if (!row) return null;
  let dietary = null;
  try {
    dietary = parseDietary(JSON.parse(row.dietary), row.companions, row.children);
  } catch {
    // Keep the response editable if older dietary data cannot be read.
  }
  return { ...row, dietary };
}

async function getRsvp(db, userId) {
  const row = await db.prepare(`SELECT ${rsvpColumns} FROM rsvps WHERE guest_id = ?`).bind(userId).first();
  return decodeRsvp(row);
}

async function storeRsvp(fields, db, userId, current = null, insertOnly = false) {
  const splitGuest = Boolean(fields && (Object.hasOwn(fields, 'givenName') || Object.hasOwn(fields, 'familyName')));
  const givenName = splitGuest ? textInput(fields.givenName, 120) : '';
  const familyName = splitGuest ? textInput(fields.familyName, 120) : '';
  const name = textInput(splitGuest ? [givenName, familyName].join(' ') : fields?.name, 120);
  const attendance = fields?.attendance;
  const companions = attendance === 'yes' ? fields?.companions : 0;
  const children = attendance === 'yes' ? fields?.children ?? 0 : 0;
  const companionGivenName = companions > 0 ? textInput(fields?.companionGivenName ?? '', 120) : '';
  const companionFamilyName = companions > 0 ? textInput(fields?.companionFamilyName ?? '', 120) : '';
  const companionNames = companionGivenName || companionFamilyName
    ? [companionGivenName, companionFamilyName].filter(Boolean).join(' ')
    : companions > 0 ? textInput(fields?.companionNames ?? '', 400) : '';
  const song = attendance === 'yes' ? textInput(fields?.song ?? '', 180) : '';

  if (!name || (splitGuest && (!givenName || !familyName)) || !['yes', 'no'].includes(attendance) ||
      companionGivenName === null || companionFamilyName === null || companionNames === null || song === null) {
    return reject('Controlla i dati della risposta e riprova.', 400);
  }
  if (companions !== 0 && companions !== 1 && companions !== current?.companions) {
    return reject('Puoi indicare al massimo un accompagnatore adulto.', 400);
  }
  if (!current && companions === 1 && !companionGivenName) {
    return reject('Inserisci il nome del tuo accompagnatore.', 400);
  }
  if (!Number.isSafeInteger(children) || children < 0) {
    return reject('Indica il numero di bambini con un numero intero da zero in su.', 400);
  }

  if (children > 2 && children !== (await getRsvp(db, userId))?.children) {
    return reject('Puoi indicare fino a due bambini per risposta.', 400);
  }

  let dietary = attendance === 'no' ? '{}' : null;
  if (attendance === 'yes' && Object.hasOwn(fields, 'dietary')) {
    const preferences = parseDietary(fields.dietary, companions, children);
    if (!preferences) return reject('Controlla le indicazioni alimentari e riprova.', 400);
    dietary = JSON.stringify(preferences);
  }

  const row = await db.prepare(`
    INSERT INTO rsvps (guest_id, guest_name, attendance, companions, companion_names, children, song, dietary,
      guest_given_name, guest_family_name, companion_given_name, companion_family_name)
    VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?, '{}'), ?, ?, ?, ?)
    ON CONFLICT (guest_id) DO UPDATE SET
      guest_name = excluded.guest_name,
      attendance = excluded.attendance,
      companions = excluded.companions,
      companion_names = excluded.companion_names,
      children = excluded.children,
      song = excluded.song,
      guest_given_name = CASE WHEN excluded.guest_given_name = '' AND excluded.guest_name = rsvps.guest_name
        THEN rsvps.guest_given_name ELSE excluded.guest_given_name END,
      guest_family_name = CASE WHEN excluded.guest_given_name = '' AND excluded.guest_name = rsvps.guest_name
        THEN rsvps.guest_family_name ELSE excluded.guest_family_name END,
      companion_given_name = CASE WHEN excluded.companion_given_name = '' AND excluded.companion_family_name = ''
        AND excluded.companion_names = rsvps.companion_names THEN rsvps.companion_given_name ELSE excluded.companion_given_name END,
      companion_family_name = CASE WHEN excluded.companion_given_name = '' AND excluded.companion_family_name = ''
        AND excluded.companion_names = rsvps.companion_names THEN rsvps.companion_family_name ELSE excluded.companion_family_name END,
      dietary = CASE WHEN ? IS NULL THEN rsvps.dietary ELSE excluded.dietary END,
      updated_at = CURRENT_TIMESTAMP,
      revision = rsvps.revision + 1
    WHERE NOT ? AND (? IS NULL OR rsvps.revision = ?)
    RETURNING ${rsvpColumns}
  `).bind(userId, name, attendance, companions, companionNames, children, song, dietary,
    givenName, familyName, companionGivenName, companionFamilyName, dietary,
    Number(insertOnly), current?.revision ?? null, current?.revision ?? null).first();
  if (!row) return reject('Questa risposta è cambiata. Riaprila prima di salvare.', 409);
  return json({ saved: true, rsvp: decodeRsvp(row) });
}

async function saveWish(request, db, userId) {
  const fields = await request.json().catch(() => null);
  const name = textInput(fields?.name, 120);
  const message = textInput(fields?.message, 600);
  if (!name || !message) return reject('Inserisci il tuo nome e un breve augurio.', 400);
  await db.prepare(`
    INSERT INTO guest_messages (guest_id, guest_name, message) VALUES (?, ?, ?)
    ON CONFLICT (guest_id) DO UPDATE SET guest_name = excluded.guest_name,
      message = excluded.message, updated_at = CURRENT_TIMESTAMP
  `).bind(userId, name, message).run();
  return json({ saved: true });
}

function decodeHeader(value) {
  try {
    return decodeURIComponent(value ?? '');
  } catch {
    return '';
  }
}

async function saveVideo(request, bucket, userId, uploadId) {
  const name = textInput(decodeHeader(request.headers.get('X-Video-Guest')), 120);
  const visibility = request.headers.get('X-Video-Visibility');
  const suppliedExtension = request.headers.get('X-Video-Extension')?.toLowerCase();
  const contentType = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
  const extension = Object.hasOwn(videoTypes, suppliedExtension)
    ? suppliedExtension
    : Object.keys(videoTypes).find(key => videoTypes[key] === contentType);
  const size = Number(request.headers.get('Content-Length'));
  if (!name || !['memory', 'party', 'private'].includes(visibility) || !/^[a-f0-9-]{36}$/.test(uploadId)) {
    return reject('Controlla il nome e la preferenza per l’uso del video.', 400);
  }
  if (!extension) return reject('Scegli un altro video oppure registrane uno qui.', 415);
  if (!request.body || !Number.isSafeInteger(size) || size < 1) return reject('Scegli un video e riprova.', 411);
  if (size > maxVideoSize) return reject('Il video è troppo grande. Prova con una clip più breve.', 413);

  const method = new TextEncoder().encode(userId);
  const owner = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', method)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  const key = `video/${owner}/${uploadId}.${extension}`;
  const options = {
    httpMetadata: { contentType: videoTypes[extension] },
    customMetadata: { name: encodeURIComponent(name), visibility }
  };

  // FixedLengthStream preserves streaming uploads and enforces the declared length at storage.
  if (typeof FixedLengthStream === 'function') {
    const stream = new FixedLengthStream(size);
    await Promise.all([request.body.pipeTo(stream.writable), bucket.put(key, stream.readable, options)]);
  } else {
    await bucket.put(key, request.body, options);
  }
  return json({ saved: true }, 201);
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function mealEntries(row) {
  const notesToReview = notes => ({
    subject: 'Persona da identificare', reference: row.guest_name, assigned: false,
    allergies: '', intolerances: '', restrictions: '', unknown: 'Persona da identificare', notes
  });
  let dietary;
  try {
    dietary = parseDietary(JSON.parse(row.dietary), row.companions, row.children);
  } catch {
    return [notesToReview('Verificare le indicazioni con l’ospite.')];
  }
  if (!dietary) return [notesToReview('Verificare le indicazioni con l’ospite.')];
  const entries = [...(dietary.people ?? [])];
  if (dietary.allergens.length || dietary.restrictions.length || dietary.notes) {
    entries.push({ person: '', allergens: dietary.allergens, restrictions: dietary.restrictions, notes: dietary.notes });
  }
  return entries.map(entry => {
    const labels = { allergy: [], intolerance: [], unknown: [] };
    for (const item of entry.allergens) {
      const { key, kind } = typeof item === 'string' ? { key: item, kind: 'unknown' } : item;
      labels[kind].push(dietaryOptions.allergens[key]);
    }
    const ambiguousCompanion = entry.person === 'companion' && row.companions > 1;
    if (!entry.person || ambiguousCompanion) labels.unknown.push('Persona da identificare');
    const role = mealPeople[entry.person];
    const subject = entry.person === 'guest' ? row.guest_name
      : entry.person === 'companion' && row.companions === 1 && row.companion_names ? row.companion_names
      : role ? role + ' di ' + row.guest_name : 'Persona da identificare';
    return {
      subject, reference: row.guest_name, assigned: Boolean(entry.person) && !ambiguousCompanion,
      allergies: labels.allergy.join(', '),
      intolerances: labels.intolerance.join(', '),
      restrictions: entry.restrictions.map(key => dietaryOptions.restrictions[key]).join(', '),
      unknown: labels.unknown.join(', '), notes: entry.notes
    };
  });
}

function csvRow(values, separator = ',') {
  return values.map(value => {
    const text = String(value ?? '');
    const safe = /^[\s]*[=+@-]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  }).join(separator);
}

const mealColumns = [
  ['subject', 'Persona'], ['reference', 'Ospite di riferimento'], ['allergies', 'Allergie'],
  ['intolerances', 'Intolleranze'], ['restrictions', 'Altre esigenze'], ['unknown', 'Da chiarire'], ['notes', 'Note']
];

function placecardRoster(attending, seating) {
  const seatTables = new Map();
  const tableOrder = new Map();
  for (const [index, table] of seating.tables.entries()) {
    tableOrder.set(table.name, index);
    for (const person of tableOccupants(seating.plan, table.id)) seatTables.set(person, table.name);
  }
  const cards = [];
  const review = [];
  for (const row of attending) {
    const issues = new Set();
    let dietary;
    try {
      dietary = parseDietary(JSON.parse(row.dietary), row.companions, row.children);
    } catch {
      dietary = null;
    }
    if (!dietary || dietary.allergens.length || dietary.notes) issues.add('Indicazioni alimentari da attribuire a una persona');
    const entries = new Map((dietary?.people ?? []).map(entry => [entry.person, entry]));
    function card(name, index, person) {
      const member = row.id + (index === 0 ? ':guest' : ':companion:' + index);
      const tableName = seatTables.get(member) ?? '';
      if (!tableName) issues.add('Tavolo da assegnare');
      const printed = { id: row.id + ':' + index, name, tableName, allergies: [], intolerances: [], unclear: [] };
      const entry = entries.get(person);
      for (const item of entry?.allergens ?? []) {
        const field = item.kind === 'allergy' ? 'allergies' : item.kind === 'intolerance' ? 'intolerances' : 'unclear';
        printed[field].push(dietaryOptions.allergens[item.key]);
      }
      if (entry?.notes) issues.add('Nota alimentare da verificare');
      cards.push(printed);
    }
    card(row.guest_name, 0, 'guest');
    const names = recordedCompanionNames(row.companions, row.companion_names);
    const named = names.length === row.companions;
    if (row.companions > 0 && !named) issues.add('Nome di accompagnatore da completare');
    if (row.companions > 1 && (entries.get('companion')?.allergens.length || entries.get('companion')?.notes)) {
      issues.add('Indicazioni da attribuire al singolo accompagnatore');
    }
    for (let index = 0; index < row.companions; index++) {
      const name = named ? names[index] : 'Accompagnatore' + (row.companions > 1 ? ' ' + (index + 1) : '') + ' di ' + row.guest_name;
      card(name, index + 1, row.companions === 1 ? 'companion' : '');
    }
    if (issues.size) review.push({ id: row.id, name: row.guest_name, messages: [...issues] });
  }
  cards.sort((left, right) => (tableOrder.get(left.tableName) ?? Infinity) - (tableOrder.get(right.tableName) ?? Infinity) ||
    left.name.localeCompare(right.name, 'it', { sensitivity: 'base' }));
  return { cards, review };
}

function placecardPage(attending, { cards, review }) {
  const count = cards.length;
  const companions = count - attending.length;
  const issues = review.map(item => `<li><div><strong>${escapeHtml(item.name)}</strong>
    <p>${escapeHtml(item.messages.join(' · '))}</p></div>
    <a class="text-link calendar-link" href="/organizzazione/risposte/${item.id}">Modifica risposta</a></li>`).join('');
  const page = `<!doctype html>
<html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Segnaposto in PDF · Organizzazione</title>
<link rel="stylesheet" href="${adminAssets}/invito-v5.css">
<link rel="stylesheet" href="${adminAssets}/organizzazione.css">
<script defer src="${adminAssets}/segnaposto.js"></script></head>
<body><header class="site-header org-header"><a class="brand" href="/organizzazione#partecipazione">Torna a Organizzazione</a></header>
<main class="page-width organizer-page">
  <header class="org-overview"><h1>Segnaposto in PDF</h1>
    <p>${count} cavallotti · ${attending.length} ospiti confermati · ${companions} accompagnatori</p>
  </header>
  <section class="org-panel" aria-labelledby="titolo-tipografia">
    <header class="org-panel-header"><div><h2 id="titolo-tipografia">File per la tipografia</h2>
      <p>Cavallotti raggruppati per tavolo, uno per pagina. Formato al vivo 90 × 100 mm, piega a 50 mm e abbondanza di 3 mm sui lati.</p></div></header>
    ${issues ? `<p class="org-edit-message">Verifica queste risposte prima di mandare il PDF in tipografia. Il file disponibile è una bozza.</p>
      <ul class="org-guests">${issues}</ul>` : ''}
    ${count ? `<button type="button" class="action" data-placecards-download>${issues ? 'Scarica il PDF da verificare' : 'Scarica il PDF esecutivo'}</button>
      <p class="input-note" role="status" data-placecards-status></p>` : '<p class="org-empty">Nessun ospite confermato da stampare.</p>'}
  </section>
</main></body></html>`;
  return new Response(page, { headers: { ...privateHeaders, 'Content-Type': 'text/html; charset=utf-8' } });
}

async function organizerPage(env, view, saved = '') {
  const { results: rsvps } = await env.DB.prepare(
    `SELECT rowid AS id, guest_name, guest_given_name, guest_family_name, attendance, companions, companion_names,
      children, song, dietary, updated_at, guest_id LIKE 'manual:%' AS manual
      FROM rsvps ORDER BY guest_name COLLATE NOCASE`
  ).all();
  const attending = rsvps.filter(row => row.attendance === 'yes');
  if (view === 'segnaposto' || view === 'segnaposto-dati') {
    const seating = await loadSeating(env.DB, confirmedTableGuests);
    const roster = placecardRoster(attending, seating);
    return view === 'segnaposto' ? placecardPage(attending, roster) : json({ cards: roster.cards, review: roster.review.length > 0 });
  }
  const childrenTotal = attending.reduce((count, row) => count + row.children, 0);
  const adultsTotal = attending.reduce((count, row) => count + 1 + row.companions, 0);
  if (view === 'ospiti') {
    return new Response(guestWorkbook(rsvps, attending, adultsTotal, childrenTotal), { headers: {
      ...privateHeaders, 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': 'attachment; filename="Barbara40-Lista-ospiti.xlsx"'
    } });
  }
  const mealsByReply = new Map(attending.map(row => [row, mealEntries(row)]));
  const meals = [...mealsByReply.values()].flat();
  const songs = attending.filter(row => row.song);

  if (view === 'menu' || view === 'playlist') {
    const lines = view === 'menu' ? [
      mealColumns.map(([, label]) => label),
      ...meals.map(meal => mealColumns.map(([key]) => meal[key]))
    ] : [
      ['Canzone', 'Ospite'],
      ...songs.map(row => [row.song, row.guest_name])
    ];
    const timestamp = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Europe/Rome', dateStyle: 'short', timeStyle: 'short'
    }).format(new Date()).replaceAll(':', '-').replace(' ', '_');
    const filename = view === 'menu' ? 'elenco-per-la-sala_' + timestamp : 'playlist';
    return new Response('\uFEFF' + lines.map(line => csvRow(line, view === 'menu' ? ';' : ',')).join('\r\n'), { headers: {
      ...privateHeaders, 'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="' + filename + '.csv"'
    } });
  }
  const { results: wishes } = await env.DB.prepare(
    'SELECT guest_name, message FROM guest_messages ORDER BY updated_at DESC'
  ).all();
  const videos = [];
  let cursor;
  let videoUnavailable = false;
  try {
    do {
      const batch = await env.BUCKET.list({ prefix: 'video/', include: ['customMetadata'], cursor });
      videos.push(...batch.objects);
      cursor = batch.truncated ? batch.cursor : undefined;
    } while (cursor);
  } catch {
    videoUnavailable = true;
  }
  videos.sort((first, second) => second.uploaded - first.uploaded);

  const statusFilter = view === 'yes' || view === 'no' ? view : '';
  const renderVideo = audience => {
    const items = videos.filter(video => video.customMetadata?.visibility === audience)
      .map(video => `<li><a href="/organizzazione/${escapeHtml(video.key)}">Scarica il video di ${escapeHtml(decodeHeader(video.customMetadata.name))}</a></li>`);
    return items.length > 0 ? '<ul>' + items.join('') + '</ul>' : '<p>Nessun video ricevuto.</p>';
  };
  const rows = rsvps.map(row => {
    const yes = row.attendance === 'yes';
    const kinds = [row.attendance, yes && row.companions && 'companion', yes && row.children && 'children',
      mealsByReply.get(row)?.length && 'dietary'].filter(Boolean).join(' ');
    return `<li data-admin-item data-kinds="${kinds}" data-search="${escapeHtml(row.guest_name + ' ' + row.companion_names)}"
      data-given="${escapeHtml(row.guest_given_name || row.guest_name)}" data-family="${escapeHtml(row.guest_family_name)}"
      data-updated="${escapeHtml(row.updated_at)}"${statusFilter && statusFilter !== row.attendance ? ' hidden' : ''}>
      <div><strong>${escapeHtml(row.guest_name)}</strong>
      ${row.manual ? '<p>Inserito manualmente</p>' : ''}
      ${yes && row.companions ? `<p>${escapeHtml(row.companion_names || (row.companions === 1 ? '1 accompagnatore' : row.companions + ' accompagnatori'))}</p>` : ''}
      ${yes && row.children ? `<p>${row.children} ${row.children === 1 ? 'bambino' : 'bambini'}</p>` : ''}</div>
      <div class="org-guest-actions"><span class="org-status ${yes ? 'org-yes' : ''}">${yes ? 'Confermato' : 'Non partecipa'}</span>
      <a class="text-link calendar-link" href="/organizzazione/risposte/${row.id}" aria-label="Modifica risposta di ${escapeHtml(row.guest_name)}">Modifica risposta</a></div>
    </li>`;
  }).join('');
  const dietaryRows = meals.map(meal => {
    const kinds = mealColumns.slice(2).filter(([key]) => meal[key]);
    return `<li data-admin-item data-kinds="${kinds.map(([key]) => key).join(' ')}" data-search="${escapeHtml(mealColumns.map(([key]) => meal[key]).join(' '))}">
      <div class="org-meal-person"><strong>${escapeHtml(meal.subject)}</strong>
      ${meal.subject !== meal.reference ? `<p>Riferimento · ${escapeHtml(meal.reference)}</p>` : ''}</div>
      <dl>${kinds.map(([key, label]) => `<div class="org-meal-${key}"><dt>${label}</dt><dd>${escapeHtml(meal[key])}</dd></div>`).join('')}</dl>
    </li>`;
  });
  const lastUpdate = rsvps.reduce((latest, row) => row.updated_at > latest ? row.updated_at : latest, '');
  const updatedDate = lastUpdate ? new Date(lastUpdate.replace(' ', 'T') + 'Z') : null;
  const dateLabel = updatedDate && new Intl.DateTimeFormat('it-IT', {
    timeZone: 'Europe/Rome', dateStyle: 'short', timeStyle: 'short'
  }).format(updatedDate);
  const flaggedPeople = meals.filter(meal => meal.assigned).length;
  const toReview = meals.filter(meal => meal.unknown).length;
  const chips = [
    ['Persone attese', adultsTotal + childrenTotal], ['Adulti', adultsTotal], ['Bambini', childrenTotal],
    ['Risposte positive', attending.length], ['Persone con indicazioni', flaggedPeople], ['Indicazioni da chiarire', toReview]
  ].map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('');
  const page = `<!doctype html>
<html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Organizzazione · Barbara fa 40</title><link rel="stylesheet" href="${adminAssets}/invito-v5.css">
<link rel="stylesheet" href="${adminAssets}/organizzazione.css"><script defer src="${adminAssets}/organizzazione.js"></script></head>
<body><header class="site-header org-header"><a class="brand" href="/"><span class="monogram" aria-hidden="true">BR</span>Torna all’invito</a></header>
<main class="page-width organizer-page">
<header class="org-overview">
  <h1>Organizzazione</h1>
  <p>${dateLabel ? `Ultima risposta aggiornata il <time datetime="${updatedDate.toISOString()}">${dateLabel}</time>` : 'In attesa delle prime risposte.'}</p>
  <dl class="organizer-stats">${chips}</dl>
</header>
<nav aria-label="Sezioni organizzazione" class="org-navigation">
  <a href="#per-la-sala">Per la sala</a><a href="#partecipazione">Partecipazione</a>
  <a href="/organizzazione/regali">Registro regali</a><a href="/organizzazione/tavoli">Tavoli</a>
  <a href="#auguri">Auguri</a><a href="#musica">Musica</a>
</nav>
<section id="per-la-sala" class="org-panel" data-admin-list>
  <header class="org-panel-header">
    <div><h2>Per la sala</h2><p>Allergie, intolleranze e altre esigenze delle persone confermate.</p></div>
    <a class="action calendar-link" href="/organizzazione?export=menu">Scarica esigenze alimentari (CSV)</a>
  </header>
  ${dietaryRows.length ? `
  <div class="org-tools" hidden>
    <label>Cerca persona o indicazione <input type="search" data-admin-query></label>
    <label>Tipo di indicazione <select data-admin-kind>
      <option value="">Tutte</option><option value="allergies">Allergie</option><option value="intolerances">Intolleranze</option>
      <option value="restrictions">Altre esigenze</option><option value="unknown">Da chiarire</option><option value="notes">Con note</option>
    </select></label>
  </div>
  <p class="org-results" data-admin-count aria-live="polite" hidden></p>
  <ul class="org-meals">${dietaryRows.join('')}</ul>` : '<p class="org-empty">Nessuna indicazione ricevuta.</p>'}
</section>
<section id="partecipazione" class="org-panel" data-admin-list>
  <header class="org-panel-header">
    <div><h2>Partecipazione</h2><p>${rsvps.length} risposte registrate</p></div>
    <div class="org-guest-actions">
      <a class="action calendar-link" href="/organizzazione/tavoli">Assegna tavoli</a>
      <a class="text-link calendar-link" href="/organizzazione?export=ospiti">Scarica lista ospiti (Excel)</a>
      <a class="text-link calendar-link" href="/organizzazione?export=segnaposto">Segnaposto in PDF</a>
      <a class="text-link calendar-link" href="/organizzazione/risposte/nuova">Aggiungi ospite</a>
    </div>
  </header>
  ${saved ? `<p class="org-saved" role="status">${saved === 'nuova' ? 'Ospite aggiunto.' : 'Risposta aggiornata.'}</p>` : ''}
  ${rows ? `
  <div class="org-tools" hidden>
    <label>Cerca ospite o accompagnatore <input type="search" data-admin-query></label>
    <label>Stato <select data-admin-kind>
      <option value="">Tutte le risposte</option><option value="yes"${statusFilter === 'yes' ? ' selected' : ''}>Confermati</option>
      <option value="no"${statusFilter === 'no' ? ' selected' : ''}>Non partecipano</option>
    </select></label>
    <label>Gruppo o esigenze <select data-admin-kind>
      <option value="">Tutti</option><option value="companion">Con accompagnatore</option>
      <option value="children">Con bambini</option><option value="dietary">Con indicazioni alimentari</option>
    </select></label>
    <label>Ordina per <select data-admin-sort>
      <option value="given">Nome A–Z</option><option value="family">Cognome A–Z</option><option value="updated">Risposta più recente</option>
    </select></label>
  </div>
  <p class="org-results" data-admin-count aria-live="polite" hidden></p>
  <ul class="org-guests">${rows}</ul>` : '<p class="org-empty">Nessuna risposta ricevuta.</p>'}
</section>
<section id="auguri" class="org-panel">
  <header class="org-panel-header"><div><h2>Auguri</h2><p>${wishes.length} messaggi scritti${videoUnavailable ? '' : ' · ' + videos.length + ' video'}</p></div></header>
  <div class="org-media">
    <div><h3>Auguri scritti</h3>
    ${wishes.length ? '<ul class="organizer-dietary">' + wishes.map(wish => `<li><strong>${escapeHtml(wish.guest_name)}</strong><p class="organizer-note">${escapeHtml(wish.message)}</p></li>`).join('') + '</ul>' : '<p>Nessun messaggio ricevuto.</p>'}</div>
    <div><h3>Video</h3>${videoUnavailable ? '<p>L’elenco dei video è momentaneamente indisponibile.</p>' : `
      <details open><summary>Video autorizzati per il ricordo degli invitati</summary>${renderVideo('memory')}</details>
      <details><summary>Video solo per Barbara</summary>${renderVideo('private')}</details>
      ${videos.some(video => video.customMetadata?.visibility === 'party') ? '<details><summary>Video autorizzati solo per la proiezione</summary>' + renderVideo('party') + '</details>' : ''}`}</div>
  </div>
</section>
<section id="musica" class="org-panel">
  <header class="org-panel-header"><div><h2>Musica</h2><p>${songs.length} brani suggeriti</p></div>
  <a class="text-link calendar-link" href="/organizzazione?export=playlist">Scarica la playlist (CSV)</a></header>
  ${songs.length ? '<ul class="org-songs">' + songs.map(song => `<li><strong>${escapeHtml(song.song)}</strong><span>${escapeHtml(song.guest_name)}</span></li>`).join('') + '</ul>' : '<p class="org-empty">Nessun brano suggerito.</p>'}
</section>
</main></body></html>`;
  return new Response(page, { headers: { 'Content-Type': 'text/html; charset=utf-8', ...privateHeaders } });
}

async function confirmedTableGuests(db) {
  const { results } = await db.prepare(`
    SELECT rowid AS id, guest_id AS guestId, guest_name AS name, companions, companion_names AS companionNames, children,
      seating_table_id AS tableCode, seating_revision AS seatingRevision
    FROM rsvps WHERE attendance = 'yes' ORDER BY guest_name COLLATE NOCASE, rowid
  `).all();
  return results;
}

function occupiedSeatColumns(seats) {
  return seats.flatMap((member, index) => index % 2 === 0 && (member || seats[index + 1]) ? [index] : []);
}

const headSeatLabels = ['Capotavola sinistro', 'Capotavola destro'];
const imperialNumbers = { top: [1, 2, 3], end: [4, 5], bottom: [8, 7, 6], start: [10, 9] };

function imperialLayoutForTable(plan, id, name) {
  const tableName = name.trim().replace(/^tavolo\s+/i, '').toLocaleLowerCase('it');
  return tableName === 'rino gaetano' ? imperialSeatLayout(plan, id) : null;
}

function seatingChart({ plan, revision, tables, members }) {
  const tableViews = tables.map(({ id: table, name: tableName }) => {
    const seats = plan.seats[table];
    const visibleColumns = occupiedSeatColumns(seats);
    const imperial = imperialLayoutForTable(plan, table, tableName);
    function chair(member, position, seatLabel, layout = '') {
      const name = members.get(member)?.name ?? '';
      const initials = name.trim().split(/\s+/).slice(0, 2).map(word => Array.from(word)[0] || '').join('').toLocaleUpperCase('it');
      return `<button type="button" class="seat-chair" ${layout}
        data-seat="${position}" data-seat-name="${escapeHtml(name)}"
        data-seat-label="${seatLabel}" draggable="${Boolean(name)}" aria-pressed="false"
        aria-label="${seatLabel} · ${escapeHtml(name || 'libero')}" title="${escapeHtml(name || seatLabel + ' libero')}"
        ${name ? 'data-occupied' : ''}>
        <span class="seat-dot" aria-hidden="true">${escapeHtml(initials)}</span><span class="seat-name" aria-hidden="true">${escapeHtml(name)}</span>
        ${name || typeof position !== 'string' ? '' : '<span class="seat-head-caption" aria-hidden="true">Capotavola</span>'}
      </button>`;
    }
    const side = parity => visibleColumns.map((pair, column) => {
      const index = pair + parity;
      return chair(seats[index], index, 'Posto ' + (index + 1), `style="--seat-column:${column + 1}"`);
    }).join('');
    const extraSide = (parity, label) => {
      const position = seats.length + parity;
      return `<button type="button" class="seat-extra-target"
        data-seat="${position}" data-seat-name="" data-seat-label="Posto ${position + 1}"
        aria-label="Aggiungi posto, ${label.toLocaleLowerCase('it')}">+ ${label}</button>`;
    };
    const [leftHead, rightHead] = headSeatKeys.map((position, index) =>
      chair(plan.heads[table][index], position, headSeatLabels[index], `data-head-seat="${position}"`));
    const imperialChairs = zone => imperial[zone].map(({ member, position }, index) => {
      const location = typeof position === 'string' ? `data-head-seat="${position}"` : '';
      return chair(member, position, 'Posto ' + imperialNumbers[zone][index], `style="--seat-column:${index + 1}" ${location}`);
    }).join('');
    const occupied = tableOccupants(plan, table).length;
    return `<section class="seat-map" data-seat-table="${table}" data-seat-table-name="${escapeHtml(tableName)}" aria-labelledby="seat-title-${table}">
      <div class="seat-map-heading">
        <h3 id="seat-title-${table}">${escapeHtml(tableName)}</h3>
        <div class="seat-extra-targets" aria-label="Nuovi posti laterali">
          ${extraSide(0, 'Lato superiore')}
          ${extraSide(1, 'Lato inferiore')}
        </div>
      </div>
      <div class="seat-map-scroll" tabindex="0" aria-label="Pianta del tavolo ${escapeHtml(tableName)}">
        <div class="seat-map-inner${imperial ? ' seat-map-imperial' : ''}" style="--seat-columns:${imperial ? 3 : Math.max(1, visibleColumns.length)}">
          <div class="seat-side seat-side-top">${imperial ? imperialChairs('top') : side(0)}</div>
          ${imperial ? `<div class="seat-imperial-end seat-imperial-start">${imperialChairs('start')}</div>` : leftHead}
          <div class="seat-table-surface"><strong>${occupied}</strong><span>${occupied === 1 ? 'posto assegnato' : 'posti assegnati'}</span></div>
          ${imperial ? `<div class="seat-imperial-end seat-imperial-finish">${imperialChairs('end')}</div>` : rightHead}
          <div class="seat-side seat-side-bottom">${imperial ? imperialChairs('bottom') : side(1)}</div>
        </div>
      </div>
    </section>`;
  }).join('');
  return `<section class="org-panel seat-plans" id="pianta-tavoli" aria-labelledby="seat-plan-title" data-seating-plan data-revision="${revision}">
    <header class="org-panel-header"><div><h2 id="seat-plan-title">Pianta dei tavoli</h2>
      <p>Trascina una persona sul posto che preferisci, anche a capotavola o a un altro tavolo. Su un posto occupato, le due persone si scambiano. Puoi anche toccare la persona e poi il posto.</p></div>
      <a class="action calendar-link" href="/organizzazione/tavoli/stampa">Stampa piantine (PDF)</a></header>
    <p class="seat-feedback" data-seat-feedback role="status"></p>
    ${tableViews || '<p class="org-empty">Aggiungi un tavolo per iniziare.</p>'}
  </section>`;
}

function tableauName(value) {
  return value.normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('it-IT')
    .replace(/(^|[\s'’\p{Pd}])(\p{L})/gu, (_, separator, letter) => separator + letter.toLocaleUpperCase('it-IT'));
}

async function tableauRoster(db) {
  const [{ tables, plan, members }, { results: aliases }] = await Promise.all([
    loadSeating(db, confirmedTableGuests),
    db.prepare('SELECT guest_id AS guestId, child_index AS childIndex, name FROM tableau_child_names').all()
  ]);
  const childKey = (guestId, index) => guestId + ':' + index;
  const namesByChild = new Map(aliases.map(row => [childKey(row.guestId, row.childIndex), row.name]));
  const children = [];
  const names = new Map();
  for (const [member, person] of members) {
    const child = /:child:(\d+)$/.exec(member);
    const guest = person.guest;
    const index = child ? Number(child[1]) : 0;
    const alias = child ? namesByChild.get(childKey(guest.guestId, index)) || '' : '';
    names.set(member, tableauName(alias || person.name));
    if (child) children.push({ guestId: guest.guestId, guestName: tableauName(guest.name), index, alias });
  }
  const collator = new Intl.Collator('it', { sensitivity: 'base', numeric: true });
  const orderedNames = keys => keys.map(key => names.get(key)).sort(collator.compare);
  const assigned = new Set();
  const lists = tables.map(({ id, name }) => {
    const occupants = tableOccupants(plan, id);
    for (const occupant of occupants) assigned.add(occupant);
    return { name, people: orderedNames(occupants) };
  });
  const unassigned = orderedNames([...members.keys()].filter(key => !assigned.has(key)));
  children.sort((a, b) => collator.compare(a.guestName, b.guestName) || a.index - b.index);
  return { tables: lists, unassigned, children };
}

async function updateTableauChildName(request, db) {
  const form = await request.formData().catch(() => null);
  const guestId = form?.get('guest');
  const index = Number(form?.get('child'));
  const enteredName = textInput(form?.get('name'), 120);
  if (typeof guestId !== 'string' || !guestId || !Number.isSafeInteger(index) || index < 1 ||
      enteredName === null || (enteredName && (!/\p{L}/u.test(enteredName) || /[\p{Cc}\p{Cf}]/u.test(enteredName)))) {
    return tableauPage(db, { status: 400, message: 'Controlla il nome e riprova.' });
  }
  const saved = await db.prepare(`
    INSERT INTO tableau_child_names (guest_id, child_index, name)
    SELECT guest_id, ?, ? FROM rsvps WHERE guest_id = ? AND attendance = 'yes' AND children >= ?
    ON CONFLICT (guest_id, child_index) DO UPDATE SET name = excluded.name
    RETURNING child_index
  `).bind(index, tableauName(enteredName), guestId, index).first();
  if (!saved) return tableauPage(db, { status: 409, message: 'La lista dei bambini è cambiata. Controlla l’elenco aggiornato.' });
  return new Response(null, {
    status: 303, headers: { ...privateHeaders, Location: '/organizzazione/tavoli/tableau?nome-bambino=salvato#nomi-bambini' }
  });
}

async function tableauPage(db, { status = 200, message = '', saved = false } = {}) {
  const { tables, unassigned, children } = await tableauRoster(db);
  const count = tables.reduce((total, table) => total + table.people.length, unassigned.length);
  const list = names => '<ul>' + names.map(name => '<li>' + escapeHtml(name) + '</li>').join('') + '</ul>';
  const columns = tables.map(table => `<article class="tableau-table">
    <h2><span>Tavolo</span> ${escapeHtml(table.name.replace(/^tavolo\s+(?=\S)/i, ''))}</h2>
    ${table.people.length ? list(table.people) : '<p>Nessun posto assegnato</p>'}
  </article>`).join('');
  const childForms = children.map(child => `<form method="post" action="/organizzazione/tavoli/tableau/nomi-bambini">
    <input type="hidden" name="guest" value="${escapeHtml(child.guestId)}">
    <input type="hidden" name="child" value="${child.index}">
    <label>Bambino ${child.index} · ${escapeHtml(child.guestName)}
      <input type="text" name="name" maxlength="120" value="${escapeHtml(child.alias)}" placeholder="Nome da stampare">
    </label>
    <button type="submit">Salva</button>
  </form>`).join('');
  const page = `<!doctype html>
<html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Barbara 40 · Tableau dei tavoli</title><script defer src="${adminAssets}/segnaposto.js"></script>
<style>
  :root {
    --wine: #50101e;
    --deep-wine: #300711;
    --gold: #a77436;
    --champagne: #fbe8c7;
    --ivory: #fbf4e8;
    --line: #dccaae;
    color-scheme: light;
    color: #321621;
    background: #f0ede8;
    font: 16px/1.45 Arial, sans-serif;
  }
  * { box-sizing: border-box; }
  body { margin: 0; }
  .tableau-controls { margin: auto; max-width: 90rem; padding: 1rem; }
  .tableau-controls a { color: var(--wine); margin-right: .8rem; }
  .tableau-controls button { border: 1px solid var(--wine); border-radius: .45rem; color: white; background: var(--wine); font: inherit; padding: .65rem .85rem; cursor: pointer; }
  .tableau-controls p { margin: .55rem 0 0; }
  .tableau-controls p[role="status"]:empty { display: none; }
  .tableau-children { margin-top: .8rem; }
  .tableau-children summary { width: fit-content; color: var(--wine); cursor: pointer; }
  .tableau-children form { display: flex; flex-wrap: wrap; align-items: end; gap: .4rem; margin-top: .6rem; }
  .tableau-children label { display: grid; gap: .2rem; }
  .tableau-children input:not([type="hidden"]) { max-width: 100%; padding: .5rem; border: 1px solid var(--gold); border-radius: .35rem; font: inherit; }
  .tableau-children button { padding: .5rem .75rem; }
  .tableau-sheet {
    width: calc(100% - 2rem);
    max-width: 88rem;
    margin: 0 auto 1rem;
    padding: .6rem;
    background: var(--ivory);
    border: 1px solid var(--gold);
    box-shadow: inset 0 0 0 3px var(--ivory), inset 0 0 0 4px var(--line), 0 8px 26px #30071116;
  }
  .tableau-heading {
    position: relative;
    isolation: isolate;
    overflow: hidden;
    display: grid;
    grid-template-columns: minmax(0, 2.25fr) minmax(0, 1fr);
    align-items: center;
    min-height: 12rem;
    padding: 2rem 5% 2rem 18%;
    color: var(--champagne);
    background: radial-gradient(ellipse at 38% 30%, var(--wine), var(--deep-wine));
    border: 1px solid var(--gold);
  }
  .tableau-heading img {
    position: absolute;
    z-index: -1;
    top: 50%;
    left: clamp(-6rem, -6vw, -2rem);
    width: clamp(9rem, 24vw, 21rem);
    height: auto;
    transform: translateY(-42%);
  }
  .tableau-heading h1 { margin: 0; padding: 0 clamp(.5rem, 2vw, 2rem); text-align: center; font: normal clamp(2.1rem, 5vw, 4.65rem)/1 Georgia, serif; text-wrap: balance; }
  .tableau-mark {
    display: grid;
    align-content: center;
    min-height: 6rem;
    margin: 0;
    border-left: 1px solid var(--gold);
    text-align: center;
  }
  .tableau-mark span { font-size: .75rem; font-weight: bold; letter-spacing: .22em; text-transform: uppercase; }
  .tableau-mark strong { font: normal clamp(2.8rem, 5.5vw, 5.6rem)/.95 Georgia, serif; }
  .tableau-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    padding: clamp(1rem, 3vw, 2.7rem) clamp(0rem, 1vw, 1rem);
  }
  .tableau-table { min-width: 0; padding: 0 clamp(1rem, 2.3vw, 2.4rem); }
  .tableau-table + .tableau-table { border-left: 1px solid var(--line); }
  .tableau-table h2 {
    margin: 0 0 1.1rem;
    padding: .6rem .45rem .7rem;
    color: var(--wine);
    text-align: center;
    background: #f4e5cb;
    border: 1px solid var(--gold);
    box-shadow: 2px 3px 0 #e5d5bd;
    font: normal clamp(1.45rem, 2.5vw, 2.25rem)/1.08 Georgia, serif;
    overflow-wrap: anywhere;
  }
  .tableau-table h2 span {
    display: block;
    margin-bottom: .45rem;
    font: bold .66rem/1 Arial, sans-serif;
    letter-spacing: .19em;
    text-transform: uppercase;
  }
  .tableau-sheet ul { margin: 0; padding: 0; list-style: none; }
  .tableau-sheet li { margin-bottom: .4rem; font-size: clamp(1.05rem, 1.4vw, 1.25rem); font-weight: 600; color: #28151a; overflow-wrap: anywhere; }
  .tableau-table p { margin: 0; font-style: italic; }
  .tableau-pending { margin: 0 clamp(1rem, 3vw, 3rem); padding: 1rem 0 1.5rem; border-top: 1px solid var(--gold); }
  .tableau-pending h2 { margin: 0 0 .5rem; color: var(--wine); font: normal 1.35rem/1.15 Georgia, serif; }
  @media (max-width: 900px) {
    .tableau-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); row-gap: 1.6rem; }
    .tableau-table:nth-child(odd) { border-left: 0; }
  }
  @media (max-width: 470px) {
    .tableau-heading { min-height: 9rem; padding-left: 13%; }
    .tableau-heading img { left: -6rem; opacity: .8; }
    .tableau-heading h1 { font-size: clamp(1.65rem, 7vw, 2.1rem); }
    .tableau-mark { min-height: 4.5rem; }
    .tableau-mark span { font-size: .58rem; letter-spacing: .13em; }
    .tableau-grid { grid-template-columns: minmax(0, 1fr); row-gap: 0; padding: 0 1rem; }
    .tableau-table { padding: 1.2rem 0; }
    .tableau-table + .tableau-table { border-left: 0; border-top: 1px solid var(--line); }
  }
</style></head>
<body>
  <div class="tableau-controls">
    <a href="/organizzazione/tavoli">Torna ai tavoli</a>
    ${count && tables.length === 4 ? `<button type="button" data-tableau-download>${unassigned.length ? 'Scarica PDF A3 da verificare' : 'Scarica PDF esecutivo A3'}</button>` : ''}
    <p>${count} ${count === 1 ? 'persona' : 'persone'} · ${tables.length} ${tables.length === 1 ? 'tavolo' : 'tavoli'}</p>
    ${tables.length !== 4 ? '<p>Per il tableau in quattro colonne sono necessari quattro tavoli attivi.</p>' : ''}
    ${unassigned.length ? '<p>Assegna un tavolo alle persone in fondo prima di inviare il PDF in tipografia.</p>' : ''}
    <p data-tableau-status role="status"></p>
    ${message ? `<p role="alert">${escapeHtml(message)}</p>` : ''}
    ${saved ? '<p role="status">Nome aggiornato sul tableau.</p>' : ''}
    ${childForms ? `<details class="tableau-children" id="nomi-bambini"${saved || message ? ' open' : ''}>
      <summary>Nome dei bambini sul tableau</summary>
      <p>Lascia il campo vuoto per usare la dicitura originale.</p>
      ${childForms}
    </details>` : ''}
  </div>
  <main class="tableau-sheet" aria-label="Tableau dei tavoli">
    <header class="tableau-heading">
      <img alt="" width="480" height="480" data-tableau-sphere hidden>
      <h1>Trova il tuo tavolo</h1>
      <p class="tableau-mark"><span>Barbara</span><strong>40</strong></p>
    </header>
    <div class="tableau-grid">${columns}</div>
    ${unassigned.length ? `<section class="tableau-pending"><h2>Da assegnare</h2>${list(unassigned)}</section>` : ''}
  </main>
</body></html>`;
  return new Response(page, { status, headers: { ...privateHeaders, 'Content-Type': 'text/html; charset=utf-8' } });
}

async function printSeatingPlan(db) {
  const seating = await loadSeating(db, confirmedTableGuests);
  const { tables, plan, members } = seating;
  const columnsPerSheet = 16;
  const sheets = [];
  function sheetFor(name, count, diagram, suffix = '') {
    const label = count === 1 ? 'persona assegnata' : 'persone assegnate';
    return `<article class="print-sheet">
      <header class="sheet-heading"><div><p>Barbara · 40 anni</p><h2>${escapeHtml(name)}</h2></div>
        <p>${count} ${label}${suffix}</p>
      </header>
      ${diagram}
    </article>`;
  }
  function printedPlace(number, occupant) {
    return `<li><span class="seat-number">${number}</span><span>${escapeHtml(occupant)}</span></li>`;
  }
  for (const { id, name } of tables) {
    const seats = plan.seats[id];
    const occupied = tableOccupants(plan, id).length;
    if (!occupied) continue;
    const imperial = imperialLayoutForTable(plan, id, name);
    if (imperial) {
      const places = zone => imperial[zone].map(({ member }, index) =>
        printedPlace(imperialNumbers[zone][index], members.get(member).name)).join('');
      sheets.push(sheetFor(name, occupied, `<div class="print-diagram print-imperial" style="--seat-columns:3;--head-start:43mm;--head-end:43mm">
        <ol class="print-side print-side-top" aria-label="Primo lato lungo">${places('top')}</ol>
        <ol class="print-short print-short-start" aria-label="Lato corto sinistro">${places('start')}</ol>
        <div class="print-table">${escapeHtml(name)}</div>
        <ol class="print-short print-short-end" aria-label="Lato corto destro">${places('end')}</ol>
        <ol class="print-side print-side-bottom" aria-label="Secondo lato lungo">${places('bottom')}</ol>
      </div>`));
      continue;
    }
    const columns = occupiedSeatColumns(seats);
    const totalSheets = Math.max(1, Math.ceil(columns.length / columnsPerSheet));
    for (let sheet = 0; sheet < totalSheets; sheet++) {
      const offset = sheet * columnsPerSheet;
      const portion = columns.slice(offset, offset + columnsPerSheet);
      const side = parity => portion.map(first => {
        const index = first + parity;
        const occupant = members.get(seats[index])?.name;
        return occupant ? printedPlace(index + 1, occupant) : '<li aria-hidden="true"></li>';
      }).join('');
      function head(index, placement) {
        const name = members.get(plan.heads[id][index])?.name;
        return name ? `<div class="print-head print-head-${placement}">
          <span>${headSeatLabels[index]}</span><strong>${escapeHtml(name)}</strong></div>` : '';
      }
      const left = sheet === 0 ? head(0, 'start') : '';
      const right = sheet === totalSheets - 1 ? head(1, 'end') : '';
      sheets.push(sheetFor(name, occupied, `<div class="print-diagram" style="--seat-columns:${Math.max(1, portion.length)};--head-start:${left ? '27mm' : '0mm'};--head-end:${right ? '27mm' : '0mm'}">
          <ol class="print-side print-side-top" aria-label="Posti sul primo lato">${side(0)}</ol>
          ${left}
          <div class="print-table">${escapeHtml(name)}</div>
          ${right}
          <ol class="print-side print-side-bottom" aria-label="Posti sul secondo lato">${side(1)}</ol>
        </div>`, totalSheets > 1 ? ' · Parte ' + (sheet + 1) + ' di ' + totalSheets : ''));
    }
  }
  const { unassigned } = tableAssignments(seating);
  const page = `<!doctype html>
<html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Barbara 40 · Piantine dei tavoli</title><script defer src="${adminAssets}/organizzazione.js"></script>
<style>
  @page { size: A4 landscape; margin: 10mm; }
  * { box-sizing: border-box; }
  body { margin: 0; color: #281c19; background: #f0ede8; font: 11pt/1.35 system-ui, sans-serif; }
  .print-controls { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem; padding: 1rem; }
  .print-controls a, .print-controls button { border-radius: .45rem; padding: .55rem .8rem; font: inherit; }
  .print-controls a { color: #5e2430; }
  .print-controls button { border: 1px solid #5e2430; color: #fff; background: #5e2430; cursor: pointer; }
  .print-controls p { margin: 0; }
  .print-preview { overflow-x: auto; }
  .print-sheet { width: 277mm; margin: 0 auto 1rem; padding: 10mm; background: #fff; }
  .sheet-heading { display: flex; justify-content: space-between; align-items: end; gap: 5mm; padding-bottom: 4mm; border-bottom: 1px solid #966c60; }
  .sheet-heading p { margin: 0; color: #5c4842; }
  h2 { margin: 0; color: #5e2430; font: 25pt/1.2 Georgia, serif; overflow-wrap: anywhere; }
  .print-diagram {
    display: grid; grid-template-columns: var(--head-start) minmax(0, 1fr) var(--head-end); row-gap: 3mm;
    width: min(100%, calc(var(--seat-columns) * 30mm + var(--head-start) + var(--head-end))); margin: 7mm auto;
  }
  .print-side { grid-column: 2; display: grid; grid-template-columns: repeat(var(--seat-columns), minmax(0, 1fr)); gap: 1mm; list-style: none; margin: 0; padding: 0; }
  .print-side-top { grid-row: 1; align-items: end; }
  .print-side-bottom { grid-row: 3; }
  .print-head { grid-row: 2; align-self: center; display: grid; justify-items: center; padding: 0 1mm; text-align: center; overflow-wrap: anywhere; font-size: 9pt; }
  .print-head span { font-size: 7.5pt; color: #5e2430; }
  .print-head-start { grid-column: 1; }
  .print-head-end { grid-column: 3; }
  .print-side li, .print-short li { display: grid; align-content: start; justify-items: center; gap: 1mm; padding: 1mm .35mm; text-align: center; overflow-wrap: anywhere; font-size: 9pt; }
  .print-side-top li { align-content: end; }
  .seat-number { display: grid; place-items: center; border: 1px solid #86645a; border-radius: 50%; min-width: 6mm; min-height: 6mm; font-size: 8pt; font-weight: 700; }
  .print-table { grid-column: 2; grid-row: 2; display: grid; place-items: center; padding: 4mm; min-height: 19mm; border: 1px solid #704137; border-radius: 3mm; color: #5e2430; font-weight: 700; text-align: center; overflow-wrap: anywhere; }
  .print-imperial { column-gap: 3mm; width: min(100%, 210mm); }
  .print-imperial .print-table { min-height: 38mm; }
  .print-short { grid-row: 2; display: grid; grid-template-rows: repeat(2, 1fr); gap: 2mm; list-style: none; margin: 0; padding: 0; }
  .print-short li { align-content: center; }
  .print-short-start { grid-column: 1; }
  .print-short-end { grid-column: 3; }
  .print-empty { padding: 1rem; }
  @media print {
    body { background: white; }
    .print-controls { display: none; }
    .print-preview { overflow: visible; }
    .print-sheet { width: auto; margin: 0; padding: 0; break-inside: avoid; }
    .print-sheet + .print-sheet { break-before: page; }
  }
</style></head>
<body>
  <div class="print-controls">
    <a href="/organizzazione/tavoli#pianta-tavoli">Torna ai tavoli</a>
    ${sheets.length ? '<button type="button" data-print-seating>Stampa o salva PDF</button>' : ''}
    ${unassigned ? `<p>Persone ancora da assegnare: ${unassigned}.</p>` : ''}
  </div>
  <main class="print-preview" aria-label="Piantine da stampare">
    ${sheets.join('') || '<p class="print-empty">Nessun posto assegnato da stampare.</p>'}
  </main>
</body></html>`;
  return new Response(page, { headers: { ...privateHeaders, 'Content-Type': 'text/html; charset=utf-8' } });
}

async function tablesPage(db, { saved = 0, message = '', bulk = {}, status = 200 } = {}) {
  const seating = await loadSeating(db, confirmedTableGuests);
  const { guests, tables } = seating;
  const { assignments, unassigned } = tableAssignments(seating);
  const names = new Map(tables.map(({ id, name }) => [id, name]));
  const tableOptions = selected => tables.map(({ id, name }) =>
    `<option value="${id}"${selected === id ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('');
  const rows = guests.map(guest => {
    const seats = 1 + guest.companions + guest.children;
    const assigned = assignments.get(guest.id) ?? [];
    const tableIds = [...new Set(assigned)];
    const allSeated = assigned.length === seats;
    const selected = allSeated && tableIds.length === 1 ? tableIds[0] : '';
    const mixed = tableIds.length > 0 && !selected;
    const kinds = [...tableIds, ...(allSeated ? [] : ['unassigned'])].join(' ');
    const label = guest.companionNames || (guest.companions === 1 ? '1 accompagnatore' : guest.companions + ' accompagnatori');
    return `<li id="ospite-${guest.id}" data-admin-item data-kinds="${kinds}"${allSeated ? ' data-table-assigned' : ''}
      data-search="${escapeHtml(guest.name + ' ' + guest.companionNames)}"><div><strong>${escapeHtml(guest.name)}</strong>
        <p>${seats} ${seats === 1 ? 'posto' : 'posti'}${guest.companions ? ' · ' + escapeHtml(label) : ''}
          ${guest.children ? ' · ' + guest.children + (guest.children === 1 ? ' bambino' : ' bambini') : ''}</p>
        ${mixed ? `<p>${escapeHtml(tableIds.map(id => names.get(id)).join(', '))}${allSeated ? '' : ' · posti ancora da assegnare'}</p>` : ''}
        ${saved === guest.id ? '<span role="status" class="org-status org-yes">Assegnazione salvata</span>' : ''}</div>
      <form class="org-table-form" method="post" action="/organizzazione/tavoli#ospite-${guest.id}">
        <input type="hidden" name="id" value="${guest.id}">
        <input type="hidden" name="revision" value="${guest.seatingRevision}">
        <label><span class="visually-hidden">Tavolo per ${escapeHtml(guest.name)}</span><select name="table">
          ${mixed ? '<option value="mixed" selected disabled>Posti su più tavoli o da assegnare</option>' : ''}
          <option value="">Da assegnare</option>${tableOptions(selected)}
        </select></label>
        <button type="submit" class="action" aria-label="Salva tavolo per ${escapeHtml(guest.name)}">Salva</button>
      </form></li>`;
  }).join('');
  const chips = [
    ['Persone attese', seating.members.size],
    ...tables.map(({ id, name }) => [name, tableOccupants(seating.plan, id).length]),
    ['Posti da assegnare', unassigned]
  ].map(([label, count]) => `<div><dt>${escapeHtml(label)}</dt><dd>${count}</dd></div>`).join('');
  const manageableTables = tables.map(({ id, name }) => `<li><strong>${escapeHtml(name)}</strong>
    ${tableOccupants(seating.plan, id).length ? '' : `<form method="post" action="/organizzazione/tavoli/rimuovi">
      <input type="hidden" name="table" value="${id}">
      <button class="text-link calendar-link" type="submit" aria-label="Rimuovi ${escapeHtml(name)}">Rimuovi tavolo vuoto</button>
    </form>`}</li>`).join('');
  const tableName = names.get(bulk.table);
  const notice = tableName && Number.isSafeInteger(bulk.seats) && bulk.seats >= 0
    ? (bulk.seats ? bulk.seats + (bulk.seats === 1 ? ' persona assegnata a ' : ' persone assegnate a ') + tableName
      : 'Tutti i confermati hanno già un tavolo.') : '';
  const page = `<!doctype html>
<html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Tavoli · Organizzazione</title><link rel="stylesheet" href="${adminAssets}/invito-v5.css">
<link rel="stylesheet" href="${adminAssets}/organizzazione.css"><script defer src="${adminAssets}/organizzazione.js"></script></head>
<body><header class="site-header org-header"><a class="brand" href="/organizzazione#partecipazione">Torna a Organizzazione</a></header>
<main class="page-width organizer-page">
  <header class="org-overview org-tables">
    <h1>Tavoli</h1>
    <p>Assegna ogni gruppo a un tavolo. Accompagnatori e bambini contano come un posto ciascuno.</p>
    <dl class="organizer-stats">${chips}</dl>
    <a class="calendar-link seat-map-link" href="#pianta-tavoli">Vai alla pianta dei tavoli</a>
    <a class="calendar-link seat-map-link" href="/organizzazione/tavoli/tableau">Tableau dei tavoli</a>
  </header>
  <section class="org-panel org-table-list" id="gestione-tavoli" aria-labelledby="titolo-gestione-tavoli">
    <header class="org-panel-header"><h2 id="titolo-gestione-tavoli">Gestisci i tavoli</h2>
      <form class="org-table-form org-table-bulk" method="post" action="/organizzazione/tavoli/crea">
        <label>Nome del tavolo <input name="name" maxlength="40" placeholder="Es. Tavolo D" required></label>
        <button class="action" type="submit">Aggiungi tavolo</button>
      </form>
    </header>
    ${manageableTables ? `<ul class="org-guests">${manageableTables}</ul>` : ''}
  </section>
  <section class="org-panel org-table-list" aria-labelledby="titolo-assegnazioni" data-admin-list>
    <header class="org-panel-header">
      <h2 id="titolo-assegnazioni">Assegnazioni</h2>
      ${unassigned && tables.length ? `<form class="org-table-form org-table-bulk" method="post" action="/organizzazione/tavoli/rimanenti">
        <label>Tavolo per i rimanenti <select name="table" required>
          <option value="">Scegli tavolo</option>
          ${tableOptions('')}
        </select></label>
        <button type="submit" class="action">Assegna tutti i rimanenti (${unassigned})</button>
      </form>` : ''}
    </header>
    ${message ? `<p class="org-edit-message" role="alert">${escapeHtml(message)}</p>` : ''}
    ${notice ? `<p class="org-saved" role="status">${escapeHtml(notice)}</p>` : ''}
    ${rows ? `
    <div class="org-tools" hidden>
      <label>Cerca ospite o accompagnatore <input type="search" data-admin-query></label>
      <label>Mostra <select data-admin-kind><option value="">Tutti gli ospiti confermati</option><option value="unassigned">Da assegnare</option>${tableOptions('')}</select></label>
    </div>
    <p class="org-results" data-admin-count aria-live="polite" hidden></p>
    <ul class="org-guests">${rows}</ul>` : '<p class="org-empty">Nessun ospite confermato.</p>'}
  </section>
  ${seatingChart(seating)}
</main></body></html>`;
  return new Response(page, { status, headers: { ...privateHeaders, 'Content-Type': 'text/html; charset=utf-8' } });
}

function tableAssignments({ plan, members }) {
  const assignments = new Map();
  let assigned = 0;
  for (const table of Object.keys(plan.seats)) {
    for (const member of tableOccupants(plan, table)) {
      const { id } = members.get(member).guest;
      if (!assignments.has(id)) assignments.set(id, []);
      assignments.get(id).push(table);
      assigned++;
    }
  }
  return { assignments, unassigned: members.size - assigned };
}

async function changeTableList(request, db, create) {
  const form = await request.formData().catch(() => null);
  if (create) {
    const name = textInput(form?.get('name'), 40);
    if (!name) return tablesPage(db, { status: 400, message: 'Inserisci un nome per il tavolo.' });
    const row = await db.prepare(`
      INSERT INTO banquet_tables (id, name) SELECT ?, ?
      WHERE NOT EXISTS (SELECT 1 FROM banquet_tables WHERE active = 1 AND name = ? COLLATE NOCASE)
      RETURNING id
    `).bind(crypto.randomUUID(), name, name).first();
    if (!row) return tablesPage(db, { status: 409, message: 'C’è già un tavolo con questo nome.' });
  } else {
    const table = form?.get('table');
    const current = await loadSeating(db, confirmedTableGuests);
    if (typeof table !== 'string' || !Object.hasOwn(current.plan.seats, table) || tableOccupants(current.plan, table).length > 0) {
      return tablesPage(db, { status: 409, message: 'Puoi rimuovere soltanto un tavolo vuoto.' });
    }
    const removed = await db.prepare(`
      UPDATE banquet_tables SET active = 0 WHERE id = ? AND active = 1
      AND EXISTS (SELECT 1 FROM seating_plan WHERE id = 1 AND revision = ?)
      AND NOT EXISTS (
        SELECT 1 FROM rsvps, seating_plan WHERE attendance = 'yes' AND seating_table_id = ?
        AND seating_plan.id = 1 AND seating_revision <> COALESCE(json_extract(plan, '$.groups."' || rsvps.rowid || '"'), -1)
      )
      RETURNING id
    `).bind(table, current.revision, table).first();
    if (!removed) return tablesPage(db, { status: 409, message: 'La pianta è cambiata. Verifica che il tavolo sia ancora vuoto.' });
  }
  return new Response(null, { status: 303, headers: { ...privateHeaders, Location: '/organizzazione/tavoli#gestione-tavoli' } });
}

async function moveSeat(request, db) {
  const fields = await request.json().catch(() => null);
  const { fromTable, toTable, from, to, revision } = fields ?? {};
  const validSeat = position => headSeatKeys.includes(position) || (Number.isSafeInteger(position) && position >= 0);
  if (typeof fromTable !== 'string' || typeof toTable !== 'string' || !validSeat(from) || !validSeat(to) ||
      (fromTable === toTable && from === to) || !Number.isSafeInteger(revision) || revision < 0) {
    return reject('Seleziona due posti della pianta.', 400);
  }
  const current = await loadSeating(db, confirmedTableGuests);
  if (revision !== current.revision) return reject('La pianta è stata aggiornata. Ricarica la pagina per vedere la nuova disposizione.', 409);
  function seatAt(table, position, extend = false) {
    if (!Object.hasOwn(current.plan.seats, table)) return null;
    const head = headSeatKeys.indexOf(position);
    const slots = head === -1 ? current.plan.seats[table] : current.plan.heads[table];
    const index = head === -1 ? position : head;
    // A lateral add target may open exactly one new pair at the end of the table.
    const exists = index < slots.length || (extend && head === -1 && index <= slots.length + 1);
    return exists ? { slots, index } : null;
  }
  const source = seatAt(fromTable, from);
  const target = seatAt(toTable, to, true);
  if (!source?.slots[source.index] || !target) return reject('Il posto scelto non è disponibile.', 400);
  const movedToFreeSeat = !target.slots[target.index];
  [source.slots[source.index], target.slots[target.index]] = [target.slots[target.index] ?? null, source.slots[source.index]];
  const refresh = movedToFreeSeat || fromTable !== toTable || headSeatKeys.includes(from) || headSeatKeys.includes(to);
  for (const table of new Set([fromTable, toTable])) current.plan.seats[table] = sizeTable(current.plan.seats[table]);
  const saved = await saveSeating(db, current.plan, revision, toTable);
  return saved ? json({ ...saved, refresh }) : reject('La pianta è stata aggiornata. Ricarica la pagina e riprova.', 409);
}

async function assignRemainingTables(request, db) {
  const form = await request.formData().catch(() => null);
  const table = form?.get('table');
  const current = await loadSeating(db, confirmedTableGuests);
  if (typeof table !== 'string' || !Object.hasOwn(current.plan.seats, table)) {
    return tablesPage(db, { status: 400, message: 'Scegli il tavolo per gli ospiti ancora da assegnare.' });
  }
  const { assignments } = tableAssignments(current);
  const unassigned = new Map(current.guests.map(guest =>
    [guest.id, 1 + guest.companions + guest.children - (assignments.get(guest.id)?.length ?? 0)]).filter(([, count]) => count > 0));
  const { results } = await db.prepare(`
    UPDATE rsvps SET seating_table_id = ?
    WHERE attendance = 'yes' AND rowid IN (SELECT value FROM json_each(?))
    AND EXISTS (SELECT 1 FROM banquet_tables WHERE id = ? AND active = 1)
    AND NOT EXISTS (SELECT 1 FROM banquet_tables WHERE id = seating_table_id AND active = 1)
    RETURNING rowid AS id
  `).bind(table, JSON.stringify([...unassigned.keys()]), table).all();
  const seats = results.reduce((count, row) => count + unassigned.get(row.id), 0);
  return new Response(null, {
    status: 303, headers: { ...privateHeaders,
      Location: '/organizzazione/tavoli?tavolo=' + table + '&assegnati=' + seats + '#titolo-assegnazioni'
    }
  });
}

async function saveTable(request, db) {
  const form = await request.formData().catch(() => null);
  const id = Number(form?.get('id'));
  const revision = form?.get('revision');
  const table = form?.get('table');
  if (!Number.isSafeInteger(id) || id < 1 || typeof revision !== 'string' || !/^\d+$/.test(revision) ||
      !Number.isSafeInteger(Number(revision)) || typeof table !== 'string') {
    return tablesPage(db, { status: 400, message: 'Controlla il tavolo selezionato e riprova.' });
  }
  const updated = await db.prepare(`
    UPDATE rsvps SET seating_table_id = ?, seating_revision = seating_revision + 1
    WHERE rowid = ? AND attendance = 'yes' AND seating_revision = ?
    AND (? = '' OR EXISTS (SELECT 1 FROM banquet_tables WHERE id = ? AND active = 1))
    RETURNING rowid AS id
  `).bind(table, id, Number(revision), table, table).first();
  if (!updated) return tablesPage(db, {
    status: 409, message: 'La conferma o il tavolo sono cambiati. Controlla l’elenco aggiornato prima di riprovare.'
  });
  return new Response(null, {
    status: 303, headers: { ...privateHeaders, Location: '/organizzazione/tavoli?salvato=' + id + '#ospite-' + id }
  });
}

function replyEditor(row, message = '', status = 200, draft = null) {
  const rsvp = row ? decodeRsvp(row) : (draft ?? { attendance: 'yes', companions: 0, children: 0 });
  const title = row ? 'Modifica risposta' : 'Aggiungi ospite';
  const action = '/organizzazione/risposte/' + (row ? row.id : 'nuova');
  const options = (values, selected) => values.map(([value, label]) =>
    `<option value="${value}"${value === selected ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('');
  const countOptions = (maximum, selected) => options(
    Array.from({ length: maximum + 1 }, (_, i) => [String(i), String(i)]), String(selected));
  const dietary = new Map((rsvp.dietary?.people ?? []).map(entry => [entry.person, entry]));
  const fields = Object.entries(mealPeople).map(([person, label]) => {
    const values = dietary.get(person);
    const selected = new Map((values?.allergens ?? []).map(item => [item.key, item.kind]));
    const allergens = Object.entries(dietaryOptions.allergens).map(([key, allergen]) => `
      <label>${escapeHtml(allergen)}<select name="${person}-allergy-${key}">${options([
        ['', 'Nessuna indicazione'], ['allergy', 'Allergia'], ['intolerance', 'Intolleranza'], ['unknown', 'Da chiarire']
      ], selected.get(key) || '')}</select></label>`).join('');
    return `<details data-edit-person="${person}">
      <summary>${label}${values ? ' · Con indicazioni' : ''}</summary><div class="org-edit-diet">
        <fieldset><legend>Allergie e intolleranze</legend><div class="org-allergens">${allergens}</div></fieldset>
        <fieldset><legend>Altre esigenze</legend><div class="org-allergens">${Object.entries(dietaryOptions.restrictions).map(([key, restriction]) =>
          `<label class="choice"><input type="checkbox" name="${person}-restriction" value="${key}"${values?.restrictions.includes(key) ? ' checked' : ''}> ${escapeHtml(restriction)}</label>`
        ).join('')}</div></fieldset>
        <label>Note<textarea name="${person}-notes" rows="2" maxlength="500">${escapeHtml(values?.notes)}</textarea></label>
      </div></details>`;
  }).join('');
  const page = `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Organizzazione</title><link rel="stylesheet" href="${adminAssets}/invito-v5.css">
<link rel="stylesheet" href="${adminAssets}/organizzazione.css"><script defer src="${adminAssets}/organizzazione.js"></script></head>
<body><header class="site-header org-header"><a class="brand" href="/organizzazione#partecipazione">Torna alle risposte</a></header>
<main class="page-width organizer-page">
  <header class="org-overview"><h1>${title}</h1>
    <p>${row ? escapeHtml(rsvp.name) : 'Registra chi ti ha già confermato la presenza.'}</p></header>
  <section class="org-panel org-edit">
    ${message ? `<p role="alert" class="org-edit-message">${escapeHtml(message)}</p>` : ''}
    <form class="paper-form" method="post" action="${action}" data-admin-editor>
      ${row ? `
      <input type="hidden" name="revision" value="${row.revision}">
      <div class="org-edit-grid">
        <label>Partecipazione <select name="attendance" data-edit-attendance>${options([['yes', 'Confermato'], ['no', 'Non partecipa']], rsvp.attendance)}</select></label>
      </div>` : `
      <input type="hidden" name="manualId" value="${escapeHtml(rsvp.manualId ?? crypto.randomUUID())}">
      <input type="hidden" value="yes" data-edit-attendance>
      <div class="org-edit-grid">
        <label>Nome <input name="givenName" maxlength="120" value="${escapeHtml(rsvp.givenName)}" required></label>
        <label>Cognome <input name="familyName" maxlength="120" value="${escapeHtml(rsvp.familyName)}" required></label>
      </div>`}
      <div class="org-edit-grid" data-edit-group>
        <label>Accompagnatori adulti <select name="companions" data-edit-companions>${countOptions(Math.max(1, rsvp.companions), rsvp.companions)}</select></label>
        <label>Bambini <select name="children" data-edit-children>${countOptions(Math.max(2, rsvp.children), rsvp.children)}</select></label>
        <label data-edit-companion>Nome accompagnatore <input name="companionGivenName" maxlength="120" value="${escapeHtml(rsvp.companionGivenName)}"></label>
        <label data-edit-companion>Cognome accompagnatore <input name="companionFamilyName" maxlength="120" value="${escapeHtml(rsvp.companionFamilyName)}"></label>
        ${!rsvp.companionGivenName && !rsvp.companionFamilyName && rsvp.companionNames ? `<p class="input-note" data-edit-companion>Nome registrato in precedenza · ${escapeHtml(rsvp.companionNames)}</p>` : ''}
      </div>
      <div class="org-editor-meals" data-edit-group>
        <h2>Indicazioni per la cena</h2>
        ${rsvp.dietary?.allergens.length || rsvp.dietary?.restrictions.length || rsvp.dietary?.notes ? '<p class="input-note">Le indicazioni precedenti senza persona assegnata restano nell’elenco da chiarire.</p>' : ''}
        ${fields}
      </div>
      <div class="org-edit-actions"><button class="action" type="submit">${row ? 'Salva modifiche' : 'Registra conferma'}</button><a href="/organizzazione#partecipazione">Annulla</a></div>
    </form>
  </section>
</main></body></html>`;
  return new Response(page, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', ...privateHeaders } });
}

function organizerRsvpGroup(form, previous = null) {
  const companions = Number(form.get('companions') ?? 0);
  const children = Number(form.get('children') ?? 0);
  const people = Object.keys(mealPeople).filter(person => person === 'guest' ||
    (person === 'companion' && companions > 0) || (person.startsWith('child-') && Number(person.at(-1)) <= children))
    .map(person => ({
      person,
      allergens: Object.keys(dietaryOptions.allergens).flatMap(key => {
        const kind = form.get(person + '-allergy-' + key);
        return kind ? [{ key, kind }] : [];
      }),
      restrictions: form.getAll(person + '-restriction'),
      notes: form.get(person + '-notes') || ''
    }));
  return {
    companions, children,
    companionGivenName: form.get('companionGivenName') || '',
    companionFamilyName: form.get('companionFamilyName') || '',
    dietary: { allergens: previous?.allergens ?? [], restrictions: previous?.restrictions ?? [], notes: previous?.notes ?? '', people }
  };
}

function organizerReplySaved(value) {
  return new Response(null, {
    status: 303, headers: { ...privateHeaders, Location: '/organizzazione?salvata=' + value + '#partecipazione' }
  });
}

async function addReply(request, db) {
  if (request.method === 'GET') return replyEditor(null);
  const form = await request.formData().catch(() => null);
  const manualId = form?.get('manualId');
  if (typeof manualId !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(manualId)) {
    return replyEditor(null, 'Riapri il modulo e riprova.', 400);
  }
  const fields = {
    ...organizerRsvpGroup(form),
    givenName: form.get('givenName'), familyName: form.get('familyName'), attendance: 'yes'
  };
  const result = await storeRsvp(fields, db, 'manual:' + manualId, null, true);
  if (result.ok || result.status === 409) return organizerReplySaved('nuova');
  const { error } = await result.json();
  const companions = fields.companions === 1 ? 1 : 0;
  const children = [0, 1, 2].includes(fields.children) ? fields.children : 0;
  const draft = {
    ...fields, manualId, companions, children,
    givenName: textInput(fields.givenName, 120), familyName: textInput(fields.familyName, 120),
    companionGivenName: textInput(fields.companionGivenName, 120), companionFamilyName: textInput(fields.companionFamilyName, 120),
    dietary: parseDietary(fields.dietary, companions, children)
  };
  return replyEditor(null, error, result.status, draft);
}

async function editReply(request, db, id) {
  const row = await db.prepare(`SELECT rowid AS id, guest_id, revision, ${rsvpColumns} FROM rsvps WHERE rowid = ?`)
    .bind(id).first();
  if (!row) return reject('Risposta non trovata.', 404);
  if (request.method === 'GET') return replyEditor(row);
  const form = await request.formData().catch(() => null);
  if (!form) return replyEditor(row, 'Controlla i campi della risposta.', 400);
  if (form.get('revision') !== String(row.revision)) {
    return replyEditor(row, 'La risposta è stata aggiornata. Controlla i dati più recenti prima di salvare.', 409);
  }
  const attendance = form.get('attendance');
  const afterSave = () => organizerReplySaved('1');
  const showConflict = async message => {
    const fresh = await db.prepare(`SELECT rowid AS id, guest_id, revision, ${rsvpColumns} FROM rsvps WHERE rowid = ?`)
      .bind(id).first();
    return fresh ? replyEditor(fresh, message, 409) : reject('Risposta non trovata.', 404);
  };
  if (attendance === 'no') {
    // A manual absence excludes the group from the event without losing its previous details.
    const updated = await db.prepare(`UPDATE rsvps SET attendance = 'no', revision = revision + 1,
      updated_at = CURRENT_TIMESTAMP WHERE rowid = ? AND revision = ? RETURNING rowid AS id`)
      .bind(id, row.revision).first();
    return updated ? afterSave() : showConflict('La risposta è stata aggiornata. Controlla i dati più recenti prima di salvare.');
  }
  const previous = decodeRsvp(row).dietary;
  const fields = {
    ...organizerRsvpGroup(form, previous), name: row.name, attendance, song: row.song,
    companionNames: row.companionGivenName || row.companionFamilyName ? '' : row.companionNames
  };
  if (row.givenName && row.familyName) Object.assign(fields, { givenName: row.givenName, familyName: row.familyName });
  const result = await storeRsvp(fields, db, row.guest_id, row);
  if (result.ok) return afterSave();
  const { error } = await result.json();
  if (result.status === 409) return showConflict(error);
  return replyEditor(row, error, result.status);
}

async function serveDownload(bucket, key) {
  const extension = videoKeyPattern.exec(key)?.[1];
  if (!Object.hasOwn(videoTypes, extension)) return new Response('Video non trovato', { status: 404 });
  const video = await bucket.get(key);
  if (!video) return new Response('Video non trovato', { status: 404 });
  const name = decodeHeader(video.customMetadata?.name);
  const slug = name.normalize('NFD').replace(/[^a-zA-Z0-9 -]/g, '').trim().replace(/ +/g, '-');
  return new Response(video.body, {
    headers: {
      ...privateHeaders,
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="auguri-${slug || 'Barbara'}.${extension}"`
    }
  });
}

const photoPrefix = 'foto-evento/';
const memoriesPageAssets = new Set(['/', '/index.html', '/invito-v5.css', '/festa-v5.js', '/dettagli-invito.js']);

function photoType(filename) {
  if (!filename || filename.startsWith('.') || /[/\\]/.test(filename)) return undefined;
  const extension = filename.slice(filename.lastIndexOf('.')).toLowerCase();
  return Object.hasOwn(photoTypes, extension) ? photoTypes[extension] : undefined;
}

async function albumContents(bucket) {
  if (Date.now() < galleryOpensAt) return { photos: [], video: null };
  const names = [];
  let cursor;
  do {
    const page = await bucket.list({ prefix: photoPrefix, cursor });
    names.push(...page.objects.map(object => object.key.slice(photoPrefix.length)));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  const photos = names.filter(photoType).sort((a, b) => a.localeCompare(b, 'it', { numeric: true }))
    .map(name => ({ url: '/foto-evento/' + encodeURIComponent(name) }));
  const hero = Object.keys(albumVideoTypes).find(name => names.includes(name));
  return { photos, video: hero ? '/foto-evento/' + hero : null };
}

function parseVideoRange(header, size) {
  const bounds = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!bounds || !size || (!bounds[1] && !bounds[2])) return null;
  const start = bounds[1] ? Number(bounds[1]) : Math.max(0, size - Number(bounds[2]));
  const end = bounds[1] && bounds[2] ? Math.min(Number(bounds[2]), size - 1) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || end < start) return null;
  return { offset: start, length: end - start + 1, contentRange: 'bytes ' + start + '-' + end + '/' + size };
}

async function streamAlbumMedia(request, bucket, filename, contentType) {
  const key = photoPrefix + filename;
  const headers = { ...privateHeaders, 'Content-Type': contentType };
  const isVideo = Object.hasOwn(albumVideoTypes, filename);
  if (isVideo) headers['Accept-Ranges'] = 'bytes';
  const requestedRange = isVideo ? request.headers.get('Range') : null;

  if (request.method === 'HEAD' || requestedRange) {
    const info = await bucket.head(key);
    if (!info) return reject('File non trovato.', 404);
    if (request.method === 'HEAD') {
      return new Response(null, { headers: { ...headers, 'Content-Length': String(info.size) } });
    }
    const range = parseVideoRange(requestedRange, info.size);
    if (!range) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': 'bytes */' + info.size } });
    const media = await bucket.get(key, { range: { offset: range.offset, length: range.length } });
    if (!media) return reject('File non trovato.', 404);
    return new Response(media.body, { status: 206, headers: {
      ...headers, 'Content-Range': range.contentRange, 'Content-Length': String(range.length)
    } });
  }

  const media = await bucket.get(key);
  if (!media) return reject('File non trovato.', 404);
  if (Number.isFinite(media.size)) headers['Content-Length'] = String(media.size);
  return new Response(media.body, { headers });
}

async function galleryResponse(path, bucket, request) {
  if (Date.now() < galleryOpensAt) return reject('L’album sarà disponibile dopo la festa.', 404);
  if (path === '/foto-evento/' || path === '/foto-evento') {
    const { photos, video } = await albumContents(bucket);
    const cards = photos.map(({ url: href }, index) => {
      const label = 'Foto ' + (index + 1);
      return `<figure><a href="${href}" target="_blank" rel="noopener" aria-label="Apri ${label.toLowerCase()}"><img src="${href}" alt="${label} della serata" loading="lazy" decoding="async"></a>
<figcaption><span>${label}</span><a href="${href}" download>Scarica</a></figcaption></figure>`;
    }).join('');
    return new Response(`<!doctype html><html lang="it"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Le foto della serata · Barbara</title>
<link rel="stylesheet" href="/invito-v5.css"><script src="/dettagli-invito.js" defer></script></head><body>
<header class="site-header"><a class="brand" href="/"><span class="monogram" aria-hidden="true">BR</span><span>Barbara</span></a>
<nav aria-label="Ricordi della serata"><a href="#regalo">Il mio sogno</a></nav></header>
<main><section class="section page-width gallery-page"><h1>I ricordi della serata</h1><p class="lead">Grazie di aver festeggiato con me!</p>
${video ? '<section class="memories-reel"><h2>La serata in un video</h2><video controls playsinline preload="metadata" src="' + video + '"></video></section>' : ''}
${photos.length ? '<h2>Le foto della serata</h2><div class="event-gallery">' + cards + '</div>' :
  '<p>Appena le foto saranno pronte, le troverai qui.</p>'}
</section>
${giftSectionMarkup}
</main></body></html>`,
      { headers: { ...privateHeaders, 'Content-Type': 'text/html; charset=utf-8' } });
  }

  let filename;
  try {
    filename = decodeURIComponent(path.slice('/foto-evento/'.length));
  } catch {
    return reject('Foto non trovata.', 404);
  }
  const contentType = Object.hasOwn(albumVideoTypes, filename) ? albumVideoTypes[filename] : photoType(filename);
  if (!contentType) return reject('File non trovato.', 404);
  return streamAlbumMedia(request, bucket, filename, contentType);
}

async function giftRegisterPage(request, db, id) {
  let values = null;
  let error;
  if (request.method === 'POST') {
    values = await request.formData().catch(() => null);
    const result = values ? await saveGift(db, values, id) : { status: 400, message: 'Controlla i dati del regalo e riprova.' };
    if (result.ok) {
      return new Response(null, {
        status: 303, headers: { ...privateHeaders, Location: '/organizzazione/regali?salvato=1' }
      });
    }
    error = result;
  }
  const register = await readGiftRegister(db);
  const editing = id ? register.gifts.find(gift => gift.id === id) : null;
  if (id && !editing) return reject('Regalo non trovato.', 404);
  const saved = request.method === 'GET' && new URL(request.url).searchParams.get('salvato') === '1';
  return new Response(renderGiftRegister(register, {
    assets: adminAssets, editing, values: error?.stale ? null : values, message: error?.message, saved
  }), {
    status: error?.status ?? 200, headers: { ...privateHeaders, 'Content-Type': 'text/html; charset=utf-8' }
  });
}

async function route(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const galleryPath = path === '/foto-evento' || path.startsWith('/foto-evento/');
  const organizerPath = path === '/organizzazione' || path.startsWith('/organizzazione/');
  const siteUser = standaloneHosting ? null : request.headers.get('oai-authenticated-user-id');
  const userEmail = standaloneHosting ? null : request.headers.get('oai-authenticated-user-email')?.trim().toLowerCase();
  const organizer = standaloneHosting ? standaloneOrganizer(request, env.ORGANIZER_PASSWORD)
    : Boolean(siteUser && userEmail && userEmail === env.ORGANIZER_EMAIL?.trim().toLowerCase());

  if (method === 'HEAD' && path === '/api/invito') {
    const sources = await Promise.allSettled([
      env.DB?.prepare('SELECT dietary, guest_given_name, revision FROM rsvps LIMIT 1').first(),
      env.DB?.prepare('SELECT message FROM guest_messages LIMIT 1').first(),
      env.BUCKET?.list({ prefix: 'video/', limit: 1 })
    ]);
    const ready = env.DB && env.BUCKET && sources.every(source => source.status === 'fulfilled');
    return new Response(null, { status: ready ? 204 : 503, headers: privateHeaders });
  }

  if (Date.now() >= galleryOpensAt) {
    if (galleryPath && (method === 'GET' || method === 'HEAD')) return galleryResponse(path, env.BUCKET, request);
    if (method === 'GET') {
      if (path === '/api/foto-evento') return json(await albumContents(env.BUCKET));
      if (path === '/api/regalo') return json({ gift: giftDetails(env) });
      if (memoriesPageAssets.has(path) || path.startsWith('/assets/')) return staticFile(path);
    }
  }

  let userId = standaloneHosting && organizer ? 'organizzazione' : siteUser;
  if (standaloneHosting && !env.INVITATION_SECRET) return reject('L’invito non è ancora disponibile.', 503);
  if (env.INVITATION_SECRET) {
    if (!hex.test(env.INVITATION_SECRET)) return reject('L’invito non è ancora disponibile.', 503);
    const key = await invitationKey(env.INVITATION_SECRET);
    if (method === 'GET' && path.startsWith('/invito/')) return acceptInvitation(request, key, path.slice('/invito/'.length));
    if (organizerPath && !organizer) {
      if (path === '/organizzazione' && method === 'GET' && !siteUser && !url.search) return organizerSignIn();
      return reject('Area riservata all’organizzazione.', 403);
    }
    if (!organizer) userId = await guestIdentity(request, key);
    if (!userId) return method === 'GET' && path === '/' ? invitationRequired() : reject('Apri il link dell’invito per continuare.', 401);
  }

  if (!path.startsWith('/api/') && !organizerPath && !galleryPath) {
    return method === 'GET' ? staticFile(path) : new Response(null, { status: 405, headers: { Allow: 'GET' } });
  }

  if (!userId) return reject('Accedi con ChatGPT per continuare.', 401);
  if (organizerPath && !organizer) return reject('Area riservata all’organizzazione.', 403);
  if (method === 'GET' && standaloneHosting && path.startsWith(organizerAssetPrefix + '/')) {
    const assetPath = path.slice(organizerAssetPrefix.length);
    if (/^\/(?:invito-v5\.css|organizzazione\.(?:css|js)|segnaposto\.js|registro-regali\.js|assets\/[^/]+\.otf)$/.test(assetPath)) return staticFile(assetPath);
    return reject('File non trovato.', 404);
  }

  const origin = request.headers.get('Origin');
  if (method !== 'GET' && method !== 'HEAD') {
    const foreignOrigin = origin && origin !== url.origin &&
      (standaloneHosting || origin !== 'https://compleanno-di-barbara.hagakuresush-0222.chatgpt.site');
    if (foreignOrigin || (standaloneHosting && organizerPath && origin !== url.origin)) {
      return reject('La richiesta deve partire dall’invito.', 403);
    }
  }

  if (galleryPath && (method === 'GET' || method === 'HEAD')) return galleryResponse(path, env.BUCKET, request);
  if (method === 'GET' && path === '/api/foto-evento') return json(await albumContents(env.BUCKET));

  if (method === 'GET' && path === '/api/invito') {
    const [rsvp, wish] = await Promise.all([
      getRsvp(env.DB, userId),
      env.DB.prepare('SELECT guest_name AS name, message FROM guest_messages WHERE guest_id = ?').bind(userId).first()
    ]);
    const contactUrl = typeof env.CONTACT_URL === 'string' && /^https:\/\/wa\.me\/[1-9]\d{6,14}$/.test(env.CONTACT_URL)
      ? env.CONTACT_URL : null;
    return json({ organizer, gift: giftDetails(env), rsvp, wish, contactUrl });
  }
  if (method === 'POST' && path === '/api/auguri') return saveWish(request, env.DB, userId);
  if (method === 'POST' && path === '/api/rsvp') return reject('La lista ospiti è chiusa. Contatta Barbara su WhatsApp.', 410);
  if (method === 'PUT' && path.startsWith('/api/video/')) return saveVideo(request, env.BUCKET, userId, path.split('/').at(-1));
  if (method === 'GET' && path === '/organizzazione') {
    const saved = url.searchParams.get('salvata');
    return organizerPage(env, url.searchParams.get('export') || url.searchParams.get('stato'),
      ['1', 'nuova'].includes(saved) ? saved : '');
  }
  if (method === 'GET' || method === 'POST') {
    if (path === '/organizzazione/regali') return giftRegisterPage(request, env.DB, null);
    const giftId = /^\/organizzazione\/regali\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/.exec(path)?.[1];
    if (giftId) return giftRegisterPage(request, env.DB, giftId);
  }
  if (path === '/organizzazione/tavoli/tableau-dati' && method === 'GET') {
    const { tables, unassigned } = await tableauRoster(env.DB);
    return json({ tables, unassigned });
  }
  if (path === '/organizzazione/tavoli/tableau' && method === 'GET') {
    return tableauPage(env.DB, { saved: url.searchParams.get('nome-bambino') === 'salvato' });
  }
  if (path === '/organizzazione/tavoli/tableau/nomi-bambini' && method === 'POST') {
    return updateTableauChildName(request, env.DB);
  }
  if (path === '/organizzazione/tavoli/stampa' && method === 'GET') return printSeatingPlan(env.DB);
  if (path === '/organizzazione/tavoli/posti' && method === 'POST') return moveSeat(request, env.DB);
  if (method === 'POST' && ['/organizzazione/tavoli/crea', '/organizzazione/tavoli/rimuovi'].includes(path)) {
    return changeTableList(request, env.DB, path.endsWith('/crea'));
  }
  if (path === '/organizzazione/tavoli/rimanenti' && method === 'POST') return assignRemainingTables(request, env.DB);
  if (path === '/organizzazione/tavoli') {
    if (method === 'GET') return tablesPage(env.DB, {
      saved: Number(url.searchParams.get('salvato')), bulk: {
        table: url.searchParams.get('tavolo'), seats: Number(url.searchParams.get('assegnati') ?? -1)
      }
    });
    if (method === 'POST') return saveTable(request, env.DB);
  }
  if (path === '/organizzazione/risposte/nuova' && (method === 'GET' || method === 'POST')) {
    return addReply(request, env.DB);
  }
  const replyId = Number(/^\/organizzazione\/risposte\/(\d+)$/.exec(path)?.[1]);
  if (Number.isSafeInteger(replyId) && (method === 'GET' || method === 'POST')) return editReply(request, env.DB, replyId);
  if (method === 'GET' && path.startsWith('/organizzazione/video/')) return serveDownload(env.BUCKET, path.slice('/organizzazione/'.length));

  return reject('Pagina non trovata.', 404);
}

export default {
  async fetch(request, env) {
    try {
      return await route(request, env);
    } catch (error) {
      console.error('Errore nel servizio invito', error?.name, error?.message);
      return reject('Il servizio è momentaneamente indisponibile. Riprova tra poco.', 503);
    }
  }
};
