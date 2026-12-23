-- سجل تغييرات شارات التوثيق
CREATE TABLE IF NOT EXISTS badge_audit (
  id          TEXT PRIMARY KEY,
  actor_id    TEXT NOT NULL,
  target_id   TEXT NOT NULL,
  old_badge   TEXT,
  new_badge   TEXT,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_badge_audit_created ON badge_audit(created_at DESC);
