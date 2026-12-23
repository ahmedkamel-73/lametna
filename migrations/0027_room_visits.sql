CREATE TABLE IF NOT EXISTS room_visits (
  code         TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  joined_at    INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  PRIMARY KEY (code, user_id)
);
CREATE INDEX IF NOT EXISTS idx_room_visits_user ON room_visits(user_id, last_seen_at DESC);
