-- أسماء المستخدمين المحذوفة تُحرَّر: نحفظ الاسم القديم في released_username و نفضّي username.
ALTER TABLE users ADD COLUMN released_username TEXT;
UPDATE users SET released_username = username, username = 'deleted-' || id
 WHERE deleted_at IS NOT NULL AND username NOT LIKE 'deleted-%';
