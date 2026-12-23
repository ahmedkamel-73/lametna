-- نظام الهاشتاجات: تعليقات، إخفاء إداري، و فهرس للوسوم المخفية
CREATE TABLE IF NOT EXISTS reply_tags (
  reply_id   TEXT NOT NULL,
  tag        TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (reply_id, tag)
);
CREATE INDEX IF NOT EXISTS idx_reply_tags_tag ON reply_tags (tag, created_at DESC);

CREATE TABLE IF NOT EXISTS hidden_tags (
  tag        TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);
