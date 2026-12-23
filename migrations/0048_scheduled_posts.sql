-- المنشورات المجدولة: تُحفظ في جدول منفصل حتى لا تظهر لأي زائر قبل وقتها.
-- publish_at بالمللي ثانية بتوقيت UTC.
CREATE TABLE IF NOT EXISTS scheduled_posts (
  id            TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text          TEXT NOT NULL,
  publish_at    INTEGER NOT NULL,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  status        TEXT NOT NULL DEFAULT 'pending',  -- pending | publishing | published | cancelled | failed
  post_id       TEXT,
  attempts      INTEGER NOT NULL DEFAULT 0,
  error         TEXT,
  cancelled_at  INTEGER
);
CREATE INDEX IF NOT EXISTS idx_scheduled_due ON scheduled_posts(status, publish_at);
CREATE INDEX IF NOT EXISTS idx_scheduled_user ON scheduled_posts(user_id, status, publish_at);
