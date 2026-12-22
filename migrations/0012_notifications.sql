-- تنبيهات: إعجاب، رد، منشن، اقتباس، إعادة نشر، رسالة خاصة
CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,          -- اللي بيوصله التنبيه
  actor_id TEXT NOT NULL,         -- اللي عمل الحاجة
  kind TEXT NOT NULL,             -- like | reply | mention | quote | repost | dm
  post_id TEXT NOT NULL DEFAULT '',
  reply_id TEXT NOT NULL DEFAULT '',
  thread_id TEXT NOT NULL DEFAULT '',
  preview TEXT NOT NULL DEFAULT '',
  read_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_once
  ON notifications (user_id, actor_id, kind, post_id, reply_id);
