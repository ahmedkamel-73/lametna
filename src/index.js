// لمتنا — نقطة الدخول: الـAPI، غرف الصوت (WebSocket → Durable Object)، والملفات الثابتة.
import { chaptersText, repliesText } from './count.js';
import { handleApi, publishDueScheduled } from './api.js';
import { readSession, tokenFrom } from './auth.js';
import { json, fail } from './util.js';
import { RoomDO } from './room.js';
import { getNadwaSettings, nextOccurrence, nadwaCardPath, nadwaShareText, nadwaTimeText, nadwaState, WEEKDAY_NAMES, maybeSendNadwaReminders, maybeOpenNadwaRoom, nadwaRoomCode } from './nadwa.js';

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

  const user = await env.DB.prepare(
    `SELECT u.id, u.display_name,
            (SELECT '/api/avatar/' || u.id || '?v=' || a.updated_at FROM avatars a WHERE a.user_id = u.id) AS avatar
     FROM users u WHERE u.id = ?`
  )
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
  if (user.avatar) headers.set('x-user-avatar', user.avatar);
  headers.set('x-room-code', code);
  if (room.host_id) headers.set('x-room-host', room.host_id);
  headers.set('x-room-title', encodeURIComponent(room.title));
  // الجلسة = التاب/الجهاز: بتمنع إن نفس الجهاز يظهر مرتين في الغرفة بعد إعادة الاتصال.
  const sid = (url.searchParams.get('sid') || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 64);
  if (sid) headers.set('x-session-id', sid);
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
  // نفضّل نقف عند نهاية جملة أو فاصلة قريبة من الحد، عشان الوصف يبقى جملة مش مقطع
  const stops = ['.', '!', '؟', '…', '،'];
  let best = -1;
  for (const stop of stops) {
    const at = cut.lastIndexOf(stop);
    if (at >= Math.floor(max * 0.45) && at > best) best = at + 1;
  }
  const body = best > 0 ? cut.slice(0, best) : (() => {
    const space = cut.lastIndexOf(' ');
    return space > 40 ? cut.slice(0, space) : cut;
  })();
  return `${body.trim().replace(/[،,؛;]+$/, '').trim()}…`;
}


/* ===== صفحات القراءة العامة: /p/<code> و /s/<code> — تُقرأ من غير حساب ===== */
function paragraphsHtml(text) {
  const blocks = String(text || '')
    .split(/\n{2,}/)
    .map((chunk) => chunk.trim())
    .filter(Boolean);
  return blocks.map((chunk) => `<p>${escapeHtml(chunk).replace(/\n/g, '<br>')}</p>`).join('\n      ');
}


const REPLY_PREVIEW = 4;

function timeAgoText(ts) {
  const diff = Date.now() - Number(ts || 0);
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'الآن';
  if (min < 60) return `قبل ${min} دقيقة`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `قبل ${hr} ساعة`;
  const day = Math.floor(hr / 24);
  if (day < 30) return `قبل ${day} يوم`;
  const month = Math.floor(day / 30);
  return month < 12 ? `قبل ${month} شهر` : `قبل ${Math.floor(month / 12)} سنة`;
}

function replyItemHtml(reply) {
  return `<li class="reply">
        <div class="reply-head"><span class="reply-name">${escapeHtml(reply.display_name || 'عضو')}</span><span class="reply-time">${timeAgoText(reply.created_at)}</span></div>
        <div class="reply-text">${escapeHtml(reply.text).replace(/\n/g, '<br>')}</div>
      </li>`;
}

function repliesHtml(post) {
  const replies = post.replies || [];
  const total = post.reply_count || replies.length;
  const shown = replies.slice(0, REPLY_PREVIEW);
  const rest = replies.slice(REPLY_PREVIEW);
  const counter = total > 0 ? `<span class="replies-count">${repliesText(total)}</span>` : '';
  const list = shown.length ? `<ul class="reply-list">${shown.map(replyItemHtml).join('')}</ul>` : '';
  const more = rest.length
    ? `<details class="replies-more"><summary>عرض كل الردود (${total})</summary><ul class="reply-list">${rest.map(replyItemHtml).join('')}</ul></details>`
    : '';
  return `<section class="replies">
        <div class="replies-head">${counter}</div>
        ${list}
        ${more}
        <form class="reply-box" data-post="${post.short_code || ''}" data-post-id="${post.id}">
          <textarea rows="2" maxlength="1000" placeholder="اكتب ردك…" aria-label="اكتب ردك"></textarea>
          <button type="submit">أرسل الرد</button>
        </form>
      </section>`;
}

