-- 0004: اسم مستخدم حقيقي (@username) منفصل عن الاسم الظاهر
-- الاسم الظاهر حر، اسم المستخدم فريد و هو مفتاح البحث و الدخول.

ALTER TABLE users ADD COLUMN username TEXT;

-- تعبئة الحسابات الموجودة من الـhandle، و لو فيه تكرار بناخد جزء من الـid
UPDATE users
SET username = lower(replace(replace(handle, ' ', '_'), '@', ''))
WHERE username IS NULL;

UPDATE users
SET username = username || '_' || substr(id, 1, 4)
WHERE id IN (
  SELECT id FROM (
    SELECT id, row_number() OVER (PARTITION BY username ORDER BY created_at) AS rn
    FROM users WHERE username IS NOT NULL
  ) WHERE rn > 1
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users(username);
