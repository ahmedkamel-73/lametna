-- قسم «تريند»: مفتاح تشغيل + تتبع نقرات الأخبار لحساب الأكثر قراءة
ALTER TABLE news_settings ADD COLUMN trend_enabled INTEGER NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS news_clicks (
  id         TEXT PRIMARY KEY,
  link       TEXT NOT NULL,
  title      TEXT NOT NULL,
  source     TEXT,
  user_id    TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_news_clicks_created ON news_clicks(created_at DESC);
