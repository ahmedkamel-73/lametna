-- فتح/قفل غرفة الندوة يدويًا من لوحة الإدارة
ALTER TABLE nadwa_settings ADD COLUMN override TEXT NOT NULL DEFAULT '';
