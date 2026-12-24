// راوتر الـAPI: كل الطلبات تحت /api/
import { seriesCardPng } from './card.js';
import { chaptersText } from './count.js';
import { sendPushToUser, pushPublicKey } from './push.js';
import { maybeOpenNadwaRoom } from './nadwa.js';
import {
  json,
  fail,
  readJson,
  HttpError,
  now,
  newId,
  normalizeHandle,
  cleanText,
  cleanTextOptional,
  validName,
  validCode,
  validUsername,
  normalizeUsername,
  requireRate,
} from './util.js';
import {
  hashCode,
  verifyCode,
  signSession,
  readSession,
  tokenFrom,
  sessionCookie,
  clearCookie,
} from './auth.js';
import { NEWS_CATEGORIES, NEWS_SOURCES, getNewsSettings, getTrends, newsFor, recordNewsClick, refreshNews } from './news.js';
import { nadwaInfo, nadwaSettingsUpdate, nadwaReaderSignup, nadwaReaderDelete, nadwaReaders, nadwaArchive, maybeSendNadwaReminders } from './nadwa.js';

const POST_MAX = 20000;           // أقصى طول منشور جوه سلسلة (فصول الكتب)
const PLAIN_POST_MAX = 1000;      // أقصى طول منشور عادي بدون سلسلة
const CHAPTERS_PER_DAY = 10;      // أقصى عدد فصول في اليوم لأي حساب
const SERIES_COVER_MAX_BYTES = 5 * 1024 * 1024;   // حد غلاف السلسلة: 5 ميجابايت
const SERIES_COVER_MAX_B64 = Math.ceil((SERIES_COVER_MAX_BYTES * 4) / 3);

// بداية اليوم الحالي بتوقيت القاهرة (مللي ثانية UTC)
function cairoDayStartMs(nowMs = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(new Date(nowMs));
  const [y, m, d] = parts.split('-').map(Number);
  // منتصف ليل القاهرة = منتصف ليل UTC ناقص الإزاحة الحالية
  const guess = Date.UTC(y, m - 1, d, 0, 0, 0);
  const offsetText = new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', timeZoneName: 'shortOffset' })
    .formatToParts(new Date(guess)).find((p) => p.type === 'timeZoneName')?.value || 'GMT+2';
  const match = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(offsetText);
  const offsetMs = match ? (match[1] === '-' ? -1 : 1) * ((Number(match[2]) * 60 + Number(match[3] || 0)) * 60000) : 7200000;
  return guess - offsetMs;
}
// D1 بحد 2,000,000 بايت للصف، و base64 بياخد 1.37 من حجم الصورة تقريباً.
// فالسقف على طول النص المخزّن نفسه، مش على حجم الصورة بس.
const POST_IMAGE_MAX_B64 = 1600000;      // ≈ 1.2 ميجا صورة بعد الترميز
const AUDIO_MAX_MS = 3 * 60 * 1000;       // 3 دقائق: كفاية لتعليق صوتي كامل و حجمه صغير
const AUDIO_MAX_BYTES = 6 * 1024 * 1024;  // 3 دقائق opus بحوالي 32 كيلوبت ≈ 0.7 ميجا
const VIDEO_MAX_MS = 60 * 1000;          // أقصى مدة: 60 ثانية
const VIDEO_MAX_BYTES = 9 * 1024 * 1024; // سقف السيرفر الصارم (المتصفح بيطلع 6-8 ميجا)
const DAY_MS = 24 * 60 * 60 * 1000;
const VERIFY_WARN_DAYS = 7;        // آخر أسبوع: تحذير قبل ما الشارة تختفي
const VERIFY_PRICE_EGP = null;     // لسه لا يوجد تحصيل — السعر بيتحدد لما نختار طريقة الدفع
const REPLY_MAX = 500;
const THREAD_MAX = 100;        // أقصى عدد منشورات في التسلسل الواحد
const BIO_MAX = 300;
const COVER_MAX_BYTES = 500 * 1024;   // أقصى حجم لصورة الغلاف
const COVER_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

const AVATAR_MAX_BYTES = 200 * 1024;

const AVATAR_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

/**
 * رابط الصورة مربوط بـupdated_at، فأي تغيير في الصورة بيغيّر الرابط نفسه.
 * كده لا يوجد متصفح أو كاش يقدر يعرض صورة قديمة أو 404 قديم بعد الرفع.
 */
const avatarUrlSql = (expr) =>
  `(SELECT '/api/avatar/' || ${expr} || '?v=' || a.updated_at FROM avatars a WHERE a.user_id = ${expr})`;

/* ------------------------------------------------------------------ */
/* الجلسة و الهوية                                                     */
/* ------------------------------------------------------------------ */

/** حد السرعة — بيتخطى لصاحب الموقع. */
async function rate(user, env, bucket, limit, windowMs, message) {
  if (user && user.is_owner) return;
  return requireRate(env, bucket, limit, windowMs, message);
}

async function currentUser(request, env) {
  const token = tokenFrom(request);
  if (!token) return null;
  const session = await readSession(token, env.SESSION_SECRET);
  if (!session) return null;
  return env.DB.prepare(
    `SELECT id, handle, username, display_name, bio, created_at, role, status, hidden_from_stats, is_owner, can_series, private_account, dm_policy, notify_prefs, ((users.is_owner = 1 OR users.verified = 1 OR EXISTS(SELECT 1 FROM verifications v WHERE v.user_id = users.id AND v.status = 'active' AND v.period_end > (strftime('%s','now') * 1000)))) AS verified, ${BADGE_SQL('users')} AS badge, deleted_at
     FROM users WHERE id = ?`
  )
    .bind(session.uid)
    .first();
}

async function requireUser(request, env) {
  const user = await currentUser(request, env);
  if (!user || user.deleted_at) throw new HttpError(401, 'unauthorized', 'يجب تسجيل الدخول أولًا.');
  if (user.status === 'banned') throw new HttpError(403, 'banned', 'الحساب موقوف نهائيًا.');
  return user;
}

async function requireActiveUser(request, env) {
  const user = await requireUser(request, env);
  if (user.status === 'suspended') {
    throw new HttpError(403, 'suspended', 'الحساب موقوف مؤقتًا. لا يمكنك النشر الآن.');
  }
  return user;
}

async function requireAdmin(request, env) {
  const user = await requireUser(request, env);
  if (user.role !== 'admin') throw new HttpError(403, 'forbidden', 'هذا إجراء إداري.');
  return user;
}

/** أول أدمن: لو لا يوجد أدمن خالص، أقدم حساب بياخده. بيشتغل مرة واحدة بس. */
async function ensureFirstAdmin(env) {
  const admin = await env.DB.prepare("SELECT id FROM users WHERE role = 'admin' AND deleted_at IS NULL LIMIT 1").first();
  if (admin) return;
  const oldest = await env.DB.prepare(
    'SELECT id FROM users WHERE deleted_at IS NULL ORDER BY created_at ASC LIMIT 1'
  ).first();
  if (oldest) {
    await env.DB.prepare("UPDATE users SET role = 'admin' WHERE id = ?").bind(oldest.id).run();
  }
}

const isHttps = (request) => new URL(request.url).protocol === 'https:';

/* ------------------------------------------------------------------ */
/* رابط الدعوة                                                          */
/* ------------------------------------------------------------------ */

const INVITE_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

function makeInviteCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  let out = '';
  for (const b of bytes) out += INVITE_ALPHABET[b % INVITE_ALPHABET.length];
  return out;
}

/** كود الدعوة بيتعمل مرة واحدة و بيفضل ثابت للمستخدم. */
async function ensureInviteCode(env, userId) {
  const row = await env.DB.prepare('SELECT invite_code FROM users WHERE id = ?').bind(userId).first();
  if (row?.invite_code) return row.invite_code;
  for (let i = 0; i < 6; i++) {
    const code = makeInviteCode();
    try {
      await env.DB.prepare('UPDATE users SET invite_code = ? WHERE id = ? AND invite_code IS NULL')
        .bind(code, userId)
        .run();
    } catch {
      continue; // تصادم نادر جدًا: كود تاني
    }
    const after = await env.DB.prepare('SELECT invite_code FROM users WHERE id = ?').bind(userId).first();
    if (after?.invite_code) return after.invite_code;
  }
  throw new HttpError(500, 'invite_failed', 'تعذّر إنشاء رابط دعوة الآن.');
}

/** كود الدعوة من رابط حد: بيرجع صاحب الكود لو موجود و نشط، و إلا null. */
async function inviteOwner(env, code) {
  const clean = String(code || '').trim().toLowerCase();
  if (!/^[a-z0-9]{6,16}$/.test(clean)) return null;
  const row = await env.DB.prepare(
    "SELECT id FROM users WHERE invite_code = ? AND deleted_at IS NULL AND status = 'active'"
  )
    .bind(clean)
    .first();
  return row?.id || null;
}

async function myInvite(request, env) {
  const user = await requireUser(request, env);
  const code = await ensureInviteCode(env, user.id);
  const origin = new URL(request.url).origin;
  const total = await env.DB.prepare(
    'SELECT count(*) AS c FROM users WHERE referred_by = ? AND deleted_at IS NULL'
  )
    .bind(user.id)
    .first();
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.display_name, u.username, u.created_at, u.referred_at,
            (SELECT '/api/avatar/' || u.id || '?v=' || a.updated_at FROM avatars a WHERE a.user_id = u.id) AS avatar_url
     FROM users u WHERE u.referred_by = ? AND u.deleted_at IS NULL
     ORDER BY u.created_at DESC LIMIT 100`
  )
    .bind(user.id)
    .all();
  return json({
    code,
    link: `${origin}/?ref=${code}`,
    count: total?.c || 0,
    invitees: (results || []).map((row) => ({
      id: row.id,
      name: row.display_name,
      badge: row.badge || null,
      username: row.username,
      joined_at: row.created_at,
      avatar: row.avatar_url || null,
    })),
  });
}

async function login(request, env) {
  // من غير أي بيانات عن الجهاز أو العنوان: حد عام لمحاولات الدخول بس
  await requireRate(env, 'login:all', 200, 10 * 60 * 1000, 'محاولات دخول كثيرة. انتظر 10 دقائق.');

  const body = await readJson(request);
  const code = validCode(body.code);
  // الدخول باسم المستخدم (بـ@ أو من غيره). الاسم الظاهر مقبول كمان
  // بس بشرط يكون فريد، و إلا بنطلب اسم المستخدم.
  const identifier = String(body.username ?? body.name ?? '').trim();
  if (!identifier) throw new HttpError(400, 'bad_username', 'اكتب اسم المستخدم.');

  const asUsername = normalizeUsername(identifier);
  const asName = normalizeHandle(identifier);
  const found = await env.DB.prepare(
    `SELECT u.id, u.handle, u.username, u.display_name, u.bio, u.code_hash, u.role, u.status, ((u.is_owner = 1 OR u.verified = 1 OR EXISTS(SELECT 1 FROM verifications v WHERE v.user_id = u.id AND v.status = 'active' AND v.period_end > (strftime('%s','now') * 1000)))) AS verified,
            u.deleted_at,
            (SELECT count(*) FROM avatars a WHERE a.user_id = u.id) AS has_avatar,
            (SELECT '/api/avatar/' || u.id || '?v=' || a.updated_at FROM avatars a WHERE a.user_id = u.id) AS avatar_url
     FROM users u WHERE u.username = ?1 OR u.handle = ?2
     ORDER BY (u.username = ?1) DESC LIMIT 2`
  )
    .bind(asUsername, asName)
    .all();
  const rows = found.results || [];
  const existing = rows[0] || null;

  let user;
  if (existing) {
    await requireRate(env, `login-user:${existing.id}`, 10, 10 * 60 * 1000, 'محاولات كثيرة على هذا الحساب.');
    if (existing.deleted_at) throw new HttpError(403, 'deleted', 'تم حذف هذا الحساب.');
    if (existing.status === 'banned') throw new HttpError(403, 'banned', 'الحساب موقوف نهائيًا.');
    const ok = await verifyCode(code, existing.code_hash);
    if (!ok) throw new HttpError(401, 'wrong_code', 'اسم المستخدم أو الرمز غير صحيح.');
    await env.DB.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?')
      .bind(now(), existing.id)
      .run();
    user = {
      id: existing.id,
      handle: existing.handle,
      username: existing.username,
      display_name: existing.display_name,
      bio: existing.bio,
      role: existing.role,
      status: existing.status,
      verified: existing.verified,
      has_avatar: existing.has_avatar > 0,
      avatar_url: existing.avatar_url || null,
    };
  } else {
    const displayName = validName(body.name);
    const username = validUsername(body.username);
    const invitedBy = await inviteOwner(env, body.invite);
    const taken = await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(username).first();
    if (taken) throw new HttpError(409, 'username_taken', 'اسم المستخدم هذا مستخدم بالفعل. جرّب اسمًا آخر.');
    const id = newId();
    const ts = now();
    const codeHash = await hashCode(code);
    const isFirst = !(await env.DB.prepare('SELECT id FROM users LIMIT 1').first());
    // الحساب الجديد يُنشأ و يتابع الحساب الرسمي في معاملة واحدة.
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO users (id, handle, username, display_name, bio, code_hash, created_at, last_seen_at, role, referred_by, referred_at)
         VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?)`
      ).bind(
        id,
        normalizeHandle(displayName),
        username,
        displayName,
        codeHash,
        ts,
        ts,
        isFirst ? 'admin' : 'user',
        invitedBy && invitedBy !== id ? invitedBy : null,
        invitedBy && invitedBy !== id ? ts : null
      ),
      env.DB.prepare(
        `INSERT OR IGNORE INTO follows (follower_id, followee_id, created_at)
         SELECT ?, id, ? FROM users WHERE badge = 'official' AND deleted_at IS NULL`
      ).bind(id, ts),
    ]);
    user = {
      id,
      handle: normalizeHandle(displayName),
      username,
      display_name: displayName,
      bio: '',
      role: isFirst ? 'admin' : 'user',
      status: 'active',
      verified: 0,
      has_avatar: 0,
      avatar_url: null,
    };
  }

  await ensureFirstAdmin(env);
  const fresh = await env.DB.prepare('SELECT role FROM users WHERE id = ?').bind(user.id).first();
  if (fresh?.role) user.role = fresh.role;

  const token = await signSession(user.id, env.SESSION_SECRET);
  const cookie = sessionCookie(token, { secure: isHttps(request) });
  return json({ user: publicUser(user), token, new_account: !existing }, 200, { 'set-cookie': cookie });
}

function publicUser(user, extra = {}) {
  return {
    id: user.id,
    name: user.display_name,
    bio: user.bio || '',
    handle: user.handle,
    username: user.username || null,
    role: user.role || 'user',
    status: user.status || 'active',
    verified: !!user.verified,
    badge: user.badge || null,
    avatar: user.avatar_url || (user.has_avatar ? `/api/avatar/${user.id}` : null),
    cover_url: user.cover_url || null,
    ...extra,
  };
}

/* ------------------------------------------------------------------ */
/* الملف الشخصي                                                        */
/* ------------------------------------------------------------------ */

async function getMe(request, env) {
  const user = await requireUser(request, env);
  const [stats, avatar, cover] = await Promise.all([
    env.DB.prepare(
      `SELECT
         (SELECT count(*) FROM posts WHERE user_id = ?1 AND deleted_at IS NULL AND hidden = 0) AS posts,
         (SELECT count(*) FROM replies WHERE user_id = ?1 AND deleted_at IS NULL) AS replies,
         (SELECT count(*) FROM likes l JOIN posts p ON p.id = l.post_id
            WHERE p.user_id = ?1 AND p.deleted_at IS NULL) AS likes_received,
         (SELECT count(*) FROM likes WHERE user_id = ?1) AS likes_given,
         (SELECT count(*) FROM saved WHERE user_id = ?1) AS saved,
         (SELECT count(*) FROM blocks WHERE blocker_id = ?1) AS blocked`
    )
      .bind(user.id)
      .first(),
    env.DB.prepare('SELECT updated_at FROM avatars WHERE user_id = ?').bind(user.id).first(),
    env.DB.prepare('SELECT updated_at FROM covers WHERE user_id = ?').bind(user.id).first(),
  ]);
  return json({
    user: publicUser(
      {
        ...user,
        has_avatar: avatar ? 1 : 0,
        avatar_url: avatar ? `/api/avatar/${user.id}?v=${avatar.updated_at}` : null,
        cover_url: cover ? `/api/cover/${user.id}?v=${cover.updated_at}` : null,
      },
      {
        stats,
        avatar_version: avatar?.updated_at || 0,
        cover_version: cover?.updated_at || 0,
        private_account: user.private_account ? 1 : 0,
        dm_policy: user.dm_policy || 'everyone',
        notify_prefs: user.notify_prefs || null,
      }
    ),
  });
}

