-- شارة الحساب: verified | official | admin | founder (أو NULL)
ALTER TABLE users ADD COLUMN badge TEXT;
CREATE INDEX IF NOT EXISTS idx_users_badge ON users(badge);
