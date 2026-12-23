-- عنوان السلسلة (على أول منشور فيها) و عنوان الفصل (على كل منشور)
ALTER TABLE posts ADD COLUMN series_title TEXT;
ALTER TABLE posts ADD COLUMN chapter_title TEXT;
