ALTER TABLE rsvps ADD COLUMN table_code TEXT NOT NULL DEFAULT '' CHECK (table_code IN ('', 'A', 'B', 'C'));
CREATE TABLE seating_plan (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  plan TEXT NOT NULL DEFAULT '{}',
  revision INTEGER NOT NULL DEFAULT 0
);
INSERT INTO seating_plan (id) VALUES (1);
