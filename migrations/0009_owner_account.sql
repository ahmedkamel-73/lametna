-- حساب صاحب الموقع: مش حساب مستخدم.
-- موثّق دايماً، بره كل الأرقام و القوايم، و ماحدش يقدر يوقفه أو يحجبه أو يحذفه.
ALTER TABLE users ADD COLUMN is_owner INTEGER NOT NULL DEFAULT 0;
UPDATE users SET is_owner = 1, hidden_from_stats = 1, role = 'admin', status = 'active'
  WHERE username = 'احمد_كامل';
-- صاحب الموقع مايحتاجش طلب توثيق
DELETE FROM verifications WHERE user_id IN (SELECT id FROM users WHERE is_owner = 1);
