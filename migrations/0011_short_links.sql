-- روابط قصيرة للمنشورات: /p/<code> بدل /t/<uuid>
ALTER TABLE posts ADD COLUMN short_code TEXT;
UPDATE posts SET short_code = lower(substr(hex(randomblob(5)), 1, 8)) WHERE short_code IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_posts_short ON posts (short_code);
