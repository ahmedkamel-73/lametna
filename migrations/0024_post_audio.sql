-- صوت مع منشور أو مع رد: الملف على R2، و المدة و الحجم و الموجة في قاعدة البيانات
CREATE TABLE IF NOT EXISTS post_audio (
  post_id     TEXT PRIMARY KEY,
  object_key  TEXT NOT NULL,
  mime        TEXT NOT NULL,
  bytes       INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  peaks       TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS reply_audio (
  reply_id    TEXT PRIMARY KEY,
  object_key  TEXT NOT NULL,
  mime        TEXT NOT NULL,
  bytes       INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL DEFAULT 0,
  peaks       TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