async function patchMe(request, env) {
  const user = await requireUser(request, env);
  const body = await readJson(request);
  const fields = [];
  const values = [];

  if (body.display_name !== undefined) {
    const name = validName(body.display_name);
    const handle = normalizeHandle(name);
    const clash = await env.DB.prepare('SELECT id FROM users WHERE handle = ? AND id != ?')
      .bind(handle, user.id)
      .first();
    if (clash) throw new HttpError(409, 'name_taken', 'هذا الاسم مستخدم بالفعل.');
    fields.push('display_name = ?', 'handle = ?');
    values.push(name, handle);
  }
  if (body.username !== undefined) {
    const username = validUsername(body.username);
    const clash = await env.DB.prepare('SELECT id FROM users WHERE username = ? AND id != ?')
      .bind(username, user.id)
      .first();
    if (clash) throw new HttpError(409, 'username_taken', 'اسم المستخدم هذا مستخدم بالفعل. جرّب اسمًا آخر.');
    fields.push('username = ?');
    values.push(username);
  }
  if (body.bio !== undefined) {
    const bio = String(body.bio ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (bio.length > BIO_MAX) throw new HttpError(400, 'bio_too_long', `أقصى طول للنبذة ${BIO_MAX} حرف.`);
    fields.push('bio = ?');
    values.push(bio);
  }
  if (!fields.length) throw new HttpError(400, 'nothing_to_update', 'لا يوجد ما يمكن تعديله.');

  await env.DB.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`)
    .bind(...values, user.id)
    .run();

  const fresh = await env.DB.prepare(
    `SELECT id, handle, username, display_name, bio, role, status, ((users.is_owner = 1 OR users.verified = 1 OR EXISTS(SELECT 1 FROM verifications v WHERE v.user_id = users.id AND v.status = 'active' AND v.period_end > (strftime('%s','now') * 1000)))) AS verified, ${BADGE_SQL('users')} AS badge FROM users WHERE id = ?`
  )
    .bind(user.id)
    .first();
  const avatar = await env.DB.prepare('SELECT updated_at FROM avatars WHERE user_id = ?').bind(user.id).first();
  return json({
    user: publicUser({
      ...fresh,
      has_avatar: avatar ? 1 : 0,
      avatar_url: avatar ? `/api/avatar/${user.id}?v=${avatar.updated_at}` : null,
    }),
  });
}

async function putAvatar(request, env) {
  const user = await requireUser(request, env);
  await rate(user, env, `avatar:${user.id}`, 10, 60 * 60 * 1000, 'تغييرات صورة كثيرة.');

  const body = await readJson(request, AVATAR_MAX_BYTES * 2);
  const dataUrl = String(body.data_url || '');
  const match = /^data:([a-z/+-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl);
  if (!match) throw new HttpError(400, 'bad_image', 'يجب أن تكون الصورة data URL بصيغة base64.');
  const mime = match[1].toLowerCase();
  if (!AVATAR_MIMES.has(mime)) throw new HttpError(400, 'bad_image', 'الصيغ المسموحة: PNG أو JPEG أو WebP أو GIF.');

  // الحجم الحقيقي = طول البايتات المفكوكة، مش طول النص
  const b64 = match[2];
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  const byteLength = Math.floor((b64.length * 3) / 4) - padding;
  if (byteLength > AVATAR_MAX_BYTES) {
    throw new HttpError(413, 'image_too_large', 'أقصى حجم للصورة 200 كيلوبايت.');
  }

  const ts = now();
  await env.DB.prepare(
    `INSERT INTO avatars (user_id, mime, data_b64, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET mime = excluded.mime, data_b64 = excluded.data_b64,
       updated_at = excluded.updated_at`
  )
    .bind(user.id, mime, b64, ts)
    .run();
  return json({ ok: true, avatar_version: ts });
}

async function getAvatar(env, userId, request) {
  const row = await env.DB.prepare('SELECT mime, data_b64, updated_at FROM avatars WHERE user_id = ?')
    .bind(userId)
    .first();
  if (!row?.data_b64) return new Response('not found', { status: 404, headers: { 'cache-control': 'no-store' } });

  const etag = `"a${row.updated_at}"`;
  // لا يوجد كاش طويل: الصورة تتأكد من السيرفر كل مرة (etag بيخلي الرد 304 رخيص)
  const fresh = 'private, max-age=0, must-revalidate';
  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers: { etag, 'cache-control': fresh } });
  }
  let bytes;
  try {
    bytes = Uint8Array.from(atob(row.data_b64), (c) => c.charCodeAt(0));
  } catch {
    return new Response('not found', { status: 404, headers: { 'cache-control': 'no-store' } });
  }
  return new Response(bytes, {
    headers: {
      'content-type': row.mime,
      'cache-control': fresh,
      etag,
      'x-content-type-options': 'nosniff',
    },
  });
}

/* ------------------------------------------------------------------ */
/* الخط الزمني                                                          */
/* ------------------------------------------------------------------ */

/** تعبير SQL موحّد للشارة: القيمة المخزّنة، أو الإدارة، أو التوثيق القديم. */
const BADGE_SQL = (a) => `CASE WHEN ${a}.badge IS NOT NULL THEN NULLIF(${a}.badge, '') ELSE (CASE WHEN ${a}.role = 'admin' THEN 'admin' WHEN (${a}.is_owner = 1 OR ${a}.verified = 1 OR EXISTS(SELECT 1 FROM verifications v WHERE v.user_id = ${a}.id AND v.status = 'active' AND v.period_end > (strftime('%s','now') * 1000))) THEN 'verified' END) END`;

const POST_COLUMNS = `
  p.id, p.text, p.created_at, p.edited_at, p.user_id, p.parent_id, p.quoted_id, p.repost_of,
  p.pinned, p.hidden, p.short_code, p.series_title, p.chapter_title,
  u.display_name AS author_name, u.handle AS author_handle, u.username AS author_username, u.is_owner AS author_owner,
  ((u.is_owner = 1 OR u.verified = 1 OR EXISTS(SELECT 1 FROM verifications v WHERE v.user_id = u.id AND v.status = 'active' AND v.period_end > (strftime('%s','now') * 1000)))) AS author_verified,
  ${BADGE_SQL('u')} AS author_badge,
  (SELECT count(*) FROM likes l JOIN users lu ON lu.id = l.user_id
     WHERE l.post_id = p.id AND lu.is_owner = 0) AS likes,
  (SELECT count(*) FROM replies r JOIN users ru ON ru.id = r.user_id
     WHERE r.post_id = p.id AND r.deleted_at IS NULL AND ru.is_owner = 0) AS replies,
  (SELECT count(*) FROM posts rp JOIN users rpu ON rpu.id = rp.user_id
     WHERE rp.repost_of = p.id AND rp.deleted_at IS NULL AND rpu.is_owner = 0) AS reposts,
  EXISTS(SELECT 1 FROM likes l2 WHERE l2.post_id = p.id AND l2.user_id = ?1) AS liked,
  EXISTS(SELECT 1 FROM saved s WHERE s.post_id = p.id AND s.user_id = ?1) AS saved,
  EXISTS(SELECT 1 FROM posts rp2 WHERE rp2.repost_of = p.id AND rp2.user_id = ?1 AND rp2.deleted_at IS NULL) AS reposted,
  (SELECT '/api/post-image/' || p.id || '?v=' || pi.updated_at FROM post_images pi WHERE pi.post_id = p.id) AS image_url,
  (SELECT '/api/post-video/' || p.id || '?v=' || pv.created_at FROM post_videos pv WHERE pv.post_id = p.id) AS video_url,
  (SELECT pv.duration_ms FROM post_videos pv WHERE pv.post_id = p.id) AS video_ms,
  (SELECT '/api/post-audio/' || p.id || '?v=' || pa.created_at FROM post_audio pa WHERE pa.post_id = p.id) AS audio_url,
  (SELECT pa.duration_ms FROM post_audio pa WHERE pa.post_id = p.id) AS audio_ms,
  (SELECT pa.peaks FROM post_audio pa WHERE pa.post_id = p.id) AS audio_peaks,
  (SELECT count(*) FROM avatars a WHERE a.user_id = p.user_id) AS has_avatar,
            (SELECT '/api/avatar/' || p.user_id || '?v=' || a.updated_at FROM avatars a WHERE a.user_id = p.user_id) AS avatar_url
`;

/** صورة غلاف البروفايل: نفس أسلوب الصورة الشخصية، بس أكبر شوية. */
async function putCover(request, env) {
  const user = await requireUser(request, env);
  await rate(user, env, `cover:${user.id}`, 10, 60 * 60 * 1000, 'تغييرات غلاف كثيرة.');

  const body = await readJson(request, COVER_MAX_BYTES * 2);
  const dataUrl = String(body.data_url || '');
  const match = /^data:([a-z/+-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl);
  if (!match) throw new HttpError(400, 'bad_image', 'يجب أن تكون الصورة data URL بصيغة base64.');
  const mime = match[1].toLowerCase();
  if (!COVER_MIMES.has(mime)) throw new HttpError(400, 'bad_image', 'الصيغ المسموحة: JPEG أو PNG أو WebP.');

  const b64 = match[2];
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  const byteLength = Math.floor((b64.length * 3) / 4) - padding;
  if (byteLength > COVER_MAX_BYTES) {
    throw new HttpError(413, 'image_too_large', 'أقصى حجم لصورة الغلاف 500 كيلوبايت.');
  }

  const ts = now();
  await env.DB.prepare(
    `INSERT INTO covers (user_id, mime, data_b64, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET mime = excluded.mime, data_b64 = excluded.data_b64,
       updated_at = excluded.updated_at`
  )
    .bind(user.id, mime, b64, ts)
    .run();
  return json({ ok: true, cover_url: `/api/cover/${user.id}?v=${ts}` });
}

async function getCover(env, userId) {
  const row = await env.DB.prepare('SELECT mime, data_b64 FROM covers WHERE user_id = ?').bind(userId).first();
  if (!row) throw new HttpError(404, 'not_found', 'لا يوجد غلاف.');
  const bytes = Uint8Array.from(atob(row.data_b64), (ch) => ch.charCodeAt(0));
  return new Response(bytes, {
    headers: {
      'content-type': row.mime || 'image/jpeg',
      'cache-control': 'private, max-age=0, must-revalidate',
      'x-content-type-options': 'nosniff',
    },
  });
}

/** تبويبات البروفايل: المنشورات، الردود، الوسائط، الإعجابات. */
async function userPosts(request, env, targetId, url) {
  const user = await requireUser(request, env);
  const tab = ['posts', 'replies', 'media', 'likes'].includes(url.searchParams.get('tab'))
    ? url.searchParams.get('tab')
    : 'posts';

  if (tab === 'replies') {
    const { results } = await env.DB.prepare(
      `SELECT r.id, r.text, r.created_at, r.post_id, p.short_code, p.text AS post_text
       FROM replies r JOIN posts p ON p.id = r.post_id
       WHERE r.user_id = ? AND r.deleted_at IS NULL AND p.deleted_at IS NULL
       ORDER BY r.created_at DESC LIMIT 50`
    )
      .bind(targetId)
      .all();
    return json({
      tab,
      replies: (results || []).map((row) => ({
        id: row.id,
        text: row.text,
        created_at: row.created_at,
        post_id: row.post_id,
        post_text: row.post_text || '',
        short_code: row.short_code || '',
      })),
    });
  }

  // ?1 للمشاهد (في POST_COLUMNS)، و ?2 لصاحب البروفايل
  let where = 'p.user_id = ?2 AND p.deleted_at IS NULL AND p.hidden = 0 AND p.parent_id IS NULL';
  let join = '';
  if (tab === 'media') {
    where += ' AND (EXISTS(SELECT 1 FROM post_images pi WHERE pi.post_id = p.id) OR EXISTS(SELECT 1 FROM post_videos pv WHERE pv.post_id = p.id))';
  }
  if (tab === 'likes') {
    join = ' JOIN likes l ON l.post_id = p.id AND l.user_id = ?2';
    where = 'p.deleted_at IS NULL AND p.hidden = 0 AND p.parent_id IS NULL';
  }
  const { results } = await env.DB.prepare(
    `SELECT ${POST_COLUMNS} FROM posts p JOIN users u ON u.id = p.user_id${join}
     WHERE ${where} ORDER BY p.created_at DESC LIMIT 50`
  )
    .bind(user.id, targetId)
    .all();

  const posts = [];
  for (const row of results || []) posts.push(await enrichPost(env, row, user.id));
  return json({ tab, posts });
}

function shapePost(row, viewerId, extra = {}) {
  return {
    id: row.id,
    text: row.text,
    created_at: row.created_at,
    edited_at: row.edited_at || null,
    parent_id: row.parent_id || null,
    kind: row.repost_of ? 'repost' : row.quoted_id ? 'quote' : 'post',
    short_code: row.short_code || null,
    series_title: row.series_title || null,
    chapter_title: row.chapter_title || null,
    author: {
      id: row.user_id,
      name: row.author_name,
      handle: row.author_handle,
      username: row.author_username || null,
      verified: !!row.author_verified,
      badge: row.author_badge || null,
      owner: !!row.author_owner,
      avatar: row.avatar_url || null,
    },
    likes: row.likes,
    replies: row.replies,
    reposts: row.reposts,
    liked: !!row.liked,
    saved: !!row.saved,
    reposted: !!row.reposted,
    pinned: !!row.pinned,
    image: row.image_url || null,
    video: row.video_url || null,
    video_ms: row.video_ms || null,
    audio: row.audio_url || null,
    audio_ms: row.audio_ms || null,
    audio_peaks: row.audio_peaks || '',
    mine: row.user_id === viewerId,
    ...extra,
  };
}

/** يجيب منشور واحد بشكله الكامل (مع الاقتباس و إعادة النشر). */
async function fetchPost(env, id, viewerId) {
  const row = await env.DB.prepare(
    `SELECT ${POST_COLUMNS} FROM posts p JOIN users u ON u.id = p.user_id
     WHERE p.id = ?2 AND p.deleted_at IS NULL AND p.hidden = 0`
  )
    .bind(viewerId, id)
    .first();
  if (!row) return null;
  return enrichPost(env, row, viewerId);
}

async function enrichPost(env, row, viewerId) {
  const post = shapePost(row, viewerId);
  if (row.quoted_id) {
    const quoted = await fetchPost(env, row.quoted_id, viewerId);
    post.quoted = quoted || null;
  }
  if (row.repost_of) {
    const original = await fetchPost(env, row.repost_of, viewerId);
    post.original = original || null;
  }
  return post;
}

async function getWall(request, env, url) {
  const user = await requireUser(request, env);
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 30, 1), 50);
  const before = Number(url.searchParams.get('before')) || null;
  const tab = url.searchParams.get('tab') === 'following' ? 'following' : 'you';

  const blocked = await env.DB.prepare(
    'SELECT blocked_id FROM blocks WHERE blocker_id = ?1 UNION SELECT blocker_id FROM blocks WHERE blocked_id = ?1'
  )
    .bind(user.id)
    .all();
  const blockedIds = (blocked.results || []).map((r) => r.blocked_id);
  const blockFilter = blockedIds.length
    ? ` AND p.user_id NOT IN (${blockedIds.map((_, i) => `?${i + 3}`).join(',')})`
    : '';

  // ترتيب الـbindings: viewer، قبل-تاريخ، المحجوبين، ثم الحد
  const binds = [user.id];
  binds.push(before || Number.MAX_SAFE_INTEGER);
  binds.push(...blockedIds);

  const limitIdx = blockedIds.length + 3;
  const sql = tab === 'following'
    ? `SELECT ${POST_COLUMNS} FROM posts p JOIN users u ON u.id = p.user_id
     WHERE p.deleted_at IS NULL AND p.hidden = 0 AND p.parent_id IS NULL
       AND p.created_at < ?2${blockFilter}
       AND p.user_id IN (SELECT followee_id FROM follows WHERE follower_id = ?1)
     ORDER BY p.created_at DESC LIMIT ?${limitIdx}`
    : `SELECT ${POST_COLUMNS} FROM posts p JOIN users u ON u.id = p.user_id
     WHERE p.deleted_at IS NULL AND p.hidden = 0 AND p.parent_id IS NULL
       AND p.created_at < ?2${blockFilter}
       AND (u.private_account = 0 OR u.id = ?1 OR EXISTS(SELECT 1 FROM follows f WHERE f.follower_id = ?1 AND f.followee_id = u.id))
     ORDER BY p.created_at DESC LIMIT ?${limitIdx}`;
  const { results } = await env.DB.prepare(sql)
    .bind(...binds, limit)
    .all();

  let rows = results || [];
  const posts = [];
  for (const row of rows) {
    const post = await enrichPost(env, row, user.id);
    // أول منشور في التسلسل: نجيب باقي السلسلة
    if (!row.repost_of) {
      const children = await env.DB.prepare(
        `SELECT ${POST_COLUMNS} FROM posts p JOIN users u ON u.id = p.user_id
         WHERE p.parent_id = ?2 AND p.deleted_at IS NULL AND p.hidden = 0
         ORDER BY p.created_at ASC LIMIT ?3`
      )
        .bind(user.id, row.id, THREAD_MAX)
        .all();
      if (children.results?.length) {
        post.thread = [];
        for (const child of children.results) {
          post.thread.push(await enrichPost(env, child, user.id));
        }
      }
    }
    posts.push(post);
  }
  // ترتيب زمني نهائي بعد الإثراء: منشورات إعادة النشر بتاخد وقت الأصل، فلازم نرتّب على الوقت المعروض.
  posts.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
  return json({
    posts,
    tab,
    next_before: posts.length === limit ? posts[posts.length - 1].created_at : null,
  });
}

/* ------------------------------------------------------------------ */
/* الوسوم (#)                                                          */
/* ------------------------------------------------------------------ */

// وسم = # ثم حرف أو رقم أو _ (حرفان على الأقل)، ولا يُسبق بحرف أو رقم أو #
const TAG_RE = /(^|[^\p{L}\p{N}_#])#([\p{L}\p{N}_]{2,40})/gu;

/** يستخرج الوسوم من نص المنشور بعد توحيد الحروف مثل أسماء المستخدمين. */
function extractTags(text) {
  const out = new Set();
  for (const m of String(text || '').matchAll(TAG_RE)) {
    const tag = normalizeUsername(m[2]);
    if (tag.length >= 2) out.add(tag);
  }
  return [...out].slice(0, 10);
}

/** يحفظ وسوم المنشور في الفهرس. */
async function saveTags(env, postId, text, ts) {
  const tags = extractTags(text);
  for (const tag of tags) {
    await env.DB.prepare('INSERT OR IGNORE INTO post_tags (post_id, tag, created_at) VALUES (?, ?, ?)')
      .bind(postId, tag, ts)
      .run();
  }
  return tags;
}

async function postsByTag(request, env, tag, url) {
  const user = await requireUser(request, env);
  const normalized = normalizeUsername(String(tag || '').replace(/^#+/, ''));
  if (normalized.length < 2) throw new HttpError(400, 'bad_tag', 'الوسم غير صالح.');
  const page = Math.max(1, Number(url?.searchParams.get('page') || 1) || 1);
  const perPage = 20;
  const offset = (page - 1) * perPage;
  const countRow = await env.DB.prepare(
    `SELECT (SELECT COUNT(*) FROM post_tags t JOIN posts p ON p.id = t.post_id
              WHERE t.tag = ?1 AND p.deleted_at IS NULL AND p.hidden = 0) AS posts,
            (SELECT COUNT(*) FROM reply_tags r JOIN replies q ON q.id = r.reply_id
              WHERE r.tag = ?1 AND q.deleted_at IS NULL) AS replies`
  ).bind(normalized).first();
  const { results } = await env.DB.prepare(
    `SELECT ${POST_COLUMNS} FROM post_tags t
     JOIN posts p ON p.id = t.post_id
     JOIN users u ON u.id = p.user_id
     WHERE t.tag = ?2 AND p.deleted_at IS NULL AND p.hidden = 0
     ORDER BY p.created_at DESC LIMIT ?3 OFFSET ?4`
  )
    .bind(user.id, normalized, perPage, offset)
    .all();
  const posts = [];
  for (const row of results || []) posts.push(await enrichPost(env, row, user.id));
  const replyRows = await env.DB.prepare(
    `SELECT q.id, q.text, q.created_at, q.post_id, u.display_name AS author_name, u.username AS author_username,
            (SELECT count(*) FROM avatars a WHERE a.user_id = q.user_id) AS has_avatar
     FROM reply_tags r JOIN replies q ON q.id = r.reply_id JOIN users u ON u.id = q.user_id
     WHERE r.tag = ? AND q.deleted_at IS NULL
     ORDER BY q.created_at DESC LIMIT 10`
  ).bind(normalized).all();
  const total = (countRow?.posts || 0) + (countRow?.replies || 0);
  return json({
    tag: normalized,
    posts,
    replies: (replyRows.results || []).map((r) => ({
      id: r.id, text: r.text, created_at: r.created_at, post_id: r.post_id,
      author: { name: r.author_name, username: r.author_username || null, avatar: r.has_avatar ? `/api/avatar/${r.id}` : null },
    })),
    total,
    page,
    pages: Math.max(1, Math.ceil((countRow?.posts || 0) / perPage)),
  });
}

/** الرائج عندنا: هاشتاجات المنصة، الترتيب بعدد المستخدمين المختلفين (مش عدد المرات). */
async function trendingHashtags(request, env) {
  await requireUser(request, env);
  const CACHE_TTL = 5 * 60 * 1000;
  const cached = await env.DB.prepare("SELECT payload, fetched_at FROM news_cache WHERE id = 'tags_trending'").first();
  if (cached && Date.now() - cached.fetched_at < CACHE_TTL) {
    try {
      return json(JSON.parse(cached.payload));
    } catch {
      /* نعيد الحساب */
    }
  }
  const hiddenRows = await env.DB.prepare('SELECT tag FROM hidden_tags').all();
  const hidden = new Set((hiddenRows.results || []).map((r) => r.tag));

  const compute = async (sinceMs) => {
    const since = now() - sinceMs;
    const { results } = await env.DB.prepare(
      `SELECT tag, COUNT(*) AS posts, COUNT(DISTINCT user_id) AS users FROM (
         SELECT t.tag AS tag, p.user_id AS user_id
           FROM post_tags t JOIN posts p ON p.id = t.post_id
          WHERE t.created_at > ?1 AND p.deleted_at IS NULL AND p.hidden = 0
         UNION ALL
         SELECT r.tag AS tag, q.user_id AS user_id
           FROM reply_tags r JOIN replies q ON q.id = r.reply_id
          WHERE r.created_at > ?1 AND q.deleted_at IS NULL
       ) GROUP BY tag HAVING users >= 2 ORDER BY users DESC, posts DESC LIMIT 40`
    ).bind(since).all();
    return (results || [])
      .filter((r) => !hidden.has(r.tag))
      .slice(0, 20)
      .map((r) => ({ tag: r.tag, posts: r.posts, users: r.users }));
  };

  let window = '24h';
  let day = await compute(24 * 60 * 60 * 1000);
  if (day.length < 5) {
    window = '7d';
    day = await compute(7 * 24 * 60 * 60 * 1000);
  }
  const payload = { items: day, window, empty: day.length === 0 };
  await env.DB.prepare(
    "INSERT INTO news_cache (id, payload, fetched_at) VALUES ('tags_trending', ?, ?) ON CONFLICT(id) DO UPDATE SET payload = excluded.payload, fetched_at = excluded.fetched_at"
  ).bind(JSON.stringify(payload), Date.now()).run();
  return json(payload);
}

function cleanOptionalSeries(value) {
  if (value == null) return '';
  const text = String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return text.slice(0, 80);
}

async function createPost(request, env) {
  const user = await requireActiveUser(request, env);
  await rate(user, env, `post:${user.id}`, 12, 10 * 60 * 1000, 'نشر كثير في وقت قصير.');
  const body = await readJson(request);
  // منشور مجدول: يُحفظ في جدول منفصل و لا يظهر لأحد قبل وقته
  if (body.publish_at !== undefined && body.publish_at !== null && body.publish_at !== '') {
    return await schedulePost(env, user, body);
  }
  // المنشور ممكن يكون صورة أو فيديو بدون نص، فالنص هنا اختياري — بس بشرط وجود ميديا
  const text = cleanTextOptional(body.text, POST_MAX);
  if (!text && body.media !== true) throw new HttpError(400, 'text_required', 'لا يمكن نشر منشور فارغ.');
  // النشر في السلاسل و النصوص الطويلة: للكتّاب (شارة can_series) بس
  const wantsSeries = Boolean(body.parent_id) || Boolean(cleanOptionalSeries(body.series_title));
  if ((wantsSeries || text.length > PLAIN_POST_MAX) && !user.can_series) {
    throw new HttpError(403, 'series_forbidden', 'النشر في السلاسل و النصوص الطويلة متاح لحسابات الكتّاب فقط.');
  }
  if (!wantsSeries && text.length > PLAIN_POST_MAX) {
    throw new HttpError(400, 'text_too_long_plain', 'النص أطول من حد المنشور العادي. اختر سلسلة لنشر نص طويل.');
  }

  let parentId = null;
  if (body.parent_id) {
    // حد أقصى 10 فصول في اليوم لأي حساب
    const dayStart = cairoDayStartMs();
    const today = await env.DB.prepare(
      'SELECT count(*) AS c FROM posts WHERE user_id = ? AND parent_id IS NOT NULL AND created_at >= ? AND deleted_at IS NULL'
    )
      .bind(user.id, dayStart)
      .first();
    if ((today?.c || 0) >= CHAPTERS_PER_DAY) {
      throw new HttpError(400, 'daily_chapter_limit', 'تجاوزت حد النشر اليومي للفصول.');
    }
    const parent = await env.DB.prepare(
      'SELECT id, parent_id FROM posts WHERE id = ? AND deleted_at IS NULL'
    )
      .bind(String(body.parent_id))
      .first();
    if (!parent) throw new HttpError(404, 'not_found', 'المنشور الأصلي غير موجود.');
    parentId = parent.parent_id || parent.id;   // نربط دايماً بجذر السلسلة
    const count = await env.DB.prepare(
      'SELECT count(*) AS c FROM posts WHERE (id = ? OR parent_id = ?) AND deleted_at IS NULL'
    )
      .bind(parentId, parentId)
      .first();
    if ((count?.c || 0) >= THREAD_MAX) {
      throw new HttpError(400, 'thread_too_long', `أقصى طول للتسلسل ${THREAD_MAX} منشور.`);
    }
  }

  let quotedId = null;
  let quotedOwner = null;
  if (body.quoted_id) {
    const quoted = await env.DB.prepare('SELECT id, user_id FROM posts WHERE id = ? AND deleted_at IS NULL')
      .bind(String(body.quoted_id))
      .first();
    if (!quoted) throw new HttpError(404, 'not_found', 'المنشور الذي تقتبسه غير موجود.');
    quotedId = quoted.id;
    quotedOwner = quoted.user_id;
  }

  const id = newId();
  const ts = now();
  const code = await uniqueShortCode(env);
  // السلسلة: عنوان الفصل على المنشور، و اسم السلسلة على أول فصل بس
  const chapterTitle = cleanOptionalSeries(body.chapter_title);
  let seriesTitle = cleanOptionalSeries(body.series_title);
  if (parentId && !seriesTitle) {
    const parentRow = await env.DB.prepare(
      'SELECT series_title FROM posts WHERE id = ? AND deleted_at IS NULL'
    )
      .bind(parentId)
      .first();
    seriesTitle = parentRow?.series_title || '';
  }
  await env.DB.prepare(
    'INSERT INTO posts (id, user_id, text, created_at, parent_id, quoted_id, short_code, series_title, chapter_title) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  )
    .bind(id, user.id, text, ts, parentId, quotedId, code, seriesTitle || null, chapterTitle || null)
    .run();
  await saveTags(env, id, text, ts);
  if (quotedId) {
    await notify(env, { userId: quotedOwner, actorId: user.id, kind: 'quote', postId: quotedId, preview: text });
  }
  await notifyMentions(env, { actorId: user.id, text, postId: id, skip: [quotedOwner].filter(Boolean) });
  const post = await fetchPost(env, id, user.id);
  return json({ post }, 201);
}

/* ------------------------------------------------------------------ */
/* المنشورات المجدولة                                                   */
/* الأوقات تُخزَّن بالمللي ثانية بتوقيت UTC، و الواجهة تتعامل بتوقيت القاهرة. */
/* كل منشور مجدول يعيش في جدول مستقل حتى يحين وقته، فلا يظهر لأحد قبله.  */
/* ------------------------------------------------------------------ */

const SCHEDULED_MAX_PENDING = 50;
const SCHEDULED_MAX_AHEAD_MS = 366 * 24 * 60 * 60 * 1000;
const SCHEDULED_MAX_ATTEMPTS = 5;

const SCHEDULED_COLUMNS = `id, user_id, text, publish_at, created_at, status, post_id, error,
  parent_id, series_title, chapter_title, quoted_id,
  image_mime, image_b64, video_key, video_mime, video_bytes, video_ms,
  audio_key, audio_mime, audio_bytes, audio_ms, audio_peaks`;

/** وقت الجدولة: مللي ثانية أو نص ISO، و لازم يكون في المستقبل. */
function parsePublishAt(value) {
  let ms = NaN;
  if (typeof value === 'number') ms = value;
  else if (typeof value === 'string' && value.trim()) {
    const trimmed = value.trim();
    ms = /^\d+$/.test(trimmed) ? Number(trimmed) : Date.parse(trimmed);
  }
  if (!Number.isFinite(ms)) {
    throw new HttpError(400, 'bad_publish_at', 'وقت الجدولة غير صالح. اختر التاريخ و الساعة.');
  }
  const current = Date.now();
  if (ms <= current) {
    throw new HttpError(400, 'publish_at_past', 'لا يمكن جدولة منشور في وقت فات. اختر وقتًا بعد الآن.');
  }
  if (ms - current > SCHEDULED_MAX_AHEAD_MS) {
    throw new HttpError(400, 'publish_at_far', 'وقت الجدولة بعيد جدًا. اختر وقتًا خلال السنة القادمة.');
  }
  return Math.round(ms);
}

function scheduledJson(row) {
  return {
    id: row.id,
    text: row.text,
    publish_at: Number(row.publish_at),
    created_at: Number(row.created_at),
    status: row.status,
    post_id: row.post_id || '',
    error: row.error || '',
    parent_id: row.parent_id || '',
    series_title: row.series_title || '',
    chapter_title: row.chapter_title || '',
    has_image: Boolean(row.image_b64),
    has_video: Boolean(row.video_key),
    has_audio: Boolean(row.audio_key),
  };
}

async function scheduledRowFor(env, user, id) {
  const row = await env.DB.prepare(`SELECT ${SCHEDULED_COLUMNS} FROM scheduled_posts WHERE id = ? AND user_id = ?`)
    .bind(id, user.id)
    .first();
  if (!row) throw new HttpError(404, 'not_found', 'المنشور المجدول غير موجود.');
  return row;
}

/** جدولة منشور: نص، و يجوز معه فصل في سلسلة أو اقتباس، و الصورة أو الفيديو أو الصوت تُرفع بعده. */
async function schedulePost(env, user, body) {
  const text = cleanTextOptional(body.text, POST_MAX);
  const wantsMedia = body.media === true;
  if (!text && !wantsMedia) throw new HttpError(400, 'text_required', 'لا يمكن جدولة منشور فارغ.');
  const wantsSeries = Boolean(body.parent_id) || Boolean(cleanOptionalSeries(body.series_title));
  if ((wantsSeries || text.length > PLAIN_POST_MAX) && !user.can_series) {
    throw new HttpError(403, 'series_forbidden', 'النشر في السلاسل و النصوص الطويلة متاح لحسابات الكتّاب فقط.');
  }
  if (!wantsSeries && text.length > PLAIN_POST_MAX) {
    throw new HttpError(400, 'text_too_long_plain', 'النص أطول من حد المنشور العادي. اختر سلسلة لنشر نص طويل.');
  }

  let parentId = null;
  let seriesTitle = cleanOptionalSeries(body.series_title);
  const chapterTitle = cleanOptionalSeries(body.chapter_title);
  if (body.parent_id) {
    const parent = await env.DB.prepare(
      'SELECT id, parent_id, series_title FROM posts WHERE id = ? AND deleted_at IS NULL'
    )
      .bind(String(body.parent_id))
      .first();
    if (!parent) throw new HttpError(404, 'not_found', 'المنشور الأصلي غير موجود.');
    parentId = parent.parent_id || parent.id;
    if (!seriesTitle) seriesTitle = parent.series_title || '';
    const count = await env.DB.prepare(
      'SELECT count(*) AS c FROM posts WHERE (id = ? OR parent_id = ?) AND deleted_at IS NULL'
    )
      .bind(parentId, parentId)
      .first();
    if ((count?.c || 0) >= THREAD_MAX) {
      throw new HttpError(400, 'thread_too_long', `أقصى طول للتسلسل ${THREAD_MAX} منشور.`);
    }
  }

  let quotedId = null;
  if (body.quoted_id) {
    const quoted = await env.DB.prepare('SELECT id FROM posts WHERE id = ? AND deleted_at IS NULL')
      .bind(String(body.quoted_id))
      .first();
    if (!quoted) throw new HttpError(404, 'not_found', 'المنشور الذي تقتبسه غير موجود.');
    quotedId = quoted.id;
  }

  const publishAt = parsePublishAt(body.publish_at);
  const pending = await env.DB.prepare(
    "SELECT count(*) AS c FROM scheduled_posts WHERE user_id = ? AND status = 'pending'"
  )
    .bind(user.id)
    .first();
  if ((pending?.c || 0) >= SCHEDULED_MAX_PENDING) {
    throw new HttpError(400, 'schedule_limit', `أقصى عدد للمنشورات المجدولة ${SCHEDULED_MAX_PENDING} منشورًا.`);
  }
  const id = newId();
  const ts = now();
  await env.DB.prepare(
    `INSERT INTO scheduled_posts
       (id, user_id, text, publish_at, created_at, updated_at, status, parent_id, series_title, chapter_title, quoted_id)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`
  )
    .bind(id, user.id, text, publishAt, ts, ts, parentId, seriesTitle || null, chapterTitle || null, quotedId)
    .run();
  return json({ scheduled: true, item: scheduledJson({ id, text, publish_at: publishAt, created_at: ts, status: 'pending', parent_id: parentId, series_title: seriesTitle, chapter_title: chapterTitle }) }, 201);
}

/** قائمة صاحبها فقط: ما زال مجدولًا أو تعذّر نشره. */
async function listScheduled(request, env) {
  const user = await requireUser(request, env);
  const { results } = await env.DB.prepare(
    `SELECT ${SCHEDULED_COLUMNS} FROM scheduled_posts
      WHERE user_id = ? AND status IN ('pending', 'failed')
      ORDER BY CASE status WHEN 'failed' THEN 0 ELSE 1 END, publish_at ASC LIMIT 50`
  )
    .bind(user.id)
    .all();
  return json({ items: (results || []).map(scheduledJson) });
}

async function updateScheduled(request, env, id) {
  const user = await requireActiveUser(request, env);
  const body = await readJson(request);
  const row = await scheduledRowFor(env, user, id);
  if (row.status !== 'pending') throw new HttpError(400, 'not_pending', 'لا يمكن تعديل منشور بدأ نشره أو أُلغي.');
  let text = row.text;
  if (body.text !== undefined) {
    text = cleanTextOptional(body.text, POST_MAX);
    const hasMedia = Boolean(row.image_b64 || row.video_key || row.audio_key);
    if (!text && !hasMedia) throw new HttpError(400, 'text_required', 'لا يمكن أن يكون المنشور فارغًا.');
    if (!row.parent_id && text.length > PLAIN_POST_MAX) {
      throw new HttpError(400, 'text_too_long_plain', 'النص أطول من حد المنشور العادي.');
    }
  }
  let publishAt = Number(row.publish_at);
  if (body.publish_at !== undefined && body.publish_at !== null && body.publish_at !== '') {
    publishAt = parsePublishAt(body.publish_at);
  }
  const updated = await env.DB.prepare(
    "UPDATE scheduled_posts SET text = ?, publish_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status = 'pending'"
  )
    .bind(text, publishAt, now(), id, user.id)
    .run();
  if (!updated.meta || updated.meta.changes !== 1) {
    throw new HttpError(409, 'not_pending', 'تغيّر المنشور المجدول قبل الحفظ. أعد المحاولة.');
  }
  return json({ item: scheduledJson({ ...row, text, publish_at: publishAt }) });
}

/** إلغاء الجدولة: يحذف الميديا المرفوعة معه من التخزين كذلك. */
async function cancelScheduled(request, env, id) {
  const user = await requireActiveUser(request, env);
  const row = await scheduledRowFor(env, user, id);
  const ts = now();
  const result = await env.DB.prepare(
    "UPDATE scheduled_posts SET status = 'cancelled', cancelled_at = ?, updated_at = ? WHERE id = ? AND user_id = ? AND status = 'pending'"
  )
    .bind(ts, ts, id, user.id)
    .run();
  if (!result.meta || result.meta.changes !== 1) {
    throw new HttpError(404, 'not_found', 'المنشور المجدول غير موجود أو بدأ نشره.');
  }
  for (const key of [row.video_key, row.audio_key].filter(Boolean)) {
    await env.MEDIA.delete(key).catch(() => {});
  }
  return json({ ok: true, cancelled: true });
}

/** صورة مع منشور مجدول: تُحفظ كما هي و تُنسخ للمنشور وقت النشر. */
async function putScheduledImage(request, env, id) {
  const user = await requireActiveUser(request, env);
  const row = await scheduledRowFor(env, user, id);
  if (row.status !== 'pending') throw new HttpError(400, 'not_pending', 'بدأ نشر هذا المنشور.');
  const body = await readJson(request, 2600000);
  const data = typeof body.data === 'string' ? body.data : '';
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(data);
  if (!match) throw new HttpError(400, 'bad_image', 'الصورة غير مقروءة. استخدم JPG أو PNG.');
  const mime = match[1];
  const b64 = match[2].replace(/\s+/g, '');
  if (b64.length > POST_IMAGE_MAX_B64) {
    const mb = ((POST_IMAGE_MAX_B64 * 0.75) / 1000000).toFixed(1);
    throw new HttpError(400, 'image_too_big', `الصورة كبيرة. أقصى حجم ${mb} ميجابايت — جرّب صورة أصغر.`);
  }
  await env.DB.prepare('UPDATE scheduled_posts SET image_mime = ?, image_b64 = ?, updated_at = ? WHERE id = ?')
    .bind(mime, b64, now(), id)
    .run();
  return json({ image: true });
}

async function putScheduledVideo(request, env, id, url) {
  const user = await requireActiveUser(request, env);
  const row = await scheduledRowFor(env, user, id);
  if (row.status !== 'pending') throw new HttpError(400, 'not_pending', 'بدأ نشر هذا المنشور.');
  const durationMs = Math.round(Number(url.searchParams.get('duration_ms')) || 0);
  if (!durationMs || durationMs > VIDEO_MAX_MS) {
    throw new HttpError(400, 'video_too_long', 'أقصى مدة للفيديو 60 ثانية. اقتطعه وجرّب مرة أخرى.');
  }
  const mime = (request.headers.get('content-type') || '').split(';')[0].trim();
  if (!['video/mp4', 'video/webm', 'video/quicktime'].includes(mime)) {
    throw new HttpError(400, 'bad_video', 'الفيديو غير مقروء. جرّب ملف MP4.');
  }
  const buf = await request.arrayBuffer();
  if (!buf || buf.byteLength === 0) throw new HttpError(400, 'empty_video', 'الفيديو فارغ.');
  if (buf.byteLength > VIDEO_MAX_BYTES) {
    const mb = Math.round(VIDEO_MAX_BYTES / 1000000);
    throw new HttpError(413, 'video_too_big', `حجم الفيديو أكبر من ${mb} ميجابايت. جرّب فيديو أقصر.`);
  }
  const ts = now();
  const ext = mime === 'video/webm' ? 'webm' : 'mp4';
  const key = `scheduled/${id}/${ts}.${ext}`;
  await env.MEDIA.put(key, buf, {
    httpMetadata: { contentType: mime, cacheControl: 'private, max-age=0, must-revalidate' },
  });
  if (row.video_key) await env.MEDIA.delete(row.video_key).catch(() => {});
  await env.DB.prepare(
    'UPDATE scheduled_posts SET video_key = ?, video_mime = ?, video_bytes = ?, video_ms = ?, updated_at = ? WHERE id = ?'
  )
    .bind(key, mime, buf.byteLength, durationMs, ts, id)
    .run();
  return json({ video: true, bytes: buf.byteLength, duration_ms: durationMs });
}

async function putScheduledAudio(request, env, id, url) {
  const user = await requireActiveUser(request, env);
  const row = await scheduledRowFor(env, user, id);
  if (row.status !== 'pending') throw new HttpError(400, 'not_pending', 'بدأ نشر هذا المنشور.');
  const durationMs = Math.round(Number(url.searchParams.get('duration_ms')) || 0);
  if (!durationMs || durationMs > AUDIO_MAX_MS) {
    throw new HttpError(400, 'audio_too_long', 'أقصى مدة للصوت 3 دقائق. جرّب تسجيلًا أقصر.');
  }
  const mime = (request.headers.get('content-type') || '').split(';')[0].trim();
  if (!['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg'].includes(mime)) {
    throw new HttpError(400, 'bad_audio', 'الصوت غير مقروء. جرّب التسجيل مرة أخرى.');
  }
  const buf = await request.arrayBuffer();
  if (!buf || buf.byteLength === 0) throw new HttpError(400, 'empty_audio', 'التسجيل فارغ.');
  if (buf.byteLength > AUDIO_MAX_BYTES) {
    throw new HttpError(413, 'audio_too_big', 'حجم التسجيل أكبر من المسموح. جرّب تسجيلًا أقصر.');
  }
  const peaks = String(url.searchParams.get('peaks') || '')
    .split(',')
    .map((value) => Math.max(0, Math.min(100, Math.round(Number(value) || 0))))
    .slice(0, 64)
    .join(',');
  const ts = now();
  const ext = mime === 'audio/mp4' ? 'm4a' : mime === 'audio/mpeg' ? 'mp3' : mime === 'audio/ogg' ? 'ogg' : 'webm';
  const key = `scheduled/audio/${id}/${ts}.${ext}`;
  await env.MEDIA.put(key, buf, {
    httpMetadata: { contentType: mime, cacheControl: 'private, max-age=0, must-revalidate' },
  });
  if (row.audio_key) await env.MEDIA.delete(row.audio_key).catch(() => {});
  await env.DB.prepare(
    'UPDATE scheduled_posts SET audio_key = ?, audio_mime = ?, audio_bytes = ?, audio_ms = ?, audio_peaks = ?, updated_at = ? WHERE id = ?'
  )
    .bind(key, mime, buf.byteLength, durationMs, peaks, ts, id)
    .run();
  return json({ audio: true, bytes: buf.byteLength, duration_ms: durationMs, peaks });
}

/** إزالة ميديا منشور مجدول قبل نشره. */
async function clearScheduledMedia(request, env, id, kind) {
  const user = await requireActiveUser(request, env);
  const row = await scheduledRowFor(env, user, id);
  if (row.status !== 'pending') throw new HttpError(400, 'not_pending', 'بدأ نشر هذا المنشور.');
  if (kind === 'image') {
    await env.DB.prepare('UPDATE scheduled_posts SET image_mime = NULL, image_b64 = NULL, updated_at = ? WHERE id = ?')
      .bind(now(), id)
      .run();
  } else if (kind === 'video') {
    if (row.video_key) await env.MEDIA.delete(row.video_key).catch(() => {});
    await env.DB.prepare(
      'UPDATE scheduled_posts SET video_key = NULL, video_mime = NULL, video_bytes = NULL, video_ms = NULL, updated_at = ? WHERE id = ?'
    )
      .bind(now(), id)
      .run();
  } else if (kind === 'audio') {
    if (row.audio_key) await env.MEDIA.delete(row.audio_key).catch(() => {});
    await env.DB.prepare(
      'UPDATE scheduled_posts SET audio_key = NULL, audio_mime = NULL, audio_bytes = NULL, audio_ms = NULL, audio_peaks = NULL, updated_at = ? WHERE id = ?'
    )
      .bind(now(), id)
      .run();
  } else {
    throw new HttpError(400, 'bad_media', 'نوع الملف غير معروف.');
  }
  return json({ ok: true, removed: kind });
}

/**
 * مهمة الـcron: تحويل كل ما حان وقته من مجدول إلى منشور.
 * لو الـcron تأخر أو وقع، المنشور يُنشر متأخرًا لا يُلغى: الشرط publish_at <= الآن.
 */
export async function publishDueScheduled(env) {
  const current = Date.now();
  // صفوف علقت في «جاري النشر» (توقف التنفيذ في النص): نرجعها للطابور بعد 5 دقائق
  await env.DB.prepare(
    "UPDATE scheduled_posts SET status = 'pending', updated_at = ? WHERE status = 'publishing' AND updated_at < ?"
  )
    .bind(current, current - 5 * 60 * 1000)
    .run()
    .catch(() => {});
  const { results } = await env.DB.prepare(
    `SELECT ${SCHEDULED_COLUMNS} FROM scheduled_posts
      WHERE status = 'pending' AND publish_at <= ?
      ORDER BY publish_at ASC LIMIT 50`
  )
    .bind(current)
    .all();
  let published = 0;
  for (const row of results || []) {
    // حجز الصف: لو أكتر من تنفيذ اشتغل في نفس اللحظة، واحد فقط ينشر
    const claim = await env.DB.prepare(
      "UPDATE scheduled_posts SET status = 'publishing', attempts = attempts + 1, updated_at = ? WHERE id = ? AND status = 'pending'"
    )
      .bind(Date.now(), row.id)
      .run();
    if (!claim.meta || claim.meta.changes !== 1) continue;
    try {
      const owner = await env.DB.prepare('SELECT id, can_series FROM users WHERE id = ?').bind(row.user_id).first();
      if (!owner) throw new Error('owner_missing');
      let parentId = null;
      if (row.parent_id) {
        const parent = await env.DB.prepare('SELECT id, parent_id FROM posts WHERE id = ? AND deleted_at IS NULL')
          .bind(row.parent_id)
          .first();
        if (!parent) throw new Error('series_parent_missing');
        parentId = parent.parent_id || parent.id;
      }
      const postId = newId();
      const code = await uniqueShortCode(env);
      const at = Date.now();
      await env.DB.prepare(
        `INSERT INTO posts (id, user_id, text, created_at, parent_id, quoted_id, short_code, series_title, chapter_title)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(postId, row.user_id, row.text, at, parentId, row.quoted_id || null, code, row.series_title || null, row.chapter_title || null)
        .run();
      await saveTags(env, postId, row.text, at);
      if (row.image_b64) {
        await env.DB.prepare(
          'INSERT INTO post_images (post_id, mime, data_b64, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(post_id) DO UPDATE SET mime = ?2, data_b64 = ?3, updated_at = ?4'
        )
          .bind(postId, row.image_mime || 'image/jpeg', row.image_b64, at)
          .run();
      }
      if (row.video_key) {
        await env.DB.prepare(
          `INSERT INTO post_videos (post_id, object_key, mime, bytes, duration_ms, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6)
           ON CONFLICT(post_id) DO UPDATE SET object_key = ?2, mime = ?3, bytes = ?4, duration_ms = ?5, created_at = ?6`
        )
          .bind(postId, row.video_key, row.video_mime || 'video/mp4', row.video_bytes || 0, row.video_ms || 0, at)
          .run();
      }
      if (row.audio_key) {
        await env.DB.prepare(
          `INSERT INTO post_audio (post_id, object_key, mime, bytes, duration_ms, peaks, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
           ON CONFLICT(post_id) DO UPDATE SET object_key = ?2, mime = ?3, bytes = ?4, duration_ms = ?5, peaks = ?6, created_at = ?7`
        )
          .bind(postId, row.audio_key, row.audio_mime || 'audio/webm', row.audio_bytes || 0, row.audio_ms || 0, row.audio_peaks || '', at)
          .run();
      }
      if (row.quoted_id) {
        const quoted = await env.DB.prepare('SELECT user_id FROM posts WHERE id = ?').bind(row.quoted_id).first();
        if (quoted?.user_id) {
          await notify(env, { userId: quoted.user_id, actorId: row.user_id, kind: 'quote', postId: row.quoted_id, preview: row.text });
        }
      }
      // الإشعارات تُرسل الآن، وقت النشر الفعلي لا وقت الجدولة
      await notifyMentions(env, { actorId: row.user_id, text: row.text, postId });
      await env.DB.prepare(
        "UPDATE scheduled_posts SET status = 'published', post_id = ?, error = NULL, updated_at = ? WHERE id = ?"
      )
        .bind(postId, at, row.id)
        .run();
      published += 1;
    } catch (error) {
      const attempts = Number(row.attempts || 0) + 1;
      // سبب واضح لصاحب المنشور، يظهر في قايمة «المجدول» نفسها
      const code = String(error?.message || '');
      // سبب دائم (السلسلة أو الحساب اتمسح): فشل من أول مرة، ما فيش فايدة من إعادة المحاولة
      const permanent = code === 'series_parent_missing' || code === 'owner_missing';
      const giveUp = permanent || attempts >= SCHEDULED_MAX_ATTEMPTS;
      const reason = code === 'series_parent_missing'
        ? 'السلسلة الأصلية لم تعد موجودة.'
        : code === 'owner_missing'
          ? 'الحساب لم يعد موجودًا.'
          : `تعذّر النشر (${code.slice(0, 60) || 'خطأ غير معروف'}).`;
      await env.DB.prepare('UPDATE scheduled_posts SET status = ?, error = ?, updated_at = ? WHERE id = ?')
        .bind(giveUp ? 'failed' : 'pending', reason, Date.now(), row.id)
        .run();
    }
  }
  return { published };
}

async function repostPost(request, env, postId) {
  const user = await requireActiveUser(request, env);
  await rate(user, env, `repost:${user.id}`, 60, 10 * 60 * 1000, 'إعادة نشر كثير في وقت قصير.');
  const original = await env.DB.prepare(
    'SELECT id, user_id, repost_of FROM posts WHERE id = ? AND deleted_at IS NULL'
  )
    .bind(postId)
    .first();
  if (!original) throw new HttpError(404, 'not_found', 'المنشور غير موجود.');
  if (original.repost_of) throw new HttpError(400, 'cannot_repost', 'لا يمكنك إعادة نشر منشور معاد نشره.');
  if (original.user_id === user.id) throw new HttpError(400, 'own_post', 'هذا منشورك أصلًا.');

  const existing = await env.DB.prepare(
    'SELECT id FROM posts WHERE repost_of = ? AND user_id = ? AND deleted_at IS NULL'
  )
    .bind(postId, user.id)
    .first();
  if (existing) return json({ ok: true, reposted: true, id: existing.id });

  const id = newId();
  await env.DB.prepare(
    'INSERT INTO posts (id, user_id, text, created_at, repost_of) VALUES (?, ?, ?, ?, ?)'
  )
    .bind(id, user.id, '', now(), postId)
    .run();
  const originalText = await env.DB.prepare('SELECT text FROM posts WHERE id = ?').bind(postId).first();
  await notify(env, { userId: original.user_id, actorId: user.id, kind: 'repost', postId, preview: originalText?.text || '' });
  return json({ ok: true, reposted: true, id }, 201);
}

async function unrepostPost(request, env, postId) {
  const user = await requireActiveUser(request, env);
  await env.DB.prepare(
    'UPDATE posts SET deleted_at = ? WHERE repost_of = ? AND user_id = ? AND deleted_at IS NULL'
  )
    .bind(now(), postId, user.id)
    .run();
  return json({ ok: true, reposted: false });
}

async function getPost(request, env, postId) {
  const user = await requireUser(request, env);
  let post = await fetchPost(env, postId, user.id);
  if (!post) throw new HttpError(404, 'not_found', 'المنشور غير موجود.');

  // لو ده جزء من تسلسل، نرجّع السلسلة كلها
  const rootId = post.parent_id || post.id;
  const { results } = await env.DB.prepare(
    `SELECT ${POST_COLUMNS} FROM posts p JOIN users u ON u.id = p.user_id
     WHERE (p.id = ?2 OR p.parent_id = ?2) AND p.deleted_at IS NULL AND p.hidden = 0
     ORDER BY p.created_at ASC LIMIT ?3`
  )
    .bind(user.id, rootId, THREAD_MAX)
    .all();

  const chain = [];
  for (const row of results || []) chain.push(await enrichPost(env, row, user.id));
  return json({ post, thread: chain, root_id: rootId });
}

/** صورة مع منشور: نفس مسار القصة (base64 في TEXT) + راوت بنسخة في الرابط. */
/** غلاف السلسلة: يُرفع على أول فصل (الجذر)، و الفصول بتوارثه. */
async function putSeriesCover(request, env, postId) {
  const user = await requireActiveUser(request, env);
  const post = await env.DB.prepare(
    'SELECT id, user_id, parent_id, series_title, series_cover FROM posts WHERE id = ? AND deleted_at IS NULL'
  )
    .bind(postId)
    .first();
  if (!post) throw new HttpError(404, 'not_found', 'المنشور غير موجود.');
  if (post.user_id !== user.id) throw new HttpError(403, 'not_author', 'يمكنك تغيير غلاف سلسلتك فقط.');
  if (post.parent_id) throw new HttpError(400, 'not_root', 'غلاف السلسلة يتغيّر من الفصل الأول.');
  if (!user.can_series) throw new HttpError(403, 'series_forbidden', 'رفع أغلفة السلاسل متاح لحسابات الكتّاب فقط.');
  const body = await readJson(request, SERIES_COVER_MAX_B64 + 4096);
  const data = typeof body.data === 'string' ? body.data : '';
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(data);
  if (!match) throw new HttpError(400, 'bad_image', 'الغلاف لازم يكون صورة JPG أو PNG أو WebP.');
  const mime = match[1];
  const b64 = match[2].replace(/\s+/g, '');
  const bytes = Math.floor((b64.length * 3) / 4);
  if (bytes > SERIES_COVER_MAX_BYTES) {
    throw new HttpError(400, 'cover_too_big', 'حجم الغلاف أكبر من 5 ميجابايت.');
  }
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const key = `covers/${post.id}-${Date.now()}.${ext}`;
  const bin = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  await env.MEDIA.put(key, bin, { httpMetadata: { contentType: mime } });
  // امسح الغلاف القديم لو كان في R2 (مش حرج لو فشل)
  if (post.series_cover && post.series_cover !== key) {
    try {
      await env.MEDIA.delete(post.series_cover);
    } catch {
      /* مش حرج */
    }
  }
  await env.DB.prepare('UPDATE posts SET series_cover = ? WHERE id = ?').bind(key, post.id).run();
  return json({ ok: true, series_cover: key, url: `${new URL(request.url).origin}/api/series/card?c=${post.id}` });
}

async function putPostImage(request, env, postId) {
  const user = await requireActiveUser(request, env);
  const post = await env.DB.prepare(
    'SELECT id, user_id FROM posts WHERE id = ? AND deleted_at IS NULL'
  )
    .bind(postId)
    .first();
  if (!post) throw new HttpError(404, 'not_found', 'المنشور غير موجود.');
  if (post.user_id !== user.id) throw new HttpError(403, 'not_author', 'يمكنك إضافة صورة واحدة إلى منشورك فقط.');
  // حد الجسم لازم يسمح بالنص المشفّر نفسه، مش 64 كيلو الافتراضي
  const body = await readJson(request, 2600000);
  const data = typeof body.data === 'string' ? body.data : '';
  const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(data);
  if (!match) throw new HttpError(400, 'bad_image', 'الصورة غير مقروءة. استخدم JPG أو PNG.');
  const mime = match[1];
  const b64 = match[2].replace(/\s+/g, '');
  if (b64.length > POST_IMAGE_MAX_B64) {
    const mb = (POST_IMAGE_MAX_B64 * 0.75 / 1000000).toFixed(1);
    throw new HttpError(400, 'image_too_big', `الصورة كبيرة. أقصى حجم ${mb} ميجابايت — جرّب صورة أصغر.`);
  }
  const ts = now();
  await env.DB.prepare(
    `INSERT INTO post_images (post_id, mime, data_b64, updated_at) VALUES (?1, ?2, ?3, ?4)
     ON CONFLICT(post_id) DO UPDATE SET mime = ?2, data_b64 = ?3, updated_at = ?4`
  )
    .bind(postId, mime, b64, ts)
    .run();
  return json({ image: `/api/post-image/${postId}?v=${ts}` });
}

async function getPostImage(env, postId) {
  const row = await env.DB.prepare(
    `SELECT pi.mime, pi.data_b64, pi.updated_at FROM post_images pi
     JOIN posts p ON p.id = pi.post_id
     WHERE pi.post_id = ? AND p.deleted_at IS NULL AND p.hidden = 0`
  )
    .bind(postId)
    .first();
  if (!row || !row.data_b64) return fail(404, 'not_found', 'لا توجد صورة.');
  const bytes = Uint8Array.from(atob(row.data_b64), (c) => c.charCodeAt(0));
  return new Response(bytes, {
    status: 200,
    headers: {
      'content-type': row.mime || 'image/jpeg',
      // نسخة في الرابط + منع الكاش الطويل: الصورة المتغيرة ما تفضلش قديمة
      'cache-control': 'private, max-age=0, must-revalidate',
      etag: `"${row.updated_at}"`,
      'x-content-type-options': 'nosniff',
    },
  });
}

/** فيديو مع منشور: الملف في R2، و D1 فيه المفتاح و المدة و الحجم بس. */
async function putPostVideo(request, env, postId, url) {
  const user = await requireActiveUser(request, env);
  const post = await env.DB.prepare('SELECT id, user_id FROM posts WHERE id = ? AND deleted_at IS NULL')
    .bind(postId)
    .first();
  if (!post) throw new HttpError(404, 'not_found', 'المنشور غير موجود.');
  if (post.user_id !== user.id) throw new HttpError(403, 'not_author', 'يمكنك إضافة فيديو إلى منشورك فقط.');

  const durationMs = Math.round(Number(url.searchParams.get('duration_ms')) || 0);
  if (!durationMs || durationMs > VIDEO_MAX_MS) {
    throw new HttpError(400, 'video_too_long', 'أقصى مدة للفيديو 60 ثانية. اقتطعه وجرّب مرة أخرى.');
  }

  const mime = (request.headers.get('content-type') || '').split(';')[0].trim();
  if (!['video/mp4', 'video/webm', 'video/quicktime'].includes(mime)) {
    throw new HttpError(400, 'bad_video', 'الفيديو غير مقروء. جرّب ملف MP4.');
  }

  const buf = await request.arrayBuffer();
  if (!buf || buf.byteLength === 0) throw new HttpError(400, 'empty_video', 'الفيديو فارغ.');
  if (buf.byteLength > VIDEO_MAX_BYTES) {
    const mb = Math.round((VIDEO_MAX_BYTES / 1000000));
    throw new HttpError(413, 'video_too_big', `حجم الفيديو أكبر من ${mb} ميجابايت. جرّب فيديو أقصر.`);
  }

  const ts = now();
  const ext = mime === 'video/webm' ? 'webm' : 'mp4';
  const key = `posts/${postId}/${ts}.${ext}`;
  await env.MEDIA.put(key, buf, {
    httpMetadata: { contentType: mime, cacheControl: 'private, max-age=0, must-revalidate' },
  });

  const previous = await env.DB.prepare('SELECT object_key FROM post_videos WHERE post_id = ?')
    .bind(postId)
    .first();
  await env.DB.prepare(
    `INSERT INTO post_videos (post_id, object_key, mime, bytes, duration_ms, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT(post_id) DO UPDATE SET object_key = ?2, mime = ?3, bytes = ?4, duration_ms = ?5, created_at = ?6`
  )
    .bind(postId, key, mime, buf.byteLength, durationMs, ts)
    .run();
  if (previous?.object_key && previous.object_key !== key) {
    await env.MEDIA.delete(previous.object_key).catch(() => {});
  }
  return json({ video: `/api/post-video/${postId}?v=${ts}`, bytes: buf.byteLength, duration_ms: durationMs });
}

/** تقديم الفيديو من R2 مع دعم Range (المتصفح محتاجه عشان يقدّم و يرجّع). */
/** صوت مع منشور أو مع رد: نفس مسار الفيديو، الملف على R2 و البيانات في D1. */
async function putAudioClip(request, env, kind, ownerId, url) {
  const user = await requireActiveUser(request, env);
  const table = kind === 'reply' ? 'replies' : 'posts';
  const owner = await env.DB.prepare(`SELECT id, user_id FROM ${table} WHERE id = ? AND deleted_at IS NULL`)
    .bind(ownerId)
    .first();
  if (!owner) throw new HttpError(404, 'not_found', kind === 'reply' ? 'الرد غير موجود.' : 'المنشور غير موجود.');
  if (owner.user_id !== user.id) {
    throw new HttpError(403, 'not_author', 'يمكنك إضافة صوت إلى ما كتبته أنت فقط.');
  }

  const durationMs = Math.round(Number(url.searchParams.get('duration_ms')) || 0);
  if (!durationMs || durationMs > AUDIO_MAX_MS) {
    throw new HttpError(400, 'audio_too_long', 'أقصى مدة للصوت 3 دقائق. جرّب تسجيلًا أقصر.');
  }
  const mime = (request.headers.get('content-type') || '').split(';')[0].trim();
  if (!['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg'].includes(mime)) {
    throw new HttpError(400, 'bad_audio', 'الصوت غير مقروء. جرّب التسجيل مرة أخرى.');
  }
  const buf = await request.arrayBuffer();
  if (!buf || buf.byteLength === 0) throw new HttpError(400, 'empty_audio', 'التسجيل فارغ.');
  if (buf.byteLength > AUDIO_MAX_BYTES) {
    throw new HttpError(413, 'audio_too_big', 'حجم التسجيل أكبر من المسموح. جرّب تسجيلًا أقصر.');
  }

  // موجة بسيطة: أرقام من 0 إلى 100 مفصولة بفواصل، للعرض بس
  const peaks = String(url.searchParams.get('peaks') || '')
    .split(',')
    .map((value) => Math.max(0, Math.min(100, Math.round(Number(value) || 0))))
    .slice(0, 64)
    .join(',');

  const ts = now();
  const ext = mime === 'audio/mp4' ? 'm4a' : mime === 'audio/mpeg' ? 'mp3' : mime === 'audio/ogg' ? 'ogg' : 'webm';
  const key = `audio/${kind}/${ownerId}/${ts}.${ext}`;
  await env.MEDIA.put(key, buf, {
    httpMetadata: { contentType: mime, cacheControl: 'private, max-age=0, must-revalidate' },
  });

  const tableAudio = kind === 'reply' ? 'reply_audio' : 'post_audio';
  const idColumn = kind === 'reply' ? 'reply_id' : 'post_id';
  const previous = await env.DB.prepare(`SELECT object_key FROM ${tableAudio} WHERE ${idColumn} = ?`)
    .bind(ownerId)
    .first();
  await env.DB.prepare(
    `INSERT INTO ${tableAudio} (${idColumn}, object_key, mime, bytes, duration_ms, peaks, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
     ON CONFLICT(${idColumn}) DO UPDATE SET object_key = ?2, mime = ?3, bytes = ?4, duration_ms = ?5, peaks = ?6, created_at = ?7`
  )
    .bind(ownerId, key, mime, buf.byteLength, durationMs, peaks, ts)
    .run();
  if (previous?.object_key && previous.object_key !== key) {
    await env.MEDIA.delete(previous.object_key).catch(() => {});
  }
  const base = kind === 'reply' ? `/api/reply-audio/${ownerId}` : `/api/post-audio/${ownerId}`;
  return json({ audio: `${base}?v=${ts}`, bytes: buf.byteLength, duration_ms: durationMs, peaks });
}

/** رسالة صوتية في المحادثة: نفس حدود الصوت في المنشور، و تُخزَّن على R2. */
async function putDmAudio(request, env, messageId, url) {
  const user = await requireActiveUser(request, env);
  const message = await env.DB.prepare('SELECT id, from_id, thread_id FROM dm_messages WHERE id = ? AND deleted_at IS NULL')
    .bind(messageId)
    .first();
  if (!message) throw new HttpError(404, 'not_found', 'الرسالة غير موجودة.');
  if (message.from_id !== user.id) {
    throw new HttpError(403, 'not_author', 'يمكنك إضافة صوت إلى رسائلك أنت فقط.');
  }

  const durationMs = Math.round(Number(url.searchParams.get('duration_ms')) || 0);
  if (!durationMs || durationMs > AUDIO_MAX_MS) {
    throw new HttpError(400, 'audio_too_long', 'أقصى مدة للرسالة الصوتية 3 دقائق.');
  }
  const mime = (request.headers.get('content-type') || '').split(';')[0].trim();
  if (!['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg'].includes(mime)) {
    throw new HttpError(400, 'bad_audio', 'الصوت غير مقروء. جرّب التسجيل مرة أخرى.');
  }
  const buf = await request.arrayBuffer();
  if (!buf || buf.byteLength === 0) throw new HttpError(400, 'empty_audio', 'التسجيل فارغ.');
  if (buf.byteLength > AUDIO_MAX_BYTES) {
    throw new HttpError(413, 'audio_too_big', 'حجم التسجيل أكبر من المسموح.');
  }
  const peaks = String(url.searchParams.get('peaks') || '')
    .split(',')
    .map((value) => Math.max(0, Math.min(100, Math.round(Number(value) || 0))))
    .slice(0, 64)
    .join(',');

  const ts = now();
  const ext = mime === 'audio/mp4' ? 'm4a' : mime === 'audio/mpeg' ? 'mp3' : mime === 'audio/ogg' ? 'ogg' : 'webm';
  const key = `audio/dm/${messageId}/${ts}.${ext}`;
  await env.MEDIA.put(key, buf, {
    httpMetadata: { contentType: mime, cacheControl: 'private, max-age=0, must-revalidate' },
  });
  const previous = await env.DB.prepare('SELECT object_key FROM dm_audio WHERE message_id = ?').bind(messageId).first();
  await env.DB.prepare(
    `INSERT INTO dm_audio (message_id, object_key, mime, bytes, duration_ms, peaks, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
     ON CONFLICT(message_id) DO UPDATE SET object_key = ?2, mime = ?3, bytes = ?4, duration_ms = ?5, peaks = ?6, created_at = ?7`
  )
    .bind(messageId, key, mime, buf.byteLength, durationMs, peaks, ts)
    .run();
  if (previous?.object_key && previous.object_key !== key) {
    await env.MEDIA.delete(previous.object_key).catch(() => {});
  }
  return json({ audio: `/api/dm-audio/${messageId}?v=${ts}`, bytes: buf.byteLength, duration_ms: durationMs, peaks });
}

const VIDEO_MAX_MS_SERVER = 60 * 1000;
const DM_IMAGE_MAX_BYTES = 6 * 1024 * 1024;
const DM_VIDEO_MAX_BYTES = 25 * 1024 * 1024;

/** صورة أو فيديو في المحادثة: نفس أسلوب الصوت، على R2. */
async function putDmMedia(request, env, messageId, url) {
  const user = await requireActiveUser(request, env);
  const message = await env.DB.prepare('SELECT id, from_id FROM dm_messages WHERE id = ? AND deleted_at IS NULL')
    .bind(messageId)
    .first();
  if (!message) throw new HttpError(404, 'not_found', 'الرسالة غير موجودة.');
  if (message.from_id !== user.id) {
    throw new HttpError(403, 'not_author', 'يمكنك إضافة مرفق إلى رسائلك أنت فقط.');
  }
  const kind = String(url.searchParams.get('kind') || '').toLowerCase();
  if (kind !== 'image' && kind !== 'video') throw new HttpError(400, 'bad_kind', 'نوع المرفق غير مدعوم.');
  const mime = (request.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const imageOk = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(mime);
  const videoOk = ['video/mp4', 'video/webm', 'video/quicktime'].includes(mime);
  if (kind === 'image' && !imageOk) throw new HttpError(400, 'bad_media', 'الصيغة غير مدعومة. اختر صورة JPG أو PNG.');
  if (kind === 'video' && !videoOk) throw new HttpError(400, 'bad_media', 'الصيغة غير مدعومة. اختر فيديو MP4.');

  const buf = await request.arrayBuffer();
  if (!buf || buf.byteLength === 0) throw new HttpError(400, 'empty_media', 'الملف فارغ.');
  const limit = kind === 'image' ? DM_IMAGE_MAX_BYTES : DM_VIDEO_MAX_BYTES;
  if (buf.byteLength > limit) {
    throw new HttpError(
      413,
      'media_too_big',
      kind === 'image' ? 'حجم الصورة أكبر من المسموح (6 ميجابايت).' : 'حجم الفيديو أكبر من المسموح (25 ميجابايت).'
    );
  }
  const durationMs = Math.round(Number(url.searchParams.get('duration_ms')) || 0);
  const width = Math.round(Number(url.searchParams.get('width')) || 0) || null;
  const height = Math.round(Number(url.searchParams.get('height')) || 0) || null;
  if (kind === 'video' && (!durationMs || durationMs > VIDEO_MAX_MS_SERVER + 1000)) {
    throw new HttpError(400, 'video_too_long', 'أقصى مدة للفيديو 60 ثانية. اختر مقطعًا أقصر.');
  }

  const ts = now();
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : mime === 'image/gif' ? 'gif'
    : mime === 'video/mp4' ? 'mp4' : mime === 'video/quicktime' ? 'mov' : 'webm';
  const key = `dm-media/${messageId}/${ts}.${ext}`;
  await env.MEDIA.put(key, buf, {
    httpMetadata: { contentType: mime, cacheControl: 'private, max-age=0, must-revalidate' },
  });
  const previous = await env.DB.prepare('SELECT object_key FROM dm_media WHERE message_id = ?').bind(messageId).first();
  await env.DB.prepare(
    `INSERT INTO dm_media (message_id, kind, object_key, mime, bytes, width, height, duration_ms, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
     ON CONFLICT(message_id) DO UPDATE SET kind = ?2, object_key = ?3, mime = ?4, bytes = ?5, width = ?6, height = ?7, duration_ms = ?8, created_at = ?9`
  )
    .bind(messageId, kind, key, mime, buf.byteLength, width, height, durationMs, ts)
    .run();
  if (previous?.object_key && previous.object_key !== key) {
    await env.MEDIA.delete(previous.object_key).catch(() => {});
  }
  return json({
    media: `/api/dm-media/${messageId}?v=${ts}`,
    kind,
    mime,
    bytes: buf.byteLength,
    width,
    height,
    duration_ms: durationMs,
  });
}

/** عرض الصورة أو الفيديو: طرفا المحادثة فقط. */
async function getDmMedia(request, env, messageId) {
  const user = await requireUser(request, env);
  const row = await env.DB.prepare(
    `SELECT md.object_key, md.mime, md.created_at, t.user_a, t.user_b
     FROM dm_media md
     JOIN dm_messages m ON m.id = md.message_id
     JOIN dm_threads t ON t.id = m.thread_id
     WHERE md.message_id = ?`
  )
    .bind(messageId)
    .first();
  if (!row) return fail(404, 'not_found', 'لا يوجد مرفق.');
  if (row.user_a !== user.id && row.user_b !== user.id) {
    return fail(403, 'not_participant', 'هذه المحادثة ليست لك.');
  }
  const range = request.headers.get('range');
  const object = await env.MEDIA.get(row.object_key, range ? { range: request.headers } : undefined);
  if (!object) return fail(404, 'not_found', 'لا يوجد مرفق.');
  const headers = new Headers();
  headers.set('content-type', row.mime || 'application/octet-stream');
  headers.set('accept-ranges', 'bytes');
  headers.set('cache-control', 'private, max-age=0, must-revalidate');
  headers.set('etag', `"${row.created_at}"`);
  headers.set('x-content-type-options', 'nosniff');
  if (range && object.range) {
    const start = object.range.offset || 0;
    const length = object.range.length ?? object.size - start;
    headers.set('content-range', `bytes ${start}-${start + length - 1}/${object.size}`);
    headers.set('content-length', String(length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set('content-length', String(object.size));
  return new Response(object.body, { status: 200, headers });
}

/** حذف رسالة صوتية بعد إرسالها: صاحبها فقط، و تُحذف من R2 كمان. */
async function deleteDmMessage(request, env, messageId) {
  const user = await requireUser(request, env);
  const message = await env.DB.prepare('SELECT id, from_id FROM dm_messages WHERE id = ? AND deleted_at IS NULL')
    .bind(messageId)
    .first();
  if (!message) throw new HttpError(404, 'not_found', 'الرسالة غير موجودة.');
  if (message.from_id !== user.id) {
    throw new HttpError(403, 'not_author', 'يمكنك حذف رسائلك أنت فقط.');
  }
  await env.DB.prepare('UPDATE dm_messages SET deleted_at = ?, body = ? WHERE id = ?').bind(now(), '', messageId).run();
  const audio = await env.DB.prepare('SELECT object_key FROM dm_audio WHERE message_id = ?').bind(messageId).first();
  if (audio) {
    await env.DB.prepare('DELETE FROM dm_audio WHERE message_id = ?').bind(messageId).run();
    await env.MEDIA.delete(audio.object_key).catch(() => {});
  }
  const media = await env.DB.prepare('SELECT object_key FROM dm_media WHERE message_id = ?').bind(messageId).first();
  if (media) {
    await env.DB.prepare('DELETE FROM dm_media WHERE message_id = ?').bind(messageId).run();
    await env.MEDIA.delete(media.object_key).catch(() => {});
  }
  return json({ ok: true });
}

/** سماع الرسالة الصوتية: طرفا المحادثة فقط. */
async function getDmAudio(request, env, messageId) {
  const user = await requireUser(request, env);
  const row = await env.DB.prepare(
    `SELECT a.object_key, a.mime, a.created_at, t.user_a, t.user_b
     FROM dm_audio a
     JOIN dm_messages m ON m.id = a.message_id
     JOIN dm_threads t ON t.id = m.thread_id
     WHERE a.message_id = ? AND m.deleted_at IS NULL`
  )
    .bind(messageId)
    .first();
  if (!row) return fail(404, 'not_found', 'لا توجد رسالة صوتية.');
  if (row.user_a !== user.id && row.user_b !== user.id) {
    return fail(403, 'not_participant', 'هذه المحادثة ليست لك.');
  }
  const range = request.headers.get('range');
  const object = await env.MEDIA.get(row.object_key, range ? { range: request.headers } : undefined);
  if (!object) return fail(404, 'not_found', 'لا توجد رسالة صوتية.');
  const headers = new Headers();
  headers.set('content-type', row.mime || 'audio/webm');
  headers.set('accept-ranges', 'bytes');
  headers.set('cache-control', 'private, max-age=0, must-revalidate');
  headers.set('etag', `"${row.created_at}"`);
  headers.set('x-content-type-options', 'nosniff');
  if (range && object.range) {
    const start = object.range.offset || 0;
    const length = object.range.length ?? object.size - start;
    headers.set('content-range', `bytes ${start}-${start + length - 1}/${object.size}`);
    headers.set('content-length', String(length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set('content-length', String(object.size));
  return new Response(object.body, { status: 200, headers });
}

async function getAudioClip(request, env, kind, ownerId) {
  const tableAudio = kind === 'reply' ? 'reply_audio' : 'post_audio';
  const idColumn = kind === 'reply' ? 'reply_id' : 'post_id';
  const ownerTable = kind === 'reply' ? 'replies' : 'posts';
  const row = await env.DB.prepare(
    `SELECT a.object_key, a.mime, a.created_at FROM ${tableAudio} a
     JOIN ${ownerTable} o ON o.id = a.${idColumn}
     WHERE a.${idColumn} = ? AND o.deleted_at IS NULL`
  )
    .bind(ownerId)
    .first();
  if (!row) return fail(404, 'not_found', 'لا يوجد تسجيل.');

  const range = request.headers.get('range');
  const object = await env.MEDIA.get(row.object_key, range ? { range: request.headers } : undefined);
  if (!object) return fail(404, 'not_found', 'لا يوجد تسجيل.');

  const headers = new Headers();
  headers.set('content-type', row.mime || 'audio/webm');
  headers.set('accept-ranges', 'bytes');
  headers.set('cache-control', 'private, max-age=0, must-revalidate');
  headers.set('etag', `"${row.created_at}"`);
  headers.set('x-content-type-options', 'nosniff');
  if (range && object.range) {
    const start = object.range.offset || 0;
    const length = object.range.length ?? object.size - start;
    headers.set('content-range', `bytes ${start}-${start + length - 1}/${object.size}`);
    headers.set('content-length', String(length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set('content-length', String(object.size));
  return new Response(object.body, { status: 200, headers });
}

async function getPostVideo(request, env, postId) {
  const row = await env.DB.prepare(
    `SELECT pv.object_key, pv.mime, pv.bytes, pv.created_at FROM post_videos pv
     JOIN posts p ON p.id = pv.post_id
     WHERE pv.post_id = ? AND p.deleted_at IS NULL AND p.hidden = 0`
  )
    .bind(postId)
    .first();
  if (!row) return fail(404, 'not_found', 'لا يوجد فيديو.');

  const range = request.headers.get('range');
  const object = await env.MEDIA.get(row.object_key, range ? { range: request.headers } : undefined);
  if (!object) return fail(404, 'not_found', 'لا يوجد فيديو.');

  const headers = new Headers();
  headers.set('content-type', row.mime || 'video/mp4');
  headers.set('accept-ranges', 'bytes');
  headers.set('cache-control', 'private, max-age=0, must-revalidate');
  headers.set('etag', `"${row.created_at}"`);
  headers.set('x-content-type-options', 'nosniff');

  if (range && object.range) {
    const start = object.range.offset || 0;
    const length = object.range.length ?? object.size - start;
    headers.set('content-range', `bytes ${start}-${start + length - 1}/${object.size}`);
    headers.set('content-length', String(length));
    return new Response(object.body, { status: 206, headers });
  }
  headers.set('content-length', String(object.size));
  return new Response(object.body, { status: 200, headers });
}

async function deletePost(request, env, postId) {
  const user = await requireUser(request, env);
  const post = await env.DB.prepare(
    `SELECT p.id, p.user_id, u.is_owner FROM posts p JOIN users u ON u.id = p.user_id
     WHERE p.id = ? AND p.deleted_at IS NULL`
  )
    .bind(postId)
    .first();
  if (!post) throw new HttpError(404, 'not_found', 'المنشور غير موجود.');
  // صاحب المنشور يحذف منشوره، و الأدمن يحذف أي منشور (بما فيه منشور صاحب الموقع نفسه).
  // اللي مش منشوره و مش أدمن يترفض برسالة تقول السبب الحقيقي.
  if (post.user_id !== user.id && user.role !== 'admin') {
    throw new HttpError(403, 'forbidden', 'هذا ليس منشورك.');
  }
  await env.DB.prepare('UPDATE posts SET deleted_at = ? WHERE id = ?').bind(now(), postId).run();
  return json({ ok: true });
}

/* تعديل المنشور: لصاحبه فقط، والفرض على السيرفر قبل أي حاجة في الواجهة. */
/** ضم منشور لسلسلة أو فصله عنها بعد النشر. */
async function setPostThread(request, env, postId) {
  const user = await requireActiveUser(request, env);
  await rate(user, env, `thread:${user.id}`, 30, 10 * 60 * 1000, 'تعديل سلاسل كثير في وقت قصير.');
  const body = await readJson(request);
  const post = await env.DB.prepare(
    'SELECT id, user_id, parent_id, repost_of FROM posts WHERE id = ? AND deleted_at IS NULL'
  )
    .bind(postId)
    .first();
  if (!post) throw new HttpError(404, 'not_found', 'المنشور غير موجود.');
  if (post.user_id !== user.id) throw new HttpError(403, 'forbidden', 'لا يمكنك تعديل سلسلة منشور ليس لك.');
  if (post.repost_of) throw new HttpError(400, 'cannot_thread', 'إعادة النشر لا تُضاف لسلسلة.');

  const rawParent = body.parent_id === null || body.parent_id === '' ? null : String(body.parent_id || '');
  if (rawParent === postId) throw new HttpError(400, 'bad_parent', 'المنشور لا يكون سلسلة لنفسه.');

  if (rawParent) {
    const parent = await env.DB.prepare(
      'SELECT id, user_id, parent_id FROM posts WHERE id = ? AND deleted_at IS NULL'
    )
      .bind(rawParent)
      .first();
    if (!parent) throw new HttpError(404, 'bad_parent', 'المنشور الذي تريد الانضمام إليه غير موجود.');
    if (parent.user_id !== user.id) throw new HttpError(403, 'bad_parent', 'يمكنك الانضمام لسلاسلك فقط.');
    if (parent.parent_id) throw new HttpError(400, 'bad_parent', 'اختر أول منشور في السلسلة.');
    // منع الحلقات: نمشي لفوق من الأب و نتأكد إننا ما نرجعش للمنشور نفسه
    let cursor = parent.parent_id;
    let guard = 0;
    while (cursor && guard < 30) {
      if (cursor === postId) throw new HttpError(400, 'cycle', 'هذه الإضافة ستُنشئ حلقة في السلسلة.');
      const up = await env.DB.prepare('SELECT parent_id FROM posts WHERE id = ?').bind(cursor).first();
      cursor = up?.parent_id || null;
      guard += 1;
    }
  }

  await env.DB.prepare('UPDATE posts SET parent_id = ? WHERE id = ? AND deleted_at IS NULL')
    .bind(rawParent, postId)
    .run();
  return json({ ok: true, post: await fetchPost(env, postId, user.id) });
}

async function editPost(request, env, postId) {
  const user = await requireActiveUser(request, env);
  await rate(user, env, `edit:${user.id}`, 20, 10 * 60 * 1000, 'تعديل كثير في وقت قصير.');
  const body = await readJson(request);
  const post = await env.DB.prepare(
    `SELECT p.id, p.user_id, p.text, p.repost_of,
            (SELECT count(*) FROM post_images pi WHERE pi.post_id = p.id) AS images,
            (SELECT count(*) FROM post_videos pv WHERE pv.post_id = p.id) AS videos
     FROM posts p WHERE p.id = ? AND p.deleted_at IS NULL`
  )
    .bind(postId)
    .first();
  if (!post) throw new HttpError(404, 'not_found', 'المنشور غير موجود.');
  // منشور فيه صورة أو فيديو يقدر يبقى بلا نص؛ منشور نصي ما ينفعش يتفضّى
  const hasMedia = (post.images || 0) > 0 || (post.videos || 0) > 0;
  const text = hasMedia ? cleanTextOptional(body.text, POST_MAX) : cleanText(body.text, POST_MAX);
  if (post.user_id !== user.id) throw new HttpError(403, 'forbidden', 'لا يمكنك تعديل منشور ليس لك.');
  if (text.length > PLAIN_POST_MAX && !user.can_series) {
    throw new HttpError(403, 'series_forbidden', 'النصوص الطويلة متاحة لحسابات الكتّاب فقط.');
  }
  if (post.repost_of) throw new HttpError(400, 'cannot_edit', 'إعادة النشر لا تُعدَّل. احذفها و أعد النشر.');
  const chapterTitle = body.chapter_title === undefined ? null : cleanOptionalSeries(body.chapter_title);
  const textChanged = post.text !== text;
  const titleChanged = chapterTitle !== null;
  if (!textChanged && !titleChanged) {
    return json({ post: await fetchPost(env, postId, user.id), unchanged: true });
  }

  const ts = now();
  if (textChanged) {
    await env.DB.prepare('UPDATE posts SET text = ?, edited_at = ? WHERE id = ? AND deleted_at IS NULL')
      .bind(text, ts, postId)
      .run();
  }
  if (titleChanged) {
    await env.DB.prepare('UPDATE posts SET chapter_title = ? WHERE id = ? AND deleted_at IS NULL')
      .bind(chapterTitle || null, postId)
      .run();
  }
  // الوسوم القديمة تتشال و تتكتب من جديد، عشان المنشور ما يفضلش في وسم مش موجود في نصه
  await env.DB.prepare('DELETE FROM post_tags WHERE post_id = ?').bind(postId).run();
  await saveTags(env, postId, text, ts);

  // ننبّه الإشارات الجديدة بس، من غير ما نبعتلهم تنبيه تاني على نفس الإشارة
  const oldHandles = [...new Set((String(post.text || '').match(/@[\p{L}\p{N}_]{2,40}/gu) || []).map((m) => m.slice(1)))].slice(0, 5);
  let skip = [];
  if (oldHandles.length) {
    const { results } = await env.DB.prepare(
      `SELECT id FROM users WHERE username IN (${oldHandles.map((_, i) => `?${i + 1}`).join(',')})`
    )
      .bind(...oldHandles)
      .all();
    skip = (results || []).map((r) => r.id);
  }
  await notifyMentions(env, { actorId: user.id, text, postId, skip });

  return json({ post: await fetchPost(env, postId, user.id), edited_at: ts });
}

async function likePost(request, env, postId) {
  const user = await requireActiveUser(request, env);
  await rate(user, env, `like:${user.id}`, 120, 10 * 60 * 1000, 'تفاعل كثير في وقت قصير.');
  const post = await env.DB.prepare('SELECT id, user_id, text FROM posts WHERE id = ? AND deleted_at IS NULL')
    .bind(postId)
    .first();
  if (!post) throw new HttpError(404, 'not_found', 'المنشور غير موجود.');
  const liked = await env.DB.prepare('INSERT OR IGNORE INTO likes (post_id, user_id, created_at) VALUES (?, ?, ?)')
    .bind(postId, user.id, now())
    .run();
  if (liked.meta?.changes) {
    await notify(env, { userId: post.user_id, actorId: user.id, kind: 'like', postId, preview: post.text });
  }
  const row = await env.DB.prepare('SELECT count(*) AS c FROM likes WHERE post_id = ?').bind(postId).first();
  return json({ likes: row.c, liked: true });
}

async function unlikePost(request, env, postId) {
  const user = await requireUser(request, env);
  await env.DB.prepare('DELETE FROM likes WHERE post_id = ? AND user_id = ?').bind(postId, user.id).run();
  const row = await env.DB.prepare('SELECT count(*) AS c FROM likes WHERE post_id = ?').bind(postId).first();
  return json({ likes: row.c, liked: false });
}

async function getReplies(request, env, postId) {
  await requireUser(request, env);
  const { results } = await env.DB.prepare(
    `SELECT r.id, r.text, r.created_at, r.user_id, u.display_name AS author_name, u.username AS author_username,
            ((u.is_owner = 1 OR u.verified = 1 OR EXISTS(SELECT 1 FROM verifications v WHERE v.user_id = u.id AND v.status = 'active' AND v.period_end > (strftime('%s','now') * 1000)))) AS author_verified,
            ${BADGE_SQL('u')} AS author_badge,
            (SELECT count(*) FROM avatars a WHERE a.user_id = r.user_id) AS has_avatar,
            (SELECT '/api/avatar/' || r.user_id || '?v=' || a.updated_at FROM avatars a WHERE a.user_id = r.user_id) AS avatar_url,
            (SELECT '/api/reply-audio/' || r.id || '?v=' || ra.created_at FROM reply_audio ra WHERE ra.reply_id = r.id) AS audio_url,
            (SELECT ra.duration_ms FROM reply_audio ra WHERE ra.reply_id = r.id) AS audio_ms,
            (SELECT ra.peaks FROM reply_audio ra WHERE ra.reply_id = r.id) AS audio_peaks
     FROM replies r JOIN users u ON u.id = r.user_id
     WHERE r.post_id = ? AND r.deleted_at IS NULL
     ORDER BY r.created_at ASC LIMIT 200`
  )
    .bind(postId)
    .all();
  return json({
    replies: (results || []).map((r) => ({
      id: r.id,
      text: r.text,
      created_at: r.created_at,
      audio: r.audio_url || null,
      audio_ms: r.audio_ms || null,
      audio_peaks: r.audio_peaks || '',
      author: {
        id: r.user_id,
        name: r.author_name,
        username: r.author_username || null,
        verified: !!r.author_verified,
        badge: r.author_badge || null,
        avatar: r.avatar_url || null,
      },
    })),
  });
}

async function createReply(request, env, postId) {
  const user = await requireActiveUser(request, env);
  await rate(user, env, `reply:${user.id}`, 40, 10 * 60 * 1000, 'ردود كثيرة في وقت قصير.');
  const body = await readJson(request);
  // رد صوتي ممكن يبقى بلا نص، زي المنشور الصوتي
  const text = body.audio_only ? cleanTextOptional(body.text, REPLY_MAX) : cleanText(body.text, REPLY_MAX);
  const post = await env.DB.prepare('SELECT id, user_id, text FROM posts WHERE id = ? AND deleted_at IS NULL')
    .bind(postId)
    .first();
  if (!post) throw new HttpError(404, 'not_found', 'المنشور غير موجود.');
  const id = newId();
  const ts = now();
  const replyTags = extractTags(text);
  for (const tag of replyTags) {
    await env.DB.prepare('INSERT OR IGNORE INTO reply_tags (reply_id, tag, created_at) VALUES (?, ?, ?)')
      .bind(id, tag, ts)
      .run();
  }
  await env.DB.prepare('INSERT INTO replies (id, post_id, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, postId, user.id, text, ts)
    .run();
  await notify(env, { userId: post.user_id, actorId: user.id, kind: 'reply', postId, replyId: id, preview: text });
  await notifyMentions(env, { actorId: user.id, text, postId, replyId: id });
  const avatarRow = await env.DB.prepare('SELECT updated_at FROM avatars WHERE user_id = ?').bind(user.id).first();
  return json(
    {
      reply: {
        id,
        text,
        created_at: ts,
        author: {
          id: user.id,
          name: user.display_name,
          avatar: avatarRow ? `/api/avatar/${user.id}?v=${avatarRow.updated_at}` : null,
        },
      },
    },
    201
  );
}

/* ------------------------------------------------------------------ */
/* الحفظ و البلوك و البلاغات                                            */
/* ------------------------------------------------------------------ */

async function toggleSave(request, env, postId, save) {
  const user = await requireUser(request, env);
  if (save) {
    const post = await env.DB.prepare('SELECT id FROM posts WHERE id = ? AND deleted_at IS NULL')
      .bind(postId)
      .first();
    if (!post) throw new HttpError(404, 'not_found', 'المنشور غير موجود.');
    await env.DB.prepare('INSERT OR IGNORE INTO saved (user_id, post_id, created_at) VALUES (?, ?, ?)')
      .bind(user.id, postId, now())
      .run();
  } else {
    await env.DB.prepare('DELETE FROM saved WHERE user_id = ? AND post_id = ?').bind(user.id, postId).run();
  }
  return json({ saved: save });
}

async function listSaved(request, env) {
  const user = await requireUser(request, env);
  const { results } = await env.DB.prepare(
    `SELECT ${POST_COLUMNS} FROM saved s
     JOIN posts p ON p.id = s.post_id JOIN users u ON u.id = p.user_id
     WHERE s.user_id = ?1 AND p.deleted_at IS NULL AND p.hidden = 0
     ORDER BY s.created_at DESC LIMIT 50`
  )
    .bind(user.id)
    .all();
  const posts = [];
  for (const row of results || []) posts.push(await enrichPost(env, row, user.id));
  return json({ posts });
}

async function myPosts(request, env) {
  const user = await requireUser(request, env);
  const { results } = await env.DB.prepare(
    `SELECT ${POST_COLUMNS} FROM posts p JOIN users u ON u.id = p.user_id
     WHERE p.user_id = ?1 AND p.deleted_at IS NULL
     ORDER BY p.created_at DESC LIMIT 50`
  )
    .bind(user.id)
    .all();
  const posts = [];
  for (const row of results || []) posts.push(await enrichPost(env, row, user.id));
  return json({ posts });
}

async function blockUser(request, env, targetId, block) {
  const user = await requireUser(request, env);
  if (targetId === user.id) throw new HttpError(400, 'self_block', 'لا يمكنك حجب نفسك.');
  const target = await env.DB.prepare('SELECT id, is_owner FROM users WHERE id = ? AND deleted_at IS NULL')
    .bind(targetId)
    .first();
  if (!target) throw new HttpError(404, 'not_found', 'المستخدم غير موجود.');
  if (target.is_owner) throw new HttpError(403, 'owner_protected', 'لا يمكنك حجب صاحب الموقع.');
  if (block) {
    await env.DB.prepare('INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)')
      .bind(user.id, targetId, now())
      .run();
  } else {
    await env.DB.prepare('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?')
      .bind(user.id, targetId)
      .run();
  }
  return json({ blocked: block });
}

async function listBlocks(request, env) {
  const user = await requireUser(request, env);
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.display_name, u.handle,
            (SELECT count(*) FROM avatars a WHERE a.user_id = u.id) AS has_avatar,
            (SELECT '/api/avatar/' || u.id || '?v=' || a.updated_at FROM avatars a WHERE a.user_id = u.id) AS avatar_url
     FROM blocks b JOIN users u ON u.id = b.blocked_id
     WHERE b.blocker_id = ? ORDER BY b.created_at DESC`
  )
    .bind(user.id)
    .all();
  return json({
    blocked: (results || []).map((u) => ({
      id: u.id,
      name: u.display_name,
      handle: u.handle,
      avatar: u.avatar_url || null,
    })),
  });
}

async function createReport(request, env, postId) {
  const user = await requireUser(request, env);
  await rate(user, env, `report:${user.id}`, 20, 60 * 60 * 1000, 'بلاغات كثيرة.');
  const body = await readJson(request);
  const reason = cleanText(body.reason || 'أخرى', 80);
  const note = body.note ? cleanText(body.note, 300) : null;
  const post = await env.DB.prepare(
    `SELECT p.id, p.user_id, u.is_owner FROM posts p JOIN users u ON u.id = p.user_id
     WHERE p.id = ? AND p.deleted_at IS NULL`
  )
    .bind(postId)
    .first();
  if (!post) throw new HttpError(404, 'not_found', 'المنشور غير موجود.');
  if (post.is_owner) throw new HttpError(403, 'owner_protected', 'لا يمكنك الإبلاغ عن منشور صاحب الموقع.');
  const existing = await env.DB.prepare(
    "SELECT id FROM reports WHERE post_id = ? AND reporter_id = ? AND status = 'open'"
  )
    .bind(postId, user.id)
    .first();
  if (existing) throw new HttpError(409, 'already_reported', 'لقد أبلغت عن هذا المنشور من قبل.');

  await env.DB.prepare(
    `INSERT INTO reports (id, post_id, target_user_id, reporter_id, reason, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(newId(), postId, post.user_id, user.id, reason, note, now())
    .run();
  return json({ ok: true }, 201);
}

/* بلاغ عن حساب (مش عن منشور): نفس جدول البلاغات، بس من غير post_id. */
async function createUserReport(request, env, targetId) {
  const user = await requireUser(request, env);
  await rate(user, env, `report:${user.id}`, 20, 60 * 60 * 1000, 'بلاغات كثيرة.');
  const body = await readJson(request);
  const reason = cleanText(body.reason || 'أخرى', 80);
  const note = body.note ? cleanText(body.note, 300) : null;

  const target = await env.DB.prepare('SELECT id, is_owner, deleted_at FROM users WHERE id = ?')
    .bind(targetId)
    .first();
  if (!target || target.deleted_at) throw new HttpError(404, 'not_found', 'هذا الحساب غير موجود.');
  if (target.id === user.id) throw new HttpError(400, 'self_report', 'لا يمكنك الإبلاغ عن حسابك.');
  if (target.is_owner) throw new HttpError(403, 'owner_protected', 'لا يمكنك الإبلاغ عن صاحب الموقع.');

  const existing = await env.DB.prepare(
    "SELECT id FROM reports WHERE post_id IS NULL AND target_user_id = ? AND reporter_id = ? AND status = 'open'"
  )
    .bind(targetId, user.id)
    .first();
  if (existing) throw new HttpError(409, 'already_reported', 'لقد أبلغت عن هذا الحساب من قبل.');

  await env.DB.prepare(
    `INSERT INTO reports (id, post_id, target_user_id, reporter_id, reason, note, created_at)
     VALUES (?, NULL, ?, ?, ?, ?, ?)`
  )
    .bind(newId(), targetId, user.id, reason, note, now())
    .run();
  return json({ ok: true }, 201);
}

/** تصدير بيانات المستخدم: حسابه و منشوراته و ردوده، بصيغة JSON. */
/** إعدادات الخصوصية: حساب خاص + سياسة الرسائل. */
async function setPrivacy(request, env) {
  const user = await requireActiveUser(request, env);
  const body = await readJson(request);
  const fields = [];
  const binds = [];
  if (body.private_account !== undefined) {
    fields.push('private_account = ?');
    binds.push(body.private_account ? 1 : 0);
  }
  if (body.dm_policy !== undefined) {
    const policy = ['everyone', 'followers', 'none'].includes(body.dm_policy) ? body.dm_policy : 'everyone';
    fields.push('dm_policy = ?');
    binds.push(policy);
  }
  if (!fields.length) throw new HttpError(400, 'bad_request', 'لا يوجد ما يُحدَّث.');
  binds.push(user.id);
  await env.DB.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`).bind(...binds).run();
  return json({ ok: true, private_account: body.private_account, dm_policy: body.dm_policy });
}

/** تفضيلات الإشعارات: أنواع مفتوحة/مقفولة + قائمة المكتومين. */
async function setNotifyPrefs(request, env) {
  const user = await requireActiveUser(request, env);
  const body = await readJson(request);
  const prefs = {};
  for (const key of ['reply', 'follow', 'like', 'message', 'mention', 'quote', 'repost', 'verify']) {
    if (typeof body[key] === 'boolean') prefs[key] = body[key];
  }
  await env.DB.prepare('UPDATE users SET notify_prefs = ? WHERE id = ?')
    .bind(JSON.stringify(prefs), user.id)
    .run();
  return json({ ok: true, prefs });
}

async function listMutes(request, env) {
  const user = await requireActiveUser(request, env);
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.display_name AS name, u.username, m.created_at
       FROM mutes m JOIN users u ON u.id = m.muted_id
      WHERE m.user_id = ? ORDER BY m.created_at DESC LIMIT 100`
  )
    .bind(user.id)
    .all();
  return json({ mutes: results || [] });
}

async function addMute(request, env) {
  const user = await requireActiveUser(request, env);
  const body = await readJson(request);
  const target = String(body.user_id || '');
  if (!target || target === user.id) throw new HttpError(400, 'bad_target', 'لا يمكن كتم هذا الحساب.');
  await env.DB.prepare('INSERT OR IGNORE INTO mutes (user_id, muted_id, created_at) VALUES (?, ?, ?)')
    .bind(user.id, target, now())
    .run();
  return json({ ok: true });
}

async function removeMute(request, env, userId) {
  const user = await requireActiveUser(request, env);
  await env.DB.prepare('DELETE FROM mutes WHERE user_id = ? AND muted_id = ?').bind(user.id, userId).run();
  return json({ ok: true });
}

async function exportMyData(request, env) {
  const user = await requireActiveUser(request, env);
  await rate(user, env, `export:${user.id}`, 3, 60 * 60 * 1000, 'التصدير كثير في وقت قصير.');
  const { results: posts } = await env.DB.prepare(
    `SELECT id, text, created_at, parent_id, quoted_id, short_code
       FROM posts WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at ASC`
  )
    .bind(user.id)
    .all();
  const { results: replies } = await env.DB.prepare(
    `SELECT id, post_id, text, created_at FROM replies WHERE user_id = ? AND deleted_at IS NULL ORDER BY created_at ASC`
  )
    .bind(user.id)
    .all();
  const { results: likes } = await env.DB.prepare(
    'SELECT post_id, created_at FROM likes WHERE user_id = ? ORDER BY created_at ASC'
  )
    .bind(user.id)
    .all();
  return json({
    exported_at: now(),
    app: 'لمتنا',
    user: { id: user.id, username: user.username, name: user.display_name, bio: user.bio, created_at: user.created_at },
    posts: posts || [],
    replies: replies || [],
    likes: likes || [],
  });
}

async function deleteAccount(request, env) {
  const user = await requireUser(request, env);
  if (user.is_owner) {
    throw new HttpError(403, 'owner_protected', 'لا يمكن حذف حساب صاحب الموقع من التطبيق.');
  }
  if (user.username === 'lametna') {
    throw new HttpError(403, 'official_protected', 'هذا حساب المنصة الرسمي، لا يمكن حذفه.');
  }
  const body = await readJson(request);
  const code = validCode(body.code);
  const row = await env.DB.prepare('SELECT code_hash FROM users WHERE id = ?').bind(user.id).first();
  if (!(await verifyCode(code, row.code_hash))) {
    throw new HttpError(401, 'wrong_code', 'الرمز غير صحيح. لم يُحذف الحساب.');
  }
  const ts = now();
  await env.DB.prepare(
    `UPDATE users SET deleted_at = ?, handle = ?, display_name = ?, bio = '',
       code_hash = 'deleted', role = 'user', status = 'deleted',
       released_username = COALESCE(released_username, username),
       username = ?
     WHERE id = ?`
  )
    .bind(ts, `deleted-${user.id}`, 'حساب محذوف', `deleted-${user.id}`, user.id)
    .run();
  await env.DB.prepare('UPDATE posts SET deleted_at = ? WHERE user_id = ? AND deleted_at IS NULL')
    .bind(ts, user.id)
    .run();
  await env.DB.prepare('DELETE FROM avatars WHERE user_id = ?').bind(user.id).run();
  await env.DB.prepare('DELETE FROM saved WHERE user_id = ?').bind(user.id).run();
  await env.DB.prepare('DELETE FROM blocks WHERE blocker_id = ? OR blocked_id = ?').bind(user.id, user.id).run();
  await env.DB.prepare('UPDATE dm_messages SET deleted_at = ?, body = ? WHERE from_id = ? AND deleted_at IS NULL')
    .bind(ts, 'رسالة من حساب محذوف', user.id)
    .run();
  await env.DB.prepare('UPDATE stories SET deleted_at = ? WHERE user_id = ? AND deleted_at IS NULL')
    .bind(ts, user.id)
    .run();
  await env.DB.prepare('DELETE FROM story_views WHERE user_id = ?').bind(user.id).run();
  return json({ ok: true }, 200, { 'set-cookie': clearCookie({ secure: isHttps(request) }) });
}

/* ------------------------------------------------------------------ */
/* الناس                                                              */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* التوثيق كاشتراك: طلب → موافقة → مدة → تجديد → انتهاء لوحده          */
/* ------------------------------------------------------------------ */

/**
 * حالة التوثيق محسوبة من نهاية المدة في كل قراءة — لا يوجد علم مخزّن،
 * فالشارة بتختفي لوحدها أول ما المدة تخلص، من غير ما أدمن يفتكر حاجة.
 */
function verifyState(row, ts = Date.now()) {
  if (!row) {
    return { status: 'none', days_left: 0, period_end: null, expiring_soon: false, price_egp: VERIFY_PRICE_EGP };
  }
  const base = {
    status: row.status,
    period_end: row.period_end || null,
    months: row.months || 1,
    price_egp: row.price_egp ?? VERIFY_PRICE_EGP,
    days_left: 0,
    expiring_soon: false,
  };
  if (row.status !== 'active') return base;
  const end = row.period_end || 0;
  if (end <= ts) return { ...base, status: 'expired', days_left: 0 };
  const daysLeft = Math.ceil((end - ts) / DAY_MS);
  return { ...base, days_left: daysLeft, expiring_soon: daysLeft <= VERIFY_WARN_DAYS };
}

/** مدد التوثيق و أسعارها — بيانات في القاعدة، الأدمن بيعدّلها من اللوحة. */
async function listVerifyPlans(env, onlyActive = true) {
  const rows = await env.DB.prepare(
    `SELECT months, label, price_egp, active, sort_order FROM verify_plans
     ${onlyActive ? 'WHERE active = 1' : ''} ORDER BY sort_order, months`
  ).all();
  return rows.results || [];
}

async function getVerifyPlans(request, env) {
  await requireUser(request, env);
  const plans = await listVerifyPlans(env, true);
  return json({
    plans: plans.map((p) => ({
      months: p.months,
      // الأرقام دائمًا لاتينية في الواجهة، حتى لو النص محفوظ بأرقام هندية
      label: String(p.label || '').replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))),
      price_egp: p.price_egp,
    })),
  });
}

async function adminVerifyPlans(request, env) {
  await requireAdmin(request, env);
  const plans = await listVerifyPlans(env, false);
  return json({ plans });
}

async function adminUpdateVerifyPlan(request, env, months) {
  await requireAdmin(request, env);
  const plan = await env.DB.prepare('SELECT * FROM verify_plans WHERE months = ?')
    .bind(months)
    .first();
  if (!plan) throw new HttpError(404, 'not_found', 'هذه المدة غير موجودة.');
  const body = await readJson(request);
  const price =
    body.price_egp === null || body.price_egp === '' || body.price_egp === undefined
      ? null
      : Math.max(0, Math.round(Number(body.price_egp)));
  if (price !== null && !Number.isFinite(price)) {
    throw new HttpError(400, 'bad_price', 'السعر ليس رقمًا.');
  }
  const active = body.active === undefined ? plan.active : body.active ? 1 : 0;
  await env.DB.prepare(
    'UPDATE verify_plans SET price_egp = ?, active = ?, updated_at = ? WHERE months = ?'
  )
    .bind(price, active, now(), months)
    .run();
  return json({ plan: { months, price_egp: price, active: !!active } });
}

async function getMyVerification(request, env) {
  const user = await requireUser(request, env);
  if (user.is_owner) {
    return json({
      verification: {
        status: 'owner',
        days_left: 0,
        period_end: null,
        expiring_soon: false,
        price_egp: null,
        can_request: false,
        requested_at: null,
        decided_at: null,
      },
    });
  }
  const row = await env.DB.prepare(
    'SELECT * FROM verifications WHERE user_id = ? ORDER BY requested_at DESC LIMIT 1'
  )
    .bind(user.id)
    .first();
  const state = verifyState(row);
  return json({
    verification: {
      ...state,
      requested_at: row?.requested_at || null,
      decided_at: row?.decided_at || null,
      can_request: state.status === 'none' || state.status === 'expired' || state.status === 'rejected' || state.status === 'canceled',
    },
  });
}

async function requestVerification(request, env) {
  const user = await requireActiveUser(request, env);
  if (user.is_owner) return json({ verification: { status: 'owner' } }, 200);
  let body = {};
  try {
    body = await readJson(request);
  } catch {
    body = {};
  }
  const months = Math.min(Math.max(Number(body.months) || 1, 1), 12);
  const plan = await env.DB.prepare('SELECT months, price_egp, active FROM verify_plans WHERE months = ?')
    .bind(months)
    .first();
  if (!plan || !plan.active) throw new HttpError(400, 'bad_plan', 'هذه المدة غير متاحة.');
  const open = await env.DB.prepare(
    "SELECT id, status FROM verifications WHERE user_id = ? AND status IN ('requested','active')"
  )
    .bind(user.id)
    .first();
  if (open) {
    throw new HttpError(
      409,
      'already_open',
      open.status === 'active' ? 'التوثيق سارٍ لديك بالفعل.' : 'طلبك في انتظار موافقة الإدارة.'
    );
  }
  const id = newId();
  await env.DB.prepare(
    `INSERT INTO verifications (id, user_id, status, months, price_egp, requested_at)
     VALUES (?, ?, 'requested', ?, ?, ?)`
  )
    .bind(id, user.id, plan.months, plan.price_egp ?? null, now())
    .run();
  return json({ verification: { status: 'requested', id, months: plan.months, price_egp: plan.price_egp ?? null } }, 201);
}

async function adminVerifications(request, env) {
  await requireAdmin(request, env);
  const rows = await env.DB.prepare(
    `SELECT v.*, u.display_name, u.username FROM verifications v
     JOIN users u ON u.id = v.user_id
     ORDER BY CASE v.status WHEN 'requested' THEN 0 ELSE 1 END, v.requested_at DESC
     LIMIT 100`
  ).all();
  return json({
    verifications: (rows.results || []).map((row) => ({
      id: row.id,
      user: { id: row.user_id, name: row.display_name, username: row.username || null },
      ...verifyState(row),
      requested_at: row.requested_at,
      decided_at: row.decided_at || null,
    })),
  });
}

async function adminVerificationAction(request, env, id, action) {
  const admin = await requireAdmin(request, env);
  const row = await env.DB.prepare('SELECT * FROM verifications WHERE id = ?').bind(id).first();
  if (!row) throw new HttpError(404, 'not_found', 'الطلب غير موجود.');
  let body = {};
  try {
    body = await readJson(request);
  } catch {
    body = {};
  }
  const months = Math.min(Math.max(Number(body.months) || row.months || 1, 1), 12);
  const ts = now();

  if (action === 'approve') {
    await env.DB.prepare(
      `UPDATE verifications SET status = 'active', months = ?, decided_at = ?, decided_by = ?,
       period_start = ?, period_end = ? WHERE id = ?`
    )
      .bind(months, ts, admin.id, ts, ts + months * 30 * DAY_MS, id)
      .run();
  } else if (action === 'renew') {
    const base = row.period_end && row.period_end > ts ? row.period_end : ts;
    const plan = await env.DB.prepare('SELECT price_egp FROM verify_plans WHERE months = ?')
      .bind(months)
      .first();
    if (plan) {
      await env.DB.prepare('UPDATE verifications SET price_egp = ? WHERE id = ?')
        .bind(plan.price_egp ?? null, id)
        .run();
    }
    await env.DB.prepare(
      `UPDATE verifications SET status = 'active', months = ?, decided_at = ?, decided_by = ?,
       period_start = COALESCE(period_start, ?), period_end = ? WHERE id = ?`
    )
      .bind(months, ts, admin.id, ts, base + months * 30 * DAY_MS, id)
      .run();
  } else if (action === 'reject') {
    await env.DB.prepare(
      "UPDATE verifications SET status = 'rejected', decided_at = ?, decided_by = ? WHERE id = ?"
    )
      .bind(ts, admin.id, id)
      .run();
  } else if (action === 'end') {
    await env.DB.prepare(
      "UPDATE verifications SET status = 'canceled', period_end = ? WHERE id = ?"
    )
      .bind(ts, id)
      .run();
  } else {
    throw new HttpError(400, 'bad_action', 'إجراء غير معروف.');
  }
  const updated = await env.DB.prepare('SELECT * FROM verifications WHERE id = ?').bind(id).first();
  return json({ verification: { id, ...verifyState(updated) } });
}

async function getPostByCode(request, env, code) {
  const user = await requireUser(request, env);
  const post = await postByCode(env, code, user.id);
  if (!post) throw new HttpError(404, 'not_found', 'المنشور غير موجود.');
  return json({ post });
}

/** كارت لينك لموقع تاني: بنقرا Open Graph من الصفحة، و بنخزّن النتيجة في الكاش. */
const LINK_PREVIEW_TTL = 60 * 60;   // ساعة

function metaContent(html, names) {
  for (const name of names) {
    const patterns = [
      new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]+content=["']([^"']*)["']`, 'i'),
      new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${name}["']`, 'i'),
    ];
    for (const re of patterns) {
      const m = re.exec(html);
      if (m && m[1]) return m[1].trim();
    }
  }
  return '';
}

function decodeEntities(text) {
  return String(text)
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ');
}

// نسخة كاش المعاينات: نغيّرها لما منطق المعاينة يتغير، عشان الكاش القديم ما يفضلش شغال
const LINK_PREVIEW_VERSION = 2;

async function linkPreview(request, env, url) {
  const user = await requireUser(request, env);
  await rate(user, env, `preview:${user.id}`, 60, 10 * 60 * 1000, 'معاينات كثيرة في وقت قصير.');
  const raw = (url.searchParams.get('url') || '').trim();
  let target;
  try {
    target = new URL(raw);
  } catch {
    throw new HttpError(400, 'bad_url', 'الرابط غير صالح.');
  }
  if (!['http:', 'https:'].includes(target.protocol)) {
    throw new HttpError(400, 'bad_url', 'الرابط غير صالح.');
  }

  const cacheKey = new Request(`https://lametna.us.ci/__link-preview?v=${LINK_PREVIEW_VERSION}&u=${encodeURIComponent(target.href)}`, { method: 'GET' });
  const cache = caches.default;
  const hit = await cache.match(cacheKey);
  if (hit) return hit;

  let title = '';
  let description = '';
  let image = '';
  let site = target.hostname.replace(/^www\./, '');

  // لينك لمنشور جوه لمتنا: الـ Worker مش بيقدر يجيب صفحات نفسه،
  // فبنجيب المنشور من قاعدة البيانات على طول بدل الجلب.
  const selfOrigin = new URL(request.url).origin;
  if (target.origin === selfOrigin) {
    const m = /^\/(?:p\/([a-z0-9]{6,12})|t\/([\w-]{8,64}))\/?$/.exec(target.pathname);
    if (m) {
      const row = await env.DB.prepare(
        `SELECT p.id, p.short_code, p.text, u.display_name,
                (SELECT pi.updated_at FROM post_images pi WHERE pi.post_id = p.id) AS image_at
         FROM posts p JOIN users u ON u.id = p.user_id
         WHERE (p.short_code = ? OR p.id = ?) AND p.deleted_at IS NULL AND p.hidden = 0`
      )
        .bind(m[1] || '', m[2] || m[1] || '')
        .first();
      if (row) {
        const flat = String(row.text || '').replace(/\s+/g, ' ').trim();
        const payload = {
          url: `${selfOrigin}/p/${row.short_code || row.id}`,
          site: 'لمتنا',
          title: flat.length <= 70 ? flat : `${flat.slice(0, 70).trim()}…`,
          description: flat.length <= 200 ? flat : `${flat.slice(0, 200).trim()}…`,
          image: row.image_at ? `${selfOrigin}/api/post-image/${row.id}?v=${row.image_at}` : '',
        };
        const response = json(payload);
        response.headers.set('cache-control', `public, max-age=${LINK_PREVIEW_TTL}`);
        await caches.default.put(cacheKey, response.clone()).catch(() => {});
        return response;
      }
    }
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(target.href, {
      signal: controller.signal,
      redirect: 'follow',
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; LametnaBot/1.0)', accept: 'text/html' },
    });
    clearTimeout(timer);
    if (res.ok) {
      const type = res.headers.get('content-type') || '';
      if (type.includes('text/html')) {
        const body = (await res.text()).slice(0, 300000);
        title = decodeEntities(metaContent(body, ['og:title', 'twitter:title']) || (/<title[^>]*>([^<]*)<\/title>/i.exec(body)?.[1] || ''));
        description = decodeEntities(metaContent(body, ['og:description', 'twitter:description', 'description']));
        image = metaContent(body, ['og:image', 'twitter:image']);
        site = decodeEntities(metaContent(body, ['og:site_name'])) || site;
      }
    }
  } catch {
    /* فشل الجلب: كارت بالدومين بس */
  }
  if (image && !/^https?:/i.test(image)) {
    try {
      image = new URL(image, target.href).href;
    } catch {
      image = '';
    }
  }
  const payload = {
    url: target.href,
    site,
    title: title.slice(0, 200),
    description: description.slice(0, 400),
    image: image.slice(0, 500),
  };
  const response = json(payload);
  response.headers.set('cache-control', `public, max-age=${LINK_PREVIEW_TTL}`);
  const ctx = caches.default;
  await ctx.put(cacheKey, response.clone()).catch(() => {});
  return response;
}

/* ------------------------------------------------------------------ */
/* إحصائيات المنشور (لصاحب المنشور بس)                                 */
/* ------------------------------------------------------------------ */

/**
 * يسجل أحداث المنشور: impression (ظهر في خط زمني حد) أو open (حد فتحه).
 * بيتسجل مرة واحدة لكل مستخدم لكل منشور، و مش بيعد صاحب المنشور نفسه.
 */
async function recordPostEvents(request, env) {
  const user = await requireUser(request, env);
  if (user.is_owner) return json({ recorded: 0, skipped: 'owner' });
  const body = await readJson(request);
  const kind = body.kind === 'open' ? 'open' : body.kind === 'impression' ? 'impression' : null;
  if (!kind) throw new HttpError(400, 'bad_kind', 'نوع الحدث غير معروف.');
  const ids = Array.isArray(body.ids) ? body.ids.map((id) => String(id)).slice(0, 50) : [];
  if (!ids.length) return json({ recorded: 0 });
  const ts = now();
  const stmt = env.DB.prepare(
    `INSERT OR IGNORE INTO post_events (post_id, user_id, kind, created_at)
     SELECT id, ?1, ?2, ?3 FROM posts
     WHERE id = ?4 AND user_id != ?1 AND deleted_at IS NULL`
  );
  await env.DB.batch(ids.map((id) => stmt.bind(user.id, kind, ts, id)));
  return json({ recorded: ids.length });
}

async function postStats(request, env, postId) {
  const user = await requireUser(request, env);
  const post = await env.DB.prepare(
    'SELECT id, user_id FROM posts WHERE id = ? AND deleted_at IS NULL'
  )
    .bind(postId)
    .first();
  if (!post) throw new HttpError(404, 'not_found', 'المنشور غير موجود.');
  if (post.user_id !== user.id && user.role !== 'admin') {
    throw new HttpError(403, 'not_author', 'هذه الإحصائيات لصاحب المنشور فقط.');
  }
  const rows = await env.DB.prepare(
    'SELECT kind, count(*) AS c FROM post_events WHERE post_id = ? GROUP BY kind'
  )
    .bind(postId)
    .all();
  const seen = { impression: 0, open: 0 };
  for (const row of rows.results || []) seen[row.kind] = row.c;
  const parts = await env.DB.prepare(
    `SELECT
       (SELECT count(*) FROM likes l JOIN users lu ON lu.id = l.user_id
          WHERE l.post_id = ?1 AND lu.is_owner = 0) AS likes,
       (SELECT count(*) FROM replies r JOIN users ru ON ru.id = r.user_id
          WHERE r.post_id = ?1 AND r.deleted_at IS NULL AND ru.is_owner = 0) AS replies,
       (SELECT count(*) FROM posts p JOIN users pu ON pu.id = p.user_id
          WHERE p.repost_of = ?1 AND p.deleted_at IS NULL AND pu.is_owner = 0) AS reposts,
       (SELECT count(*) FROM posts p JOIN users pu ON pu.id = p.user_id
          WHERE p.quoted_id = ?1 AND p.deleted_at IS NULL AND pu.is_owner = 0) AS quotes,
       (SELECT count(*) FROM saved s JOIN users su ON su.id = s.user_id
          WHERE s.post_id = ?1 AND su.is_owner = 0) AS saves`
  )
    .bind(postId)
    .first();
  const interactions = parts.likes + parts.replies + parts.reposts + parts.quotes + parts.saves;

  // سلسلة زمنية: آخر 30 يومًا، لكل يوم ظهور في الخط الزمني و فتح للمنشور
  const DAY_MS = 86400000;
  const since = now() - 29 * DAY_MS;
  const seriesRows = await env.DB.prepare(
    `SELECT CAST(created_at / ${DAY_MS} AS INTEGER) AS day, kind, count(*) AS c
     FROM post_events WHERE post_id = ? AND created_at >= ? GROUP BY day, kind`
  )
    .bind(postId, since)
    .all();
  const buckets = new Map();
  for (const row of seriesRows.results || []) {
    const entry = buckets.get(row.day) || { impression: 0, open: 0 };
    entry[row.kind] = row.c;
    buckets.set(row.day, entry);
  }
  const today = Math.floor(now() / DAY_MS);
  const series = [];
  for (let i = 29; i >= 0; i -= 1) {
    const day = today - i;
    const entry = buckets.get(day) || { impression: 0, open: 0 };
    series.push({ day, impressions: entry.impression || 0, opens: entry.open || 0 });
  }

  return json({
    stats: {
      impressions: seen.impression,
      opens: seen.open,
      interactions,
      likes: parts.likes,
      replies: parts.replies,
      reposts: parts.reposts,
      quotes: parts.quotes,
      saves: parts.saves,
      series,
    },
  });
}

async function usernameAvailable(request, env, url) {
  // متاح قبل الدخول (شاشة التسجيل بتحتاجه)، فمحدود بالـIP.
  // فحص أسماء المستخدمين: حد عام من غير ما نخزّن أي حاجة عن الجهاز
  await requireRate(env, 'uname:all', 600, 60 * 60 * 1000, 'فحوصات كثيرة. انتظر قليلًا.');
  const raw = (url.searchParams.get('u') || '').trim();
  if (!raw) return json({ available: false, reason: 'empty' });
  let username;
  try {
    username = validUsername(raw);
  } catch (error) {
    return json({ available: false, reason: 'invalid', message: error.message });
  }
  const row = await env.DB.prepare('SELECT id FROM users WHERE username = ?').bind(username).first();
  return json({ available: !row, username });
}

// ===== المتابعة =====
async function toggleFollow(request, env, targetId) {
  const user = await requireUser(request, env);
  if (targetId === user.id) throw new HttpError(400, 'self_follow', 'لا يمكنك متابعة نفسك.');
  const target = await env.DB.prepare('SELECT id, deleted_at FROM users WHERE id = ?').bind(targetId).first();
  if (!target || target.deleted_at) throw new HttpError(404, 'not_found', 'الحساب غير موجود.');
  const body = await readJson(request);
  const action = body.action === 'unfollow' ? 'unfollow' : 'follow';
  await requireRate(env, `follow:${user.id}`, 120, 3600000, 'محاولات كثيرة. أعد المحاولة بعد قليل.');
  if (action === 'follow') {
    const added = await env.DB.prepare('INSERT OR IGNORE INTO follows (follower_id, followee_id, created_at) VALUES (?, ?, ?)')
      .bind(user.id, targetId, now())
      .run();
    if (added?.meta?.changes) await notify(env, { userId: targetId, actorId: user.id, kind: 'follow' });
  } else {
    await env.DB.prepare('DELETE FROM follows WHERE follower_id = ? AND followee_id = ?').bind(user.id, targetId).run();
  }
  const counts = await followCounts(env, targetId, user.id);
  return json({ ok: true, action, ...counts });
}

async function followCounts(env, userId, viewerId) {
  const row = await env.DB.prepare(
    `SELECT
       (SELECT COUNT(*) FROM follows WHERE followee_id = ?1) AS followers,
       (SELECT COUNT(*) FROM follows WHERE follower_id = ?1) AS following,
       (SELECT COUNT(*) FROM follows WHERE follower_id = ?2 AND followee_id = ?1) AS is_following`
  )
    .bind(userId, viewerId || '')
    .first();
  return {
    followers: row?.followers || 0,
    following: row?.following || 0,
    is_following: !!row?.is_following,
  };
}

async function getUserCard(request, env, targetId) {
  const user = await requireUser(request, env);
  const row = await env.DB.prepare(
    `SELECT u.id, u.display_name, u.handle, u.username, u.bio, u.created_at, u.is_owner,
            ((u.is_owner = 1 OR u.verified = 1 OR EXISTS(SELECT 1 FROM verifications v WHERE v.user_id = u.id AND v.status = 'active' AND v.period_end > (strftime('%s','now') * 1000)))) AS verified,
            ${BADGE_SQL('u')} AS badge,
            (SELECT count(*) FROM posts p WHERE p.user_id = u.id AND p.deleted_at IS NULL AND p.hidden = 0) AS posts,
            (SELECT '/api/avatar/' || u.id || '?v=' || a.updated_at FROM avatars a WHERE a.user_id = u.id) AS avatar_url,
            (SELECT '/api/cover/' || u.id || '?v=' || c.updated_at FROM covers c WHERE c.user_id = u.id) AS cover_url
     FROM users u WHERE u.id = ? AND u.deleted_at IS NULL`
  )
    .bind(targetId)
    .first();
  if (!row) throw new HttpError(404, 'not_found', 'الحساب غير موجود.');
  const counts = await followCounts(env, targetId, user.id);
  const badgeRow = await env.DB.prepare('SELECT badge FROM users WHERE id = ?').bind(targetId).first();
  const badgeKind = (badgeRow && badgeRow.badge) || (row.role === 'admin' ? 'admin' : (row.verified ? 'verified' : null));
  return json({
    user: {
      id: row.id,
      name: row.display_name,
      username: row.username,
      handle: row.handle,
      bio: row.bio || '',
      verified: !!row.verified,
      badge: badgeKind,
      owner: !!row.is_owner,
      avatar_url: row.avatar_url || null,
      cover_url: row.cover_url || null,
      posts: row.posts || 0,
      created_at: row.created_at,
    },
    ...counts,
    is_me: row.id === user.id,
  });
}

async function getUserFollows(request, env, targetId, url) {
  const viewer = await requireUser(request, env);
  const type = url.searchParams.get('type') === 'following' ? 'following' : 'followers';
  const sql = type === 'followers'
    ? `SELECT u.id, u.display_name, u.username, u.handle,
              ((u.is_owner = 1 OR u.verified = 1 OR EXISTS(SELECT 1 FROM verifications v WHERE v.user_id = u.id AND v.status = 'active' AND v.period_end > (strftime('%s','now') * 1000)))) AS verified,
              ${BADGE_SQL('u')} AS badge,
              (SELECT '/api/avatar/' || u.id || '?v=' || a.updated_at FROM avatars a WHERE a.user_id = u.id) AS avatar_url,
              (SELECT COUNT(*) FROM follows f2 WHERE f2.follower_id = ?1 AND f2.followee_id = u.id) AS is_following
       FROM follows f JOIN users u ON u.id = f.follower_id
       WHERE f.followee_id = ?2 AND u.deleted_at IS NULL
       ORDER BY f.created_at DESC LIMIT 200`
    : `SELECT u.id, u.display_name, u.username, u.handle,
              ((u.is_owner = 1 OR u.verified = 1 OR EXISTS(SELECT 1 FROM verifications v WHERE v.user_id = u.id AND v.status = 'active' AND v.period_end > (strftime('%s','now') * 1000)))) AS verified,
              ${BADGE_SQL('u')} AS badge,
              (SELECT '/api/avatar/' || u.id || '?v=' || a.updated_at FROM avatars a WHERE a.user_id = u.id) AS avatar_url,
              (SELECT COUNT(*) FROM follows f2 WHERE f2.follower_id = ?1 AND f2.followee_id = u.id) AS is_following
       FROM follows f JOIN users u ON u.id = f.followee_id
       WHERE f.follower_id = ?2 AND u.deleted_at IS NULL
       ORDER BY f.created_at DESC LIMIT 200`;
  const rows = await env.DB.prepare(sql).bind(viewer.id, targetId).all();
  return json({
    type,
    users: (rows.results || []).map((r) => ({
      id: r.id,
      name: r.display_name,
      username: r.username,
      handle: r.handle,
      verified: !!r.verified,
      badge: r.badge || null,
      avatar_url: r.avatar_url || null,
      is_following: !!r.is_following,
    })),
  });
}

async function getPeople(request, env, url) {
  const user = await requireUser(request, env);
  const raw = (url.searchParams.get('q') || '').trim();
  const q = raw.replace(/^@+/, '');
  const asUsername = normalizeUsername(q);
  const asName = normalizeHandle(q);
  const stmt = q
    ? env.DB.prepare(
        `SELECT id, display_name, handle, username, bio, ((users.is_owner = 1 OR users.verified = 1 OR EXISTS(SELECT 1 FROM verifications v WHERE v.user_id = users.id AND v.status = 'active' AND v.period_end > (strftime('%s','now') * 1000)))) AS verified,
                (SELECT count(*) FROM avatars a WHERE a.user_id = users.id) AS has_avatar,
            (SELECT '/api/avatar/' || users.id || '?v=' || a.updated_at FROM avatars a WHERE a.user_id = users.id) AS avatar_url
         FROM users
         WHERE (username LIKE ?1 OR handle LIKE ?2) AND id != ?3 AND is_owner = 0 AND is_test = 0 AND deleted_at IS NULL AND status != 'banned'
         ORDER BY (username = ?4) DESC, last_seen_at DESC LIMIT 30`
      ).bind(`%${asUsername}%`, `%${asName}%`, user.id, asUsername)
    : env.DB.prepare(
        `SELECT id, display_name, handle, bio, ((users.is_owner = 1 OR users.verified = 1 OR EXISTS(SELECT 1 FROM verifications v WHERE v.user_id = users.id AND v.status = 'active' AND v.period_end > (strftime('%s','now') * 1000)))) AS verified,
                (SELECT count(*) FROM avatars a WHERE a.user_id = users.id) AS has_avatar,
            (SELECT '/api/avatar/' || users.id || '?v=' || a.updated_at FROM avatars a WHERE a.user_id = users.id) AS avatar_url
         FROM users WHERE id != ? AND is_owner = 0 AND is_test = 0 AND deleted_at IS NULL AND status != 'banned'
         ORDER BY last_seen_at DESC LIMIT 20`
      ).bind(user.id);
  const { results } = await stmt.all();
  return json({
    people: (results || []).map((u) => ({
      id: u.id,
      name: u.display_name,
      handle: u.handle,
      username: u.username || null,
      bio: u.bio,
      verified: !!u.verified,
      avatar: u.avatar_url || null,
    })),
  });
}

/* ------------------------------------------------------------------ */
/* الغرف                                                              */
/* ------------------------------------------------------------------ */

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** كود قصير للمنشور: 8 حروف base36. */
function shortCode(length = 8) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  const alphabet = '0123456789abcdefghijklmnopqrstuvwxyz';
  let out = '';
  for (const byte of bytes) out += alphabet[byte % alphabet.length];
  return out;
}

async function uniqueShortCode(env) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = shortCode();
    const clash = await env.DB.prepare('SELECT 1 AS x FROM posts WHERE short_code = ?').bind(code).first();
    if (!clash) return code;
  }
  return shortCode(10);
}

/** منشور بالكود القصير — بيستخدمه الرابط العام و كارت اللينك جوه التطبيق. */
async function postByCode(env, code, viewerId) {
  const row = await env.DB.prepare(
    `SELECT ${POST_COLUMNS} FROM posts p JOIN users u ON u.id = p.user_id
     WHERE p.short_code = ?2 AND p.deleted_at IS NULL AND p.hidden = 0`
  )
    .bind(viewerId, code)
    .first();
  if (!row) return null;
  return enrichPost(env, row, viewerId);
}

function randomRoomCode(length = 6) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let out = '';
  for (const b of bytes) out += ROOM_ALPHABET[b % ROOM_ALPHABET.length];
  return out;
}

export function validRoomCode(value) {
  const code = String(value ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9-]{4,12}$/.test(code)) {
    throw new HttpError(400, 'bad_room_code', 'رمز الغرفة من 4 إلى 12 حرفًا إنجليزيًا أو رقمًا.');
  }
  return code;
}

async function createRoom(request, env) {
  const user = await requireActiveUser(request, env);
  await rate(user, env, `room-create:${user.id}`, 10, 60 * 60 * 1000, 'غرف كثيرة في وقت قصير.');
  const body = await readJson(request);
  const title = cleanText(body.title || 'غرفة بدون اسم', 60);
  const visibility = body.visibility === ROOM_VISIBILITY.PUBLIC ? ROOM_VISIBILITY.PUBLIC : ROOM_VISIBILITY.PRIVATE;
  let code = body.code ? validRoomCode(body.code) : randomRoomCode();

  if (body.code) {
    const taken = await env.DB.prepare('SELECT code FROM rooms WHERE code = ?').bind(code).first();
    if (taken) throw new HttpError(409, 'code_taken', 'هذا الرمز مستخدم، جرّب رمزًا آخر.');
  } else {
    for (let i = 0; i < 5; i++) {
      const taken = await env.DB.prepare('SELECT code FROM rooms WHERE code = ?').bind(code).first();
      if (!taken) break;
      code = randomRoomCode();
    }
  }

  const ts = now();
  await env.DB.prepare(
    'INSERT INTO rooms (code, title, host_id, created_at, last_active_at, visibility) VALUES (?, ?, ?, ?, ?, ?)'
  )
    .bind(code, title, user.id, ts, ts, visibility)
    .run();
  try {
    const { results } = await env.DB.prepare('SELECT follower_id FROM follows WHERE followee_id = ?1').bind(user.id).all();
    for (const row of results || []) {
      await pushForEvent(env, { userId: row.follower_id, actorId: user.id, kind: 'room', roomCode: code });
    }
  } catch {
    /* تنبيه الغرفة مش حرج */
  }
  return json({ room: { code, title, host_id: user.id, host_name: user.display_name, created_at: ts } }, 201);
}

/**
 * غرفي فقط: الغرف اللي أنشأتها أو دخلتها و لسه شغالة.
 * مفيش قايمة عامة — الكود هو المفتاح الوحيد للدخول.
 */
async function listRooms(request, env) {
  const user = await requireUser(request, env);
  const { results } = await env.DB.prepare(
    `SELECT r.code, r.title, r.host_id, r.created_at, r.last_active_at, u.display_name AS host_name,
            CASE WHEN r.host_id = ?1 THEN 1 ELSE 0 END AS mine
     FROM rooms r JOIN users u ON u.id = r.host_id
     WHERE r.closed_at IS NULL
       AND (r.host_id = ?1 OR EXISTS (SELECT 1 FROM room_visits v WHERE v.code = r.code AND v.user_id = ?1))
     ORDER BY r.last_active_at DESC LIMIT 20`
  )
    .bind(user.id)
    .all();
  return json({ rooms: results || [] });
}

const ROOM_ENDED = 'انتهت هذه الغرفة.';

/**
 * الغرف العامة الشغالة لمتابعي المضيف أو متابعي أي عضو دخل الغرفة (زي الستوري).
 * غرفة خاصة ما تظهرش هنا أبدًا، و غير المتابع ما يشوفش حاجة.
 */
async function listPublicRooms(request, env) {
  const user = await requireUser(request, env);
  const { results } = await env.DB.prepare(
    `SELECT r.code, r.title, r.host_id, r.created_at, r.last_active_at, u.display_name AS host_name, 'following' AS via,
            (SELECT count(DISTINCT v.user_id) FROM room_visits v
              WHERE v.code = r.code AND v.last_seen_at > ?2) AS members
     FROM rooms r JOIN users u ON u.id = r.host_id
     WHERE r.closed_at IS NULL AND r.visibility = 'public'
       AND (
         EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ?1 AND f.followee_id = r.host_id)
         OR EXISTS (
           SELECT 1 FROM room_visits v JOIN follows f ON f.followee_id = v.user_id
           WHERE v.code = r.code AND f.follower_id = ?1 AND v.last_seen_at > ?2
         )
       )
     ORDER BY r.last_active_at DESC LIMIT 20`
  )
    .bind(user.id, now() - 20 * 60 * 1000)
    .all();
  return json({ rooms: results || [] });
}

/**
 * الغرف نوعان: private (الافتراضي، دخول بالكود فقط) و public (مؤجل).
 * كل المسارات الحالية بتتعامل مع private بس؛ مفيش أي endpoint بيرجّع قايمة عامة.
 * لما نفعّل العام، الفلترة هتكون هنا و في listRooms بس.
 */
const ROOM_VISIBILITY = { PRIVATE: 'private', PUBLIC: 'public' };

/** المضيف (أو الإدارة) ينهي الغرفة نهائيًا. */
async function closeRoom(request, env, code) {
  const user = await requireUser(request, env);
  const room = await env.DB.prepare('SELECT code, host_id, closed_at FROM rooms WHERE code = ?').bind(code).first();
  if (!room) throw new HttpError(404, 'not_found', 'الغرفة غير موجودة.');
  const admin = await env.DB.prepare('SELECT role FROM users WHERE id = ?').bind(user.id).first();
  if (room.host_id !== user.id && admin?.role !== 'admin') {
    throw new HttpError(403, 'host_only', 'المضيف وحده يستطيع إنهاء الغرفة.');
  }
  if (!room.closed_at) {
    await env.DB.prepare('UPDATE rooms SET closed_at = ? WHERE code = ?').bind(now(), room.code).run();
  }
  try {
    const stub = env.ROOMS.get(env.ROOMS.idFromName(room.code));
    await stub.fetch(new Request('https://room.internal/end', { method: 'POST' }));
  } catch {
    /* الغرفة ممكن تكون فاضية بالفعل */
  }
  return json({ ok: true, ended: true });
}

/* ------------------------------------------------------------------ */
/* تسجيل الغرف الصوتية                                                  */
/* ------------------------------------------------------------------ */

const REC_MAX_CHUNK = 4 * 1024 * 1024;          // أقصى حجم جزء واحد (10 ثوانٍ تقريبًا)
const REC_MAX_BYTES = 200 * 1024 * 1024;        // أقصى حجم للتسجيل الواحد
const REC_MAX_MS = 3 * 60 * 60 * 1000;          // أقصى مدة 3 ساعات
const REC_STALE_MS = 60 * 1000;                 // تسجيل حي مفيش منه جزء و لا نبضة دقيقة = اتقفل

function partKey(rec, seq) {
  return `rec/${rec.host_id}/${rec.id}/${String(seq).padStart(5, '0')}.part`;
}

/** حذف تسجيل بكل أجزائه (من قاعدة البيانات و من R2). */
async function purgeRecording(env, rec) {
  if (!rec) return 0;
  const { results } = await env.DB.prepare('SELECT seq FROM room_recording_parts WHERE recording_id = ?')
    .bind(rec.id)
    .all();
  const keys = (results || []).map((row) => partKey(rec, row.seq));
  for (const key of keys) {
    try {
      await env.MEDIA.delete(key);
    } catch {
      /* نكمل الباقي */
    }
  }
  await env.DB.prepare('DELETE FROM room_recording_parts WHERE recording_id = ?').bind(rec.id).run();
  await env.DB.prepare('DELETE FROM room_recordings WHERE id = ?').bind(rec.id).run();
  return keys.length;
}

function recStamp(rec) {
  return {
    id: rec.id,
    room_code: rec.room_code,
    room_title: rec.room_title || '',
    status: rec.status,
    started_at: rec.started_at,
    ended_at: rec.ended_at || null,
    duration_ms: rec.duration_ms || 0,
    size_bytes: rec.size_bytes || 0,
    parts: rec.parts || 0,
    mime: rec.mime || '',
  };
}

/** الغرفة للمضيف بس: بيرجع الغرفة أو يرمي 403/404. */
async function hostRoom(env, user, code) {
  const room = await env.DB.prepare('SELECT code, title, host_id, closed_at FROM rooms WHERE code = ?')
    .bind(code)
    .first();
  if (!room) throw new HttpError(404, 'not_found', 'الغرفة غير موجودة.');
  if (room.host_id !== user.id) throw new HttpError(403, 'host_only', 'التسجيل للمضيف وحده.');
  return room;
}

async function getRecording(env, id) {
  return await env.DB.prepare('SELECT * FROM room_recordings WHERE id = ?').bind(id).first();
}

/**
 * التسجيل الحي اللي اتقطع (قفل الغرفة أو النت) بيتقفل كـ«انتهى» عشان يظهر في تسجيلاتي.
 * و لو مفيش فيه أي صوت (مفيش أجزاء أو حجمها صفر) بيتحذف خالص بدل ما يفضل صف فاضي معلّق.
 */
async function settleRecording(env, rec) {
  if (!rec || rec.status !== 'live') return rec;
  const last = Math.max(rec.last_part_at || 0, rec.heartbeat_at || 0, rec.started_at || 0);
  if (Date.now() - last < REC_STALE_MS) return rec;
  if (!rec.parts || !rec.size_bytes) {
    await purgeRecording(env, rec);
    return null;
  }
  const endedAt = rec.last_part_at || last;
  const duration = Math.max(0, Math.min(REC_MAX_MS, endedAt - rec.started_at));
  await env.DB.prepare(
    "UPDATE room_recordings SET status = 'ended', ended_at = ?, duration_ms = ? WHERE id = ? AND status = 'live'"
  )
    .bind(endedAt, duration, rec.id)
    .run();
  return { ...rec, status: 'ended', ended_at: endedAt, duration_ms: duration };
}

/** نبضة حياة من المتصفح أثناء التسجيل: تثبت إن الصفحة لسه فاتحة و بتسجل. */
async function heartbeatRoomRecording(request, env, code, id) {
  const user = await requireUser(request, env);
  await hostRoom(env, user, code);
  const rec = await getRecording(env, id);
  if (!rec || rec.room_code !== code) throw new HttpError(404, 'not_found', 'التسجيل غير موجود.');
  if (rec.host_id !== user.id) throw new HttpError(403, 'host_only', 'التسجيل للمضيف وحده.');
  if (rec.status !== 'live') return json({ ok: true, status: rec.status });
  await env.DB.prepare('UPDATE room_recordings SET heartbeat_at = ? WHERE id = ?').bind(now(), rec.id).run();
  return json({ ok: true, status: 'live', parts: rec.parts || 0, size_bytes: rec.size_bytes || 0 });
}

/** سجل تشخيص من المتصفح: بيسجّل سبب الفشل بالظبط بدل التخمين. */
async function recordingDiag(request, env, code) {
  const user = await requireUser(request, env);
  await hostRoom(env, user, code);
  const body = await readJson(request).catch(() => ({}));
  const event = String(body.event || '').slice(0, 40);
  if (!event) throw new HttpError(400, 'bad_event', 'الحدث مطلوب.');
  const detail = String(body.detail || '').slice(0, 800);
  const ua = String(request.headers.get('user-agent') || '').slice(0, 300);
  await env.DB.prepare(
    'INSERT INTO recording_diag (id, room_code, recording_id, user_id, event, detail, ua, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  )
    .bind(newId(), code, String(body.recordingId || '').slice(0, 64), user.id, event, detail, ua, now())
    .run();
  return json({ ok: true });
}

async function startRoomRecording(request, env, code) {
  const user = await requireUser(request, env);
  await rate(user, env, `rec:${user.id}`, 12, 60 * 60 * 1000, 'تسجيلات كثيرة في وقت قصير.');
  const room = await hostRoom(env, user, code);
  if (room.closed_at) throw new HttpError(400, 'room_closed', 'الغرفة مغلقة.');

  const body = await readJson(request).catch(() => ({}));
  const mime = String(body.mime || 'audio/webm').slice(0, 60);

  const live = await env.DB.prepare(
    "SELECT * FROM room_recordings WHERE room_code = ? AND status = 'live' ORDER BY started_at DESC LIMIT 1"
  )
    .bind(room.code)
    .first();
  const settled = live ? await settleRecording(env, live) : null;
  if (settled && settled.status === 'live') return json({ recording: recStamp(settled), resumed: true });

  const id = newId();
  const ts = now();
  await env.DB.prepare(
    `INSERT INTO room_recordings (id, room_code, room_title, host_id, status, mime, started_at)
     VALUES (?, ?, ?, ?, 'live', ?, ?)`
  )
    .bind(id, room.code, room.title || '', user.id, mime, ts)
    .run();
  const rec = await getRecording(env, id);
  return json({ recording: recStamp(rec) }, 201);
}

async function uploadRecordingChunk(request, env, code, id, url) {
  const user = await requireUser(request, env);
  await hostRoom(env, user, code);
  const rec = await getRecording(env, id);
  if (!rec || rec.room_code !== code) throw new HttpError(404, 'not_found', 'التسجيل غير موجود.');
  if (rec.host_id !== user.id) throw new HttpError(403, 'host_only', 'التسجيل للمضيف وحده.');
  if (rec.status !== 'live') throw new HttpError(409, 'recording_ended', 'انتهى التسجيل.');
  if (rec.size_bytes >= REC_MAX_BYTES) throw new HttpError(413, 'too_large', 'التسجيل وصل الحد الأقصى للحجم.');

  const seq = Math.max(0, Math.min(100000, Number(url.searchParams.get('seq')) || 0));
  const bytes = await request.arrayBuffer();
  if (!bytes || !bytes.byteLength) throw new HttpError(400, 'empty_chunk', 'الجزء فارغ.');
  if (bytes.byteLength > REC_MAX_CHUNK) throw new HttpError(413, 'too_large', 'الجزء أكبر من المسموح.');

  await env.MEDIA.put(partKey(rec, seq), bytes, {
    httpMetadata: { contentType: 'application/octet-stream' },
    customMetadata: { recording: rec.id, seq: String(seq) },
  });

  const ts = now();
  await env.DB.prepare(
    `INSERT INTO room_recording_parts (recording_id, seq, size, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(recording_id, seq) DO UPDATE SET size = excluded.size`
  )
    .bind(rec.id, seq, bytes.byteLength, ts)
    .run();

  const agg = await env.DB.prepare(
    'SELECT count(*) AS parts, coalesce(sum(size), 0) AS size FROM room_recording_parts WHERE recording_id = ?'
  )
    .bind(rec.id)
    .first();
  const duration = Math.max(0, Math.min(REC_MAX_MS, ts - rec.started_at));
  await env.DB.prepare(
    'UPDATE room_recordings SET parts = ?, size_bytes = ?, last_part_at = ?, duration_ms = ? WHERE id = ?'
  )
    .bind(agg?.parts || 0, agg?.size || 0, ts, duration, rec.id)
    .run();

  return json({ ok: true, seq, parts: agg?.parts || 0, size_bytes: agg?.size || 0, duration_ms: duration });
}

async function stopRoomRecording(request, env, code, id) {
  const user = await requireUser(request, env);
  await hostRoom(env, user, code);
  const rec = await getRecording(env, id);
  if (!rec || rec.room_code !== code) throw new HttpError(404, 'not_found', 'التسجيل غير موجود.');
  if (rec.host_id !== user.id) throw new HttpError(403, 'host_only', 'التسجيل للمضيف وحده.');
  if (rec.status === 'live') {
    const ts = now();
    const end = Math.min(ts, (rec.last_part_at || ts) + 15000);
    const duration = Math.max(0, Math.min(REC_MAX_MS, end - rec.started_at));
    await env.DB.prepare(
      "UPDATE room_recordings SET status = 'ended', ended_at = ?, duration_ms = ? WHERE id = ? AND status = 'live'"
    )
      .bind(end, duration, rec.id)
      .run();
  }
  const after = await getRecording(env, id);
  // تسجيل بلا صوت (مفيش أجزاء أو حجمها صفر) بيترفض و بيتحذف: ما بنسيبش صف فاضي في «تسجيلاتي»
  if (after && (!after.parts || !after.size_bytes)) {
    await purgeRecording(env, after);
    return json({ empty: true, recording: null });
  }
  return json({ recording: recStamp(after) });
}

async function myRecordings(request, env, url) {
  const user = await requireUser(request, env);
  const roomFilter = url.searchParams.get('room');
  if (roomFilter) await hostRoom(env, user, String(roomFilter).toUpperCase());
  const live = await env.DB.prepare("SELECT * FROM room_recordings WHERE host_id = ? AND status = 'live'")
    .bind(user.id)
    .all();
  for (const rec of live.results || []) await settleRecording(env, rec);

  const rows = roomFilter
    ? await env.DB.prepare(
        'SELECT * FROM room_recordings WHERE host_id = ? AND room_code = ? ORDER BY started_at DESC LIMIT 50'
      )
        .bind(user.id, String(roomFilter).toUpperCase())
        .all()
    : await env.DB.prepare('SELECT * FROM room_recordings WHERE host_id = ? ORDER BY started_at DESC LIMIT 100')
        .bind(user.id)
        .all();
  return json({ recordings: (rows.results || []).map(recStamp) });
}

async function recordingAudio(request, env, id, url) {
  const user = await requireUser(request, env);
  const row = await getRecording(env, id);
  if (!row) throw new HttpError(404, 'not_found', 'التسجيل غير موجود.');
  const rec = await settleRecording(env, row);
  if (!rec) throw new HttpError(404, 'empty', 'التسجيل فارغ.');
  if (rec.host_id !== user.id) throw new HttpError(403, 'host_only', 'التسجيل للمضيف وحده.');

  const { results } = await env.DB.prepare(
    'SELECT seq FROM room_recording_parts WHERE recording_id = ? ORDER BY seq'
  )
    .bind(rec.id)
    .all();
  const seqs = (results || []).map((row) => row.seq);
  if (!seqs.length) throw new HttpError(404, 'empty', 'التسجيل فارغ.');

  const headers = {
    'content-type': rec.mime || 'audio/webm',
    'cache-control': 'private, no-store',
    'accept-ranges': 'none',
  };
  if (url.searchParams.get('download')) {
    const ext = (rec.mime || '').includes('mp4') ? 'm4a' : 'webm';
    headers['content-disposition'] = `attachment; filename="lametna-${rec.room_code}-${rec.id.slice(0, 6)}.${ext}"`;
  }

  let index = 0;
  let reader = null;
  const stream = new ReadableStream({
    async pull(controller) {
      for (;;) {
        if (!reader) {
          if (index >= seqs.length) {
            controller.close();
            return;
          }
          const object = await env.MEDIA.get(partKey(rec, seqs[index]));
          index += 1;
          if (!object || !object.body) continue;
          reader = object.body.getReader();
        }
        const { done, value } = await reader.read();
        if (done) {
          reader = null;
          continue;
        }
        controller.enqueue(value);
        return;
      }
    },
    cancel() {
      try {
        reader?.cancel();
      } catch {
        /* ignore */
      }
    },
  });

  return new Response(stream, { headers });
}

async function deleteRecording(request, env, id) {
  const user = await requireUser(request, env);
  const rec = await getRecording(env, id);
  if (!rec) throw new HttpError(404, 'not_found', 'التسجيل غير موجود.');
  if (rec.host_id !== user.id) throw new HttpError(403, 'host_only', 'التسجيل للمضيف وحده.');

  const { results } = await env.DB.prepare('SELECT seq FROM room_recording_parts WHERE recording_id = ?')
    .bind(rec.id)
    .all();
  const keys = (results || []).map((row) => partKey(rec, row.seq));
  for (const key of keys) {
    try {
      await env.MEDIA.delete(key);
    } catch {
      /* نكمل الباقي */
    }
  }
  await env.DB.prepare('DELETE FROM room_recording_parts WHERE recording_id = ?').bind(rec.id).run();
  await env.DB.prepare('DELETE FROM room_recordings WHERE id = ?').bind(rec.id).run();
  return json({ ok: true, deleted: keys.length });
}

async function getRoom(request, env, code) {
  const user = await requireUser(request, env);
  const room = await env.DB.prepare(
    `SELECT r.code, r.title, r.host_id, r.created_at, r.last_active_at, r.closed_at,
            u.display_name AS host_name
     FROM rooms r JOIN users u ON u.id = r.host_id WHERE r.code = ?`
  )
    .bind(code)
    .first();
  if (!room) throw new HttpError(404, 'not_found', 'الغرفة غير موجودة.');
  if (room.closed_at) throw new HttpError(410, 'room_ended', ROOM_ENDED);
  await env.DB.prepare(
    `INSERT INTO room_visits (code, user_id, joined_at, last_seen_at) VALUES (?1, ?2, ?3, ?3)
     ON CONFLICT(code, user_id) DO UPDATE SET last_seen_at = ?3`
  )
    .bind(room.code, user.id, now())
    .run()
    .catch(() => {});
  return json({ room });
}

/* ------------------------------------------------------------------ */
/* لوحة الإدارة                                                        */
/* ------------------------------------------------------------------ */

// ===== اتصل بنا: نحتفظ بنص الرسالة فقط =====
// ===== إعداد ICE للغرف: STUN مجاني دائمًا + كريدنشيال TURN قصيرة العمر =====
// المفتاح (uid/secret) يبقى في متغيرات البيئة على السيرفر فقط، ولا يوصل للمتصفح أبدًا.
const iceCache = new Map();

function expandTurn(servers) {
  const out = [];
  for (const server of servers) {
    const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
    const base = { username: server.username, credential: server.credential };
    const find = (re) => urls.find((u) => re.test(u));
    const ordered = [
      find(/:3478\?transport=udp/) || 'turn:turn.cloudflare.com:3478?transport=udp',
      find(/:443\?transport=udp/),
      find(/:3478\?transport=tcp/) || 'turn:turn.cloudflare.com:3478?transport=tcp',
      find(/:80\?transport=tcp/),
      find(/^turns:.*:443/) || 'turns:turn.cloudflare.com:443?transport=tcp',
      find(/^turns:/) || 'turns:turn.cloudflare.com:5349?transport=tcp',
    ].filter(Boolean);
    for (const url of ordered) out.push({ urls: url, ...base });
  }
  return out;
}

const STUN_SERVERS = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

async function roomIce(request, env) {
  const user = await requireUser(request, env);
  await requireRate(env, `ice:${user.id}`, 120, 3600000, 'طلبات كثيرة. جرّب بعد قليل.');
  const keyId = env.TURN_KEY_ID;
  const keySecret = env.TURN_KEY_SECRET;
  if (!keyId || !keySecret) return json({ iceServers: STUN_SERVERS, turn: false });

  const cached = iceCache.get('creds');
  if (cached && cached.exp > Date.now()) {
    return json({ iceServers: [...STUN_SERVERS, ...cached.servers], turn: true });
  }

  let servers = [];
  try {
    const res = await fetch(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(keyId)}/credentials/generate-ice-servers`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${keySecret}`, 'content-type': 'application/json' },
        body: JSON.stringify({ ttl: 3600 }),
      }
    );
    if (!res.ok) {
      console.error('turn_credentials_failed', res.status, await res.text().catch(() => ''));
      return json({ iceServers: STUN_SERVERS, turn: false });
    }
    const data = await res.json();
    const raw = data?.iceServers;
    const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
    // نأخذ مدخلات TURN فقط (اللي فيها اسم مستخدم)؛ STUN بنضيفه إحنا بمسارات ثابتة.
    servers = expandTurn(list.filter((entry) => entry && entry.username));
  } catch (error) {
    console.error('turn_credentials_error', error?.message || error);
    return json({ iceServers: STUN_SERVERS, turn: false });
  }
  if (!servers.length) return json({ iceServers: STUN_SERVERS, turn: false });
  iceCache.set('creds', { servers, exp: Date.now() + 50 * 60000 });
  return json({ iceServers: [...STUN_SERVERS, ...servers], turn: true });
}

