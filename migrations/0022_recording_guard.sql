-- حماية التسجيل: نبضة حياة أثناء التسجيل + سجل تشخيص لما يحدث على جهاز المستخدم
ALTER TABLE room_recordings ADD COLUMN heartbeat_at INTEGER;

CREATE TABLE IF NOT EXISTS recording_diag (
  id           TEXT PRIMARY KEY,
  room_code    TEXT NOT NULL DEFAULT '',
  recording_id TEXT NOT NULL DEFAULT '',
  user_id      TEXT NOT NULL DEFAULT '',
  event        TEXT NOT NULL,
  detail       TEXT NOT NULL DEFAULT '',
  ua           TEXT NOT NULL DEFAULT '',
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rec_diag_time ON recording_diag(created_at);
