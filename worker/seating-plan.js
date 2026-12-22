export const headSeatKeys = ['head-start', 'head-end'];

export function tableOccupants(plan, table) {
  return [...plan.seats[table], ...plan.heads[table]].filter(Boolean);
}

export function imperialSeatLayout(plan, table) {
  const top = [];
  const bottom = [];
  const start = [];
  const end = [];
  (plan.seats?.[table] ?? []).forEach((member, position) => {
    if (member) (position % 2 === 0 ? top : bottom).push({ position, member });
  });
  const heads = plan.heads?.[table] ?? [];
  if (heads[0]) start.push({ position: headSeatKeys[0], member: heads[0] });
  if (heads[1]) end.push({ position: headSeatKeys[1], member: heads[1] });
  if (top.length + bottom.length + start.length + end.length !== 10) return null;

  // Fill the ends with the nearest lateral occupants, protecting three positions per long side.
  function takeEdge(atEnd) {
    const candidates = [top, bottom].filter(side => side.length > 3);
    const edge = side => (atEnd ? side.at(-1) : side[0]).position;
    candidates.sort((a, b) => atEnd ? edge(b) - edge(a) : edge(a) - edge(b));
    const side = candidates[0];
    return atEnd ? side.pop() : side.shift();
  }
  while (start.length < 2 || end.length < 2) {
    if (start.length < 2) start.push(takeEdge(false));
    if (end.length < 2) end.push(takeEdge(true));
  }

  // If the original sides were uneven, move only the surplus needed to fill the shorter side.
  const [shorter, longer] = top.length < 3 ? [top, bottom] : [bottom, top];
  while (shorter.length < 3) shorter.push(longer.splice(Math.floor(longer.length / 2), 1)[0]);
  for (const side of [top, bottom]) side.sort((a, b) => a.position - b.position);

  // Seat people from the upper/lower long side towards that same edge of the short side.
  const endOrder = ({ position }) => typeof position === 'string' ? 1 : (position % 2) * 2;
  for (const side of [start, end]) side.sort((a, b) => endOrder(a) - endOrder(b));
  return { top, bottom, start, end };
}

async function activeTables(db) {
  const { results } = await db.prepare('SELECT id, name FROM banquet_tables WHERE active = 1 ORDER BY rowid').all();
  return results;
}

export function recordedCompanionNames(count, value) {
  const recorded = (value ?? '').trim();
  const names = count === 1 ? [recorded] : recorded.split(/[,;\n]+/).map(name => name.trim()).filter(Boolean);
  return names.length === count && names.every(Boolean) ? names : [];
}

function membersByGroup(guests) {
  const members = new Map();
  for (const guest of guests) {
    const add = (member, name) => members.set(guest.id + ':' + member, { name, guest });
    add('guest', guest.name);
    const companions = recordedCompanionNames(guest.companions, guest.companionNames);
    for (let index = 1; index <= guest.companions; index++) {
      add('companion:' + index, companions[index - 1] ?? ('Accompagnatore ' + index + ' · ' + guest.name));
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
  function preserve(member, table) {
    const person = members.get(member);
    if (!person || placed.has(member)) return null;
    const { guest } = person;
    const version = previous.groups?.[guest.id] ?? 0;
    if (version !== guest.seatingRevision && guest.tableCode !== table) return null;
    placed.add(member);
    return member;
  }
  const heads = Object.fromEntries(tables.map(({ id }) => [id, headSeatKeys.map((_, index) =>
    preserve(previous.heads?.[id]?.[index], id))]));
  const seats = Object.fromEntries(tables.map(({ id }) => [id,
    (previous.seats?.[id] ?? previous[id] ?? []).map(member => preserve(member, id))]));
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
  return { groups, seats, heads };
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
