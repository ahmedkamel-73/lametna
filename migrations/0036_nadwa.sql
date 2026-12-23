-- ندوة الخميس: إعدادات أسبوعية، تسجيل القراءة، و أرشيف الندوات
CREATE TABLE IF NOT EXISTS nadwa_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  enabled INTEGER NOT NULL DEFAULT 1,
  weekday INTEGER NOT NULL DEFAULT 4,          -- 0 = الأحد … 4 = الخميس
  start_minute INTEGER NOT NULL DEFAULT 1140,  -- 19:00 بتوقيت القاهرة
  duration_minutes INTEGER NOT NULL DEFAULT 90,
  title TEXT NOT NULL DEFAULT 'ندوة الخميس',
  description TEXT NOT NULL DEFAULT 'ندوة أدبية و فنية كل خميس',
  topic TEXT NOT NULL DEFAULT '',
  guest TEXT NOT NULL DEFAULT '',
  start_date TEXT NOT NULL DEFAULT '',          -- أول ندوة (YYYY-MM-DD بتوقيت القاهرة)، فاضي = من أول خميس
  updated_at INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO nadwa_settings (id) VALUES (1);

-- تسجيل القراءة: أي حاضر يسجّل اسمه لقراءة قصيدة في ندوة معيّنة
CREATE TABLE IF NOT EXISTS nadwa_readers (
  id TEXT PRIMARY KEY,
  episode_date TEXT NOT NULL,   -- YYYY-MM-DD بتوقيت القاهرة
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT 0,
  UNIQUE (episode_date, user_id)
);
CREATE INDEX IF NOT EXISTS nadwa_readers_date ON nadwa_readers (episode_date, position);

-- أرشيف الندوات السابقة
CREATE TABLE IF NOT EXISTS nadwa_episodes (
  id TEXT PRIMARY KEY,
  episode_date TEXT NOT NULL UNIQUE,
  topic TEXT NOT NULL DEFAULT '',
  guest TEXT NOT NULL DEFAULT '',
  recording_url TEXT,
  post_id TEXT,
  created_at INTEGER NOT NULL DEFAULT 0
);

-- تذكيرات الندوة (قبلها بيوم و قبلها ساعة) — نمنع التكرار بمفتاح مركّب
CREATE TABLE IF NOT EXISTS nadwa_reminders (
  episode_date TEXT NOT NULL,
  kind TEXT NOT NULL,
  sent_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (episode_date, kind)
);
