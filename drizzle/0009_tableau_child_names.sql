CREATE TABLE tableau_child_names (
  guest_id TEXT NOT NULL REFERENCES rsvps(guest_id) ON DELETE CASCADE,
  child_index INTEGER NOT NULL CHECK (child_index > 0),
  name TEXT NOT NULL,
  PRIMARY KEY (guest_id, child_index)
);
