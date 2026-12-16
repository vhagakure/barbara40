CREATE TABLE banquet_tables (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
);
INSERT INTO banquet_tables (id, name) VALUES ('A', 'Tavolo A'), ('B', 'Tavolo B'), ('C', 'Tavolo C');

ALTER TABLE rsvps ADD COLUMN seating_table_id TEXT NOT NULL DEFAULT '';
ALTER TABLE rsvps ADD COLUMN seating_revision INTEGER NOT NULL DEFAULT 0;
UPDATE rsvps SET seating_table_id = table_code WHERE table_code <> '';
