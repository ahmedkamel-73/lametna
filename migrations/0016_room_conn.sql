-- إحصاءات اتصال الغرف: مجهولة تمامًا (بلا معرّف مستخدم) لمعرفة نسبة النجاح المباشر مقابل TURN مقابل الفشل.
CREATE TABLE IF NOT EXISTS room_conn_stats (
  id          TEXT PRIMARY KEY,
  outcome     TEXT NOT NULL,
  peers       INTEGER NOT NULL DEFAULT 0,
  platform    TEXT NOT NULL DEFAULT 'other',
  reconnects  INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_room_conn_created ON room_conn_stats(created_at DESC);
