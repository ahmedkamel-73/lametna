CREATE TABLE IF NOT EXISTS dm_media (
  message_id  TEXT PRIMARY KEY,
  kind        TEXT NOT NULL,
  object_key  TEXT NOT NULL,
  mime        TEXT NOT NULL,
  bytes       INTEGER NOT NULL,
  width       INTEGER,
  height      INTEGER,
  duration_ms INTEGER,
  created_at  INTEGER NOT NULL
);
