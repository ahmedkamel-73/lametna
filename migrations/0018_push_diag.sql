-- تشخيص إشعارات الويب: ماذا حدث للدفعة على الجهاز نفسه
CREATE TABLE IF NOT EXISTS push_diag (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  event TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  ua TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_push_diag_time ON push_diag(created_at);
