-- إحصائيات المنشور (بتتحسب لصاحب المنشور بس) + جداول الصور و التوثيق
-- كل حدث بيتسجل مرة واحدة لكل مستخدم لكل منشور (المفتاح الأساسي بيمنع التكرار)

CREATE TABLE IF NOT EXISTS post_events (
  post_id    TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  kind       TEXT NOT NULL,     -- impression: ظهر في تايملاين حد | open: حد فتح المنشور
  created_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, user_id, kind)
);

CREATE INDEX IF NOT EXISTS idx_post_events_kind ON post_events (post_id, kind);

-- صورة مع منشور (زي صورة الستوري: base64 في TEXT، و بتتقدم من راوت بنسخة)
CREATE TABLE IF NOT EXISTS post_images (
  post_id    TEXT PRIMARY KEY,
  mime       TEXT NOT NULL,
  data_b64   TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- التوثيق كاشتراك: طلب → موافقة أدمن → مدة → تجديد → انتهاء تلقائي
CREATE TABLE IF NOT EXISTS verifications (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL,
  status       TEXT NOT NULL,          -- requested | active | rejected | canceled
  months       INTEGER NOT NULL DEFAULT 1,
  price_egp    INTEGER,
  requested_at INTEGER NOT NULL,
  decided_at   INTEGER,
  decided_by   TEXT,
  period_start INTEGER,
  period_end   INTEGER,
  note         TEXT
);

CREATE INDEX IF NOT EXISTS idx_verifications_user ON verifications (user_id, status);
CREATE INDEX IF NOT EXISTS idx_verifications_period ON verifications (status, period_end);
