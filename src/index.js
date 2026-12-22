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
    return fail(426, 'upgrade_required', 'المسار ده للـWebSocket بس.');
  }
  const token = tokenFrom(request) || url.searchParams.get('token') || '';
  const session = await readSession(token, env.SESSION_SECRET);
  if (!session) return fail(401, 'unauthorized', 'لازم تسجل دخول الأول.');

  const code = (url.pathname.split('/').pop() || '').toUpperCase();
  if (!/^[A-Z0-9-]{4,12}$/.test(code)) return fail(400, 'bad_room_code', 'كود الغرفة غير صالح.');

  const user = await env.DB.prepare('SELECT id, display_name FROM users WHERE id = ?')
    .bind(session.uid)
    .first();
  if (!user) return fail(401, 'unauthorized', 'الحساب مش موجود.');

  const room = await env.DB.prepare('SELECT code, title, closed_at FROM rooms WHERE code = ?').bind(code).first();
  if (!room) return fail(404, 'not_found', 'الغرفة مش موجودة.');
  if (room.closed_at) return fail(410, 'room_closed', 'الغرفة اتقفلت.');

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
  headers.set('x-room-title', encodeURIComponent(room.title));
  return stub.fetch(new Request('https://room.internal/', { headers }));
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;

    if (path === '/api/health' || path.startsWith('/api/')) {
      return withHeaders(await handleApi(request, env, ctx, url));
    }
    if (path.startsWith('/ws/room/')) {
      return handleRoomSocket(request, env, ctx, url);
    }
    // الباقي: الملفات الثابتة من مجلد public
    const asset = await env.ASSETS.fetch(request);
    const out = withHeaders(asset);
    // قشرة التطبيق ما تتخزنش في كاش المتصفح، عشان التحديثات توصل فوراً
    // (الكاش القديم كان بيخلي الواجهة القديمة تفضل ظاهرة بعد النشر).
    if (SHELL_PATHS.has(path)) out.headers.set('cache-control', 'no-cache, must-revalidate');
    return out;
  },
};