// نتيجة اتصال مجهولة تمامًا: بلا معرّف مستخدم، بلا اسم، بلا عنوان IP.
async function roomStat(request, env) {
  const user = await requireUser(request, env);
  await requireRate(env, `roomstat:${user.id}`, 40, 3600000, 'طلبات كثيرة.');
  const body = await readJson(request);
  const outcome = ['direct', 'relay', 'failed', 'no_peers'].includes(body.outcome) ? body.outcome : 'failed';
  const reason = ['mic_denied', 'socket', 'room_missing', 'room_ended', 'auth'].includes(body.reason) ? body.reason : '';
  const platform = ['ios', 'android', 'desktop'].includes(body.platform) ? body.platform : 'other';
  const peers = Math.max(0, Math.min(50, Number(body.peers) || 0));
  const reconnects = Math.max(0, Math.min(50, Number(body.reconnects) || 0));
  const mode = body.mode === 'sfu' ? 'sfu' : body.mode === 'mesh' ? 'mesh' : '';
  await env.DB.prepare(
    'INSERT INTO room_conn_stats (id, outcome, peers, platform, reconnects, mode, created_at, reason) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
  )
    .bind(newId(), outcome, peers, platform, reconnects, mode, now(), reason)
    .run();
  return json({ ok: true });
}

