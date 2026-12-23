-- تسجيل الغرف الصوتية: صف لكل تسجيل + صف لكل جزء مرفوع على R2
CREATE TABLE IF NOT EXISTS room_recordings (
  id           TEXT PRIMARY KEY,
  room_code    TEXT NOT NULL,
  room_title   TEXT,
  host_id      TEXT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'live',
  mime         TEXT,
  started_at   INTEGER NOT NULL,
  ended_at     INTEGER,
  duration_ms  INTEGER NOT NULL DEFAULT 0,
  parts        INTEGER NOT NULL DEFAULT 0,
  size_bytes   INTEGER NOT NULL DEFAULT 0,
  last_part_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_room_rec_host ON room_recordings(host_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_room_rec_room ON room_recordings(room_code, started_at DESC);

CREATE TABLE IF NOT EXISTS room_recording_parts (
  recording_id TEXT NOT NULL,
  seq          INTEGER NOT NULL,
  size         INTEGER NOT NULL,
  created_at   INTEGER NOT NULL,
  PRIMARY KEY (recording_id, seq)
);
