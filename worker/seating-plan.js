async function activeTables(db) {
  const { results } = await db.prepare('SELECT id, name FROM banquet_tables WHERE active = 1 ORDER BY rowid').all();
  return results;
}

function membersByGroup(guests) {
  const members = new Map();
  for (const guest of guests) {
    const add = (member, name) => members.set(guest.id + ':' + member, { name, guest });
    add('guest', guest.name);
    for (let index = 1; index <= guest.companions; index++) {
      add('companion:' + index, guest.companions === 1 && guest.companionNames
        ? guest.companionNames : 'Accompagnatore ' + index + ' · ' + guest.name);
    }
    for (let index = 1; index <= guest.children; index++) add('child:' + index, 'Bambino ' + index + ' · ' + guest.name);
  }
  return members;
}

// Preserve occupied seat numbers and leave room for the next arrival.
export function sizeTable(seats) {
  const occupied = seats.filter(Boolean).length;
  const last = seats.findLastIndex(Boolean) + 1;
  const length = Math.max(2, Math.ceil(Math.max(last, occupied + 1) / 2) * 2);
  return Array.from({ length }, (_, index) => seats[index] ?? null);
}

function reconcileSeats(previous, tables, guests, members) {
  const groups = Object.fromEntries(guests.map(guest => [guest.id, guest.seatingRevision]));
  const placed = new Set();
  const seats = Object.fromEntries(tables.map(({ id }) => [id, (previous.seats?.[id] ?? previous[id] ?? []).map(member => {
    const person = members.get(member);
    if (!person || placed.has(member)) return null;
    const { guest } = person;
    const version = previous.groups?.[guest.id] ?? 0;
    if (version !== guest.seatingRevision && guest.tableCode !== id) return null;
    placed.add(member);
    return member;
  })]));
  const waiting = Object.fromEntries(tables.map(({ id }) => [id, []]));
  for (const [member, { guest }] of members) {
    if (!placed.has(member) && Object.hasOwn(waiting, guest.tableCode)) waiting[guest.tableCode].push(member);
  }
  for (const { id } of tables) {
    const current = seats[id];
    const newMembers = waiting[id];
    const occupied = current.filter(Boolean).length;
    const length = Math.max(current.length, Math.ceil((occupied + newMembers.length + 1) / 2) * 2);
    const vacant = Array.from({ length }, (_, index) => index).filter(index => !current[index]);
    for (const member of newMembers) {
      const index = Math.floor(Math.random() * vacant.length);
      current[vacant[index]] = member;
      vacant[index] = vacant.at(-1);
      vacant.pop();
    }
    seats[id] = sizeTable(current);
  }
  return { groups, seats };
}

export async function saveSeating(db, plan, revision, destination = null) {
  return db.prepare(`UPDATE seating_plan SET plan = ?, revision = revision + 1 WHERE id = 1 AND revision = ?
    AND (? IS NULL OR EXISTS (SELECT 1 FROM banquet_tables WHERE id = ? AND active = 1)) RETURNING revision`)
    .bind(JSON.stringify(plan), revision, destination, destination).first();
}

export async function loadSeating(db, readGuests) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const saved = await db.prepare('SELECT plan, revision FROM seating_plan WHERE id = 1').first();
    const [tables, guests] = await Promise.all([activeTables(db), readGuests(db)]);
    const members = membersByGroup(guests);
    const plan = reconcileSeats(JSON.parse(saved.plan), tables, guests, members);
    if (JSON.stringify(plan) === saved.plan) return { plan, revision: saved.revision, tables, guests, members };
    const updated = await saveSeating(db, plan, saved.revision);
    if (updated) return { plan, revision: updated.revision, tables, guests, members };
  }
  throw new Error('La disposizione dei posti è in aggiornamento.');
}