async function adminRoomQuality(request, env) {
  await requireAdmin(request, env);
  const since = now() - 30 * 86400000;
  const totals = await env.DB.prepare(
    'SELECT outcome, COALESCE(reason, \'\') AS reason, COUNT(*) AS n FROM room_conn_stats WHERE created_at >= ? GROUP BY outcome, reason'
  )
    .bind(since)
    .all();
  const byPlatform = await env.DB.prepare(
    'SELECT platform, outcome, COUNT(*) AS n FROM room_conn_stats WHERE created_at >= ? GROUP BY platform, outcome'
  )
    .bind(since)
    .all();
  const recent = await env.DB.prepare(
    'SELECT outcome, COALESCE(reason, \'\') AS reason, peers, platform, reconnects, created_at FROM room_conn_stats ORDER BY created_at DESC LIMIT 50'
  ).all();
  return json({
    since,
    totals: totals.results || [],
    by_platform: byPlatform.results || [],
    recent: recent.results || [],
  });
}

// ===== SFU: صوت الغرف الكبيرة عبر Cloudflare Realtime =====
// App Secret يبقى على السيرفر فقط. المتصفح يشوف SDP و معرّفات جلسات، مش الأسرار.
const SFU_BASE = 'https://rtc.live.cloudflare.com/v1';

