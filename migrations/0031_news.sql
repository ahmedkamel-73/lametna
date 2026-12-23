-- كاش الأخبار و إعدادات القسم
CREATE TABLE IF NOT EXISTS news_cache (
  id         TEXT PRIMARY KEY,
  payload    TEXT NOT NULL,
  fetched_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS news_settings (
  id               INTEGER PRIMARY KEY CHECK (id = 1),
  enabled          INTEGER NOT NULL DEFAULT 1,
  politics_enabled INTEGER NOT NULL DEFAULT 1
);
INSERT OR IGNORE INTO news_settings (id, enabled, politics_enabled) VALUES (1, 1, 1);
