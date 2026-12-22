-- وسوم: فهرس للوسوم بدل مسح كل المنشورات
CREATE TABLE IF NOT EXISTS post_tags (
  post_id    TEXT NOT NULL,
  tag        TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, tag)
);
CREATE INDEX IF NOT EXISTS idx_post_tags_tag ON post_tags (tag, created_at DESC);