async function sfuCall(env, path, method, body) {
  const appId = env.SFU_APP_ID;
  const secret = env.SFU_APP_SECRET;
  if (!appId || !secret) throw new HttpError(503, 'sfu_off', 'خدمة الصوت الوسيطة غير مضبوطة.');
  const res = await fetch(`${SFU_BASE}/apps/${appId}${path}`, {
    method: method || 'POST',
    headers: { authorization: `Bearer ${secret}`, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    console.error('sfu_error', path, res.status, text.slice(0, 400));
    throw new HttpError(502, 'sfu_error', `تعذّر الاتصال بخدمة الصوت: ${text.slice(0, 200)}`);
  }
  return data || {};
}

async function sfuSession(request, env) {
  const user = await requireUser(request, env);
  await requireRate(env, `sfu:${user.id}`, 240, 3600000, 'طلبات كثيرة. جرّب بعد قليل.');
  const data = await sfuCall(env, '/sessions/new', 'POST');
  const sessionId = data.sessionId || data?.result?.sessionId || '';
  if (!sessionId) throw new HttpError(502, 'sfu_error', 'تعذّر إنشاء جلسة صوت.');
  return json({ sessionId });
}

function sfuTracksPayload(body, location) {
  const list = Array.isArray(body.tracks)
    ? body.tracks
    : location === 'local'
      ? [{ trackName: body.trackName || 'mic', mid: body.mid }]
      : [];
  return list.slice(0, 24).map((item) => ({
    location,
    trackName: String(item.trackName || 'mic').slice(0, 64),
    ...(item.mid ? { mid: String(item.mid).slice(0, 32) } : {}),
    ...(location === 'remote' ? { sessionId: String(item.sessionId || '') } : {}),
  }));
}

async function sfuTracks(request, env, location) {
  const user = await requireUser(request, env);
  await requireRate(env, `sfu:${user.id}`, 240, 3600000, 'طلبات كثيرة. جرّب بعد قليل.');
  const body = await readJson(request);
  const sessionId = String(body.sessionId || '');
  if (!sessionId) throw new HttpError(400, 'bad_session', 'جلسة غير صالحة.');
  const tracks = sfuTracksPayload(body, location);
  if (!tracks.length) throw new HttpError(400, 'bad_tracks', 'لا توجد مسارات.');
  const payload = { tracks };
  if (body.sdp) payload.sessionDescription = { type: 'offer', sdp: String(body.sdp) };
  const data = await sfuCall(env, `/sessions/${encodeURIComponent(sessionId)}/tracks/new`, 'POST', payload);
  return json({
    sdp: data?.sessionDescription?.sdp || null,
    type: data?.sessionDescription?.type || null,
    requiresRenegotiation: !!data?.requiresImmediateRenegotiation,
    tracks: (Array.isArray(data?.tracks) ? data.tracks : []).map((track) => ({
      trackName: track.trackName || null,
      mid: track.mid || null,
      error: track.error || null,
    })),
  });
}

async function sfuClose(request, env) {
  const user = await requireUser(request, env);
  const body = await readJson(request);
  const sessionId = String(body.sessionId || '');
  if (!sessionId) return json({ ok: true });
  const tracks = sfuTracksPayload(body, 'remote').map((track) => ({
    sessionId: track.sessionId || sessionId,
    trackName: track.trackName,
  }));
  try {
    await sfuCall(env, `/sessions/${encodeURIComponent(sessionId)}/tracks/close`, 'PUT', { tracks });
  } catch {
    /* الجلسة قد تكون انتهت بالفعل */
  }
  return json({ ok: true });
}

async function sfuRenegotiate(request, env) {
  const user = await requireUser(request, env);
  await requireRate(env, `sfu:${user.id}`, 240, 3600000, 'طلبات كثيرة. جرّب بعد قليل.');
  const body = await readJson(request);
  const sessionId = String(body.sessionId || '');
  const sdp = String(body.sdp || '');
  if (!sessionId || !sdp) throw new HttpError(400, 'bad_session', 'جلسة غير صالحة.');
  await sfuCall(env, `/sessions/${encodeURIComponent(sessionId)}/renegotiate`, 'PUT', {
    sessionDescription: { type: 'answer', sdp },
  });
  return json({ ok: true });
}

async function submitContact(request, env) {
  const user = await requireUser(request, env);
  const body = await readJson(request);
  const text = cleanText(String(body.message ?? ''), 2000);
  if (text.length < 10) {
    throw new HttpError(400, 'message_short', 'الرسالة قصيرة جدًا. اكتب 10 أحرف على الأقل.');
  }
  if (text.length > 2000) {
    throw new HttpError(400, 'message_long', 'الرسالة أطول من الحد المسموح (2000 حرف).');
  }
  await requireRate(env, `contact:${user.id}`, 5, 3600000, 'أرسلت رسائل كثيرة. جرّب بعد ساعة.');
  const ts = now();
  await env.DB.prepare('INSERT INTO contact_messages (id, body, created_at) VALUES (?, ?, ?)')
    .bind(newId(), text, ts)
    .run();
  return json({ ok: true, created_at: ts });
}

async function adminContact(request, env) {
  await requireAdmin(request, env);
  const { results } = await env.DB.prepare(
    `SELECT id, body, created_at, read_at FROM contact_messages
     ORDER BY created_at DESC LIMIT 200`
  ).all();
  return json({ messages: results || [] });
}

async function adminContactAction(request, env, id, action) {
  await requireAdmin(request, env);
  const row = await env.DB.prepare('SELECT id FROM contact_messages WHERE id = ?').bind(id).first();
  if (!row) throw new HttpError(404, 'not_found', 'الرسالة غير موجودة.');
  if (action === 'read') {
    await env.DB.prepare('UPDATE contact_messages SET read_at = ? WHERE id = ?').bind(now(), id).run();
  } else if (action === 'delete') {
    await env.DB.prepare('DELETE FROM contact_messages WHERE id = ?').bind(id).run();
  } else {
    throw new HttpError(400, 'bad_action', 'إجراء غير معروف.');
  }
  return json({ ok: true, action });
}

// ===== إحصاءات الموقع: كل رقم باسمه الصادق، وحساب المالك خارجها =====
async function adminInsights(request, env) {
  await requireAdmin(request, env);
  const DAY_MS = 86400000;
  const ts = now();
  const since30 = ts - 29 * DAY_MS;
  const since7 = ts - 6 * DAY_MS;

  const series = async (table, extraWhere) => {
    const { results } = await env.DB.prepare(
      `SELECT CAST(created_at / ${DAY_MS} AS INTEGER) AS day, count(*) AS c
       FROM ${table}
       WHERE created_at >= ? ${extraWhere} GROUP BY day`
    )
      .bind(since30)
      .all();
    const map = new Map((results || []).map((row) => [row.day, row.c]));
    const today = Math.floor(ts / DAY_MS);
    const out = [];
    for (let i = 29; i >= 0; i -= 1) {
      const day = today - i;
      out.push({ day, count: map.get(day) || 0 });
    }
    return out;
  };

  const newAccounts = await series('users', 'AND deleted_at IS NULL AND is_owner = 0');
  const newPosts = await series('posts', 'AND deleted_at IS NULL AND hidden = 0');
  const newReplies = await series('replies', 'AND deleted_at IS NULL');
  const newLikes = await series('likes', '');

  const weekBuckets = async (table, extraWhere) => {
    const { results } = await env.DB.prepare(
      `SELECT CAST((? - created_at) / ${7 * DAY_MS} AS INTEGER) AS w, count(*) AS c
       FROM ${table} WHERE created_at >= ? ${extraWhere} GROUP BY w`
    )
      .bind(ts, ts - 8 * 7 * DAY_MS)
      .all();
    const map = new Map((results || []).map((row) => [row.w, row.c]));
    const out = [];
    for (let i = 7; i >= 0; i -= 1) out.push({ weeks_ago: i, count: map.get(i) || 0 });
    return out;
  };
  const weeklyAccounts = await weekBuckets('users', 'AND deleted_at IS NULL AND is_owner = 0 AND is_test = 0');
  const weeklyPosts = await weekBuckets('posts', 'AND deleted_at IS NULL AND hidden = 0');

  const totals = await env.DB.prepare(
    `SELECT
       (SELECT count(*) FROM users WHERE deleted_at IS NULL AND is_owner = 0 AND is_test = 0) AS users,
       (SELECT count(*) FROM posts WHERE deleted_at IS NULL AND hidden = 0) AS posts,
       (SELECT count(*) FROM replies WHERE deleted_at IS NULL) AS replies,
       (SELECT count(*) FROM likes) AS likes,
       (SELECT count(*) FROM dm_messages WHERE deleted_at IS NULL) AS messages,
       (SELECT count(*) FROM contact_messages) AS contact_total,
       (SELECT count(*) FROM contact_messages WHERE read_at IS NULL) AS contact_unread,
       (SELECT count(*) FROM rooms WHERE closed_at IS NULL) AS rooms_open,
       (SELECT count(*) FROM rooms WHERE created_at >= ?1) AS rooms_new,
       (SELECT count(*) FROM rooms WHERE last_active_at > created_at + 60000) AS rooms_used`
  )
    .bind(since30)
    .first();

  const active = await env.DB.prepare(
    `SELECT
       (SELECT count(DISTINCT user_id) FROM (
          SELECT user_id, created_at FROM posts WHERE deleted_at IS NULL
          UNION ALL SELECT user_id, created_at FROM replies WHERE deleted_at IS NULL
          UNION ALL SELECT user_id, created_at FROM likes
        ) WHERE created_at >= ?1) AS last7,
       (SELECT count(DISTINCT user_id) FROM (
          SELECT user_id, created_at FROM posts WHERE deleted_at IS NULL
          UNION ALL SELECT user_id, created_at FROM replies WHERE deleted_at IS NULL
          UNION ALL SELECT user_id, created_at FROM likes
        ) WHERE created_at >= ?2) AS last30`
  )
    .bind(since7, since30)
    .first();

  const { results: topPosts } = await env.DB.prepare(
    `SELECT p.id, p.text, p.created_at, u.display_name,
       (SELECT count(*) FROM likes l WHERE l.post_id = p.id)
       + (SELECT count(*) FROM replies r WHERE r.post_id = p.id AND r.deleted_at IS NULL)
       + (SELECT count(*) FROM posts rp WHERE rp.repost_of = p.id AND rp.deleted_at IS NULL) AS engagement
     FROM posts p JOIN users u ON u.id = p.user_id
     WHERE p.deleted_at IS NULL AND p.hidden = 0 AND u.is_owner = 0
     ORDER BY engagement DESC, p.created_at DESC LIMIT 5`
  ).all();

  const { results: topRooms } = await env.DB.prepare(
    `SELECT code, title, created_at, last_active_at FROM rooms
     ORDER BY last_active_at DESC LIMIT 5`
  ).all();

  return json({
    totals,
    active,
    series: { accounts: newAccounts, posts: newPosts, replies: newReplies, likes: newLikes },
    weekly: { accounts: weeklyAccounts, posts: weeklyPosts },
    top_posts: topPosts || [],
    top_rooms: topRooms || [],
    notes: {
      impressions: 'الظهور في الخط الزمني يدل على أن المنشور عُرض في خط زمني، و ليس مشاهدة مؤكدة.',
      owner_excluded: 'حساب المالك خارج الأرقام والمنشورات.',
    },
  });
}

// ===== تعبئة وسوم المنشورات القديمة (يعمل أكثر من مرة بلا تكرار) =====
async function adminBackfillTags(request, env) {
  await requireAdmin(request, env);
  const { results } = await env.DB.prepare(
    'SELECT id, text, created_at FROM posts WHERE deleted_at IS NULL'
  ).all();
  let inserted = 0;
  for (const post of results || []) {
    const tags = extractTags(post.text);
    for (const tag of tags) {
      const res = await env.DB.prepare(
        'INSERT OR IGNORE INTO post_tags (post_id, tag, created_at) VALUES (?, ?, ?)'
      )
        .bind(post.id, tag, post.created_at)
        .run();
      inserted += res?.meta?.changes || 0;
    }
  }
  return json({ scanned: (results || []).length, inserted });
}

async function adminStats(request, env) {
  await requireAdmin(request, env);
  const row = await env.DB.prepare(
    `SELECT
       (SELECT count(*) FROM users WHERE deleted_at IS NULL) AS users,
       (SELECT count(*) FROM users WHERE status = 'banned' AND deleted_at IS NULL) AS banned,
       (SELECT count(*) FROM users WHERE status = 'suspended' AND deleted_at IS NULL) AS suspended,
       (SELECT count(*) FROM posts WHERE deleted_at IS NULL AND hidden = 0) AS posts,
       (SELECT count(*) FROM replies WHERE deleted_at IS NULL) AS replies,
       (SELECT count(*) FROM rooms WHERE closed_at IS NULL) AS rooms,
       (SELECT count(*) FROM reports WHERE status = 'open') AS reports,
       (SELECT count(*) FROM stories WHERE deleted_at IS NULL AND expires_at > ?1) AS stories,
       (SELECT count(*) FROM dm_messages WHERE deleted_at IS NULL) AS messages`
  )
    .bind(now())
    .first();
  return json({ stats: row });
}

/** قايمة الكتّاب اللي عندهم شارة النشر في السلاسل. */
async function adminSeriesWriters(request, env) {
  await requireAdmin(request, env);
  const { results } = await env.DB.prepare(
    `SELECT id, display_name, handle, username, created_at
     FROM users WHERE can_series = 1 AND deleted_at IS NULL ORDER BY display_name ASC LIMIT 200`
  ).all();
  return json({ writers: results || [] });
}

/** إعطاء/سحب شارة الكاتب. */
async function adminSetSeriesWriter(request, env, userId) {
  await requireAdmin(request, env);
  const body = await readJson(request);
  const enabled = body.enabled ? 1 : 0;
  const target = await env.DB.prepare('SELECT id, display_name FROM users WHERE id = ? AND deleted_at IS NULL')
    .bind(userId)
    .first();
  if (!target) throw new HttpError(404, 'not_found', 'المستخدم غير موجود.');
  await env.DB.prepare('UPDATE users SET can_series = ? WHERE id = ?').bind(enabled, userId).run();
  return json({ ok: true, user_id: userId, can_series: enabled });
}

async function adminUsers(request, env, url) {
  await requireAdmin(request, env);
  const q = (url.searchParams.get('q') || '').trim();
  const status = url.searchParams.get('status') || '';
  const filters = [];
  const binds = [];
  const badge = url.searchParams.get('badge') || '';
  if (q) {
    filters.push('(u.handle LIKE ? OR u.display_name LIKE ? OR u.username LIKE ?)');
    binds.push(`%${normalizeHandle(q)}%`, `%${q}%`, `%${q}%`);
  }
  if (status) {
    filters.push('u.status = ?');
    binds.push(status);
  }
  if (badge === 'none') filters.push("COALESCE(u.badge, '') = ''");
  else if (badge) {
    filters.push('u.badge = ?');
    binds.push(badge);
  }
  filters.push('u.deleted_at IS NULL');

  const { results } = await env.DB.prepare(
    `SELECT u.id, u.display_name, u.handle, u.username, u.role, u.status, u.verified, u.is_owner, u.can_series,
            ${BADGE_SQL('u')} AS badge, u.badge AS badge_raw, u.created_at, u.last_seen_at,
            (SELECT count(*) FROM posts p WHERE p.user_id = u.id AND p.deleted_at IS NULL) AS posts,
            (SELECT count(*) FROM avatars a WHERE a.user_id = u.id) AS has_avatar,
            (SELECT '/api/avatar/' || u.id || '?v=' || a.updated_at FROM avatars a WHERE a.user_id = u.id) AS avatar_url
     FROM users u WHERE ${filters.join(' AND ')}
     ORDER BY u.created_at DESC LIMIT 100`
  )
    .bind(...binds)
    .all();
  return json({ users: results || [] });
}

async function adminBadgeLog(request, env) {
  await requireAdmin(request, env);
  const { results } = await env.DB.prepare(
    `SELECT b.id, b.target_id, b.old_badge, b.new_badge, b.created_at,
            a.display_name AS actor_name, t.display_name AS target_name
     FROM badge_audit b
     JOIN users a ON a.id = b.actor_id
     JOIN users t ON t.id = b.target_id
     ORDER BY b.created_at DESC LIMIT 50`
  ).all();
  return json({ entries: results || [] });
}

async function adminUserActivity(request, env, userId) {
  await requireAdmin(request, env);
  const user = await env.DB.prepare(
    `SELECT id, display_name, handle, role, status, verified, created_at, last_seen_at, bio
     FROM users WHERE id = ?`
  )
    .bind(userId)
    .first();
  if (!user) throw new HttpError(404, 'not_found', 'المستخدم غير موجود.');
  const counts = await env.DB.prepare(
    `SELECT
       (SELECT count(*) FROM posts WHERE user_id = ?1 AND deleted_at IS NULL) AS posts,
       (SELECT count(*) FROM replies WHERE user_id = ?1 AND deleted_at IS NULL) AS replies,
       (SELECT count(*) FROM likes WHERE user_id = ?1) AS likes,
       (SELECT count(*) FROM reports WHERE target_user_id = ?1) AS reports`
  )
    .bind(userId)
    .first();
  const { results } = await env.DB.prepare(
    `SELECT id, text, created_at FROM posts WHERE user_id = ? AND deleted_at IS NULL
     ORDER BY created_at DESC LIMIT 10`
  )
    .bind(userId)
    .all();
  return json({ user, counts, recent_posts: results || [] });
}

async function adminSetUser(request, env, userId) {
  const admin = await requireAdmin(request, env);
  const target = await env.DB.prepare('SELECT id, is_owner, badge, username FROM users WHERE id = ?')
    .bind(userId)
    .first();
  const body = await readJson(request);
  if (target?.is_owner) {
    // حساب صاحب الموقع: الشارة وحدها قابلة للتغيير، و الحالة و الدور محميان.
    if (body.status !== undefined || body.role !== undefined || body.verified !== undefined) {
      throw new HttpError(403, 'owner_protected', 'حساب صاحب الموقع: يمكن تغيير الشارة فقط، أما الحالة و الدور فمحميان.');
    }
  }
  const fields = [];
  const values = [];

  if (body.status !== undefined) {
    const status = String(body.status);
    if (!['active', 'suspended', 'banned'].includes(status)) {
      throw new HttpError(400, 'bad_status', 'حالة غير معروفة.');
    }
    if (userId === admin.id && status !== 'active') {
      throw new HttpError(400, 'self_status', 'لا يمكنك إيقاف حسابك أنت.');
    }
    fields.push('status = ?');
    values.push(status);
  }
  if (body.verified !== undefined) {
    fields.push('verified = ?');
    values.push(body.verified ? 1 : 0);
  }
  if (body.role !== undefined) {
    const role = String(body.role);
    if (!['user', 'admin'].includes(role)) throw new HttpError(400, 'bad_role', 'دور غير معروف.');
    if (userId === admin.id && role !== 'admin') {
      throw new HttpError(400, 'self_role', 'لا يمكنك إزالة صفة الإدارة عن نفسك.');
    }
    fields.push('role = ?');
    values.push(role);
  }
  const exists = await env.DB.prepare('SELECT id, badge, username FROM users WHERE id = ? AND deleted_at IS NULL')
    .bind(userId)
    .first();
  if (!exists) throw new HttpError(404, 'not_found', 'المستخدم غير موجود.');
  const isPlatformAccount = exists.username === 'lametna';
  if (isPlatformAccount && (body.status !== undefined || body.role !== undefined)) {
    throw new HttpError(400, 'official_protected', 'هذا حساب المنصة الرسمي، لا يمكن إيقافه أو تغيير دوره.');
  }

  let nextBadge = null;
  let badgeChanged = false;
  if (body.badge !== undefined) {
    const badge = String(body.badge || '');
    if (!['', 'verified', 'official', 'admin', 'founder'].includes(badge)) {
      throw new HttpError(400, 'bad_badge', 'نوع الشارة غير معروف.');
    }
    if (isPlatformAccount) {
      throw new HttpError(403, 'official_protected', 'هذا حساب المنصة الرسمي، لا يمكن تغيير شارته.');
    }
    // '' = بدون شارة صراحةً (مفيش استنتاج)، NULL = مفيش اختيار صريح.
    nextBadge = badge;
    badgeChanged = (exists.badge ?? null) !== nextBadge;
    fields.push('badge = ?');
    values.push(nextBadge);
  }

  if (!fields.length) throw new HttpError(400, 'nothing_to_update', 'لا يوجد ما يمكن تعديله.');

  await env.DB.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`)
    .bind(...values, userId)
    .run();
  if (badgeChanged) {
    await env.DB.prepare(
      'INSERT INTO badge_audit (id, actor_id, target_id, old_badge, new_badge, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
      .bind(newId(), admin.id, userId, exists.badge || null, nextBadge, now())
      .run();
  }
  const fresh = await env.DB.prepare(
    'SELECT id, display_name, handle, role, status, verified, badge FROM users WHERE id = ?'
  )
    .bind(userId)
    .first();
  return json({ user: fresh });
}

async function adminPosts(request, env, url) {
  await requireAdmin(request, env);
  const q = (url.searchParams.get('q') || '').trim();
  const onlyHidden = url.searchParams.get('hidden') === '1';
  const filters = ['p.deleted_at IS NULL'];
  const binds = [];
  if (q) {
    filters.push('p.text LIKE ?');
    binds.push(`%${q}%`);
  }
  if (onlyHidden) filters.push('p.hidden = 1');

  const { results } = await env.DB.prepare(
    `SELECT p.id, p.text, p.created_at, p.hidden, p.pinned, p.repost_of, p.quoted_id,
            u.display_name AS author_name, u.id AS user_id,
            (SELECT count(*) FROM reports r WHERE r.post_id = p.id AND r.status = 'open') AS open_reports
     FROM posts p JOIN users u ON u.id = p.user_id
     WHERE ${filters.join(' AND ')}
     ORDER BY p.created_at DESC LIMIT 100`
  )
    .bind(...binds)
    .all();
  return json({ posts: results || [] });
}

async function adminPostAction(request, env, postId) {
  const admin = await requireAdmin(request, env);
  const body = await readJson(request);
  const post = await env.DB.prepare('SELECT id FROM posts WHERE id = ? AND deleted_at IS NULL')
    .bind(postId)
    .first();
  if (!post) throw new HttpError(404, 'not_found', 'المنشور غير موجود.');

  if (body.delete) {
    await env.DB.prepare('UPDATE posts SET deleted_at = ? WHERE id = ?').bind(now(), postId).run();
    return json({ ok: true, deleted: true });
  }
  if (body.hidden !== undefined) {
    await env.DB.prepare('UPDATE posts SET hidden = ? WHERE id = ?')
      .bind(body.hidden ? 1 : 0, postId)
      .run();
    return json({ ok: true, hidden: !!body.hidden });
  }
  if (body.pinned !== undefined) {
    if (body.pinned) await env.DB.prepare('UPDATE posts SET pinned = 0').run();
    await env.DB.prepare('UPDATE posts SET pinned = ? WHERE id = ?')
      .bind(body.pinned ? 1 : 0, postId)
      .run();
    return json({ ok: true, pinned: !!body.pinned });
  }
  throw new HttpError(400, 'nothing_to_do', 'لا يوجد إجراء.');
}

async function adminReports(request, env, url) {
  await requireAdmin(request, env);
  const status = url.searchParams.get('status') || 'open';
  const { results } = await env.DB.prepare(
    `SELECT r.id, r.post_id, r.target_user_id, r.reason, r.note, r.status, r.created_at,
            rp.text AS post_text, ru.display_name AS target_name, ru.username AS target_username,
            cu.display_name AS reporter_name, cu.username AS reporter_username,
            (r.post_id IS NULL) AS is_user_report,
            (SELECT count(*) FROM reports r2 WHERE r2.target_user_id = r.target_user_id AND r2.status = 'open') AS target_open_reports,
            (SELECT count(*) FROM reports r2 WHERE r2.target_user_id = r.target_user_id) AS target_total_reports
     FROM reports r
     LEFT JOIN posts rp ON rp.id = r.post_id
     LEFT JOIN users ru ON ru.id = r.target_user_id
     JOIN users cu ON cu.id = r.reporter_id
     WHERE r.status = ? ORDER BY r.created_at DESC LIMIT 100`
  )
    .bind(status)
    .all();
  return json({ reports: results || [] });
}

async function adminResolveReport(request, env, reportId) {
  const admin = await requireAdmin(request, env);
  const body = await readJson(request);
  const action = String(body.action || 'dismiss');
  const report = await env.DB.prepare('SELECT id, post_id, target_user_id FROM reports WHERE id = ?')
    .bind(reportId)
    .first();
  if (!report) throw new HttpError(404, 'not_found', 'البلاغ غير موجود.');

  if (action === 'remove_post' && report.post_id) {
    await env.DB.prepare('UPDATE posts SET deleted_at = ? WHERE id = ?').bind(now(), report.post_id).run();
  }
  if (action === 'ban_user' && report.target_user_id) {
    await env.DB.prepare("UPDATE users SET status = 'banned' WHERE id = ?").bind(report.target_user_id).run();
  }
  await env.DB.prepare(
    "UPDATE reports SET status = ?, resolved_at = ?, resolved_by = ? WHERE id = ?"
  )
    .bind(action === 'dismiss' ? 'dismissed' : 'resolved', now(), admin.id, reportId)
    .run();
  return json({ ok: true, action });
}

async function adminRooms(request, env) {
  await requireAdmin(request, env);
  const { results } = await env.DB.prepare(
    `SELECT r.code, r.title, r.host_id, r.created_at, r.last_active_at, r.closed_at,
            u.display_name AS host_name
     FROM rooms r JOIN users u ON u.id = r.host_id
     WHERE r.closed_at IS NULL ORDER BY r.last_active_at DESC LIMIT 50`
  ).all();
  const rooms = [];
  for (const room of results || []) {
    let live = 0;
    try {
      const stub = env.ROOMS.get(env.ROOMS.idFromName(room.code));
      const res = await stub.fetch(new Request('https://room.internal/stats'));
      const data = await res.json();
      live = data.members || 0;
    } catch {
      live = 0;
    }
    rooms.push({ ...room, live });
  }
  return json({ rooms });
}

async function adminCloseRoom(request, env, code) {
  await requireAdmin(request, env);
  await env.DB.prepare('UPDATE rooms SET closed_at = ? WHERE code = ?').bind(now(), code).run();
  return json({ ok: true });
}

/* ------------------------------------------------------------------ */
/* الرسائل الخاصة                                                      */
/* ------------------------------------------------------------------ */

const DM_MAX = 1000;                 // أقصى طول رسالة خاصة
const STORY_TEXT_MAX = 280;          // أقصى طول قصة نصي
const STORY_MEDIA_MAX = 400 * 1024;  // أقصى حجم لصورة القصة
const STORY_TTL = 24 * 60 * 60 * 1000;
const STORY_BGS = new Set(['amber', 'blue', 'green', 'rose', 'dark']);

/** هل فيه حجب في أي اتجاه بين المستخدمين؟ */
async function blockedBetween(env, a, b) {
  const row = await env.DB.prepare(
    `SELECT 1 AS x FROM blocks
     WHERE (blocker_id = ?1 AND blocked_id = ?2) OR (blocker_id = ?2 AND blocked_id = ?1)
     LIMIT 1`
  )
    .bind(a, b)
    .first();
  return !!row;
}

async function dmThreadFor(env, threadId, userId) {
  const row = await env.DB.prepare('SELECT * FROM dm_threads WHERE id = ?').bind(threadId).first();
  if (!row) throw new HttpError(404, 'not_found', 'المحادثة غير موجودة.');
  if (row.user_a !== userId && row.user_b !== userId) {
    throw new HttpError(403, 'forbidden', 'هذه المحادثة ليست لك.');
  }
  return row;
}

function shapeDmMessage(row, viewerId, otherReadAt = 0) {
  const mine = row.from_id === viewerId;
  const deleted = !!row.deleted_at;
  return {
    id: row.id,
    body: deleted ? '' : row.body,
    deleted,
    audio: deleted ? null : row.audio_url || null,
    audio_ms: deleted ? null : row.audio_ms || null,
    audio_peaks: deleted ? '' : row.audio_peaks || '',
    media: deleted || !row.media_url ? null : row.media_url,
    media_kind: deleted ? null : row.media_kind || null,
    media_mime: deleted ? null : row.media_mime || null,
    media_w: deleted ? null : row.media_w || null,
    media_h: deleted ? null : row.media_h || null,
    media_ms: deleted ? null : row.media_ms || null,
    created_at: row.created_at,
    mine,
    from_id: row.from_id,
    // رسالتي بتبقى «قُرئت» لما الطرف التاني يقرأ المحادثة لحد بعد وقتها
    read: mine ? row.created_at <= otherReadAt : false,
  };
}

async function listDmThreads(request, env) {
  const user = await requireUser(request, env);
  const { results } = await env.DB.prepare(
    `SELECT t.id, t.last_message_at,
            CASE WHEN t.user_a = ?1 THEN t.user_b ELSE t.user_a END AS other_id,
            u.display_name AS other_name, u.handle AS other_handle, ((u.is_owner = 1 OR u.verified = 1 OR EXISTS(SELECT 1 FROM verifications v WHERE v.user_id = u.id AND v.status = 'active' AND v.period_end > (strftime('%s','now') * 1000)))) AS other_verified,
            ${BADGE_SQL('u')} AS other_badge,
            (SELECT count(*) FROM avatars a WHERE a.user_id = u.id) AS other_avatar,
            (SELECT '/api/avatar/' || u.id || '?v=' || a.updated_at FROM avatars a WHERE a.user_id = u.id) AS other_avatar_url,
            (SELECT m.body FROM dm_messages m WHERE m.thread_id = t.id AND m.deleted_at IS NULL
              ORDER BY m.created_at DESC LIMIT 1) AS last_body,
            (SELECT m.from_id FROM dm_messages m WHERE m.thread_id = t.id AND m.deleted_at IS NULL
              ORDER BY m.created_at DESC LIMIT 1) AS last_from,
            (SELECT count(*) FROM dm_audio a JOIN dm_messages m ON m.id = a.message_id
              WHERE m.thread_id = t.id AND m.deleted_at IS NULL
                AND m.created_at = (SELECT max(m2.created_at) FROM dm_messages m2 WHERE m2.thread_id = t.id AND m2.deleted_at IS NULL)) AS last_has_audio,
            (SELECT count(*) FROM dm_messages m2
              WHERE m2.thread_id = t.id AND m2.deleted_at IS NULL AND m2.from_id <> ?1
                AND m2.created_at > (CASE WHEN t.user_a = ?1 THEN t.a_read_at ELSE t.b_read_at END)) AS unread
     FROM dm_threads t
     JOIN users u ON u.id = (CASE WHEN t.user_a = ?1 THEN t.user_b ELSE t.user_a END)
     WHERE (t.user_a = ?1 OR t.user_b = ?1) AND u.deleted_at IS NULL
     ORDER BY t.last_message_at DESC
     LIMIT 50`
  )
    .bind(user.id)
    .all();
  return json({
    threads: (results || []).map((row) => ({
      id: row.id,
      last_message_at: row.last_message_at,
      last_body: row.last_body || '',
      last_has_audio: !!row.last_has_audio,
      last_from_me: row.last_from === user.id,
      unread: row.unread || 0,
      other: {
        id: row.other_id,
        name: row.other_name,
        handle: row.other_handle,
        verified: !!row.other_verified,
        badge: row.other_badge || null,
        avatar: row.other_avatar_url || null,
      },
    })),
  });
}

async function openDmThread(request, env) {
  const user = await requireUser(request, env);
  const body = await readJson(request);
  const targetId = String(body.user_id || '');
  if (!targetId) throw new HttpError(400, 'bad_target', 'اختر شخصًا لإرسال الرسالة إليه.');
  if (targetId === user.id) throw new HttpError(400, 'self_dm', 'لا يمكنك مراسلة نفسك.');
  const target = await env.DB.prepare(
    `SELECT id, display_name, handle, dm_policy, ((users.is_owner = 1 OR users.verified = 1 OR EXISTS(SELECT 1 FROM verifications v WHERE v.user_id = users.id AND v.status = 'active' AND v.period_end > (strftime('%s','now') * 1000)))) AS verified FROM users WHERE id = ? AND deleted_at IS NULL`
  )
    .bind(targetId)
    .first();
  if (!target) throw new HttpError(404, 'not_found', 'المستخدم غير موجود.');
  if (await blockedBetween(env, user.id, targetId)) {
    throw new HttpError(403, 'blocked', 'لا يمكنك بدء محادثة مع هذا الشخص.');
  }
  // سياسة الرسائل: الكل، المتابِعون فقط، أو مغلق
  const policy = target.dm_policy || 'everyone';
  if (policy === 'none') {
    throw new HttpError(403, 'dm_closed', 'هذا الحساب لا يستقبل رسائل.');
  }
  if (policy === 'followers') {
    const follows = await env.DB.prepare('SELECT 1 AS f FROM follows WHERE follower_id = ? AND followee_id = ?')
      .bind(user.id, targetId)
      .first();
    if (!follows) throw new HttpError(403, 'dm_followers', 'هذا الحساب يستقبل رسائل من متابعيه فقط.');
  }
  const [a, b] = user.id < targetId ? [user.id, targetId] : [targetId, user.id];
  const ts = now();
  let row = await env.DB.prepare('SELECT * FROM dm_threads WHERE user_a = ? AND user_b = ?')
    .bind(a, b)
    .first();
  if (!row) {
    const id = newId();
    await env.DB.prepare(
      `INSERT INTO dm_threads (id, user_a, user_b, created_at, last_message_at, a_read_at, b_read_at)
       VALUES (?, ?, ?, ?, ?, 0, 0)`
    )
      .bind(id, a, b, ts, ts)
      .run();
    row = await env.DB.prepare('SELECT * FROM dm_threads WHERE id = ?').bind(id).first();
  }
  return json({
    thread: {
      id: row.id,
      other: {
        id: target.id,
        name: target.display_name,
        handle: target.handle,
        verified: !!target.verified,
      },
    },
  });
}

async function getDmMessages(request, env, threadId) {
  const user = await requireUser(request, env);
  const thread = await dmThreadFor(env, threadId, user.id);
  const { results } = await env.DB.prepare(
    `SELECT * FROM (
       SELECT m.id, m.from_id, m.body, m.created_at, m.deleted_at,
              (SELECT '/api/dm-audio/' || m.id || '?v=' || a.created_at FROM dm_audio a WHERE a.message_id = m.id) AS audio_url,
              (SELECT a.duration_ms FROM dm_audio a WHERE a.message_id = m.id) AS audio_ms,
              (SELECT a.peaks FROM dm_audio a WHERE a.message_id = m.id) AS audio_peaks,
              (SELECT '/api/dm-media/' || m.id || '?v=' || md.created_at FROM dm_media md WHERE md.message_id = m.id) AS media_url,
              (SELECT md.kind FROM dm_media md WHERE md.message_id = m.id) AS media_kind,
              (SELECT md.mime FROM dm_media md WHERE md.message_id = m.id) AS media_mime,
              (SELECT md.width FROM dm_media md WHERE md.message_id = m.id) AS media_w,
              (SELECT md.height FROM dm_media md WHERE md.message_id = m.id) AS media_h,
              (SELECT md.duration_ms FROM dm_media md WHERE md.message_id = m.id) AS media_ms
       FROM dm_messages m
       WHERE m.thread_id = ?
       ORDER BY m.created_at DESC LIMIT 100
     ) ORDER BY created_at ASC`
  )
    .bind(thread.id)
    .all();
  const otherId = thread.user_a === user.id ? thread.user_b : thread.user_a;
  const otherReadAt = Number(thread.user_a === user.id ? thread.b_read_at : thread.a_read_at) || 0;
  const other = await env.DB.prepare(
    `SELECT id, display_name, handle, ((users.is_owner = 1 OR users.verified = 1 OR EXISTS(SELECT 1 FROM verifications v WHERE v.user_id = users.id AND v.status = 'active' AND v.period_end > (strftime('%s','now') * 1000)))) AS verified,
            (SELECT count(*) FROM avatars a WHERE a.user_id = users.id) AS has_avatar,
            (SELECT '/api/avatar/' || users.id || '?v=' || a.updated_at FROM avatars a WHERE a.user_id = users.id) AS avatar_url
     FROM users WHERE id = ?`
  )
    .bind(otherId)
    .first();
  return json({
    thread_id: thread.id,
    other: other
      ? {
          id: other.id,
          name: other.display_name,
          handle: other.handle,
          verified: !!other.verified,
          avatar: other.avatar_url || null,
        }
      : null,
    other_read_at: otherReadAt,
    messages: (results || []).map((row) => shapeDmMessage(row, user.id, otherReadAt)),
  });
}

async function sendDmMessage(request, env, threadId) {
  const user = await requireActiveUser(request, env);
  const thread = await dmThreadFor(env, threadId, user.id);
  const otherId = thread.user_a === user.id ? thread.user_b : thread.user_a;
  if (await blockedBetween(env, user.id, otherId)) {
    throw new HttpError(403, 'blocked', 'لا يمكنك المراسلة هذا الشخص.');
  }
  await rate(user, env, `dm:${user.id}`, 40, 5 * 60 * 1000, 'رسائل كثيرة في وقت قصير. انتظر قليلًا.');
  const body = await readJson(request);
  const text =
    body.audio_only || body.media_only ? cleanTextOptional(body.body, DM_MAX) : cleanText(body.body, DM_MAX);
  const ts = now();
  const id = newId();
  await env.DB.prepare('INSERT INTO dm_messages (id, thread_id, from_id, body, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, thread.id, user.id, text, ts)
    .run();
  await env.DB.prepare('UPDATE dm_threads SET last_message_at = ? WHERE id = ?').bind(ts, thread.id).run();
  await env.DB.prepare(
    `UPDATE dm_threads SET a_read_at = CASE WHEN user_a = ?1 THEN ?2 ELSE a_read_at END,
                          b_read_at = CASE WHEN user_b = ?1 THEN ?2 ELSE b_read_at END
     WHERE id = ?3`
  )
    .bind(user.id, ts, thread.id)
    .run();
  await notify(env, {
    userId: otherId,
    actorId: user.id,
    kind: 'dm',
    threadId: thread.id,
    preview: text || (body.media_only ? 'مرفق' : 'رسالة صوتية'),
  });
  return json(
    {
      message: {
        id,
        body: text,
        deleted: false,
        audio: null,
        audio_ms: null,
        audio_peaks: '',
        media: null,
        media_kind: null,
        created_at: ts,
        mine: true,
        from_id: user.id,
        read: false,
      },
    },
    201
  );
}

async function markDmRead(request, env, threadId) {
  const user = await requireUser(request, env);
  const thread = await dmThreadFor(env, threadId, user.id);
  const ts = now();
  await env.DB.prepare(
    `UPDATE dm_threads SET a_read_at = CASE WHEN user_a = ?1 THEN ?2 ELSE a_read_at END,
                          b_read_at = CASE WHEN user_b = ?1 THEN ?2 ELSE b_read_at END
     WHERE id = ?3`
  )
    .bind(user.id, ts, thread.id)
    .run();
  return json({ ok: true, read_at: ts });
}

async function dmUnreadCount(request, env) {
  const user = await requireUser(request, env);
  const row = await env.DB.prepare(
    `SELECT count(*) AS n FROM dm_messages m JOIN dm_threads t ON t.id = m.thread_id
     WHERE m.deleted_at IS NULL AND m.from_id <> ?1
       AND ((t.user_a = ?1 AND m.created_at > t.a_read_at) OR (t.user_b = ?1 AND m.created_at > t.b_read_at))`
  )
    .bind(user.id)
    .first();
  return json({ unread: row?.n || 0 });
}

/* ------------------------------------------------------------------ */
/* التنبيهات                                                          */
/* ------------------------------------------------------------------ */

/** يسجل تنبيه لصاحب المنشور/الرد. مش بنبعت تنبيه لنفسك. */

// ===== إشعارات الويب: حفظ الاشتراك، و إرسال عند كل حدث =====
const PUSH_WINDOW_MS = 90 * 1000;

const PUSH_TEXT = {
  reply: (name) => `${name} رد على منشورك`,
  like: (name) => `${name} أعجب بمنشورك`,
  repost: (name) => `${name} أعاد نشر منشورك`,
  quote: (name) => `${name} اقتبس منشورك`,
  follow: (name) => `${name} بدأ متابعتك`,
  dm: (name) => `${name} أرسل لك رسالة`,
  room: (name) => `${name} فتح غرفة صوتية`,
  mention: (name) => `${name} أشار إليك`,
};

const PUSH_GROUPED = {
  reply: 'عدة أشخاص ردوا على منشورك',
  like: 'عدة أشخاص أعجبوا بمنشورك',
  repost: 'عدة أشخاص أعادوا نشر منشورك',
  quote: 'عدة أشخاص اقتبسوا منشورك',
  follow: 'عدة أشخاص بدأوا متابعتك',
  dm: 'لديك رسائل جديدة',
  room: 'غرف صوتية جديدة فُتحت',
  mention: 'عدة أشخاص أشاروا إليك',
};

async function pushForEvent(env, { userId, actorId, kind, postId = '', threadId = '', roomCode = '' }) {
  if (!userId || !actorId || userId === actorId) return;
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return;
  try {
    const actor = await env.DB.prepare('SELECT display_name, username FROM users WHERE id = ?').bind(actorId).first();
    const name = actor?.display_name || actor?.username || 'أحد الأعضاء';
    const ts = Date.now();
    const recent = await env.DB.prepare('SELECT sent_at, count FROM push_recent WHERE user_id = ?1 AND kind = ?2')
      .bind(userId, kind)
      .first();
    const insideWindow = recent && ts - Number(recent.sent_at) < PUSH_WINDOW_MS;
    if (insideWindow && Number(recent.count) >= 2) {
      await env.DB.prepare('UPDATE push_recent SET count = count + 1 WHERE user_id = ?1 AND kind = ?2')
        .bind(userId, kind)
        .run();
      return;
    }
    const text = insideWindow
      ? PUSH_GROUPED[kind] || 'لديك جديد على لمتنا'
      : (PUSH_TEXT[kind] || ((n) => `${n} — جديد على لمتنا`))(name);
    const url = postId ? `/p/${postId}` : threadId ? `/messages/${threadId}` : roomCode ? `/?room=${roomCode}` : '/';
    let unread = 0;
    try {
      const row = await env.DB.prepare(
        'SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?1 AND read_at IS NULL'
      )
        .bind(userId)
        .first();
      unread = Number(row?.n) || 0;
    } catch {
      unread = 0;
    }
    const payload = { title: 'لمتنا', body: text, url, tag: `lametna-${kind}`, badge: unread };
    const send = sendPushToUser(env, userId, payload);
    if (env.__ctx?.waitUntil) env.__ctx.waitUntil(send);
    else await send;
    await env.DB.prepare(
      `INSERT INTO push_recent (user_id, kind, sent_at, count) VALUES (?1, ?2, ?3, 1)
       ON CONFLICT(user_id, kind) DO UPDATE SET sent_at = ?3, count = CASE WHEN ?3 - push_recent.sent_at < ${PUSH_WINDOW_MS} THEN push_recent.count + 1 ELSE 1 END`
    )
      .bind(userId, kind, ts)
      .run();
  } catch {
    /* الإشعار مش حرج */
  }
}


// ===== تشخيص الإشعارات: الـservice worker بيقول لنا إيه اللي حصل على الجهاز =====
async function pushDiag(request, env) {
  const body = await readJson(request);
  const event = String(body.event || '').slice(0, 40);
  if (!event) throw new HttpError(400, 'bad_event', 'حدث غير صالح.');
  const origin = request.headers.get('origin') || '';
  const site = request.headers.get('sec-fetch-site') || '';
  const host = new URL(request.url).host;
  const sameOrigin =
    site === 'same-origin' ||
    site === 'none' ||
    (origin && (() => { try { return new URL(origin).host === host; } catch { return false; } })());
  if (!sameOrigin) throw new HttpError(403, 'forbidden', 'غير مسموح.');
  await requireRate(env, 'push-diag', 600, 60000, 'طلبات كثيرة.');
  let userId = null;
  try {
    const user = await requireUser(request, env);
    userId = user.id;
  } catch {
    userId = null;
  }
  const detail = String(body.detail || '').slice(0, 500);
  const ua = String(request.headers.get('user-agent') || '').slice(0, 180);
  await env.DB.prepare(
    'INSERT INTO push_diag (id, user_id, event, detail, ua, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  )
    .bind(newId(), userId, event, detail, ua, now())
    .run();
  return json({ ok: true });
}

async function savePushSubscription(request, env) {
  const user = await requireUser(request, env);
  const body = await readJson(request);
  const endpoint = String(body.endpoint || '').slice(0, 500);
  const keys = body.keys || {};
  const p256dh = String(keys.p256dh || '');
  const auth = String(keys.auth || '');
  if (!/^https:\/\//.test(endpoint) || !p256dh || !auth) {
    throw new HttpError(400, 'bad_subscription', 'اشتراك غير صالح.');
  }
  const ua = String(body.ua || '').slice(0, 200);
  const ts = now();
  await env.DB.prepare(
    `INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, ua, created_at, last_ok_at, fail_count)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, 0)
     ON CONFLICT(endpoint) DO UPDATE SET user_id = ?2, p256dh = ?4, auth = ?5, ua = ?6`
  )
    .bind(newId(), user.id, endpoint, p256dh, auth, ua, ts)
    .run();
  return json({ ok: true });
}

async function deletePushSubscription(request, env) {
  const user = await requireUser(request, env);
  const body = await readJson(request);
  const endpoint = String(body.endpoint || '').slice(0, 500);
  if (endpoint) {
    await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?1 AND user_id = ?2')
      .bind(endpoint, user.id)
      .run();
  } else {
    await env.DB.prepare('DELETE FROM push_subscriptions WHERE user_id = ?1').bind(user.id).run();
  }
  return json({ ok: true });
}

async function notify(env, { userId, actorId, kind, postId = '', replyId = '', threadId = '', preview = '' }) {
  if (!userId || !actorId || userId === actorId) return;
  try {
    // كتم شخص: ما يجيبش إشعارات منه
    const muted = await env.DB.prepare('SELECT 1 AS m FROM mutes WHERE user_id = ? AND muted_id = ?')
      .bind(userId, actorId)
      .first();
    if (muted) return;
    // تفضيلات الأنواع: لو المستخدم قافل النوع ده، ما نبعتش
    const prefRow = await env.DB.prepare('SELECT notify_prefs FROM users WHERE id = ?').bind(userId).first();
    if (prefRow?.notify_prefs) {
      let prefs = null;
      try { prefs = JSON.parse(prefRow.notify_prefs); } catch { prefs = null; }
      if (prefs && prefs[kind] === false) return;
    }
    await env.DB.prepare(
      `INSERT OR IGNORE INTO notifications
         (id, user_id, actor_id, kind, post_id, reply_id, thread_id, preview, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(newId(), userId, actorId, kind, postId || '', replyId || '', threadId || '', String(preview || '').slice(0, 140), now())
      .run();
    await pushForEvent(env, { userId, actorId, kind, postId, threadId });
  } catch {
    /* التنبيه مش حرج: ما نكسرش العملية الأساسية */
  }
}

