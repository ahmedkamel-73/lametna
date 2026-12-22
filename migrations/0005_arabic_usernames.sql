-- 0005: توحيد كتابة اسم المستخدم العربي
-- أ إ آ ٱ → ا ، ة → ه ، ى → ي ، و حذف التشكيل و التطويل (ـ).
-- الاسم المتخزن هو الشكل الموحّد، فمستحيل يكون فيه حسابين شكلهم واحد.

DROP INDEX IF EXISTS idx_users_username;

UPDATE users SET username = replace(replace(replace(replace(username,
  'أ', 'ا'), 'إ', 'ا'), 'آ', 'ا'), 'ٱ', 'ا');

UPDATE users SET username = replace(replace(username, 'ة', 'ه'), 'ى', 'ي');

UPDATE users SET username = replace(replace(replace(replace(replace(replace(replace(replace(
  username, 'َ', ''), 'ُ', ''), 'ِ', ''), 'ّ', ''), 'ْ', ''), 'ً', ''), 'ٌ', ''), 'ٍ', '');

UPDATE users SET username = replace(username, 'ـ', '') WHERE username IS NOT NULL;

UPDATE users
SET username = username || '_' || substr(id, 1, 4)
WHERE id IN (
  SELECT id FROM (
    SELECT id, row_number() OVER (PARTITION BY username ORDER BY created_at) AS rn
    FROM users WHERE username IS NOT NULL
  ) WHERE rn > 1
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username);
