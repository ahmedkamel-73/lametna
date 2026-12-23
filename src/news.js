/**
 * الأخبار: مصادر RSS رسمية فقط، و كاش في D1 عشان مفيش ضرب على المصادر.
 * كل مصدر معرّف في NEWS_SOURCES، و التصنيفات في NEWS_CATEGORIES.
 */

export const NEWS_CATEGORIES = [
  { id: 'top', label: 'رئيسية' },
  { id: 'egypt', label: 'مصر' },
  { id: 'world', label: 'عربية و عالمية' },
  { id: 'politics', label: 'سياسة', politics: true },
  { id: 'economy', label: 'اقتصاد' },
  { id: 'sports', label: 'رياضة' },
  { id: 'tech', label: 'تقنية' },
  { id: 'arts', label: 'فنون' },
  { id: 'health', label: 'صحة' },
];

// مصدر واحد لكل سطر: الاسم، الرابط الرسمي، و التصنيفات اللي بيغذّيها.
export const NEWS_SOURCES = [
  // عربي
  { id: 'bbc-ar', name: 'BBC عربي', lang: 'ar', url: 'https://feeds.bbci.co.uk/arabic/rss.xml', cats: ['top', 'world', 'politics'] },
  { id: 'aljazeera-ar', name: 'الجزيرة', lang: 'ar', url: 'https://www.aljazeera.net/aljazeerarss/a7c186be-1baa-4bd4-9d80-a84db769f779/73d0e1b4-532f-45ef-b135-bfdff8b8cab9', cats: ['top', 'world', 'politics'] },
  { id: 'dw-ar', name: 'DW عربية', lang: 'ar', url: 'https://rss.dw.com/rdf/rss-ar-all', cats: ['top', 'world', 'economy'] },
  { id: 'cnn-ar', name: 'CNN عربية', lang: 'ar', url: 'https://arabic.cnn.com/api/v1/rss/rss.xml', cats: ['top', 'world'] },
  { id: 'france24-ar', name: 'France 24 عربية', lang: 'ar', url: 'https://www.france24.com/ar/rss', cats: ['world'] },
  { id: 'almasryalyoum', name: 'المصري اليوم', lang: 'ar', url: 'https://www.almasryalyoum.com/rss/rssfeed', cats: ['egypt', 'top'] },
  { id: 'alhurra', name: 'الحرة', lang: 'ar', url: 'https://www.alhurra.com/feed', cats: ['top', 'world', 'politics'] },
  { id: 'aawsat', name: 'الشرق الأوسط', lang: 'ar', url: 'https://aawsat.com/feed', cats: ['top', 'world', 'politics'] },
  { id: 'skynews-ar', name: 'سكاي نيوز عربية', lang: 'ar', url: 'https://www.skynewsarabia.com/rss', cats: ['top', 'world'] },
  { id: 'noonpost', name: 'نون بوست', lang: 'ar', url: 'https://www.noonpost.com/feed', cats: ['world'] },
  { id: 'raseef22', name: 'رصيف 22', lang: 'ar', url: 'https://raseef22.net/feed', cats: ['world', 'arts'] },
  { id: 'almodon', name: 'المدن', lang: 'ar', url: 'https://www.almodon.com/rss', cats: ['world'] },
  { id: 'arabicpost', name: 'عربي بوست', lang: 'ar', url: 'https://arabicpost.net/feed', cats: ['world', 'politics'] },
  { id: 'anadolu-ar', name: 'الأناضول', lang: 'ar', url: 'https://www.aa.com.tr/ar/rss/default?cat=guncel', cats: ['world', 'politics'] },
  { id: 'rt-ar', name: 'RT عربي', lang: 'ar', url: 'https://arabic.rt.com/rss/', cats: ['world'] },
  { id: 'sputnik-ar', name: 'سبوتنيك عربي', lang: 'ar', url: 'https://arabic.sputniknews.com/export/rss2/archive/index.xml', cats: ['world'] },
  { id: 'egyptindependent', name: 'Egypt Independent', lang: 'en', url: 'https://www.egyptindependent.com/feed/', cats: ['egypt'] },
  { id: 'dailynewsegypt', name: 'Daily News Egypt', lang: 'en', url: 'https://www.dailynewsegypt.com/feed/', cats: ['egypt'] },
  { id: 'enterprise-eg', name: 'Enterprise', lang: 'en', url: 'https://enterprise.news/feed', cats: ['economy', 'egypt'] },
  { id: 'alsharq', name: 'الشرق', lang: 'ar', url: 'https://al-sharq.com/rss/latestNews', cats: ['world', 'top'] },
  { id: 'alsharq-world', name: 'الشرق - عربي و دولي', lang: 'ar', url: 'https://al-sharq.com/category/%D8%B9%D8%B1%D8%A8%D9%8A-%D9%88%D8%AF%D9%88%D9%84%D9%8A/feed', cats: ['world'] },
  // مصادر مصرية و عربية معارضة — قسم مصر و السياسة فقط
  { id: 'madamasr', name: 'مدى مصر', lang: 'ar', url: 'https://www.madamasr.com/feed/', cats: ['egypt', 'politics'] },
  { id: 'arabi21', name: 'عربي 21', lang: 'ar', url: 'https://arabi21.com/feed', cats: ['egypt', 'politics'] },
  { id: 'alquds', name: 'القدس العربي', lang: 'ar', url: 'https://www.alquds.co.uk/feed/', cats: ['egypt', 'politics'] },
  { id: 'arab48', name: 'عرب 48', lang: 'ar', url: 'https://www.arab48.com/rss', cats: ['egypt', 'politics'] },
  { id: 'alsharq-politics', name: 'الشرق - سياسة', lang: 'ar', url: 'https://al-sharq.com/rss/latestNews', cats: ['politics'] },
  { id: 'dw-cul-ar', name: 'DW ثقافة', lang: 'ar', url: 'https://rss.dw.com/rdf/rss-ar-cul', cats: ['arts'] },
  { id: 'dw-sci-ar', name: 'DW علوم', lang: 'ar', url: 'https://rss.dw.com/rdf/rss-ar-sci', cats: ['tech', 'health'] },

  // إنجليزي
  { id: 'aljazeera-en', name: 'Al Jazeera English', lang: 'en', url: 'https://www.aljazeera.com/xml/rss/all.xml', cats: ['top', 'world', 'politics'] },
  { id: 'dw-en', name: 'DW English', lang: 'en', url: 'https://rss.dw.com/rdf/rss-en-all', cats: ['world', 'top'] },
  { id: 'cnbc-business', name: 'CNBC Business', lang: 'en', url: 'https://www.cnbc.com/id/100003114/device/rss/rss.html', cats: ['economy'] },
  { id: 'cnbc-world', name: 'CNBC World', lang: 'en', url: 'https://www.cnbc.com/id/100727362/device/rss/rss.html', cats: ['world', 'economy'] },
  { id: 'bbc-business', name: 'BBC Business', lang: 'en', url: 'https://feeds.bbci.co.uk/news/business/rss.xml', cats: ['economy'] },
  { id: 'bbc-sport', name: 'BBC Sport', lang: 'en', url: 'https://feeds.bbci.co.uk/sport/rss.xml', cats: ['sports'] },
  { id: 'bbc-football', name: 'BBC Football', lang: 'en', url: 'https://feeds.bbci.co.uk/sport/football/rss.xml', cats: ['sports'] },
  { id: 'skysports', name: 'Sky Sports', lang: 'en', url: 'https://www.skysports.com/rss/12040', cats: ['sports'] },
  { id: 'bbc-tech', name: 'BBC Technology', lang: 'en', url: 'https://feeds.bbci.co.uk/news/technology/rss.xml', cats: ['tech'] },
  { id: 'techcrunch', name: 'TechCrunch', lang: 'en', url: 'https://techcrunch.com/feed/', cats: ['tech'] },
  { id: 'theverge', name: 'The Verge', lang: 'en', url: 'https://www.theverge.com/rss/index.xml', cats: ['tech'] },
  { id: 'arstechnica', name: 'Ars Technica', lang: 'en', url: 'https://feeds.arstechnica.com/arstechnica/index', cats: ['tech'] },
  { id: 'engadget', name: 'Engadget', lang: 'en', url: 'https://www.engadget.com/rss.xml', cats: ['tech'] },
  { id: 'bbc-arts', name: 'BBC Entertainment', lang: 'en', url: 'https://feeds.bbci.co.uk/news/entertainment_and_arts/rss.xml', cats: ['arts'] },
  { id: 'variety', name: 'Variety', lang: 'en', url: 'https://variety.com/feed/', cats: ['arts'] },
  { id: 'thr', name: 'Hollywood Reporter', lang: 'en', url: 'https://www.hollywoodreporter.com/feed/', cats: ['arts'] },
  { id: 'bbc-health', name: 'BBC Health', lang: 'en', url: 'https://feeds.bbci.co.uk/news/health/rss.xml', cats: ['health'] },
  { id: 'sciencedaily', name: 'ScienceDaily Health', lang: 'en', url: 'https://www.sciencedaily.com/rss/health_medicine.xml', cats: ['health'] },
  { id: 'nyt-world', name: 'New York Times World', lang: 'en', url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml', cats: ['world', 'politics'] },
  { id: 'nyt-home', name: 'New York Times', lang: 'en', url: 'https://rss.nytimes.com/services/xml/rss/nyt/HomePage.xml', cats: ['world', 'top'] },
];

const TTL_MS = 10 * 60 * 1000;       // الكاش 10 دقائق
const PER_SOURCE_MAX = 10;
const MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;   // لا نعرض أقدم من 3 أيام
const PER_SOURCE_IN_FEED = 5;                 // حد أقصى لكل مصدر داخل التصنيف
const FETCH_TIMEOUT_MS = 15000;

function decodeEntities(text) {
  return String(text || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function stripTags(html) {
  // لازم نفك CDATA الأول، و إلا إزالة الوسوم بتمسح النص اللي جواه.
  const text = String(html || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  return decodeEntities(text.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function pick(block, tags) {
  for (const tag of tags) {
    const re = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i');
    const m = re.exec(block);
    if (m && m[1]) return m[1];
  }
  return '';
}

function pickAttr(block, tag, attr) {
  const re = new RegExp(`<${tag}[^>]*${attr}=["']([^"']+)["']`, 'i');
  const m = re.exec(block);
  return m ? decodeEntities(m[1]) : '';
}

function parseDate(raw) {
  const t = Date.parse(String(raw || '').trim());
  return Number.isFinite(t) ? t : Date.now();
}

/** يقرأ RSS أو Atom و يرجّع عناصر موحّدة. */
export function parseFeed(xml, source) {
  const items = [];
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  for (const block of blocks.slice(0, PER_SOURCE_MAX)) {
    const title = stripTags(pick(block, ['title']));
    let link = stripTags(pick(block, ['link']));
    if (!link) link = pickAttr(block, 'link', 'href');
    if (!title || !link) continue;
    const rawDesc = pick(block, ['description', 'summary', 'content']);
    const excerpt = stripTags(rawDesc).slice(0, 180);
    let image = pickAttr(block, 'media:thumbnail', 'url') || pickAttr(block, 'media:content', 'url');
    if (!image) {
      const enc = /<enclosure[^>]*url=["']([^"']+)["'][^>]*>/i.exec(block);
      if (enc && /image|jpe?g|png|webp/i.test(enc[1])) image = decodeEntities(enc[1]);
    }
    if (!image) {
      const img = /<img[^>]*src=["']([^"']+)["']/i.exec(rawDesc || '');
      if (img) image = decodeEntities(img[1]);
    }
    items.push({
      title,
      link,
      source: source.name,
      source_id: source.id,
      lang: source.lang || 'ar',
      published_at: parseDate(pick(block, ['pubDate', 'published', 'updated', 'dc:date'])),
      excerpt,
      image: image || null,
    });
  }
  return items;
}

async function fetchSource(source) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(source.url, {
      signal: controller.signal,
      headers: { 'user-agent': 'LametnaNewsBot/1.0 (+https://lametna.us.ci)', accept: 'application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.8' },
    });
    if (!res.ok) return [];
    const xml = await res.text();
    return parseFeed(xml, source);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

function dedupe(items) {
  const seen = new Set();
  const out = [];
  const cutoff = Date.now() - MAX_AGE_MS;
  const perSource = new Map();
  for (const item of items.sort((a, b) => b.published_at - a.published_at)) {
    if (item.published_at < cutoff) continue;
    const key = item.link.replace(/[?#].*$/, '');
    if (seen.has(key)) continue;
    // حد أقصى لكل مصدر في التصنيف الواحد عشان ما يغرقش باقي المصادر.
    const used = perSource.get(item.source_id) || 0;
    if (used >= PER_SOURCE_IN_FEED) continue;
    perSource.set(item.source_id, used + 1);
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** يجلب كل المصادر و يبني كاش لكل تصنيف. */
async function disabledSources(env) {
  try {
    const { results } = await env.DB.prepare('SELECT id FROM news_source_off').all();
    return new Set((results || []).map((r) => r.id));
  } catch {
    return new Set();
  }
}

export async function refreshNews(env) {
  const now = Date.now();
  const off = await disabledSources(env);
  const active = NEWS_SOURCES.filter((s) => !off.has(s.id));
  const results = await Promise.all(active.map((s) => fetchSource(s)));
  const byCat = new Map(NEWS_CATEGORIES.map((c) => [c.id, []]));
  active.forEach((source, index) => {
    for (const item of results[index] || []) {
      for (const cat of source.cats) {
        if (byCat.has(cat)) byCat.get(cat).push(item);
      }
    }
  });
  const statements = [];
  for (const [cat, items] of byCat) {
    const payload = JSON.stringify(dedupe(items).slice(0, 60));
    statements.push(
      env.DB.prepare('INSERT INTO news_cache (id, payload, fetched_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, fetched_at = excluded.fetched_at')
        .bind(cat, payload, now)
    );
  }
  if (statements.length) await env.DB.batch(statements);
  return { sources: NEWS_SOURCES.length, categories: statements.length };
}

export async function getNewsSettings(env) {
  const row = await env.DB.prepare('SELECT enabled, politics_enabled, trend_enabled FROM news_settings WHERE id = 1').first();
  return {
    enabled: !row || !!row.enabled,
    politics_enabled: !row || !!row.politics_enabled,
    trend_enabled: !row || row.trend_enabled === undefined || !!row.trend_enabled,
  };
}

/** الترندات العالمية: Bluesky + Mastodon (APIs عامة مجانية، بدون مفتاح). */
async function fetchBluesky() {
  try {
    const res = await fetch('https://public.api.bsky.app/xrpc/app.bsky.unspecced.getTrendingTopics?limit=15', {
      headers: { accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (data.topics || []).map((t) => ({
      tag: String(t.displayName || t.topic || '').trim(),
      platform: 'Bluesky',
      description: t.description || '',
    })).filter((t) => t.tag);
  } catch {
    return [];
  }
}

async function fetchMastodon() {
  try {
    const res = await fetch('https://mastodon.social/api/v1/trends/tags?limit=15', {
      headers: { accept: 'application/json' },
    });
    if (!res.ok) return [];
    const data = await res.json();
    return (Array.isArray(data) ? data : []).map((t) => {
      const today = (t.history || [])[0] || {};
      return { tag: `#${t.name}`, platform: 'Mastodon', uses: Number(today.uses || 0) };
    }).filter((t) => t.tag.length > 1);
  } catch {
    return [];
  }
}

export async function refreshTrends(env) {
  const [bluesky, mastodon] = await Promise.all([fetchBluesky(), fetchMastodon()]);
  const payload = JSON.stringify({ bluesky, mastodon, fetched_at: Date.now() });
  await env.DB.prepare(
    'INSERT INTO news_cache (id, payload, fetched_at) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, fetched_at = excluded.fetched_at'
  ).bind('trends', payload, Date.now()).run();
  return { bluesky: bluesky.length, mastodon: mastodon.length };
}

export async function getTrends(env, background = null) {
  const settings = await getNewsSettings(env);
  if (!settings.enabled || !settings.trend_enabled) return { disabled: true, bluesky: [], mastodon: [], most_read: [] };
  let row = await env.DB.prepare("SELECT payload, fetched_at FROM news_cache WHERE id = 'trends'").first();
  if (!row || Date.now() - row.fetched_at > TTL_MS) {
    if (background) background(refreshTrends(env).catch(() => {}));
    else await refreshTrends(env).catch(() => {});
    row = await env.DB.prepare("SELECT payload, fetched_at FROM news_cache WHERE id = 'trends'").first();
  }
  let data = { bluesky: [], mastodon: [] };
  try {
    data = { ...data, ...JSON.parse(row?.payload || '{}') };
  } catch {
    /* payload تالف: نرجّع فاضي بدل ما نكسر الصفحة */
  }
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  const { results } = await env.DB.prepare(
    `SELECT link, title, source, COUNT(*) AS reads FROM news_clicks
     WHERE created_at > ? GROUP BY link ORDER BY reads DESC LIMIT 10`
  ).bind(cutoff).all();
  return {
    fetched_at: row?.fetched_at || null,
    bluesky: data.bluesky || [],
    mastodon: data.mastodon || [],
    most_read: results || [],
  };
}

export async function recordNewsClick(env, userId, body) {
  const link = String(body.link || '').slice(0, 500);
  const title = String(body.title || '').slice(0, 300);
  if (!/^https:\/\//.test(link) || !title) return { ok: false };
  await env.DB.prepare('INSERT INTO news_clicks (id, link, title, source, user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), link, title, String(body.source || '').slice(0, 80), userId || null, Date.now())
    .run();
  return { ok: true };
}

export async function newsFor(env, category, background = null) {
  const cat = NEWS_CATEGORIES.find((c) => c.id === category) || NEWS_CATEGORIES[0];
  const settings = await getNewsSettings(env);
  if (!settings.enabled) return { category: cat.id, items: [], disabled: true };
  if (cat.politics && !settings.politics_enabled) return { category: cat.id, items: [], politics_off: true };
  let row = await env.DB.prepare('SELECT payload, fetched_at FROM news_cache WHERE id = ?').bind(cat.id).first();
  const stale = !row || Date.now() - row.fetched_at > TTL_MS;
  if (stale) {
    // التحديث في الخلفية عشان الصفحة تفتح بسرعة و ما تعلقش على المصادر.
    if (background) background(refreshNews(env).catch(() => {}));
    else await refreshNews(env).catch(() => {});
    row = await env.DB.prepare('SELECT payload, fetched_at FROM news_cache WHERE id = ?').bind(cat.id).first();
  }
  let items = [];
  try {
    items = JSON.parse(row?.payload || '[]');
  } catch {
    items = [];
  }
  return { category: cat.id, fetched_at: row?.fetched_at || null, items };
}


/* ---------------- الأكثر تداولًا عربيًا (تحليل عناوين أخبارنا) ---------------- */

const AR_STOP = new Set(`من في على إلى ان أن إن هذا هذه ذلك التي الذي الذين ما لا لم لن قد كان كانت يكون هو هي هم نحن أنا انت مع عن بعد قبل بين لدى عند حتى إذا او أو ثم كما كل بعض غير سوى حول خلال دون ضد منذ نحو الا إلا لكن و يا ايضا أيضا فقد وقد وهو وهي وهم التى الذي وقال قالت قال اكد أكد اعلن أعلن كشف اعلنت أعلنت نشرت نشر اوضح أوضح`.split(/\s+/).filter(Boolean));

const AR_NEWS_STOP = new Set(`اليوم امس أمس غدا غدًا مصادر مصدر تفاصيل عاجل عاجلة بالفيديو فيديو صور صورة تقرير خاص حصري اخبار أخبار جديد جديدة جديده مباشر مباشرة الان الآن تعرف اعرف كيف لماذا ماذا هل بعد قبل حول ازمة أزمة قرار تصريح تصريحات بيان حكومة وزير رئيس احد اول أول الاولي بشان بشأن وفق ضمن حيث منها منه فيه فيها له لها لهم به بها كذلك عام سنه سنة سنوات مليون مليار بالمئه واصلت واصل مستمر توقعات يحذر حذر ارتفاع انخفاض نسبه قالت وقالت اكدت وأكدت اعلنت وأعلنت كشفت نشرت اوضح عدد نحو اكثر أكثر اقل أقل جميع بعض عدة انواع أنواع خلالها بينما فيما الذي التي والي وإلى عليه عليها اليها إليها لديه لديها`.split(/\s+/).filter(Boolean));

function normalizeArabicWord(word) {
  return String(word || '')
    .replace(/[\u064B-\u0652\u0640\u0670]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .trim();
}

function titleTokens(title) {
  return String(title || '')
    .replace(/[\u064B-\u0652\u0640]/g, '')
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3)
    .filter((w) => !AR_STOP.has(w) && !AR_NEWS_STOP.has(normalizeArabicWord(w)))
    .map(normalizeArabicWord)
    .filter((w) => w.length >= 3);
}

/** أفعال و أدوات تدل على عبارة مقطوعة مش كيان. */
const AR_VERB_STOP = new Set(`يوافق توافق قال قالت يقول تقول اعلن أعلن اعلنت أعلنت كشف كشفت حذر حذرت اكد أكد اكدت أكدت شدد شددت اوضح أوضح اوضحت أوضحت نشر نشرت بحث يبحث تبحث نفي نفى تنفي يدعو دعت يلتقي التقي يشيد اشاد أشاد يصل وصلت يزور زار يستقبل استقبل يوقع وقع يفتتح افتتح يطلق اطلق يعلن يعلنون يرفض رفض يواجه واجه يطالب طالب ينفي ينفون يقدم قدم يبدأ بدأ تستقبل يستقبلون يقر يقرر قرر`.split(/\s+/).filter(Boolean));

const AR_LINK_STOP = new Set(`و او أو ثم كما في من علي على الي إلى عن مع بعد قبل بين لدي لدى عند منذ خلال دون ضد حول نحو ايضا أيضا`.split(/\s+/).filter(Boolean));

function phraseLooksTruncated(phrase) {
  const words = phrase.split(' ');
  if (words.some((w) => AR_VERB_STOP.has(w) || AR_VERB_STOP.has(normalizeArabicWord(w)))) return true;
  const first = words[0];
  const last = words[words.length - 1];
  if (AR_LINK_STOP.has(first) || AR_LINK_STOP.has(normalizeArabicWord(first))) return true;
  if (AR_LINK_STOP.has(last) || AR_LINK_STOP.has(normalizeArabicWord(last))) return true;
  // عبارة بتبدأ بحرف عطف أو بلام الجر = جزء من عبارة أطول، مش كيان
  if (first.startsWith('و') && first.length > 3) return true;
  if (first.startsWith('لل') || first.startsWith('بال') || first.startsWith('كال')) return true;
  // كلمة واحدة مقطوعة في آخر العبارة (زي «تنفذان»)
  if (/^(تنفذ|تنفذان|تنفذين|يقول|تقول|قال|قالت)$/.test(last)) return true;
  return false;
}

/** يجمع العبارات الثنائية من قائمة أخبار، مع مصدر كل عبارة. */
function phraseCounts(items) {
  const stats = new Map();
  for (const item of items) {
    const tokens = titleTokens(item.title);
    const seen = new Set();
    // عبارات من كلمتين حتى أربع، عشان نلقط الكيان كامل بدل شريحة منه
    for (let size = 2; size <= 4; size += 1) {
      for (let i = 0; i + size <= tokens.length; i += 1) {
        const phrase = tokens.slice(i, i + size).join(' ');
        if (seen.has(phrase)) continue;
        seen.add(phrase);
        const entry = stats.get(phrase) || { phrase, uses: 0, sources: new Set() };
        entry.uses += 1;
        entry.sources.add(item.source);
        stats.set(phrase, entry);
      }
    }
  }
  return stats;
}

/** الأكثر تداولًا عربيًا: عبارات صاعدة مقارنة بالفترة السابقة، موزونة بعدد المصادر. */
export async function arabicTrends(env) {
  const cats = ['top', 'world', 'egypt', 'politics'];
  const placeholders = cats.map(() => '?').join(',');
  const { results } = await env.DB.prepare(`SELECT id, payload FROM news_cache WHERE id IN (${placeholders})`)
    .bind(...cats)
    .all();
  const items = [];
  for (const row of results || []) {
    try {
      for (const item of JSON.parse(row.payload || '[]')) {
        if ((item.lang || 'ar') !== 'ar') continue;
        items.push(item);
      }
    } catch {
      /* payload تالف */
    }
  }

  const nowTs = Date.now();
  const HOUR = 60 * 60 * 1000;
  const windowOf = (fromH, toH) => items.filter((i) => i.published_at >= nowTs - fromH * HOUR && i.published_at < nowTs - toH * HOUR);

  const build = (recentItems, previousItems, minSources) => {
    const recent = phraseCounts(recentItems);
    const previous = phraseCounts(previousItems);
    const total = Math.max(1, recentItems.length);
    const scored = [];
    for (const entry of recent.values()) {
      if (entry.uses < 2 || entry.sources.size < minSources) continue;
      if (entry.uses / total > 0.4) continue;
      if (phraseLooksTruncated(entry.phrase)) continue;
      const before = previous.get(entry.phrase);
      const beforeUses = before ? before.uses : 0;
      // لازم يكون طالع جديد أو زاد بشكل واضح
      const spike = (entry.uses + 1) / (beforeUses + 1);
      if (beforeUses >= entry.uses) continue;
      scored.push({
        phrase: entry.phrase,
        uses: entry.uses,
        sources: entry.sources.size,
        before: beforeUses,
        score: spike * entry.sources.size,
        spike: Number(spike.toFixed(2)),
      });
    }
    scored.sort((a, b) => b.score - a.score || b.uses - a.uses);
    // دمج المتداخل: نعرض العبارة الأطول بس
    const picked = [];
    for (const entry of scored) {
      const words = new Set(entry.phrase.split(' '));
      const clash = picked.findIndex((p) => p.phrase.split(' ').some((w) => words.has(w)));
      if (clash === -1) {
        picked.push(entry);
      } else if (entry.phrase.split(' ').length > picked[clash].phrase.split(' ').length) {
        // عند التداخل نعرض العبارة الأطول (الكيان الأكمل)
        picked[clash] = entry;
      }
      if (picked.length >= 20) break;
    }
    // تمريرة تنضيف أخيرة: العبارة الأطول بتحسم أي عبارة بتشاركها كلمة
    const byLength = [...picked].sort((a, b) => b.phrase.split(' ').length - a.phrase.split(' ').length || b.score - a.score);
    const kept = [];
    for (const entry of byLength) {
      const words = entry.phrase.split(' ');
      if (kept.some((k) => k.phrase.split(' ').some((w) => words.includes(w)))) continue;
      kept.push(entry);
    }
    kept.sort((a, b) => b.score - a.score || b.uses - a.uses);
    return kept;
  };

  let mode = '6h';
  let picked = build(windowOf(6, 0), windowOf(12, 6), 2);
  if (picked.length < 8) {
    mode = '24h';
    picked = build(windowOf(24, 0), windowOf(48, 24), 2);
  }
  if (picked.length < 8) {
    mode = 'week';
    picked = build(windowOf(24 * 7, 0), windowOf(24 * 14, 24 * 7), 2);
  }
  return { items: picked, analyzed: items.length, mode };
}


/* ---------------- تجميع القصص (clustering) ---------------- */

// كيانات و كلمات عامة بتتكرر كل يوم، فمش بتفرّق قصة عن قصة
const AR_GENERIC = new Set(`مصر العراق سوريا السعوديه السعودية الامارات الإمارات قطر الكويت البحرين اليمن لبنان الاردن الأردن فلسطين اسرائيل إسرائيل غزه غزة تركيا ايران إيران امريكا أمريكا واشنطن روسيا اوكرانيا أوكرانيا الصين اليابان اوروبا أوروبا بريطانيا فرنسا المانيا ألمانيا الاتحاد الاوروبي الحكومه الحكومة الوزراء الرئاسه الرئاسة الرئيس الوزير البرلمان مجلس النواب الشيوخ المحافظه المحافظة المدن المدينه المدينة المنطقه المنطقة الشرق الاوسط العالم العربي العرب دوله دولة عامه عامة جديده جديدة قرار قانون مشروع ازمه أزمة حرب سلام انتخابات اقتصاد اسعار أسعار الدولار الجنيه الذهب النفط الطقس الصحه الصحة التعليم الرياضه الرياضة مباراه مباراة فريق منتخب`.split(/\s+/).filter(Boolean));

function storyTokens(title) {
  return titleTokens(title).filter((w) => !AR_GENERIC.has(w) && !AR_GENERIC.has(w.replace(/ه$/, '')));
}

function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (const [k, v] of a) { na += v * v; if (b.has(k)) dot += v * b.get(k); }
  for (const v of b.values()) nb += v * v;
  if (!na || !nb) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** قصص متكررة عبر مصادر مختلفة: تجميع عناوين آخر 24 ساعة بتشابه TF-IDF. */
export async function arabicStories(env) {
  const cats = ['top', 'world', 'egypt', 'politics'];
  const placeholders = cats.map(() => '?').join(',');
  const { results } = await env.DB.prepare(`SELECT id, payload FROM news_cache WHERE id IN (${placeholders})`)
    .bind(...cats)
    .all();
  const all = [];
  for (const row of results || []) {
    try {
      for (const item of JSON.parse(row.payload || '[]')) {
        if ((item.lang || 'ar') !== 'ar') continue;
        all.push(item);
      }
    } catch {
      /* payload تالف */
    }
  }
  const nowTs = Date.now();
  const HOUR = 60 * 60 * 1000;

  const clusterWindow = (hours) => {
    const items = all.filter((i) => i.published_at >= nowTs - hours * HOUR);
    const docs = items.map((item) => ({ item, tokens: storyTokens(item.title) })).filter((d) => d.tokens.length >= 2);
    if (docs.length < 3) return [];
    // TF-IDF
    const df = new Map();
    for (const doc of docs) {
      for (const t of new Set(doc.tokens)) df.set(t, (df.get(t) || 0) + 1);
    }
    const N = docs.length;
    for (const doc of docs) {
      const tf = new Map();
      for (const t of doc.tokens) tf.set(t, (tf.get(t) || 0) + 1);
      const vec = new Map();
      for (const [t, c] of tf) {
        const idf = Math.log(1 + N / (1 + (df.get(t) || 1)));
        vec.set(t, (c / doc.tokens.length) * idf);
      }
      doc.vec = vec;
    }
    const clusters = [];
    const THRESHOLD = 0.16;
    for (const doc of docs) {
      let best = null;
      let bestSim = 0;
      for (const cluster of clusters) {
        for (const member of cluster.docs) {
          const sim = cosine(doc.vec, member.vec);
          if (sim > bestSim) { bestSim = sim; best = cluster; }
        }
      }
      if (best && bestSim >= THRESHOLD) best.docs.push(doc);
      else clusters.push({ docs: [doc] });
    }
    const stories = [];
    const outletOf = (name) => String(name || '').split(' - ')[0].trim();
    for (const cluster of clusters) {
      // نعدّ الجهة مش الـfeed: «الشرق» و «الشرق - سياسة» مصدر واحد
      const sources = new Set(cluster.docs.map((d) => outletOf(d.item.source)));
      if (sources.size < 2) continue;
      // العنوان الممثل: الأطول اللي بيغطي أهم كلمات المجموعة
      const words = new Map();
      for (const doc of cluster.docs) for (const t of doc.tokens) words.set(t, (words.get(t) || 0) + 1);
      const ranked = [...cluster.docs].sort((a, b) => b.tokens.length - a.tokens.length);
      const title = ranked[0].item.title;
      stories.push({
        title,
        sources: sources.size,
        source_names: [...sources].slice(0, 6),
        items: cluster.docs.length,
        latest: Math.max(...cluster.docs.map((d) => d.item.published_at)),
        link: ranked[0].item.link,
        keywords: [...words.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([w]) => w),
      });
    }
    stories.sort((a, b) => b.sources - a.sources || b.items - a.items || b.latest - a.latest);
    return stories;
  };

  let mode = '24h';
  let stories = clusterWindow(24);
  if (stories.length < 6) {
    mode = '48h';
    stories = clusterWindow(48);
  }
  if (stories.length < 6) {
    mode = '7d';
    stories = clusterWindow(24 * 7);
  }
  return { mode, analyzed: all.length, stories: stories.slice(0, 20) };
}