/** @اسم_المستخدم في النص → تنبيهات منشن. */
async function notifyMentions(env, { actorId, text, postId = '', replyId = '', skip = [] }) {
  const found = String(text || '').match(/@[\p{L}\p{N}_]{2,40}/gu) || [];
  const handles = [...new Set(found.map((m) => m.slice(1)))].slice(0, 5);
  if (!handles.length) return;
  const marks = handles.map((_, i) => `?${i + 1}`).join(',');
  const { results } = await env.DB.prepare(`SELECT id FROM users WHERE username IN (${marks})`)
    .bind(...handles)
    .all();
  for (const row of results || []) {
    if (skip.includes(row.id)) continue;
    await notify(env, { userId: row.id, actorId, kind: 'mention', postId, replyId, preview: text });
  }
}

const NOTIF_COLUMNS = `n.id, n.kind, n.post_id, n.reply_id, n.thread_id, n.preview, n.read_at, n.created_at,
  n.actor_id, u.display_name AS actor_name, u.username AS actor_username,
  ((u.is_owner = 1 OR u.verified = 1 OR EXISTS(SELECT 1 FROM verifications v WHERE v.user_id = u.id AND v.status = 'active' AND v.period_end > (strftime('%s','now') * 1000)))) AS actor_verified,
  (SELECT '/api/avatar/' || n.actor_id || '?v=' || a.updated_at FROM avatars a WHERE a.user_id = n.actor_id) AS actor_avatar`;

