// لمتنا — نقطة الدخول: الـAPI، غرف الصوت (WebSocket → Durable Object)، والملفات الثابتة.
import { handleApi } from './api.js';
import { readSession, tokenFrom } from './auth.js';
import { json, fail } from './util.js';
import { RoomDO } from './room.js';
import { getNadwaSettings, nextOccurrence, nadwaCardPath, nadwaShareText, nadwaTimeText, nadwaState, WEEKDAY_NAMES } from './nadwa.js';

export { RoomDO };

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'x-frame-options': 'DENY',
  'permissions-policy': 'microphone=(self), camera=(), geolocation=()',
};

const SHELL_PATHS = new Set([
  '/',
  '/index.html',
  '/app.js',
  '/styles.css',
  '/room-client.js',
  '/sw.js',
  '/manifest.json',
]);

function withHeaders(response) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) headers.set(k, v);
  if (!headers.has('content-security-policy')) {
    headers.set(
      'content-security-policy',
      [
        "default-src 'self'",
        "img-src 'self' data: blob:",
        "media-src 'self' blob:",
        "connect-src 'self' wss: ws:",
        "script-src 'self'",
        "style-src 'self' 'unsafe-inline'",
        "font-src 'self'",
        "base-uri 'none'",
        "form-action 'self'",
        "frame-ancestors 'none'",
        "frame-src https://www.youtube-nocookie.com https://www.youtube.com https://player.vimeo.com https://www.dailymotion.com https://www.tiktok.com https://www.facebook.com",
      ].join('; ')
    );
  }
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

async function handleRoomSocket(request, env, ctx, url) {
  if ((request.headers.get('upgrade') || '').toLowerCase() !== 'websocket') {
    return fail(426, 'upgrade_required', 'هذا المسار مخصص لـ WebSocket فقط.');
  }
  const token = tokenFrom(request) || url.searchParams.get('token') || '';
  const session = await readSession(token, env.SESSION_SECRET);
  if (!session) return fail(401, 'unauthorized', 'يجب تسجيل الدخول أولًا.');

  const code = (url.pathname.split('/').pop() || '').toUpperCase();
  if (!/^[A-Z0-9-]{4,12}$/.test(code)) return fail(400, 'bad_room_code', 'رمز الغرفة غير صالح.');

  const user = await env.DB.prepare('SELECT id, display_name FROM users WHERE id = ?')
    .bind(session.uid)
    .first();
  if (!user) return fail(401, 'unauthorized', 'الحساب غير موجود.');

  const room = await env.DB.prepare('SELECT code, title, closed_at, host_id FROM rooms WHERE code = ?').bind(code).first();
  if (!room) return fail(404, 'not_found', 'الغرفة غير موجودة.');
  if (room.closed_at) return fail(410, 'room_ended', 'انتهت هذه الغرفة.');
  await env.DB.prepare(
    `INSERT INTO room_visits (code, user_id, joined_at, last_seen_at) VALUES (?1, ?2, ?3, ?3)
     ON CONFLICT(code, user_id) DO UPDATE SET last_seen_at = ?3`
  )
    .bind(room.code, user.id, Date.now())
    .run()
    .catch(() => {});

  ctx.waitUntil(
    env.DB.prepare('UPDATE rooms SET last_active_at = ? WHERE code = ?').bind(Date.now(), code).run().catch(() => {})
  );

  const id = env.ROOMS.idFromName(code);
  const stub = env.ROOMS.get(id);
  const headers = new Headers();
  headers.set('upgrade', 'websocket');
  headers.set('x-user-id', user.id);
  headers.set('x-user-name', encodeURIComponent(user.display_name));
  headers.set('x-room-code', code);
  if (room.host_id) headers.set('x-room-host', room.host_id);
  headers.set('x-room-title', encodeURIComponent(room.title));
  return stub.fetch(new Request('https://room.internal/', { headers }));
}


