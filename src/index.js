// لمتنا — نقطة الدخول: الـAPI، غرف الصوت (WebSocket → Durable Object)، والملفات الثابتة.
import { handleApi } from './api.js';
import { readSession, tokenFrom } from './auth.js';
import { json, fail } from './util.js';
import { RoomDO } from './room.js';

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
  const flat = String(text || '').replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max).trim()}…`;
}

async function renderPostPage(request, env, code) {
  const row = await env.DB.prepare(
    `SELECT p.id, p.text, p.created_at, u.display_name,
            (SELECT pi.updated_at FROM post_images pi WHERE pi.post_id = p.id) AS image_at
     FROM posts p JOIN users u ON u.id = p.user_id
     WHERE p.short_code = ? AND p.deleted_at IS NULL AND p.hidden = 0`
  )
    .bind(code)
    .first();
  if (!row) return null;

  const origin = new URL(request.url).origin;
  const url = `${origin}/p/${code}`;
  const title = titleFromText(row.text);
  const description = descriptionFromText(row.text) || `منشور من ${row.display_name} على لمتنا`;
  const image = row.image_at ? `${origin}/api/post-image/${row.id}?v=${row.image_at}` : '';

  const asset = await env.ASSETS.fetch(new Request(`${origin}/index.html`, { headers: request.headers }));
  let html = await asset.text();

  const tags = [
    `<title>${escapeHtml(title)} — لمتنا</title>`,
    `<meta name="description" content="${escapeHtml(description)}">`,
    `<link rel="canonical" href="${escapeHtml(url)}">`,
    `<meta property="og:url" content="${escapeHtml(url)}">`,
    `<meta property="og:type" content="article">`,
    `<meta property="og:site_name" content="لمتنا">`,
    `<meta property="og:title" content="${escapeHtml(title)}">`,
    `<meta property="og:description" content="${escapeHtml(description)}">`,
    image ? `<meta property="og:image" content="${escapeHtml(image)}">` : '',
    `<meta name="twitter:card" content="${image ? 'summary_large_image' : 'summary'}">`,
    `<meta name="twitter:title" content="${escapeHtml(title)}">`,
    `<meta name="twitter:description" content="${escapeHtml(description)}">`,
    image ? `<meta name="twitter:image" content="${escapeHtml(image)}">` : '',
  ]
    .filter(Boolean)
    .join('\n    ');

  html = html.replace(/<title>[\s\S]*?<\/title>/i, '');
  html = html.replace(/<meta\s+(?:name|property)="(?:description|og:[a-z_:]+|twitter:[a-z_:]+)"[^>]*>\s*/gi, '');
  html = html.replace(/<link rel="canonical"[^>]*>\s*/gi, '');
  html = html.replace('</head>', `    ${tags}\n  </head>`);

  return new Response(html, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'public, max-age=60, s-maxage=3600',
    },
  });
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
    const postPage = /^\/p\/([a-z0-9]{6,12})$/.exec(path);
    if (postPage) {
      const page = await renderPostPage(request, env, postPage[1]);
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