async function listNotifications(request, env) {
  const user = await requireUser(request, env);
  const { results } = await env.DB.prepare(
    `SELECT ${NOTIF_COLUMNS} FROM notifications n LEFT JOIN users u ON u.id = n.actor_id
     WHERE n.user_id = ? ORDER BY n.created_at DESC LIMIT 60`
  )
    .bind(user.id)
    .all();
  const unread = await env.DB.prepare(
    'SELECT count(*) AS c FROM notifications WHERE user_id = ? AND read_at IS NULL'
  )
    .bind(user.id)
    .first();
  return json({
    unread: unread?.c || 0,
    notifications: (results || []).map((r) => ({
      id: r.id,
      kind: r.kind,
      post_id: r.post_id || null,
      thread_id: r.thread_id || null,
      preview: r.preview || '',
      read: r.read_at != null,
      created_at: r.created_at,
      actor: {
        id: r.actor_id,
        name: r.actor_name || 'عضو لم يعد موجودًا',
        username: r.actor_username || null,
        verified: !!r.actor_verified,
        avatar: r.actor_avatar || null,
      },
    })),
  });
}

/* ------------------------------------------------------------------ */
/* البحث الموحّد: منشورات و ناس في خانة واحدة                            */
/* ------------------------------------------------------------------ */

