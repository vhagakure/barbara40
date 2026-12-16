export const seatingTables = ['A', 'B', 'C'];
const minimumSeats = 28;

function tableMembers(guests, table) {
  const members = new Map();
  for (const guest of guests) {
    if (guest.tableCode !== table) continue;
    members.set(guest.id + ':guest', guest.name);
    for (let index = 1; index <= guest.companions; index++) {
      const label = guest.companions === 1 && guest.companionNames
        ? guest.companionNames : 'Accompagnatore ' + index + ' · ' + guest.name;
      members.set(guest.id + ':companion:' + index, label);
    }
    for (let index = 1; index <= guest.children; index++) {
      members.set(guest.id + ':child:' + index, 'Bambino ' + index + ' · ' + guest.name);
    }
  }
  return members;
}

function reconcileSeats(previous, members) {
  const capacity = Math.max(minimumSeats, previous.length, Math.ceil(members.size / 2) * 2);
  const remaining = new Set(members.keys());
  const seats = Array.from({ length: capacity }, (_, index) =>
    remaining.delete(previous[index]) ? previous[index] : null);
  const vacant = seats.flatMap((member, index) => member ? [] : [index]);
  for (const member of remaining) {
    const index = Math.floor(Math.random() * vacant.length);
    seats[vacant[index]] = member;
    vacant[index] = vacant.at(-1);
    vacant.pop();
  }
  return seats;
}

export async function saveSeating(db, plan, revision) {
  return db.prepare('UPDATE seating_plan SET plan = ?, revision = revision + 1 WHERE id = 1 AND revision = ? RETURNING revision')
    .bind(JSON.stringify(plan), revision).first();
}

export async function loadSeating(db, readGuests) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const saved = await db.prepare('SELECT plan, revision FROM seating_plan WHERE id = 1').first();
    const guests = await readGuests(db);
    const tables = Object.fromEntries(seatingTables.map(table => [table, tableMembers(guests, table)]));
    const previous = JSON.parse(saved.plan);
    const plan = Object.fromEntries(seatingTables.map(table => [table, reconcileSeats(previous[table] ?? [], tables[table])]));
    if (JSON.stringify(plan) === saved.plan) return { plan, revision: saved.revision, tables, guests };
    const updated = await saveSeating(db, plan, saved.revision);
    if (updated) return { plan, revision: updated.revision, tables, guests };
  }
  throw new Error('La disposizione dei posti è in aggiornamento.');
}
