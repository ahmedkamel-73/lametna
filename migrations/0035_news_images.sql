-- كاش صور المقالات (og:image) عشان ما نضربش المصدر كل مرة
CREATE TABLE IF NOT EXISTS news_images (
  url        TEXT PRIMARY KEY,
  image_url  TEXT,
  fetched_at INTEGER NOT NULL
);