async function searchAll(request, env, url) {
  const user = await requireUser(request, env);
  const q = String(url.searchParams.get('q') || '').trim().slice(0, 60);
  if (q.length < 2) return json({ q, posts: [], people: [] });
  // وسم في خانة البحث: نستخدم الفهرس مباشرة
  if (q.startsWith('#')) {
    const tag = normalizeUsername(q.replace(/^#+/, ''));
    if (tag.length >= 2) {
      const { results } = await env.DB.prepare(
        `SELECT ${POST_COLUMNS} FROM post_tags t
         JOIN posts p ON p.id = t.post_id
         JOIN users u ON u.id = p.user_id
         WHERE t.tag = ?2 AND p.deleted_at IS NULL AND p.hidden = 0
         ORDER BY p.created_at DESC LIMIT 40`
      )
        .bind(user.id, tag)
        .all();
      const tagged = [];
      for (const row of results || []) tagged.push(await enrichPost(env, row, user.id));
      return json({ q, tag, posts: tagged, people: [] });
    }
  }
  const like = `%${q}%`;

  const { results: postRows } = await env.DB.prepare(
    `SELECT ${POST_COLUMNS} FROM posts p JOIN users u ON u.id = p.user_id
     WHERE p.deleted_at IS NULL AND p.hidden = 0
       AND (p.text LIKE ?2 OR u.display_name LIKE ?2 OR u.username LIKE ?2 OR u.handle LIKE ?2)
     ORDER BY p.created_at DESC LIMIT 20`
  )
    .bind(user.id, like)
    .all();

  const posts = [];
  for (const row of postRows || []) posts.push(await enrichPost(env, row, user.id));

  const { results: peopleRows } = await env.DB.prepare(
    `SELECT u.id, u.display_name, u.username, u.handle,
            ((u.is_owner = 1 OR u.verified = 1 OR EXISTS(SELECT 1 FROM verifications v WHERE v.user_id = u.id AND v.status = 'active' AND v.period_end > (strftime('%s','now') * 1000)))) AS verified,
            (SELECT '/api/avatar/' || u.id || '?v=' || a.updated_at FROM avatars a WHERE a.user_id = u.id) AS avatar
     FROM users u
     WHERE u.deleted_at IS NULL
       AND (u.display_name LIKE ?1 OR u.username LIKE ?1 OR u.handle LIKE ?1)
     ORDER BY (u.is_owner = 1) DESC, u.display_name LIMIT 20`
  )
    .bind(like)
    .all();

  return json({
    q,
    posts,
    people: (peopleRows || []).map((r) => ({
      id: r.id,
      name: r.display_name,
      username: r.username || null,
      handle: r.handle || null,
      verified: !!r.verified,
      avatar: r.avatar || null,
    })),
  });
}

async function notificationsUnread(request, env) {
  const user = await requireUser(request, env);
  const row = await env.DB.prepare(
    'SELECT count(*) AS c FROM notifications WHERE user_id = ? AND read_at IS NULL'
  )
    .bind(user.id)
    .first();
  return json({ unread: row?.c || 0 });
}

async function markNotificationsRead(request, env) {
  const user = await requireUser(request, env);
  await env.DB.prepare('UPDATE notifications SET read_at = ? WHERE user_id = ? AND read_at IS NULL')
    .bind(now(), user.id)
    .run();
  return json({ ok: true, unread: 0 });
}

/* ------------------------------------------------------------------ */
/* القصة                                                            */
/* ------------------------------------------------------------------ */

function shapeStory(row, viewerId) {
  return {
    id: row.id,
    kind: row.kind,
    text: row.text || '',
    post_id: row.post_id || '',
    shared: row.shared_text
      ? { text: row.shared_text, author: row.shared_author || '', code: row.shared_code || '' }
      : null,
    bg: row.bg || 'amber',
    has_media: !!row.media_b64,
    created_at: row.created_at,
    expires_at: row.expires_at,
    mine: row.user_id === viewerId,
    viewed: !!row.viewed,
    views: row.views || 0,
  };
}

async function listStories(request, env) {
  const user = await requireUser(request, env);
  const ts = now();
  const { results } = await env.DB.prepare(
    `SELECT s.*, u.display_name AS author_name, u.handle AS author_handle, ((u.is_owner = 1 OR u.verified = 1 OR EXISTS(SELECT 1 FROM verifications v WHERE v.user_id = u.id AND v.status = 'active' AND v.period_end > (strftime('%s','now') * 1000)))) AS author_verified,
            ${BADGE_SQL('u')} AS author_badge,
            (SELECT count(*) FROM avatars a WHERE a.user_id = s.user_id) AS has_avatar,
            (SELECT '/api/avatar/' || s.user_id || '?v=' || a.updated_at FROM avatars a WHERE a.user_id = s.user_id) AS avatar_url,
            (SELECT p.text FROM posts p WHERE p.id = s.post_id AND p.deleted_at IS NULL) AS shared_text,
            (SELECT u3.display_name FROM posts p JOIN users u3 ON u3.id = p.user_id WHERE p.id = s.post_id) AS shared_author,
            (SELECT p.short_code FROM posts p WHERE p.id = s.post_id) AS shared_code,
            EXISTS(SELECT 1 FROM story_views v WHERE v.story_id = s.id AND v.user_id = ?1) AS viewed,
            (SELECT count(*) FROM story_views v2 WHERE v2.story_id = s.id) AS views
     FROM stories s JOIN users u ON u.id = s.user_id
     WHERE s.expires_at > ?2 AND s.deleted_at IS NULL AND u.deleted_at IS NULL
       AND NOT EXISTS (
         SELECT 1 FROM blocks b
         WHERE (b.blocker_id = ?1 AND b.blocked_id = s.user_id)
            OR (b.blocker_id = s.user_id AND b.blocked_id = ?1)
       )
     ORDER BY s.created_at ASC`
  )
    .bind(user.id, ts)
    .all();

  const groups = [];
  const index = new Map();
  for (const row of results || []) {
    let group = index.get(row.user_id);
    if (!group) {
      group = {
        user: {
          id: row.user_id,
          name: row.author_name,
          handle: row.author_handle,
          verified: !!row.author_verified,
          badge: row.author_badge || null,
          avatar: row.avatar_url || null,
        },
        mine: row.user_id === user.id,
        stories: [],
      };
      index.set(row.user_id, group);
      groups.push(group);
    }
    group.stories.push(shapeStory(row, user.id));
  }
  // بتاعتي الأول، و بعدين اللي فيها جديد، و بعدين الباقي
  groups.sort((x, y) => {
    if (x.mine !== y.mine) return x.mine ? -1 : 1;
    const xNew = x.stories.some((s) => !s.viewed);
    const yNew = y.stories.some((s) => !s.viewed);
    if (xNew !== yNew) return xNew ? -1 : 1;
    return (y.stories[y.stories.length - 1]?.created_at || 0) - (x.stories[x.stories.length - 1]?.created_at || 0);
  });
  return json({ groups });
}

async function createStory(request, env) {
  const user = await requireActiveUser(request, env);
  await rate(user, env, `story:${user.id}`, 20, 60 * 60 * 1000, 'قصص كثيرة في وقت قصير.');
  const body = await readJson(request);
  const kind = body.kind === 'image' ? 'image' : 'text';
  const ts = now();
  const id = newId();
  const expires = ts + STORY_TTL;

  if (kind === 'image') {
    const data = typeof body.data === 'string' ? body.data : '';
    const match = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(data);
    if (!match) throw new HttpError(400, 'bad_image', 'الصورة غير مقروءة.');
    const mime = match[1];
    const b64 = match[2].replace(/\s+/g, '');
    const bytes = Math.floor((b64.length * 3) / 4);
    if (bytes > STORY_MEDIA_MAX) throw new HttpError(400, 'image_too_big', 'الصورة كبيرة. جرّب صورة أصغر.');
    const caption = body.text ? cleanText(body.text, STORY_TEXT_MAX) : null;
    await env.DB.prepare(
      `INSERT INTO stories (id, user_id, kind, text, mime, media_b64, bg, created_at, expires_at)
       VALUES (?, ?, 'image', ?, ?, ?, ?, ?, ?)`
    )
      .bind(id, user.id, caption, mime, b64, 'dark', ts, expires)
      .run();
    return json({ story: { id, kind: 'image', text: caption || '', created_at: ts, expires_at: expires, mine: true } }, 201);
  }

  if (body.kind === 'post') {
    const postId = String(body.post_id || '');
    const shared = await env.DB.prepare(
      'SELECT id FROM posts WHERE id = ? AND deleted_at IS NULL AND hidden = 0'
    )
      .bind(postId)
      .first();
    if (!shared) throw new HttpError(404, 'not_found', 'المنشور غير موجود.');
    await env.DB.prepare(
      `INSERT INTO stories (id, user_id, kind, text, post_id, created_at, expires_at)
       VALUES (?, ?, 'post', '', ?, ?, ?)`
    )
      .bind(id, user.id, postId, ts, expires)
      .run();
    return json({ story: { id, kind: 'post', post_id: postId, created_at: ts, expires_at: expires, mine: true } }, 201);
  }

  const text = cleanText(body.text, STORY_TEXT_MAX);
  const bg = STORY_BGS.has(body.bg) ? body.bg : 'amber';
  await env.DB.prepare(
    `INSERT INTO stories (id, user_id, kind, text, mime, media_b64, bg, created_at, expires_at)
     VALUES (?, ?, 'text', ?, NULL, NULL, ?, ?, ?)`
  )
    .bind(id, user.id, text, bg, ts, expires)
    .run();
  return json({ story: { id, kind: 'text', text, bg, created_at: ts, expires_at: expires, mine: true } }, 201);
}

async function getStoryMedia(env, storyId) {
  const row = await env.DB.prepare(
    'SELECT mime, media_b64 FROM stories WHERE id = ? AND deleted_at IS NULL AND expires_at > ?'
  )
    .bind(storyId, now())
    .first();
  if (!row || !row.media_b64) return fail(404, 'not_found', 'القصة غير موجودة.');
  const bytes = Uint8Array.from(atob(row.media_b64), (c) => c.charCodeAt(0));
  return new Response(bytes, {
    status: 200,
    headers: {
      'content-type': row.mime || 'image/jpeg',
      'cache-control': 'private, max-age=300',
      'x-content-type-options': 'nosniff',
    },
  });
}

async function viewStory(request, env, storyId) {
  const user = await requireUser(request, env);
  const story = await env.DB.prepare(
    'SELECT id, user_id FROM stories WHERE id = ? AND deleted_at IS NULL AND expires_at > ?'
  )
    .bind(storyId, now())
    .first();
  if (!story) throw new HttpError(404, 'not_found', 'القصة غير موجودة.');
  if (story.user_id !== user.id) {
    await env.DB.prepare('INSERT OR IGNORE INTO story_views (story_id, user_id, viewed_at) VALUES (?, ?, ?)')
      .bind(storyId, user.id, now())
      .run();
  }
  return json({ ok: true });
}

async function deleteStory(request, env, storyId) {
  const user = await requireUser(request, env);
  const story = await env.DB.prepare('SELECT id, user_id FROM stories WHERE id = ? AND deleted_at IS NULL')
    .bind(storyId)
    .first();
  if (!story) throw new HttpError(404, 'not_found', 'القصة غير موجودة.');
  if (story.user_id !== user.id && user.role !== 'admin') {
    throw new HttpError(403, 'forbidden', 'هذه قصة شخص آخر.');
  }
  await env.DB.prepare('UPDATE stories SET deleted_at = ? WHERE id = ?').bind(now(), storyId).run();
  return json({ ok: true });
}

/* ------------------------------------------------------------------ */
/* الراوتر                                                             */
/* ------------------------------------------------------------------ */

export async function handleApi(request, env, ctx, url) {
  try {
    env.__ctx = ctx;
  } catch {
    /* ignore */
  }
  const path = url.pathname.replace(/\/+$/, '') || '/api';
  const method = request.method;

  if (!env.SESSION_SECRET) {
    return fail(503, 'not_configured', 'SESSION_SECRET غير مضبوط على الخادم.');
  }

  try {
    // الجلسة
    if (path === '/api/session' && method === 'POST') return await login(request, env);
    if (path === '/api/session' && method === 'DELETE') {
      return json({ ok: true }, 200, { 'set-cookie': clearCookie({ secure: isHttps(request) }) });
    }
    if (path === '/api/me' && method === 'GET') return await getMe(request, env);
    if (path === '/api/me' && (method === 'PATCH' || method === 'PUT')) return await patchMe(request, env);
    if (path === '/api/me' && method === 'DELETE') return await deleteAccount(request, env);
    if (path === '/api/me/export' && method === 'GET') return await exportMyData(request, env);
    if (path === '/api/me/privacy' && method === 'PATCH') return await setPrivacy(request, env);
    if (path === '/api/me/notifications' && method === 'PATCH') return await setNotifyPrefs(request, env);
    if (path === '/api/me/mutes' && method === 'GET') return await listMutes(request, env);
    if (path === '/api/me/mutes' && method === 'POST') return await addMute(request, env);
    const muteMatch = /^\/api\/me\/mutes\/([\w-]{8,64})$/.exec(path);
    if (muteMatch && method === 'DELETE') return await removeMute(request, env, muteMatch[1]);
    if (path === '/api/me/avatar' && method === 'PUT') return await putAvatar(request, env);
    if (path === '/api/me/posts' && method === 'GET') return await myPosts(request, env);
    if (path === '/api/me/saved' && method === 'GET') return await listSaved(request, env);
    if (path === '/api/me/blocks' && method === 'GET') return await listBlocks(request, env);
    if (path === '/api/me/invite' && method === 'GET') return await myInvite(request, env);

    const avatarMatch = /^\/api\/avatar\/([\w-]{8,64})$/.exec(path);
    if (avatarMatch && method === 'GET') return await getAvatar(env, avatarMatch[1], request);

    const postImageMatch = /^\/api\/post-image\/([\w-]{8,64})$/.exec(path);
    if (postImageMatch && method === 'GET') return await getPostImage(env, postImageMatch[1]);

    // الخط الزمني
    if (path === '/api/wall' && method === 'GET') return await getWall(request, env, url);
    if (path === '/api/posts' && method === 'POST') {
      const response = await createPost(request, env);
      // سخّن كارت المشاركة أول ما ينشر، عشان أول crawler ما يستناش الرسم
      try {
        const created = await response.clone().json();
        const code = created?.post?.short_code;
        if (code && typeof caches !== 'undefined') {
          const origin = url.origin;
          const warm = fetch(`${origin}/api/series/card?c=${code}`, { method: 'GET' }).catch(() => {});
          if (ctx && typeof ctx.waitUntil === 'function') ctx.waitUntil(warm);
        }
      } catch {
        /* الكارت هيتولد عند أول طلب لو التسخين فشل */
      }
      return response;
    }

    // المنشورات المجدولة
    if (path === '/api/scheduled' && method === 'GET') return await listScheduled(request, env);
    const scheduledMedia = /^\/api\/scheduled\/([\w-]{8,64})\/(image|video|audio)$/.exec(path);
    if (scheduledMedia && method === 'PUT') {
      const kind = scheduledMedia[2];
      if (kind === 'image') return await putScheduledImage(request, env, scheduledMedia[1]);
      if (kind === 'video') return await putScheduledVideo(request, env, scheduledMedia[1], url);
      return await putScheduledAudio(request, env, scheduledMedia[1], url);
    }
    if (scheduledMedia && method === 'DELETE') {
      return await clearScheduledMedia(request, env, scheduledMedia[1], scheduledMedia[2]);
    }
    const scheduledMatch = /^\/api\/scheduled\/([\w-]{8,64})$/.exec(path);
    if (scheduledMatch && method === 'PUT') return await updateScheduled(request, env, scheduledMatch[1]);
    if (scheduledMatch && method === 'DELETE') return await cancelScheduled(request, env, scheduledMatch[1]);

    const threadMatch = /^\/api\/posts\/([\w-]{8,64})\/thread$/.exec(path);
    if (threadMatch && method === 'PUT') return await setPostThread(request, env, threadMatch[1]);
    const byCodeMatch = /^\/api\/posts\/by-code\/([a-z0-9]{6,12})$/.exec(path);
    if (byCodeMatch && method === 'GET') return await getPostByCode(request, env, byCodeMatch[1]);
    if (path === '/api/link-preview' && method === 'GET') return await linkPreview(request, env, url);

    if (path === '/api/search' && method === 'GET') return await searchAll(request, env, url);
    if (path === '/api/hashtags/trending' && method === 'GET') return await trendingHashtags(request, env);
    const tagMatch = /^\/api\/tags\/([^/]{2,60})$/.exec(path);
    if (tagMatch && method === 'GET') return await postsByTag(request, env, decodeURIComponent(tagMatch[1]), url);
    if (path === '/api/notifications' && method === 'GET') return await listNotifications(request, env);
    if (path === '/api/notifications/unread' && method === 'GET') return await notificationsUnread(request, env);
    if (path === '/api/notifications/read' && method === 'POST') return await markNotificationsRead(request, env);

    const postMatch = /^\/api\/posts\/([\w-]{8,64})$/.exec(path);
    if (postMatch && method === 'GET') return await getPost(request, env, postMatch[1]);
    if (postMatch && method === 'DELETE') return await deletePost(request, env, postMatch[1]);
    if (postMatch && method === 'PUT') return await editPost(request, env, postMatch[1]);

    if (path === '/api/posts/events' && method === 'POST') return await recordPostEvents(request, env);

    const statsMatch = /^\/api\/posts\/([\w-]{8,64})\/stats$/.exec(path);
    if (statsMatch && method === 'GET') return await postStats(request, env, statsMatch[1]);

    const likeMatch = /^\/api\/posts\/([\w-]{8,64})\/like$/.exec(path);
    if (likeMatch && method === 'POST') return await likePost(request, env, likeMatch[1]);
    if (likeMatch && method === 'DELETE') return await unlikePost(request, env, likeMatch[1]);

    const repostMatch = /^\/api\/posts\/([\w-]{8,64})\/repost$/.exec(path);
    if (repostMatch && method === 'POST') return await repostPost(request, env, repostMatch[1]);
    if (repostMatch && method === 'DELETE') return await unrepostPost(request, env, repostMatch[1]);

    const saveMatch = /^\/api\/posts\/([\w-]{8,64})\/save$/.exec(path);
    if (saveMatch && method === 'POST') return await toggleSave(request, env, saveMatch[1], true);
    if (saveMatch && method === 'DELETE') return await toggleSave(request, env, saveMatch[1], false);

    const reportMatch = /^\/api\/posts\/([\w-]{8,64})\/report$/.exec(path);
    if (reportMatch && method === 'POST') return await createReport(request, env, reportMatch[1]);

    const userReportMatch = /^\/api\/users\/([\w-]{8,64})\/report$/.exec(path);
    if (userReportMatch && method === 'POST') return await createUserReport(request, env, userReportMatch[1]);

    const videoMatch = /^\/api\/posts\/([\w-]{8,64})\/video$/.exec(path);
    if (videoMatch && method === 'PUT') return await putPostVideo(request, env, videoMatch[1], url);
    const postAudioMatch = /^\/api\/posts\/([\w-]{8,64})\/audio$/.exec(path);
    if (postAudioMatch && method === 'PUT') return await putAudioClip(request, env, 'post', postAudioMatch[1], url);
    const replyAudioMatch = /^\/api\/replies\/([\w-]{8,64})\/audio$/.exec(path);
    if (replyAudioMatch && method === 'PUT') return await putAudioClip(request, env, 'reply', replyAudioMatch[1], url);
    const postAudioGet = /^\/api\/post-audio\/([\w-]{8,64})$/.exec(path);
    if (postAudioGet && method === 'GET') return await getAudioClip(request, env, 'post', postAudioGet[1]);
    const replyAudioGet = /^\/api\/reply-audio\/([\w-]{8,64})$/.exec(path);
    if (replyAudioGet && method === 'GET') return await getAudioClip(request, env, 'reply', replyAudioGet[1]);
    const videoGetMatch = /^\/api\/post-video\/([\w-]{8,64})$/.exec(path);
    if (videoGetMatch && method === 'GET') return await getPostVideo(request, env, videoGetMatch[1]);

    const imageMatch = /^\/api\/posts\/([\w-]{8,64})\/image$/.exec(path);
    if (imageMatch && method === 'PUT') return await putPostImage(request, env, imageMatch[1]);

    const repliesMatch = /^\/api\/posts\/([\w-]{8,64})\/replies$/.exec(path);
    if (repliesMatch && method === 'GET') return await getReplies(request, env, repliesMatch[1]);
    if (repliesMatch && method === 'POST') return await createReply(request, env, repliesMatch[1]);

    const blockMatch = /^\/api\/users\/([\w-]{8,64})\/block$/.exec(path);
    if (blockMatch && method === 'POST') return await blockUser(request, env, blockMatch[1], true);
    if (blockMatch && method === 'DELETE') return await blockUser(request, env, blockMatch[1], false);

    // الناس
    if (path === '/api/verify/me' && method === 'GET') return await getMyVerification(request, env);
    if (path === '/api/verify/plans' && method === 'GET') return await getVerifyPlans(request, env);
    if (path === '/api/verify/request' && method === 'POST') return await requestVerification(request, env);

    if (path === '/api/news' && method === 'GET') {
      const user = await requireUser(request, env);
      const data = await newsFor(env, url.searchParams.get('category') || 'top', (p) => ctx.waitUntil(p));
      return json({ ...data, categories: NEWS_CATEGORIES.map((c) => ({ id: c.id, label: c.label })), viewer: user.id });
    }
    if (path === '/api/news/img' && method === 'GET') {
      await requireUser(request, env);
      const src = url.searchParams.get('u') || '';
      if (!/^https:\/\//.test(src)) return new Response('', { status: 400 });
      try {
        const upstream = await fetch(src, {
          headers: { 'user-agent': 'LametnaNewsBot/1.0 (+https://lametna.us.ci)', accept: 'image/*' },
          cf: { image: { width: 600, quality: 72, format: 'webp' } },
        });
        const type = upstream.headers.get('content-type') || '';
        if (!upstream.ok || !type.startsWith('image/')) return new Response('', { status: 404 });
        return new Response(upstream.body, {
          headers: {
            'content-type': type,
            'cache-control': 'public, max-age=604800, immutable',
            'x-content-type-options': 'nosniff',
          },
        });
      } catch {
        return new Response('', { status: 404 });
      }
    }
    if (path === '/api/news/image' && method === 'GET') {
      await requireUser(request, env);
      const target = url.searchParams.get('u') || '';
      if (!/^https:\/\//.test(target)) return new Response('', { status: 400 });
      const cached = await env.DB.prepare('SELECT image_url, fetched_at FROM news_images WHERE url = ?').bind(target).first();
      const fresh = cached && Date.now() - cached.fetched_at < 7 * 24 * 60 * 60 * 1000;
      let image = cached ? cached.image_url : null;
      if (!fresh) {
        try {
          const res = await fetch(target, { headers: { 'user-agent': 'LametnaNewsBot/1.0 (+https://lametna.us.ci)' } });
          const html = res.ok ? (await res.text()).slice(0, 400000) : '';
          const m = /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i.exec(html)
            || /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i.exec(html)
            || /<meta[^>]+name=["']twitter:image["'][^>]+content=["']([^"']+)["']/i.exec(html);
          image = m ? m[1] : null;
          if (image && image.startsWith('//')) image = `https:${image}`;
        } catch {
          image = cached ? cached.image_url : null;
        }
        await env.DB.prepare(
          'INSERT INTO news_images (url, image_url, fetched_at) VALUES (?, ?, ?) ON CONFLICT(url) DO UPDATE SET image_url = excluded.image_url, fetched_at = excluded.fetched_at'
        ).bind(target, image, Date.now()).run();
      }
      if (!image) return new Response('', { status: 404 });
      return new Response('', {
        status: 302,
        headers: { location: `/api/news/img?u=${encodeURIComponent(image)}`, 'cache-control': 'public, max-age=86400' },
      });
    }
    if (path === '/api/news/trends' && method === 'GET') {
      await requireUser(request, env);
      return json(await getTrends(env, (p) => ctx.waitUntil(p)));
    }
    if (path === '/api/news/click' && method === 'POST') {
      const user = await requireUser(request, env);
      return json(await recordNewsClick(env, user.id, await readJson(request)));
    }
    if (path === '/api/admin/hashtags' && method === 'GET') {
      await requireAdmin(request, env);
      const rows = await env.DB.prepare('SELECT tag, created_at FROM hidden_tags ORDER BY created_at DESC').all();
      return json({ hidden: rows.results || [] });
    }
    if (path === '/api/admin/hashtags' && method === 'POST') {
      await requireAdmin(request, env);
      const body = await readJson(request);
      const tag = normalizeUsername(String(body.tag || '').replace(/^#+/, ''));
      if (tag.length < 2) throw new HttpError(400, 'bad_tag', 'الوسم غير صالح.');
      if (body.hidden) {
        await env.DB.prepare('INSERT OR IGNORE INTO hidden_tags (tag, created_at) VALUES (?, ?)').bind(tag, now()).run();
      } else {
        await env.DB.prepare('DELETE FROM hidden_tags WHERE tag = ?').bind(tag).run();
      }
      return json({ tag, hidden: !!body.hidden });
    }
    if (path === '/api/admin/news' && method === 'GET') {
      await requireAdmin(request, env);
      const settings = await getNewsSettings(env);
      const rows = await env.DB.prepare('SELECT id, fetched_at FROM news_cache').all();
      const offRows = await env.DB.prepare('SELECT id FROM news_source_off').all();
      const off = new Set((offRows.results || []).map((r) => r.id));
      return json({
        settings,
        categories: NEWS_CATEGORIES,
        cached: rows.results || [],
        sources: NEWS_SOURCES.map((s) => ({ id: s.id, name: s.name, lang: s.lang, cats: s.cats, enabled: !off.has(s.id) })),
      });
    }
    if (path === '/api/admin/news' && method === 'POST') {
      await requireAdmin(request, env);
      const body = await readJson(request);
      const fields = [];
      const values = [];
      if (body.enabled !== undefined) { fields.push('enabled = ?'); values.push(body.enabled ? 1 : 0); }
      if (body.politics_enabled !== undefined) { fields.push('politics_enabled = ?'); values.push(body.politics_enabled ? 1 : 0); }
      if (body.trend_enabled !== undefined) { fields.push('trend_enabled = ?'); values.push(body.trend_enabled ? 1 : 0); }
      if (fields.length) {
        await env.DB.prepare(`UPDATE news_settings SET ${fields.join(', ')} WHERE id = 1`).bind(...values).run();
      }
      if (body.source_id !== undefined) {
        const sourceId = String(body.source_id || '');
        if (!NEWS_SOURCES.some((s) => s.id === sourceId)) throw new HttpError(400, 'bad_source', 'مصدر غير معروف.');
        if (body.source_enabled) {
          await env.DB.prepare('DELETE FROM news_source_off WHERE id = ?').bind(sourceId).run();
        } else {
          await env.DB.prepare('INSERT OR IGNORE INTO news_source_off (id, created_at) VALUES (?, ?)').bind(sourceId, now()).run();
        }
      }
      if (body.refresh) await refreshNews(env);
      return json({ settings: await getNewsSettings(env) });
    }
    if (path === '/api/people' && method === 'GET') return await getPeople(request, env, url);
    const userCardMatch = /^\/api\/users\/([\w-]{8,64})$/.exec(path);
    if (userCardMatch && method === 'GET') return await getUserCard(request, env, userCardMatch[1]);
    const userPostsMatch = /^\/api\/users\/([\w-]{8,64})\/posts$/.exec(path);
    if (userPostsMatch && method === 'GET') return await userPosts(request, env, userPostsMatch[1], url);
    const followMatch = /^\/api\/users\/([\w-]{8,64})\/follow$/.exec(path);
    if (followMatch && method === 'POST') return await toggleFollow(request, env, followMatch[1]);
    const followsMatch = /^\/api\/users\/([\w-]{8,64})\/follows$/.exec(path);
    if (followsMatch && method === 'GET') return await getUserFollows(request, env, followsMatch[1], url);
    if (path === '/api/username-available' && method === 'GET') return await usernameAvailable(request, env, url);
    if (path === '/api/me/cover' && method === 'PUT') return await putCover(request, env);
    const coverMatch = /^\/api\/cover\/([\w-]{8,64})$/.exec(path);
    if (coverMatch && method === 'GET') return await getCover(env, coverMatch[1]);

    // الرسائل الخاصة
    if (path === '/api/dm/threads' && method === 'GET') return await listDmThreads(request, env);
    if (path === '/api/dm/threads' && method === 'POST') return await openDmThread(request, env);
    if (path === '/api/dm/unread' && method === 'GET') return await dmUnreadCount(request, env);
    const dmThreadMatch = /^\/api\/dm\/threads\/([\w-]{8,64})$/.exec(path);
    const dmMsgsMatch = /^\/api\/dm\/threads\/([\w-]{8,64})\/messages$/.exec(path);
    if (dmMsgsMatch && method === 'GET') return await getDmMessages(request, env, dmMsgsMatch[1]);
    if (dmMsgsMatch && method === 'POST') return await sendDmMessage(request, env, dmMsgsMatch[1]);
    const dmMediaPut = /^\/api\/dm\/messages\/([\w-]{8,64})\/media$/.exec(path);
    if (dmMediaPut && method === 'PUT') return await putDmMedia(request, env, dmMediaPut[1], url);
    const dmMediaGet = /^\/api\/dm-media\/([\w-]{8,64})$/.exec(path);
    if (dmMediaGet && method === 'GET') return await getDmMedia(request, env, dmMediaGet[1]);
    const dmAudioPut = /^\/api\/dm\/messages\/([\w-]{8,64})\/audio$/.exec(path);
    if (dmAudioPut && method === 'PUT') return await putDmAudio(request, env, dmAudioPut[1], url);
    const dmMessageMatch = /^\/api\/dm\/messages\/([\w-]{8,64})$/.exec(path);
    if (dmMessageMatch && method === 'DELETE') return await deleteDmMessage(request, env, dmMessageMatch[1]);
    const dmAudioGet = /^\/api\/dm-audio\/([\w-]{8,64})$/.exec(path);
    if (dmAudioGet && method === 'GET') return await getDmAudio(request, env, dmAudioGet[1]);
    const dmReadMatch = /^\/api\/dm\/threads\/([\w-]{8,64})\/read$/.exec(path);
    if (dmReadMatch && method === 'POST') return await markDmRead(request, env, dmReadMatch[1]);
    if (dmThreadMatch && method === 'GET') return await getDmMessages(request, env, dmThreadMatch[1]);

    // القصة
    if (path === '/api/stories' && method === 'GET') return await listStories(request, env);
    if (path === '/api/stories' && method === 'POST') return await createStory(request, env);
    const storyMediaMatch = /^\/api\/stories\/([\w-]{8,64})\/media$/.exec(path);
    if (storyMediaMatch && method === 'GET') return await getStoryMedia(env, storyMediaMatch[1]);
    const storyViewMatch = /^\/api\/stories\/([\w-]{8,64})\/view$/.exec(path);
    if (storyViewMatch && method === 'POST') return await viewStory(request, env, storyViewMatch[1]);
    const storyMatch = /^\/api\/stories\/([\w-]{8,64})$/.exec(path);
    if (storyMatch && method === 'DELETE') return await deleteStory(request, env, storyMatch[1]);

    // الغرف
    // ===== ندوة الخميس =====
    // تشغيل يدوي لمهمة اللمة (للإدارة): فتح الغرفة + التذكيرات — نفس اللي الكرون بيعمله
    if (path === '/api/nadwa/tick' && method === 'POST') {
      await requireAdmin(request, env);
      const opened = await maybeOpenNadwaRoom(env);
      const reminders = await maybeSendNadwaReminders(env);
      return json({ opened, reminders });
    }

    if (path === '/api/nadwa' && method === 'GET') {
      let viewer = null;
      try {
        viewer = await currentUser(request, env);
      } catch {
        viewer = null;
      }
      // تذكيرات الندوة بتتفحص هنا (مفيش cron على الخطة المجانية)
      try {
        await maybeSendNadwaReminders(env);
      } catch {
        /* التذكير ما يكسرش الصفحة */
      }
      return await nadwaInfo(request, env, viewer);
    }
    if (path === '/api/nadwa/settings' && method === 'POST') {
      await requireAdmin(request, env);
      return await nadwaSettingsUpdate(request, env);
    }
    if (path === '/api/nadwa/readers' && method === 'GET') {
      await requireAdmin(request, env);
      return await nadwaReaders(request, env);
    }
    if (path === '/api/nadwa/readers' && method === 'POST') {
      const user = await requireUser(request, env);
      return await nadwaReaderSignup(request, env, user);
    }
    const nadwaReaderMatch = /^\/api\/nadwa\/readers\/([\w-]{8,64})$/.exec(path);
    if (nadwaReaderMatch && method === 'DELETE') {
      const user = await requireUser(request, env);
      return await nadwaReaderDelete(request, env, nadwaReaderMatch[1], user);
    }
    if (path === '/api/nadwa/archive' && method === 'GET') return await nadwaArchive(request, env);
    if (path === '/api/nadwa/card' && method === 'GET') {
      // صورة كارت المشاركة 1200×630 من R2، باسم فيه تاريخ الندوة عشان كاش فيسبوك يتجدد
      const d = (url.searchParams.get('d') || 'default').replace(/[^0-9a-z-]/gi, '');
      const key = `nadwa/card-${d}.png`;
      let obj = await env.MEDIA.get(key);
      if (!obj) obj = await env.MEDIA.get('nadwa/card-default.png');
      if (!obj) return Response.redirect('https://lametna.us.ci/icons/icon-512.png', 302);
      return new Response(obj.body, {
        headers: {
          'content-type': 'image/png',
          'cache-control': 'public, max-age=300, s-maxage=3600',
        },
      });
    }

    if (path === '/api/me/series' && method === 'GET') {
      const user = await requireUser(request, env);
      const { results } = await env.DB.prepare(
        `SELECT p.id, p.short_code, p.series_title, p.text,
                (SELECT count(*) FROM posts c WHERE c.parent_id = p.id AND c.deleted_at IS NULL) AS chapters
         FROM posts p
         WHERE p.user_id = ? AND p.deleted_at IS NULL AND p.hidden = 0 AND p.parent_id IS NULL
           AND (p.series_title IS NOT NULL OR EXISTS (SELECT 1 FROM posts c2 WHERE c2.parent_id = p.id AND c2.deleted_at IS NULL))
         ORDER BY p.created_at DESC LIMIT 50`
      )
        .bind(user.id)
        .all();
      return json({
        series: (results || []).map((row) => ({
          id: row.id,
          code: row.short_code || '',
          title: row.series_title || '',
          chapters: Number(row.chapters || 0) + 1,
        })),
      });
    }

    const seriesCoverMatch = /^\/api\/posts\/([\w-]{8,64})\/series-cover$/.exec(path);
    if (seriesCoverMatch && method === 'PUT') return await putSeriesCover(request, env, seriesCoverMatch[1]);

    if (path === '/api/series/card' && (method === 'GET' || method === 'HEAD')) {
      const isHead = method === 'HEAD';
      // كارت السلسلة: عنوان الفصل هو البطل، برسم السيرفر (resvg + خط عربي من R2)
      const code = (url.searchParams.get('c') || '').replace(/[^a-z0-9]/gi, '');
      if (code) {
        const row = await env.DB.prepare(
          `SELECT p.id, p.text, p.parent_id, p.short_code, p.series_title, p.chapter_title, p.series_cover, p.created_at, u.display_name
           FROM posts p JOIN users u ON u.id = p.user_id
           WHERE p.short_code = ? AND p.deleted_at IS NULL AND p.hidden = 0`
        )
          .bind(code)
          .first();
        if (row) {
          let root = row;
          let guard = 0;
          while (root.parent_id && guard < 60) {
            const parent = await env.DB.prepare(
              'SELECT p.id, p.text, p.parent_id, p.short_code, p.series_title, p.chapter_title, p.series_cover FROM posts p WHERE p.id = ? AND p.deleted_at IS NULL AND p.hidden = 0'
            )
              .bind(root.parent_id)
              .first();
            if (!parent) break;
            root = parent;
            guard += 1;
          }
          const firstLine = (String(root.text || '').split('\n').find((line) => line.trim()) || '').trim();
          const seriesTitle = String(root.series_title || '').trim();
          const chapterTitle = String(row.chapter_title || '').trim();
          // الكارت: فوق اسم السلسلة، و في النص عنوان الفصل
          const title = chapterTitle || (seriesTitle || firstLine || 'فصل من سلسلة');
          const count = await env.DB.prepare(
            'SELECT count(*) AS n FROM posts WHERE (id = ? OR parent_id = ?) AND deleted_at IS NULL AND hidden = 0'
          )
            .bind(root.id, root.id)
            .first();
          const n = Number(count?.n || 1);
          const series = n > 1 ? `سلسلة من ${chaptersText(n)}` : 'منشور على لمتنا';
          // رقم الفصل جوه السلسلة (بترتيب النشر) لعنوان الكارت: «الفصل 2 من «العاصفة»»
          let chapterNumber = 0;
          if (row.parent_id) {
            const before = await env.DB.prepare(
              `SELECT count(*) AS c FROM posts
               WHERE (id = ? OR parent_id = ?) AND deleted_at IS NULL AND hidden = 0 AND created_at <= ?`
            )
              .bind(root.id, root.id, row.created_at || 0)
              .first();
            chapterNumber = Number(before?.c || 0);
          }
          const seriesLine = chapterNumber && seriesTitle
            ? `الفصل ${chapterNumber} من «${seriesTitle}»`
            : (seriesTitle || series);
          let cover = null;
          if (root.series_cover) {
            const obj = await env.MEDIA.get(root.series_cover);
            if (obj) {
              const bytes = new Uint8Array(await obj.arrayBuffer());
              let bin = '';
              for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
              const mime = /png$/i.test(root.series_cover) ? 'image/png' : 'image/jpeg';
              cover = `data:${mime};base64,${btoa(bin)}`;
            }
          }
          const coverTag = cover ? `-${String(root.series_cover || '').replace(/[^a-z0-9]/gi, '').slice(-14)}` : '';
          const png = await seriesCardPng(env, `${root.short_code || code}-${encodeURIComponent(title).slice(0, 24)}${coverTag}`, {
            title,
            series: chapterNumber && seriesTitle ? seriesTitle : seriesLine,
            chapterNo: chapterNumber || 0,
            author: row.display_name || '',
            cover,
          }).catch((error) => {
            // فشل الرسم كان بيرجع كارت افتراضي في صمت؛ نسجّل السبب عشان يبان في اللوج
            console.error('series_card_failed', error && error.message ? error.message : String(error));
            return null;
          });
          if (png) {
            return new Response(isHead ? null : png, {
              headers: {
                'content-type': 'image/png',
                'content-length': String(png.byteLength || png.length || 0),
                'cache-control': 'public, max-age=86400, s-maxage=86400, immutable',
              },
            });
          }
        }
      }
      let obj = await env.MEDIA.get('series/card-default.png');
      if (!obj) obj = await env.MEDIA.get('nadwa/card-default.png');
      if (!obj) return Response.redirect('https://lametna.us.ci/icons/icon-512.png', 302);
      return new Response(isHead ? null : obj.body, {
        headers: { 'content-type': 'image/png', 'cache-control': 'public, max-age=86400, s-maxage=86400, immutable' },
      });
    }

    if (path === '/api/rooms' && method === 'GET') return await listRooms(request, env);
    if (path === '/api/rooms' && method === 'POST') return await createRoom(request, env);
    if ((path === '/api/rooms/public' || path === '/api/rooms/feed') && method === 'GET') {
      return await listPublicRooms(request, env);
    }
    const roomCloseMatch = /^\/api\/rooms\/([A-Za-z0-9-]{4,12})\/close$/.exec(path);
    if (roomCloseMatch && method === 'POST') return await closeRoom(request, env, roomCloseMatch[1].toUpperCase());
    const roomMatch = /^\/api\/rooms\/([A-Za-z0-9-]{4,12})$/.exec(path);
    if (roomMatch && method === 'GET') return await getRoom(request, env, roomMatch[1].toUpperCase());

    // الإدارة
    if (path === '/api/admin/verifications' && method === 'GET') return await adminVerifications(request, env);
    if (path === '/api/admin/verify-plans' && method === 'GET') return await adminVerifyPlans(request, env);
    const planMatch = /^\/api\/admin\/verify-plans\/(\d{1,2})$/.exec(path);
    if (planMatch && method === 'POST') return await adminUpdateVerifyPlan(request, env, Number(planMatch[1]));
    const verifyActMatch = /^\/api\/admin\/verifications\/([\w-]{8,64})\/(approve|renew|reject|end)$/.exec(path);
    if (verifyActMatch && method === 'POST') {
      return await adminVerificationAction(request, env, verifyActMatch[1], verifyActMatch[2]);
    }
    if (path === '/api/admin/stats' && method === 'GET') return await adminStats(request, env);
    if (path === '/api/admin/insights' && method === 'GET') return await adminInsights(request, env);
    if (path === '/api/admin/tags/backfill' && method === 'POST') return await adminBackfillTags(request, env);
    if (path === '/api/push/key' && method === 'GET') return json({ key: pushPublicKey(env) });
    if (path === '/api/push/subscribe' && method === 'POST') return await savePushSubscription(request, env);
    if (path === '/api/push/diag' && method === 'POST') return await pushDiag(request, env);
    if (path === '/api/push/subscribe' && method === 'DELETE') return await deletePushSubscription(request, env);
    if (path === '/api/me/recordings' && method === 'GET') return await myRecordings(request, env, url);
    const recStartMatch = /^\/api\/rooms\/([A-Za-z0-9-]{4,12})\/recording\/start$/.exec(path);
    if (recStartMatch && method === 'POST') return await startRoomRecording(request, env, recStartMatch[1].toUpperCase());
    const recChunkMatch = /^\/api\/rooms\/([A-Za-z0-9-]{4,12})\/recording\/([\w-]{8,64})\/chunk$/.exec(path);
    if (recChunkMatch && method === 'POST') {
      return await uploadRecordingChunk(request, env, recChunkMatch[1].toUpperCase(), recChunkMatch[2], url);
    }
    const recStopMatch = /^\/api\/rooms\/([A-Za-z0-9-]{4,12})\/recording\/([\w-]{8,64})\/stop$/.exec(path);
    if (recStopMatch && method === 'POST') {
      return await stopRoomRecording(request, env, recStopMatch[1].toUpperCase(), recStopMatch[2]);
    }
    const recBeatMatch = /^\/api\/rooms\/([A-Za-z0-9-]{4,12})\/recording\/([\w-]{8,64})\/heartbeat$/.exec(path);
    if (recBeatMatch && method === 'POST') {
      return await heartbeatRoomRecording(request, env, recBeatMatch[1].toUpperCase(), recBeatMatch[2]);
    }
    const recDiagMatch = /^\/api\/rooms\/([A-Za-z0-9-]{4,12})\/recording\/diag$/.exec(path);
    if (recDiagMatch && method === 'POST') {
      return await recordingDiag(request, env, recDiagMatch[1].toUpperCase());
    }
    const roomRecsMatch = /^\/api\/rooms\/([A-Za-z0-9-]{4,12})\/recordings$/.exec(path);
    if (roomRecsMatch && method === 'GET') {
      const only = new URL(request.url);
      only.searchParams.set('room', roomRecsMatch[1].toUpperCase());
      return await myRecordings(request, env, only);
    }
    const recAudioMatch = /^\/api\/recordings\/([\w-]{8,64})\/audio$/.exec(path);
    if (recAudioMatch && method === 'GET') return await recordingAudio(request, env, recAudioMatch[1], url);
    const recOneMatch = /^\/api\/recordings\/([\w-]{8,64})$/.exec(path);
    if (recOneMatch && method === 'DELETE') return await deleteRecording(request, env, recOneMatch[1]);
    if (path === '/api/rooms/ice' && method === 'GET') return await roomIce(request, env);
    if (path === '/api/rooms/sfu/session' && method === 'POST') return await sfuSession(request, env);
    if (path === '/api/rooms/sfu/publish' && method === 'POST') return await sfuTracks(request, env, 'local');
    if (path === '/api/rooms/sfu/pull' && method === 'POST') return await sfuTracks(request, env, 'remote');
    if (path === '/api/rooms/sfu/renegotiate' && method === 'POST') return await sfuRenegotiate(request, env);
    if (path === '/api/rooms/sfu/close' && method === 'POST') return await sfuClose(request, env);
    if (path === '/api/rooms/stat' && method === 'POST') return await roomStat(request, env);
    if (path === '/api/admin/rooms/quality' && method === 'GET') return await adminRoomQuality(request, env);
    if (path === '/api/contact' && method === 'POST') return await submitContact(request, env);
    if (path === '/api/admin/contact' && method === 'GET') return await adminContact(request, env);
    const adminContactMatch = /^\/api\/admin\/contact\/([\w-]{8,64})\/(read|delete)$/.exec(path);
    if (adminContactMatch && method === 'POST') {
      return await adminContactAction(request, env, adminContactMatch[1], adminContactMatch[2]);
    }
    if (path === '/api/admin/users' && method === 'GET') return await adminUsers(request, env, url);
    if (path === '/api/admin/series-writers' && method === 'GET') return await adminSeriesWriters(request, env);
    const writerMatch = /^\/api\/admin\/users\/([\w-]{8,64})\/series$/.exec(path);
    if (writerMatch && method === 'POST') return await adminSetSeriesWriter(request, env, writerMatch[1]);
    if (path === '/api/admin/badges/log' && method === 'GET') return await adminBadgeLog(request, env);
    const adminUserMatch = /^\/api\/admin\/users\/([\w-]{8,64})$/.exec(path);
    if (adminUserMatch && method === 'GET') return await adminUserActivity(request, env, adminUserMatch[1]);
    if (adminUserMatch && method === 'POST') return await adminSetUser(request, env, adminUserMatch[1]);
    if (path === '/api/admin/posts' && method === 'GET') return await adminPosts(request, env, url);
    const adminPostMatch = /^\/api\/admin\/posts\/([\w-]{8,64})$/.exec(path);
    if (adminPostMatch && method === 'POST') return await adminPostAction(request, env, adminPostMatch[1]);
    if (path === '/api/admin/reports' && method === 'GET') return await adminReports(request, env, url);
    const adminReportMatch = /^\/api\/admin\/reports\/([\w-]{8,64})$/.exec(path);
    if (adminReportMatch && method === 'POST') return await adminResolveReport(request, env, adminReportMatch[1]);
    if (path === '/api/admin/rooms' && method === 'GET') return await adminRooms(request, env);
    const adminRoomMatch = /^\/api\/admin\/rooms\/([A-Za-z0-9-]{4,12})\/close$/.exec(path);
    if (adminRoomMatch && method === 'POST') return await adminCloseRoom(request, env, adminRoomMatch[1].toUpperCase());

    if (path === '/api/health') {
      const row = await env.DB.prepare('SELECT 1 AS ok').first();
      return json({ ok: !!row?.ok, time: now() });
    }

    return fail(404, 'not_found', 'المسار غير موجود.');
  } catch (error) {
    if (error instanceof HttpError) return fail(error.status, error.code, error.message);
    console.error('api_error', path, error?.stack || error);
    return fail(500, 'internal_error', 'حدث خطأ في الخادم.');
  }
}
