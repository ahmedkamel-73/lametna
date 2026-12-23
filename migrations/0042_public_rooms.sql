-- دليل اختياري للغرف العامة
ALTER TABLE rooms ADD COLUMN is_public INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_rooms_public ON rooms(is_public, last_active_at DESC);
