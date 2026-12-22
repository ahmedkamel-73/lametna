-- لمتنا 0002: صورة البروفايل (base64 بدل BLOB)، الثريد و الاقتباس و إعادة النشر،
-- لوحات الإدارة و المستخدم، البلوك، الحفظ، البلاغات.

-- 1) الصور: التخزين السابق كان بيحفظ بايتات كـBLOB فطلعت نص "255,216,..." (الصورة بتتلف).
--    الحل: base64 في عمود TEXT، و التحويل بيحصل في الكود.
DROP TABLE IF EXISTS avatars;
CREATE TABLE IF NOT EXISTS avatars (
  user_id     TEXT PRIMARY KEY,
  mime        TEXT NOT NULL,
  data_b64    TEXT NOT NULL,
  updated_at  INTEGER NOT NULL
);

-- 2) المنشورات: تسلسل (ثريد)، اقتباس، إعادة نشر، تثبيت، إخفاء
ALTER TABLE posts ADD COLUMN parent_id TEXT;
ALTER TABLE posts ADD COLUMN quoted_id TEXT;
ALTER TABLE posts ADD COLUMN repost_of TEXT;
ALTER TABLE posts ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0;
ALTER TABLE posts ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_posts_parent ON posts(parent_id);
CREATE INDEX IF NOT EXISTS idx_posts_repost ON posts(repost_of);
CREATE INDEX IF NOT EXISTS idx_posts_quoted ON posts(quoted_id);

-- 3) المستخدمين: دور و حالة و توثيق و حذف
ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user';
ALTER TABLE users ADD COLUMN status TEXT NOT NULL DEFAULT 'active';
ALTER TABLE users ADD COLUMN verified INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN deleted_at INTEGER;
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

-- 4) المحفوظات
CREATE TABLE IF NOT EXISTS saved (
  user_id     TEXT NOT NULL,
  post_id     TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (user_id, post_id)
);

-- 5) الحجب
CREATE TABLE IF NOT EXISTS blocks (
  blocker_id  TEXT NOT NULL,
  blocked_id  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id)
);
CREATE INDEX IF NOT EXISTS idx_blocks_blocked ON blocks(blocked_id);

-- 6) البلاغات
CREATE TABLE IF NOT EXISTS reports (
  id              TEXT PRIMARY KEY,
  post_id         TEXT,
  target_user_id  TEXT,
  reporter_id     TEXT NOT NULL,
  reason          TEXT NOT NULL,
  note            TEXT,
  status          TEXT NOT NULL DEFAULT 'open',
  created_at      INTEGER NOT NULL,
  resolved_at     INTEGER,
  resolved_by     TEXT
);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status, created_at DESC);
