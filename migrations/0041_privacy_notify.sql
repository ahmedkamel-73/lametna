-- الخصوصية: حساب خاص و سياسة الرسائل
ALTER TABLE users ADD COLUMN private_account INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN dm_policy TEXT NOT NULL DEFAULT 'everyone';
-- تفضيلات الإشعارات: JSON فيه أنواع مسموحة
ALTER TABLE users ADD COLUMN notify_prefs TEXT;
-- كتم شخص: ما يجيبش إشعارات منه
CREATE TABLE IF NOT EXISTS mutes (
  user_id TEXT NOT NULL,
  muted_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, muted_id)
);
