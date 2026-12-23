-- صورة غلاف للبروفايل (زي تويتر): صورة واحدة لكل مستخدم
CREATE TABLE IF NOT EXISTS covers (
  user_id    TEXT PRIMARY KEY,
  mime       TEXT NOT NULL,
  data_b64   TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
