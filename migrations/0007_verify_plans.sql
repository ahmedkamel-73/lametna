-- مدد التوثيق و أسعارها: بيانات يقدر الأدمن يعدّلها، مش ثوابت في الكود
CREATE TABLE IF NOT EXISTS verify_plans (
  months     INTEGER PRIMARY KEY,
  label      TEXT NOT NULL,
  price_egp  INTEGER,                 -- فاضي = السعر لسه ما اتحددش
  active     INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO verify_plans (months, label, price_egp, active, sort_order, updated_at) VALUES
  (1,  'شهر',       NULL, 1, 1, 0),
  (3,  '٣ شهور',    NULL, 1, 2, 0),
  (6,  '٦ شهور',    NULL, 1, 3, 0),
  (12, 'سنة',       NULL, 1, 4, 0);
