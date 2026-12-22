-- فيديو مع المنشور: الملف في R2، و في D1 المفتاح و البيانات الوصفية بس
CREATE TABLE IF NOT EXISTS post_videos (
  post_id     TEXT PRIMARY KEY,
  object_key  TEXT NOT NULL,
  mime        TEXT NOT NULL,
  bytes       INTEGER NOT NULL,
  duration_ms INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);