/* ------------------------------------------------------------------ */
/* روابط المنشورات: /p/<code> بمعاينة حقيقية، و /t/<uuid> بتحويل دائم  */
/* ------------------------------------------------------------------ */

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** عنوان من نص المنشور: بنقطعه عند آخر مسافة قبل الحد، مش في نص الكلمة. */
function titleFromText(text, max = 70) {
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  if (!flat) return 'منشور على لمتنا';
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > 30 ? cut.slice(0, space) : cut).trim()}…`;
}

function descriptionFromText(text, max = 180) {
  const flat = String(text || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > 40 ? cut.slice(0, space) : cut).trim()}…`;
}


/* ===== صفحات القراءة العامة: /p/<code> و /s/<code> — تُقرأ من غير حساب ===== */
function paragraphsHtml(text) {
  const blocks = String(text || '')
    .split(/\n{2,}/)
    .map((chunk) => chunk.trim())
    .filter(Boolean);
  return blocks.map((chunk) => `<p>${escapeHtml(chunk).replace(/\n/g, '<br>')}</p>`).join('\n      ');
}

function readerShell({ origin, url, title, description, image, heading, sub, author, posts, cta }) {
  const body = posts
    .map((post, index) => {
      const nav =
        posts.length > 1
          ? `<nav class="chain-nav">
        ${index > 0 ? `<a class="prev" href="#c${index - 1}">→ السابق</a>` : '<span></span>'}
        ${index < posts.length - 1 ? `<a class="next" href="#c${index + 1}">التالي ←</a>` : '<span></span>'}
      </nav>`
          : '';
      return `<article class="chapter" id="c${index}">
      ${paragraphsHtml(post.text)}
      ${post.image_at ? `<img class="chapter-img" src="${origin}/api/post-image/${post.id}?v=${post.image_at}" alt="">` : ''}
      ${nav}
    </article>`;
    })
    .join('\n    ');

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${escapeHtml(title)} — لمتنا</title>
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="canonical" href="${escapeHtml(url)}">
  <meta property="og:url" content="${escapeHtml(url)}">
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="لمتنا">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:image" content="${escapeHtml(image)}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:locale" content="ar_EG">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(title)}">
  <meta name="twitter:description" content="${escapeHtml(description)}">
  <meta name="twitter:image" content="${escapeHtml(image)}">
  <meta name="theme-color" content="#f59e0b">
  <link rel="icon" href="/icons/icon-192.png">
  <style>
    :root { --bg:#fef7ec; --card:#fff; --ink:#241c12; --muted:#7a6a56; --brand:#f59e0b; --brand-dark:#b45309; --line:#f0e2cd; }
    * { box-sizing:border-box; }
    body { margin:0; background:radial-gradient(1200px 600px at 50% -10%, #fff3dc 0%, var(--bg) 55%); color:var(--ink);
      font-family:"Segoe UI",Tahoma,"Noto Naskh Arabic",Arial,sans-serif; font-size:17px; line-height:2; }
    .wrap { width:min(680px,100%); margin:0 auto; padding:1.4rem 1.15rem 3rem; }
    .top { display:flex; align-items:center; justify-content:space-between; gap:.6rem; margin-bottom:1rem; }
    .brand { font-weight:700; color:var(--brand-dark); text-decoration:none; font-size:1.05rem; }
    .join { font-size:.9375rem; color:var(--brand-dark); text-decoration:none; border:1px solid var(--line-strong,#e6d5bb);
      border-radius:999px; padding:.35rem .9rem; background:var(--card); }
    h1 { font-size:1.5rem; line-height:1.5; margin:.4rem 0 .2rem; }
    .sub { color:var(--muted); font-size:.9375rem; margin:0 0 1.2rem; }
    .chapter { background:var(--card); border:1px solid var(--line); border-radius:18px; padding:1.15rem 1.1rem; margin:0 0 1rem; }
    .chapter-no { color:var(--brand-dark); font-size:.875rem; margin-bottom:.5rem; }
    .chapter p { margin:0 0 1rem; }
    .chapter p:last-child { margin-bottom:0; }
    .chapter-img { width:100%; border-radius:14px; display:block; margin:.6rem 0; }
    .chapters-hint { color:var(--muted); font-size:.875rem; margin:-.6rem 0 1.2rem; }
    .chain-nav { display:flex; justify-content:space-between; gap:.6rem; margin-top:1.2rem; padding-top:.9rem; border-top:1px dashed var(--line); align-items:center; }
    .chain-nav a.next { margin-inline-start:auto; }
    .chain-nav a.prev { margin-inline-end:auto; }
    .chain-nav a { color:var(--brand-dark); text-decoration:none; border:1px solid var(--line); border-radius:999px; padding:.35rem .95rem; background:var(--bg); }
    .cta { margin-top:1.4rem; text-align:center; color:var(--muted); font-size:.9375rem; }
    .cta a { display:inline-block; margin-top:.6rem; background:var(--brand); color:#241c12; font-weight:700;
      text-decoration:none; border-radius:999px; padding:.6rem 1.3rem; }
    footer { margin-top:2rem; color:var(--muted); font-size:.875rem; text-align:center; }
    footer a { color:var(--muted); }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="top">
      <a class="brand" href="${origin}/">لمتنا</a>
      <a class="join" href="${origin}/">دخول</a>
    </div>
    <h1>${escapeHtml(heading)}</h1>
    ${sub ? `<p class="sub">${escapeHtml(sub)}</p>` : ''}
    ${posts.length > 1 ? `<p class="chapters-hint">${posts.length} فصلًا · تنقّل بين الفصول من أسفل كل فصل</p>` : ''}
    ${body}
    <div class="cta">${escapeHtml(cta)}<br><a href="${origin}/">اعمل حساب</a></div>
    <footer>لمتنا - مساحتك الحرة · <a href="${origin}/about.html">من نحن</a> · <a href="${origin}/rules.html">القواعد</a> · <a href="${origin}/privacy.html">الخصوصية</a></footer>
  </div>
</body>
</html>`;
}

/** منشور واحد أو سلسلة: نص كامل للزائر بلا حساب. بيرجع null لو المنشور مش موجود أو لصاحبه حساب خاص. */
async function renderReaderPage(request, env, code) {
  const origin = new URL(request.url).origin;
  const row = await env.DB.prepare(
    `SELECT p.id, p.text, p.created_at, p.parent_id, p.short_code, u.display_name, u.private_account,
            (SELECT pi.updated_at FROM post_images pi WHERE pi.post_id = p.id) AS image_at
     FROM posts p JOIN users u ON u.id = p.user_id
     WHERE p.short_code = ? AND p.deleted_at IS NULL AND p.hidden = 0`
  )
    .bind(code)
    .first();
  if (!row) return null;
  if (row.private_account) return null;   // الحسابات الخاصة ما تتعرضش لزائر

  let root = row;
  let guard = 0;
  while (root.parent_id && guard < 60) {
    const parent = await env.DB.prepare(
      `SELECT p.id, p.text, p.created_at, p.parent_id, p.short_code, u.display_name, u.private_account,
              (SELECT pi.updated_at FROM post_images pi WHERE pi.post_id = p.id) AS image_at
       FROM posts p JOIN users u ON u.id = p.user_id
       WHERE p.id = ? AND p.deleted_at IS NULL AND p.hidden = 0`
    )
      .bind(root.parent_id)
      .first();
    if (!parent || parent.private_account) break;
    root = parent;
    guard += 1;
  }

  const chain = await env.DB.prepare(
    `SELECT p.id, p.text, p.created_at, u.display_name, u.private_account,
            (SELECT pi.updated_at FROM post_images pi WHERE pi.post_id = p.id) AS image_at
     FROM posts p JOIN users u ON u.id = p.user_id
     WHERE (p.id = ? OR p.parent_id = ?) AND p.deleted_at IS NULL AND p.hidden = 0 AND u.private_account = 0
     ORDER BY p.created_at ASC`
  )
    .bind(root.id, root.id)
    .all();
  const posts = (chain.results || []).filter((item) => item.text && item.text.trim());
  if (!posts.length) return null;

  const isSeries = posts.length > 1;
  const rootCode = root.short_code || code;
  const url = isSeries ? `${origin}/s/${rootCode}` : `${origin}/p/${code}`;
  const first = posts[0];
  // العنوان = أول سطر من الفصل، الوصف = النص اللي بعده (عشان ما يبقاش عنوان مكرر مرتين في الكارت)
  const firstLine = (first.text.split('\n').find((line) => line.trim()) || '').trim();
  const heading = titleFromText(firstLine, isSeries ? 90 : 120);
  const bodyText = first.text.slice(first.text.indexOf(firstLine) + firstLine.length).trim();
  const description = descriptionFromText(bodyText, 150) || `فصل من ${first.display_name} — لمتنا`;
  const withImage = posts.find((item) => item.image_at);
  const image = withImage
    ? `${origin}/api/post-image/${withImage.id}?v=${withImage.image_at}`
    : `${origin}/api/series/card?c=${rootCode}`;
  const sub = `${first.display_name} · ${posts.length > 1 ? `${posts.length} فصلًا` : 'منشور'} على لمتنا`;
  const cta = 'عايز ترد أو تتابع؟ اعمل حساب.';

  return new Response(
    readerShell({ origin, url, title: heading, description, image, heading, sub, posts, cta }),
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=60' } }
  );
}

async function redirectLegacyThread(env, request, id) {
  const row = await env.DB.prepare(
    'SELECT short_code FROM posts WHERE id = ? AND deleted_at IS NULL'
  )
    .bind(id)
    .first();
  const origin = new URL(request.url).origin;
  const target = row?.short_code ? `${origin}/p/${row.short_code}` : `${origin}/`;
  return new Response(null, { status: 301, headers: { location: target } });
}

import { refreshNews } from './news.js';

export default {
  // تحديث دوري للأخبار (كل 15 دقيقة) عشان الكاش يفضل طازج.
  async scheduled(event, env, ctx) {
    ctx.waitUntil(refreshNews(env).catch(() => {}));
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === '/api/health' || path.startsWith('/api/')) {
      return withHeaders(await handleApi(request, env, ctx, url));
    }
    if (path.startsWith('/ws/room/')) {
      return handleRoomSocket(request, env, ctx, url);
    }


    // التحقق من ملكية الموقع لتطبيق أندرويد (TWA): لازم JSON صريح مش صفحة الموقع
    if (path === '/.well-known/assetlinks.json') {
      const body = JSON.stringify([
        {
          relation: ['delegate_permission/common.handle_all_urls'],
          target: {
            namespace: 'android_app',
            package_name: 'ci.us.lametna.twa',
            sha256_cert_fingerprints: [
              '53:42:68:EC:6E:8F:B4:21:1F:71:0E:1B:3D:CE:D9:B7:87:3C:44:4A:1A:3D:83:89:85:06:65:B5:0A:54:47:50',
            ],
          },
        },
      ]);
      return new Response(body, {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'cache-control': 'public, max-age=300',
        },
      });
    }

    const legacyThread = /^\/t\/([\w-]{8,64})$/.exec(path);
    if (legacyThread) {
      return withHeaders(await redirectLegacyThread(env, request, legacyThread[1]));
    }
    if (path === '/nadwa' || path === '/nadwa/') {
      return withHeaders(await renderNadwaPage(request, env));
    }
    const seriesPage = /^\/(?:s|p)\/([a-z0-9]{6,12})$/.exec(path);
    if (seriesPage) {
      const page = await renderReaderPage(request, env, seriesPage[1]);
      if (page) return withHeaders(page);
    }
    // صفحات ثابتة (الخصوصية، الشروط، القواعد، من نحن، اتصل بنا): لازم تتقدّم على مسار التطبيق
    const STATIC_PAGES = {
      '/privacy': '/privacy.html',
      '/privacy.html': '/privacy.html',
      '/terms': '/terms.html',
      '/terms.html': '/terms.html',
      '/rules': '/rules.html',
      '/rules.html': '/rules.html',
      '/about': '/about.html',
      '/about.html': '/about.html',
      '/contact': '/contact.html',
      '/contact.html': '/contact.html',
    };
    if (STATIC_PAGES[path]) {
      const page = await env.ASSETS.fetch(
        new Request(`${url.origin}${STATIC_PAGES[path]}`, { headers: request.headers })
      );
      if (page.ok) {
        const out = withHeaders(page);
        out.headers.set('cache-control', 'public, max-age=300');
        return out;
      }
    }

    // الباقي: الملفات الثابتة من مجلد public
    const asset = await env.ASSETS.fetch(request);
    const out = withHeaders(asset);
    // قشرة التطبيق ما تتخزنش في كاش المتصفح، عشان التحديثات توصل فوراً
    // (الكاش القديم كان بيخلي الواجهة القديمة تفضل ظاهرة بعد النشر).
    if (SHELL_PATHS.has(path)) {
      if (path === '/' || path === '/index.html') {
        // قشرة HTML ما تتخزنش على حافة كلاودفلير ولا في المتصفح، فالنشر يظهر فورًا
        out.headers.set('cache-control', 'no-store');
        out.headers.set('cdn-cache-control', 'no-store');
      } else {
        out.headers.set('cache-control', 'no-cache, must-revalidate');
        out.headers.set('cdn-cache-control', 'no-cache');
      }
    }
    return out;
  },
};

// ===== صفحة ندوة الخميس: /nadwa =====
async function renderNadwaPage(request, env) {
  const settings = await getNadwaSettings(env);
  const next = nextOccurrence(settings);
  const origin = new URL(request.url).origin;
  const url = `${origin}/nadwa`;
  const share = nadwaShareText(settings, next);
  const card = `${origin}${nadwaCardPath(next?.dateKey || 'default')}`;
  const dateText = next
    ? new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
        timeZone: 'Africa/Cairo',
        numberingSystem: 'latn',
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).format(new Date(next.startsAt))
    : '';
  const timeText = next ? nadwaTimeText(settings.startMinute) : '';
  const state = nadwaState(settings, next);
  const phase = state.phase;
  const dayName = WEEKDAY_NAMES[settings.weekday] || 'الخميس';
  const closedLabel = `تفتح ${dayName} ${timeText}`;
  const phaseNote =
    phase === 'live'
      ? 'الغرفة مفتوحة الآن.'
      : phase === 'closed'
        ? 'الغرفة مغلقة الآن. تعود في الميعاد.'
        : phase === 'after'
          ? 'انتهت الندوة. هذه هي الندوة القادمة.'
          : 'الغرفة تفتح قبل الميعاد بـ15 دقيقة.';

  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${escapeHtml(share.title)}</title>
  <meta name="description" content="${escapeHtml(share.description)}">
  <link rel="canonical" href="${escapeHtml(url)}">
  <meta property="og:url" content="${escapeHtml(url)}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="لمتنا">
  <meta property="og:title" content="${escapeHtml(share.title)}">
  <meta property="og:description" content="${escapeHtml(share.description)}">
  <meta property="og:image" content="${escapeHtml(card)}">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:locale" content="ar_EG">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(share.title)}">
  <meta name="twitter:description" content="${escapeHtml(share.description)}">
  <meta name="twitter:image" content="${escapeHtml(card)}">
  <meta name="theme-color" content="#f59e0b">
  <link rel="icon" href="/icons/icon-192.png">
  <style>
    :root { --bg:#fef7ec; --card:#fff; --ink:#241c12; --muted:#7a6a56; --brand:#f59e0b; --brand-dark:#b45309; --line:#f0e2cd; }
    * { box-sizing:border-box; }
    body { margin:0; background:radial-gradient(1200px 600px at 50% -10%, #fff3dc 0%, var(--bg) 55%); color:var(--ink);
      font-family:"Segoe UI",Tahoma,"Noto Naskh Arabic",Arial,sans-serif; min-height:100dvh; display:grid; place-items:center; padding:1.5rem; }
    .card { width:min(560px,100%); background:var(--card); border:1px solid var(--line); border-radius:24px; padding:1.6rem;
      box-shadow:0 12px 40px rgba(120,80,20,.10); }
    .logo { width:56px; height:56px; border-radius:16px; display:block; margin-bottom:.7rem; }
    h1 { margin:0 0 .3rem; font-size:1.6rem; }
    .topic { margin:.2rem 0 .8rem; font-size:1.15rem; font-weight:700; color:var(--brand-dark); }
    .desc { margin:0 0 1rem; color:var(--muted); line-height:1.7; }
    .when { display:flex; gap:.6rem; flex-wrap:wrap; margin:0 0 1.1rem; }
    .chip { background:#fff7e8; border:1px solid var(--line); color:var(--ink); border-radius:999px; padding:.35rem .8rem; font-size:.9rem; }
    .guest { font-size:.95rem; color:var(--ink); margin:0 0 1rem; }
    .note { margin:0 0 .5rem; color:var(--muted); font-size:.92rem; }
    .countdown { margin:0 0 1rem; font-weight:700; color:var(--brand-dark); font-variant-numeric:tabular-nums; }
    .row { display:flex; gap:.6rem; flex-wrap:wrap; }
    .btn { flex:1 1 auto; text-align:center; text-decoration:none; border-radius:14px; padding:.8rem 1rem; font-weight:700; font-size:1rem; border:1px solid transparent; cursor:pointer; }
    .btn.primary { background:var(--brand); color:#231400; }
    .btn.ghost { background:#fff; color:var(--ink); border-color:var(--line); }
    .foot { margin-top:1rem; text-align:center; color:var(--muted); font-size:.85rem; }
    .foot a { color:var(--brand-dark); text-decoration:none; }
  </style>
</head>
<body>
  <main class="card">
    <img class="logo" src="/icons/icon-192.png" width="56" height="56" alt="لمتنا">
    <h1>${escapeHtml(settings.title)}</h1>
    <p class="topic">${escapeHtml(settings.topic || 'ندوة أدبية و فنية')}</p>
    <p class="desc">${escapeHtml(settings.description)}</p>
    <div class="when">
      ${dateText ? `<span class="chip">${escapeHtml(dateText)}</span>` : ''}
      ${timeText ? `<span class="chip">${escapeHtml(timeText)} بتوقيت القاهرة</span>` : ''}
    </div>
    <p class="note">${escapeHtml(phaseNote)}</p>
    ${phase === 'before' && next ? `<p class="countdown" id="countdown" data-at="${next.startsAt}">—</p>` : ''}
    ${settings.guest ? `<p class="guest">ضيف الأسبوع: ${escapeHtml(settings.guest)}</p>` : ''}
    <div class="row">
      ${phase === 'live'
        ? '<a class="btn primary" href="/?nadwa=1">ادخل الندوة</a>'
        : `<button class="btn primary" type="button" disabled>${escapeHtml(closedLabel)}</button>`}
      <a class="btn ghost" id="share-fb" href="https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}" target="_blank" rel="noopener">شارك على فيسبوك</a>
      <button class="btn ghost" id="copy-link" type="button">نسخ الرابط</button>
    </div>
    <p class="foot">ندوة أسبوعية على <a href="/">لمتنا - مساحتك الحرة</a></p>
  </main>
  <script src="/nadwa-page.js"></script>
</body>
</html>`;

  return new Response(html, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'cdn-cache-control': 'no-store',
    },
  });
}