function readerShell({ origin, url, title, ogTitle, imageAlt, description, image, heading, sub, author, posts, cta, authorId, rootId }) {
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
      ${post.chapter_label ? `<h2 class="chapter-title">${escapeHtml(post.chapter_label)}</h2>` : ''}
      ${paragraphsHtml(post.text)}
      ${post.image_at ? `<img class="chapter-img" src="${origin}/api/post-image/${post.id}?v=${post.image_at}" alt="">` : ''}
      ${nav}
      ${repliesHtml(post)}
    </article>`;
    })
    .join('\n    ');

  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>${escapeHtml(ogTitle || title)} — لمتنا</title>
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="canonical" href="${escapeHtml(url)}">
  <meta property="og:url" content="${escapeHtml(url)}">
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="لمتنا">
  <meta property="og:title" content="${escapeHtml(ogTitle || title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:image" content="${escapeHtml(image)}">
  <meta property="og:image:secure_url" content="${escapeHtml(image)}">
  <meta property="og:image:type" content="image/png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="og:image:alt" content="${escapeHtml(imageAlt || title)}">
  <meta property="og:locale" content="ar_EG">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(title)}">
  <meta name="twitter:description" content="${escapeHtml(description)}">
  <meta name="twitter:image" content="${escapeHtml(image)}">
  <meta name="theme-color" content="#f59e0b">
  <link rel="icon" href="/icons/icon-192.png">
  <style>
    :root { --bg:#fef7ec; --card:#fff; --ink:#241c12; --muted:#7a6a56; --brand:#f59e0b; --brand-dark:#b45309; --line:#f0e2cd; color-scheme:light dark; }
    @media (prefers-color-scheme: dark) {
      :root { --bg:#141210; --card:#1e1a16; --ink:#f3e9db; --muted:#b8a894; --brand:#f59e0b; --brand-dark:#f7b955; --line:#332b24; }
      body { background:radial-gradient(1200px 600px at 50% -10%, #1c1712 0%, var(--bg) 55%); }
      .join { border-color:#3d342b; }
      .reply-box textarea { background:#241f1a; border-color:#3d342b; }
      .chain-nav a { background:#241f1a; border-color:#3d342b; }
    }
    html[data-theme="dark"] { --bg:#141210; --card:#1e1a16; --ink:#f3e9db; --muted:#b8a894; --brand-dark:#f7b955; --line:#332b24; }
    * { box-sizing:border-box; }
    body { margin:0; background:radial-gradient(1200px 600px at 50% -10%, #fff3dc 0%, var(--bg) 55%); color:var(--ink);
      font-family:"Segoe UI",Tahoma,"Noto Naskh Arabic",Arial,sans-serif; font-size:17px; line-height:2; }
    .wrap { width:min(680px,100%); margin:0 auto; padding:1.4rem 1.15rem 3rem; }
    @media (min-width:760px) { .wrap { width:min(560px,100%); } }
    .top { display:flex; align-items:center; justify-content:space-between; gap:.6rem; margin-bottom:1rem; }
    .brand { font-weight:700; color:var(--brand-dark); text-decoration:none; font-size:1.05rem; display:inline-flex; align-items:center; justify-content:center; min-width:44px; min-height:44px; padding:.5rem .4rem; margin:-.5rem -.4rem; }
    .join { display:inline-flex; align-items:center; gap:.45rem; min-height:44px; font-size:.9375rem; color:var(--brand-dark); text-decoration:none;
      border:1px solid var(--line-strong,#e6d5bb); border-radius:999px; padding:.5rem 1rem; background:var(--card); }
    h1 { font-size:1.5rem; line-height:1.5; margin:.4rem 0 .2rem; }
    .sub { color:var(--muted); font-size:.9375rem; margin:0 0 1.2rem; }
    .chapter { background:var(--card); border:1px solid var(--line); border-radius:18px; padding:1.15rem 1.1rem; margin:0 0 1rem; }
    .chapter-title { font-size:1.2rem; margin:0 0 .8rem; color:var(--ink); }
    .chapter-title::after { content:''; display:block; width:64px; height:3px; background:var(--brand); margin-top:.5rem; border-radius:2px; }
    .chapter p { margin:0 0 1rem; }
    .chapter p:last-child { margin-bottom:0; }
    .chapter-img { width:100%; border-radius:14px; display:block; margin:.6rem 0; }
    .chapters-hint { color:var(--muted); font-size:.875rem; margin:-.6rem 0 1.2rem; }
    .chain-nav { display:flex; justify-content:space-between; gap:.6rem; margin-top:1.2rem; padding-top:.9rem; border-top:1px dashed var(--line); align-items:center; }
    .chain-nav a.next { margin-inline-start:auto; }
    .reader-top { position: fixed; inset-inline-start: max(.9rem, calc(50% - 340px - 3.7rem)); bottom: calc(1.2rem + env(safe-area-inset-bottom, 0px)); width: 48px; height: 48px; display: grid; place-items: center; border-radius: 999px; border: 1px solid var(--line); background: var(--card); color: var(--ink); box-shadow: 0 6px 18px rgba(43, 33, 24, .18); font-size: 1.25rem; cursor: pointer; z-index: 15; }
    .reader-top[hidden] { display: none; }
    .cover-admin { display: flex; flex-wrap: wrap; gap: .5rem; align-items: center; justify-content: center; margin: 1rem 0; }
    .cover-admin[hidden] { display: none; }
    .cover-btn { min-height: 44px; padding: .6rem 1rem; border-radius: 12px; border: 1px solid var(--line); background: var(--card); color: var(--ink); font-weight: 700; font-size: .9375rem; cursor: pointer; }
    .cover-note { color: var(--muted); font-size: .875rem; }
    .chain-nav a.prev { margin-inline-end:auto; }
    .chain-nav a { color:var(--brand-dark); text-decoration:none; border:1px solid var(--line); border-radius:999px; padding:.35rem .95rem; background:var(--bg); }
    .join-avatar { width:28px; height:28px; border-radius:50%; background:var(--brand-soft,#fde9c8); color:#7a4b0a;
      display:inline-flex; align-items:center; justify-content:center; font-weight:700; font-size:.9375rem; overflow:hidden; flex:0 0 auto; }
    .join-avatar img { width:100%; height:100%; object-fit:cover; }
    .cta { margin-top:1.4rem; text-align:center; color:var(--muted); font-size:.9375rem; }
    .cta a { display:inline-block; margin-top:.6rem; background:var(--brand); color:#241c12; font-weight:700;
      text-decoration:none; border-radius:999px; padding:.6rem 1.3rem; }
    .replies { margin-top:1.2rem; padding-top:1rem; border-top:1px solid var(--line); }
    .replies-count { color:var(--brand-dark); font-size:.9375rem; font-weight:700; }
    .reply-list { list-style:none; margin:.6rem 0 0; padding:0; }
    .reply { padding:.55rem 0; border-bottom:1px dashed var(--line); }
    .reply:last-child { border-bottom:0; }
    .reply-head { display:flex; gap:.5rem; align-items:baseline; }
    .reply-name { font-weight:700; font-size:.9375rem; }
    .reply-time { color:var(--muted); font-size:.875rem; }
    .reply-text { font-size:1rem; line-height:1.9; color:var(--ink); }
    .replies-more summary { cursor:pointer; color:var(--brand-dark); font-size:.9375rem; margin-top:.5rem; }
    .reply-box { margin-top:.9rem; display:flex; flex-direction:column; gap:.5rem; }
    .reply-box textarea { font-family:inherit; font-size:1rem; line-height:1.8; padding:.6rem .7rem; border:1px solid var(--line); border-radius:12px; background:var(--card); color:var(--ink); resize:vertical; }
    .reply-box button { align-self:flex-start; min-height:44px; padding:.55rem 1.2rem; border:0; border-radius:999px; background:var(--brand); color:#241c12; font-family:inherit; font-size:.9375rem; font-weight:700; cursor:pointer; }
    footer { margin-top:2rem; color:var(--muted); font-size:.875rem; text-align:center; }
    footer a { color:var(--muted); display:inline-flex; align-items:center; min-height:44px; padding:0 4px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="top">
      <a class="brand" href="${origin}/">لمتنا</a>
      <a class="join" id="reader-join" href="${origin}/">دخول</a>
    </div>
    <h1>${escapeHtml(heading)}</h1>
    ${sub ? `<p class="sub">${escapeHtml(sub)}</p>` : ''}

    ${body}
    <div class="cta" id="reader-cta">${escapeHtml(cta)}<br><a href="${origin}/">إنشاء حساب</a></div>
    <div class="cover-admin" id="cover-admin" data-author="${escapeHtml(authorId || '')}" data-root="${escapeHtml(rootId || '')}" hidden>
      <button class="cover-btn" id="cover-change" type="button">تغيير الغلاف</button>
      <input type="file" id="cover-file" accept="image/jpeg,image/png,image/webp" hidden>
      <span class="cover-note" id="cover-note">صورة JPG أو PNG أو WebP، حتى 5 ميجابايت</span>
    </div>
    <footer>لمتنا - مساحتك الحرة · <a href="${origin}/about.html">من نحن</a> · <a href="${origin}/rules.html">القواعد</a> · <a href="${origin}/privacy.html">الخصوصية</a></footer>
  </div>
  <button id="reader-top" class="reader-top" type="button" aria-label="إلى الأعلى" title="إلى الأعلى" hidden>↑</button>
  <script src="/reader.js?v=5" defer></script>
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
    `SELECT p.id, p.short_code, p.text, p.created_at, p.series_title, p.chapter_title, u.id AS author_id, u.display_name, u.private_account,
            (SELECT pi.updated_at FROM post_images pi WHERE pi.post_id = p.id) AS image_at
     FROM posts p JOIN users u ON u.id = p.user_id
     WHERE (p.id = ? OR p.parent_id = ?) AND p.deleted_at IS NULL AND p.hidden = 0 AND u.private_account = 0
     ORDER BY p.created_at ASC`
  )
    .bind(root.id, root.id)
    .all();
  const posts = (chain.results || []).filter((item) => item.text && item.text.trim());
  if (!posts.length) return null;

  // الردود: بتتجهّز على السيرفر عشان الزائر يشوفها من غير حساب و تتحسب في البحث
  const ids = posts.map((item) => item.id);
  if (ids.length) {
    const placeholders = ids.map(() => '?').join(',');
    const { results: replyRows } = await env.DB.prepare(
      `SELECT r.post_id, r.text, r.created_at, u.display_name
       FROM replies r JOIN users u ON u.id = r.user_id
       WHERE r.post_id IN (${placeholders}) AND r.deleted_at IS NULL AND u.private_account = 0
       ORDER BY r.created_at ASC`
    )
      .bind(...ids)
      .all();
    const byPost = new Map();
    for (const row of replyRows || []) {
      if (!byPost.has(row.post_id)) byPost.set(row.post_id, []);
      byPost.get(row.post_id).push(row);
    }
    for (const item of posts) {
      const list = byPost.get(item.id) || [];
      item.replies = list;
      item.reply_count = list.length;
    }
  }

  const isSeries = posts.length > 1;
  const rootCode = root.short_code || code;
  const url = isSeries ? `${origin}/s/${rootCode}` : `${origin}/p/${code}`;
  const first = posts[0];
  // العنوان = أول سطر من الفصل، الوصف = النص اللي بعده (عشان ما يبقاش عنوان مكرر مرتين في الكارت)
  const firstLine = (first.text.split('\n').find((line) => line.trim()) || '').trim();
  const seriesTitle = (first.series_title || '').trim();
  const firstChapter = (first.chapter_title || '').trim();
  const heading = seriesTitle || titleFromText(firstLine, isSeries ? 90 : 120);
  const bodyText = seriesTitle
    ? first.text.trim()
    : first.text.slice(first.text.indexOf(firstLine) + firstLine.length).trim();
  const description = descriptionFromText(bodyText, 100) || `فصل من ${first.display_name} — لمتنا`;
  const ogTitle = seriesTitle && firstChapter ? `${seriesTitle}: ${firstChapter}` : heading;
  const withImage = posts.find((item) => item.image_at);
  // v= في رابط الكارت بيجبر فيسبوك و تيليجرام و واتساب يعيدوا سحب الصورة
  // بدل ما يفضلوا على نسخة قديمة مخزّنة عندهم
  const CARD_V = '10';
  const image = withImage
    ? `${origin}/api/post-image/${withImage.id}?v=${withImage.image_at}`
    : `${origin}/api/series/card?c=${rootCode}&v=${CARD_V}`;
  const totalReplies = posts.reduce((sum, item) => sum + (item.reply_count || 0), 0);
  const imageAlt = seriesTitle ? `${seriesTitle} — ${firstChapter || 'فصل'}` : heading;

  // صفحة فصل معيّن (/p/<code> مش الجذر): الميتاداتا بتاعة الفصل ده، مش الجذر
  const chapterPost = isSeries && code !== rootCode ? posts.find((item) => item.short_code === code || item.id === code) : null;
  const chapterIndex = chapterPost ? posts.indexOf(chapterPost) : -1;
  const chapterName = chapterPost ? (chapterPost.chapter_title || '').trim() : '';
  const pageUrl = chapterPost ? `${origin}/p/${code}` : url;
  const pageTitle = chapterPost
    ? (seriesTitle ? `${seriesTitle}: ${chapterName || `الفصل ${chapterIndex + 1}`}` : heading)
    : ogTitle;
  const pageDescription = chapterPost
    ? (descriptionFromText(chapterPost.text.trim(), 100) || description)
    : description;
  const pageImage = chapterPost ? `${origin}/api/series/card?c=${code}&v=${CARD_V}` : image;
  const pageImageAlt = chapterPost
    ? (seriesTitle ? `${seriesTitle} — ${chapterName || `الفصل ${chapterIndex + 1}`}` : heading)
    : imageAlt;
  const isSiteAccount = (first.display_name || '').trim() === 'لمتنا';
  const byline = isSiteAccount ? '' : `${first.display_name} · `;
  // رقم الفصل في السطر الفرعي لازم يتبع الفصل المطلوب، مش يفضل «الفصل 1» على طول
  const requestedChapterNumber = chapterPost ? chapterIndex + 1 : 1;
  const sub = seriesTitle
    ? `${byline}الفصل ${requestedChapterNumber} من «${seriesTitle}»${totalReplies ? ` · ${repliesText(totalReplies)}` : ''}`
    : `${byline}${posts.length > 1 ? chaptersText(posts.length) : 'منشور على لمتنا'}${totalReplies ? ` · ${repliesText(totalReplies)}` : ''}${posts.length > 1 ? ' · تنقّل بين الفصول من أسفل كل فصل' : ''}`;
  const cta = 'للرد أو المتابعة، أنشئ حساباً.';
  posts.forEach((item, index) => {
    const chapterName = (item.chapter_title || '').trim();
    item.chapter_label = posts.length > 1
      ? (chapterName ? `الفصل ${index + 1}: ${chapterName}` : `الفصل ${index + 1}`)
      : (chapterName || '');
  });

  return new Response(
    readerShell({ origin, url: pageUrl, title: heading, ogTitle: pageTitle, imageAlt: pageImageAlt, description: pageDescription, image: pageImage, heading, sub, posts, cta, authorId: first.author_id, rootId: root.id }),
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300, s-maxage=300' } }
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

const NEWS_REFRESH_MIN_MS = 10 * 60 * 1000;

/** تحديث الأخبار مرة كل 10 دقائق على الأكثر، مهما تكرر تشغيل الـcron. */
async function refreshNewsIfStale(env) {
  const row = await env.DB.prepare('SELECT max(fetched_at) AS t FROM news_cache').first().catch(() => null);
  const last = Number(row?.t || 0);
  if (Date.now() - last < NEWS_REFRESH_MIN_MS) return;
  await refreshNews(env);
}

export default {
  // تحديث دوري للأخبار (كل 15 دقيقة) عشان الكاش يفضل طازج.
  async scheduled(event, env, ctx) {
    // المنشورات المجدولة: تُنشر أول ما يحين وقتها (الـcron كل دقيقة)
    ctx.waitUntil(publishDueScheduled(env).catch(() => {}));
    // الأخبار: تُحدَّث كل 10 دقائق كحد أقصى، حتى مع تشغيل الـcron كل دقيقة
    ctx.waitUntil(refreshNewsIfStale(env).catch(() => {}));
    // اللمة الأسبوعية: تذكيرات قبلها بيوم و قبلها ساعة، و فتح الغرفة في ميعادها
    ctx.waitUntil(maybeSendNadwaReminders(env).catch(() => {}));
    ctx.waitUntil(maybeOpenNadwaRoom(env).catch(() => {}));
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
  const roomCode = next ? await nadwaRoomCode(env, next.dateKey) : '';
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
      ${phase === 'live' && roomCode
        ? `<a class="btn primary" href="/#room/${escapeHtml(roomCode)}">ادخل اللمة</a>`
        : phase === 'live'
          ? '<button class="btn primary" type="button" disabled>الغرفة تُفتح الآن — حدّث الصفحة بعد دقيقة</button>'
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
