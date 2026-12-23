CREATE TABLE IF NOT EXISTS dm_audio (
  message_id  TEXT PRIMARY KEY,
  object_key  TEXT NOT NULL,
  mime        TEXT NOT NULL,
  bytes       INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  peaks       TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
