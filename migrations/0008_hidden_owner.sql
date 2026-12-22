-- حساب صاحب الموقع: مايتحسبش في أي رقم أو إحصائية بيشوفها المستخدم.
-- بيفضل ظاهر عادي في تاب الإدارة.
ALTER TABLE users ADD COLUMN hidden_from_stats INTEGER NOT NULL DEFAULT 0;
UPDATE users SET hidden_from_stats = 1 WHERE username = 'احمد_كامل';
