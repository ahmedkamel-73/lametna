-- المنشور المجدول يقبل سلسلة أو اقتباسًا أو صورة أو فيديو أو تسجيلًا صوتيًا.
ALTER TABLE scheduled_posts ADD COLUMN parent_id TEXT;
ALTER TABLE scheduled_posts ADD COLUMN series_title TEXT;
ALTER TABLE scheduled_posts ADD COLUMN chapter_title TEXT;
ALTER TABLE scheduled_posts ADD COLUMN quoted_id TEXT;
ALTER TABLE scheduled_posts ADD COLUMN image_mime TEXT;
ALTER TABLE scheduled_posts ADD COLUMN image_b64 TEXT;
ALTER TABLE scheduled_posts ADD COLUMN video_key TEXT;
ALTER TABLE scheduled_posts ADD COLUMN video_mime TEXT;
ALTER TABLE scheduled_posts ADD COLUMN video_bytes INTEGER;
ALTER TABLE scheduled_posts ADD COLUMN video_ms INTEGER;
ALTER TABLE scheduled_posts ADD COLUMN audio_key TEXT;
ALTER TABLE scheduled_posts ADD COLUMN audio_mime TEXT;
ALTER TABLE scheduled_posts ADD COLUMN audio_bytes INTEGER;
ALTER TABLE scheduled_posts ADD COLUMN audio_ms INTEGER;
ALTER TABLE scheduled_posts ADD COLUMN audio_peaks TEXT;
