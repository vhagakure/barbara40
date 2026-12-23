CREATE TABLE gift_register (
  id TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('monetary', 'material')),
  amount_cents INTEGER CHECK (
    amount_cents IS NULL OR (typeof(amount_cents) = 'integer' AND amount_cents BETWEEN 1 AND 99999999999)
  ),
  description TEXT CHECK (description IS NULL OR length(trim(description)) BETWEEN 1 AND 500),
  guest_ids TEXT NOT NULL CHECK (json_valid(guest_ids) AND json_type(guest_ids) = 'array' AND json_array_length(guest_ids) > 0),
  revision INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (
    (kind = 'monetary' AND amount_cents IS NOT NULL AND description IS NULL) OR
    (kind = 'material' AND amount_cents IS NULL AND description IS NOT NULL)
  )
);
