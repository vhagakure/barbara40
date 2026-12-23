const giftIdPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const amountPattern = /^(\d{1,9})(?:[,.](\d{1,2}))?$/;
const revisionPattern = /^(?:0|[1-9]\d*)$/;
const validSelection = `
  SELECT 1 FROM rsvps
  WHERE rsvps.guest_id = selected.value AND rsvps.attendance = 'yes'
`;

function invalid(message, status = 400) {
  return { ok: false, status, message };
}

export async function readGiftRegister(db) {
  const { results: rows } = await db.prepare(`
    SELECT id, kind, amount_cents AS amountCents, description, guest_ids AS guestIds, revision,
      created_at AS createdAt, updated_at AS updatedAt
    FROM gift_register
    ORDER BY created_at DESC, rowid DESC
  `).all();
  const gifts = rows.map(row => ({ ...row, guestIds: JSON.parse(row.guestIds) }));
  const linked = new Set(gifts.flatMap(gift => gift.guestIds));
  const { results } = await db.prepare(`
    SELECT guest_id AS id, guest_name AS name, companion_names AS companions, attendance = 'yes' AS confirmed
    FROM rsvps
    WHERE attendance = 'yes' OR guest_id IN (SELECT value FROM json_each(?))
  `).bind(JSON.stringify([...linked])).all();
  const guests = results.map(row => ({ ...row, confirmed: Boolean(row.confirmed) }));
  for (const guest of guests) linked.delete(guest.id);
  for (const id of linked) guests.push({ id, name: 'Ospite non più disponibile', companions: '', confirmed: false });
  const collator = new Intl.Collator('it', { sensitivity: 'base', numeric: true });
  guests.sort((a, b) => collator.compare(a.name, b.name));
  return { guests, gifts };
}

function giftValues(form) {
  const kind = form?.get('kind');
  if (kind !== 'monetary' && kind !== 'material') return invalid('Seleziona il tipo di regalo.');
  const guestIds = [...new Set(form.getAll('guest'))];
  if (!guestIds.length || guestIds.some(value => typeof value !== 'string' || value.length === 0)) {
    return invalid('Seleziona almeno un ospite.');
  }
  let amountCents = null;
  let description = null;
  if (kind === 'monetary') {
    const input = form.get('amount');
    const amount = typeof input === 'string' ? amountPattern.exec(input.trim()) : null;
    if (amount) amountCents = Number(amount[1]) * 100 + Number((amount[2] ?? '').padEnd(2, '0'));
    if (!amountCents) return invalid('Inserisci un importo positivo, con al massimo due decimali.');
  } else {
    const input = form.get('description');
    description = typeof input === 'string' ? input.trim() : '';
    if (!description || description.includes('\0') || Array.from(description).length > 500) {
      return invalid('Scrivi una descrizione del regalo entro 500 caratteri.');
    }
  }
  return { ok: true, kind, amountCents, description, guestIds: JSON.stringify(guestIds) };
}

export async function saveGift(db, form, id = null) {
  if (id !== null && (typeof id !== 'string' || !giftIdPattern.test(id))) {
    return invalid('Regalo non trovato.', 404);
  }
  const values = giftValues(form);
  if (!values.ok) return values;
  const { kind, amountCents, description, guestIds } = values;
  if (id === null) {
    const submission = form.get('submission');
    if (submission !== null && (typeof submission !== 'string' || !giftIdPattern.test(submission))) {
      return invalid('Riapri il modulo prima di registrare il regalo.');
    }
    const giftId = submission ?? crypto.randomUUID();
    const record = await db.prepare(`
      INSERT INTO gift_register (id, kind, amount_cents, description, guest_ids)
      SELECT ?, ?, ?, ?, ?
      WHERE NOT EXISTS (
        SELECT 1 FROM json_each(?) AS selected
        WHERE NOT EXISTS (${validSelection})
      )
      ON CONFLICT(id) DO NOTHING
      RETURNING id
    `).bind(giftId, kind, amountCents, description, guestIds, guestIds).first();
    if (record) return { ok: true, id: record.id };

    const previous = submission && await db.prepare(`
      SELECT kind, amount_cents AS amountCents, description, guest_ids AS guestIds FROM gift_register WHERE id = ?
    `).bind(giftId).first();
    if (!previous) return invalid('Uno o più ospiti selezionati non sono confermati.');
    const submittedIds = JSON.parse(guestIds);
    const savedIds = new Set(JSON.parse(previous.guestIds));
    if (previous.kind === kind && previous.amountCents === amountCents && previous.description === description &&
        submittedIds.length === savedIds.size && submittedIds.every(guestId => savedIds.has(guestId))) {
      return { ok: true, id: giftId };
    }
    return { ...invalid('Il regalo di questo modulo è già stato registrato. Aprilo dall’elenco per modificarlo.', 409),
      submissionConflict: true };
  }

  const revisionText = form.get('revision');
  const revision = typeof revisionText === 'string' && revisionPattern.test(revisionText) ? Number(revisionText) : NaN;
  if (!Number.isSafeInteger(revision)) return invalid('Riapri il regalo prima di modificare i dati.');

  // The WHERE clause checks both the saved revision and the RSVP state at the time of writing.
  // An existing link can stay selected even if the guest no longer has a confirmed RSVP.
  const record = await db.prepare(`
    UPDATE gift_register AS current
    SET kind = ?, amount_cents = ?, description = ?, guest_ids = ?, revision = revision + 1, updated_at = CURRENT_TIMESTAMP
    WHERE current.id = ? AND current.revision = ?
      AND NOT EXISTS (
        SELECT 1 FROM json_each(?) AS selected
        WHERE NOT EXISTS (${validSelection})
          AND NOT EXISTS (SELECT 1 FROM json_each(current.guest_ids) AS previous WHERE previous.value = selected.value)
      )
    RETURNING id
  `).bind(kind, amountCents, description, guestIds, id, revision, guestIds).first();
  if (record) return { ok: true, id: record.id };

  const current = await db.prepare('SELECT revision FROM gift_register WHERE id = ?').bind(id).first();
  if (!current) return invalid('Regalo non trovato.', 404);
  if (current.revision !== revision) return {
    ...invalid('Il regalo è già stato modificato. Ricarica la pagina e riprova.', 409), stale: true
  };
  return invalid('Puoi aggiungere soltanto ospiti confermati.');
}
