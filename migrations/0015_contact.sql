-- رسائل صفحة «اتصل بنا»: النص فقط، بلا أي بيانات عن المرسل
CREATE TABLE IF NOT EXISTS contact_messages (
  id          TEXT PRIMARY KEY,
  body        TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  read_at     INTEGER
);
CREATE INDEX IF NOT EXISTS idx_contact_created ON contact_messages(created_at DESC);
