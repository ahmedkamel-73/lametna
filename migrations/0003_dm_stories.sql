-- 0003: الرسائل الخاصة و الستوري
-- كل الجداول مضافة، مفيش أي تعديل على جداول موجودة.

CREATE TABLE IF NOT EXISTS dm_threads (
  id            TEXT PRIMARY KEY,
  user_a        TEXT NOT NULL,          -- الأصغر أبجدياً من الطرفين
  user_b        TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  last_message_at INTEGER NOT NULL,
  a_read_at     INTEGER NOT NULL DEFAULT 0,
  b_read_at     INTEGER NOT NULL DEFAULT 0,
  UNIQUE (user_a, user_b)
);
CREATE INDEX IF NOT EXISTS idx_dm_threads_a ON dm_threads(user_a, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_dm_threads_b ON dm_threads(user_b, last_message_at DESC);

CREATE TABLE IF NOT EXISTS dm_messages (
  id          TEXT PRIMARY KEY,
  thread_id   TEXT NOT NULL,
  from_id     TEXT NOT NULL,
  body        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  deleted_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_dm_messages_thread ON dm_messages(thread_id, created_at);

CREATE TABLE IF NOT EXISTS stories (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  kind        TEXT NOT NULL,            -- text | image
  text        TEXT,
  mime        TEXT,
  media_b64   TEXT,
  bg          TEXT,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  deleted_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_stories_live ON stories(expires_at, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stories_user ON stories(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS story_views (
  story_id    TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  viewed_at   INTEGER NOT NULL,
  PRIMARY KEY (story_id, user_id)
);
