// راوتر الـAPI: كل الطلبات تحت /api/
import {
  json,
  fail,
  readJson,
  HttpError,
  now,
  newId,
  normalizeHandle,
  cleanText,
  validName,
  validCode,
  clientIp,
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

const POST_MAX = 2000;
const REPLY_MAX = 1000;
const BIO_MAX = 300;
const AVATAR_MAX_BYTES = 200 * 1024;

const AVATAR_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

/* ------------------------------------------------------------------ */
/* الجلسة                                                              */
/* ------------------------------------------------------------------ */

async function currentUser(request, env) {
  const token = tokenFrom(request);
  if (!token) return null;
  const session = await readSession(token, env.SESSION_SECRET);
  if (!session) return null;
  return env.DB.prepare(
    'SELECT id, handle, display_name, bio, created_at FROM users WHERE id = ?'
  )
    .bind(session.uid)
    .first();
}

async function requireUser(request, env) {
  const user = await currentUser(request, env);
  if (!user) throw new HttpError(401, 'unauthorized', 'لازم تسجل دخول الأول.');
  return user;
}

const isHttps = (request) => new URL(request.url).protocol === 'https:';

async function login(request, env) {
  const ip = clientIp(request);
  await requireRate(env, `login:${ip}`, 20, 10 * 60 * 1000, 'محاولات دخول كتير. استنى ١٠ دقايق.');

  const body = await readJson(request);
  const displayName = validName(body.name);
  const code = validCode(body.code);
  const handle = normalizeHandle(displayName);

  const existing = await env.DB.prepare(
    `SELECT u.id, u.handle, u.display_name, u.bio, u.code_hash,
            (SELECT count(*) FROM avatars a WHERE a.user_id = u.id) AS has_avatar
     FROM users u WHERE u.handle = ?`
  )
    .bind(handle)
    .first();

  let user;
  if (existing) {
    await requireRate(env, `login-user:${existing.id}`, 10, 10 * 60 * 1000, 'محاولات كتير على الحساب ده.');
    const ok = await verifyCode(code, existing.code_hash);
    if (!ok) throw new HttpError(401, 'wrong_code', 'الاسم أو الرمز غلط.');
    await env.DB.prepare('UPDATE users SET last_seen_at = ?, display_name = ? WHERE id = ?')
      .bind(now(), displayName, existing.id)
      .run();
    user = {
      id: existing.id,
      handle,
      display_name: displayName,
      bio: existing.bio,
      has_avatar: existing.has_avatar > 0,
    };
  } else {
    const id = newId();
    const ts = now();
    const codeHash = await hashCode(code);
    await env.DB.prepare(
      `INSERT INTO users (id, handle, display_name, bio, code_hash, created_at, last_seen_at)
       VALUES (?, ?, ?, '', ?, ?, ?)`
    )
      .bind(id, handle, displayName, codeHash, ts, ts)
      .run();
    user = { id, handle, display_name: displayName, bio: '', has_avatar: 0 };
  }

  const token = await signSession(user.id, env.SESSION_SECRET);
  const cookie = sessionCookie(token, { secure: isHttps(request) });
  return json(
    { user: publicUser(user), token, new_account: !existing },
    200,
    { 'set-cookie': cookie }
  );
}

function publicUser(user, extra = {}) {
  return {
    id: user.id,
    name: user.display_name,
    bio: user.bio || '',
    handle: user.handle,
    avatar: user.has_avatar ? `/api/avatar/${user.id}` : null,
    ...extra,
  };
}

/* ------------------------------------------------------------------ */
/* الملف الشخصي                                                        */
/* ------------------------------------------------------------------ */

async function getMe(request, env) {
  const user = await requireUser(request, env);
  const [stats, avatar] = await Promise.all([
    env.DB.prepare(
      `SELECT
         (SELECT count(*) FROM posts WHERE user_id = ?1 AND deleted_at IS NULL) AS posts,
         (SELECT count(*) FROM replies WHERE user_id = ?1 AND deleted_at IS NULL) AS replies,
         (SELECT count(*) FROM likes l JOIN posts p ON p.id = l.post_id
            WHERE p.user_id = ?1 AND p.deleted_at IS NULL) AS likes_received,
         (SELECT count(*) FROM likes WHERE user_id = ?1) AS likes_given,
         (SELECT count(*) FROM follows WHERE followee_id = ?1) AS followers,
         (SELECT count(*) FROM follows WHERE follower_id = ?1) AS following`
    )
      .bind(user.id)
      .first(),
    env.DB.prepare('SELECT updated_at FROM avatars WHERE user_id = ?').bind(user.id).first(),
  ]);
  return json({
    user: publicUser(
      { ...user, has_avatar: avatar ? 1 : 0 },
      { stats, avatar_version: avatar?.updated_at || 0 }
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
    if (clash) throw new HttpError(409, 'name_taken', 'الاسم ده ماخوذ.');
    fields.push('display_name = ?', 'handle = ?');
    values.push(name, handle);
  }
  if (body.bio !== undefined) {
    const bio = String(body.bio ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
    if (bio.length > BIO_MAX) throw new HttpError(400, 'bio_too_long', `أقصى طول للنبذة ${BIO_MAX} حرف.`);
    fields.push('bio = ?');
    values.push(bio);
  }
  if (!fields.length) throw new HttpError(400, 'nothing_to_update', 'مفيش حاجة تتعدل.');

  await env.DB.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`)
    .bind(...values, user.id)
    .run();

  const fresh = await env.DB.prepare('SELECT id, handle, display_name, bio FROM users WHERE id = ?')
    .bind(user.id)
    .first();
  return json({ user: publicUser(fresh) });
}

async function putAvatar(request, env) {
  const user = await requireUser(request, env);
  await requireRate(env, `avatar:${user.id}`, 10, 60 * 60 * 1000, 'تغييرات صورة كتير.');

  const body = await readJson(request, AVATAR_MAX_BYTES * 2);
  const dataUrl = String(body.data_url || '');
  const match = /^data:([a-z/+-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(dataUrl);
  if (!match) throw new HttpError(400, 'bad_image', 'الصورة لازم تكون data URL بصيغة base64.');
  const mime = match[1].toLowerCase();
  if (!AVATAR_MIMES.has(mime)) throw new HttpError(400, 'bad_image', 'الصيغ المسموحة: PNG أو JPEG أو WebP أو GIF.');
  const bytes = Uint8Array.from(atob(match[2]), (c) => c.charCodeAt(0));
  if (bytes.byteLength > AVATAR_MAX_BYTES) {
    throw new HttpError(413, 'image_too_large', 'أقصى حجم للصورة ٢٠٠ كيلوبايت.');
  }
  const ts = now();
  await env.DB.prepare(
    `INSERT INTO avatars (user_id, mime, bytes, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET mime = excluded.mime, bytes = excluded.bytes,
       updated_at = excluded.updated_at`
  )
    .bind(user.id, mime, bytes.buffer, ts)
    .run();
  return json({ ok: true, avatar_version: ts });
}

async function getAvatar(env, userId, request) {
  const row = await env.DB.prepare('SELECT mime, bytes, updated_at FROM avatars WHERE user_id = ?')
    .bind(userId)
    .first();
  if (!row) return new Response('not found', { status: 404 });
  const etag = `"a${row.updated_at}"`;
  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers: { etag } });
  }
  return new Response(row.bytes, {
    headers: {
      'content-type': row.mime,
      'cache-control': 'public, max-age=86400',
      etag,
      'x-content-type-options': 'nosniff',
    },
  });
}

/* ------------------------------------------------------------------ */
/* التايملاين                                                          */
/* ------------------------------------------------------------------ */

const POST_SELECT = `
  SELECT p.id, p.text, p.created_at, p.user_id,
         u.display_name AS author_name, u.handle AS author_handle,
         (SELECT count(*) FROM likes l WHERE l.post_id = p.id) AS likes,
         (SELECT count(*) FROM replies r WHERE r.post_id = p.id AND r.deleted_at IS NULL) AS replies,
         EXISTS(SELECT 1 FROM likes l2 WHERE l2.post_id = p.id AND l2.user_id = ?1) AS liked,
         (SELECT count(*) FROM avatars a WHERE a.user_id = p.user_id) AS has_avatar
  FROM posts p JOIN users u ON u.id = p.user_id
  WHERE p.deleted_at IS NULL`;

function shapePost(row, viewerId) {
  return {
    id: row.id,
    text: row.text,
    created_at: row.created_at,
    author: {
      id: row.user_id,
      name: row.author_name,
      handle: row.author_handle,
      avatar: row.has_avatar ? `/api/avatar/${row.user_id}` : null,
    },
    likes: row.likes,
    replies: row.replies,
    liked: !!row.liked,
    mine: row.user_id === viewerId,
  };
}

async function getWall(request, env, url) {
  const user = await requireUser(request, env);
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 30, 1), 50);
  const before = Number(url.searchParams.get('before')) || null;

  const stmt = before
    ? env.DB.prepare(`${POST_SELECT} AND p.created_at < ?2 ORDER BY p.created_at DESC LIMIT ?3`).bind(
        user.id,
        before,
        limit
      )
    : env.DB.prepare(`${POST_SELECT} ORDER BY p.created_at DESC LIMIT ?2`).bind(user.id, limit);

  const { results } = await stmt.all();
  const posts = (results || []).map((row) => shapePost(row, user.id));
  return json({ posts, next_before: posts.length === limit ? posts[posts.length - 1].created_at : null });
}

async function createPost(request, env) {
  const user = await requireUser(request, env);
  await requireRate(env, `post:${user.id}`, 12, 10 * 60 * 1000, 'نشر كتير في وقت قصير.');
  const body = await readJson(request);
  const text = cleanText(body.text, POST_MAX);
  const id = newId();
  const ts = now();
  await env.DB.prepare('INSERT INTO posts (id, user_id, text, created_at) VALUES (?, ?, ?, ?)')
    .bind(id, user.id, text, ts)
    .run();
  return json(
    {
      post: {
        id,
        text,
        created_at: ts,
        author: { id: user.id, name: user.display_name, handle: user.handle, avatar: `/api/avatar/${user.id}` },
        likes: 0,
        replies: 0,
        liked: false,
        mine: true,
      },
    },
    201
  );
}

async function deletePost(request, env, postId) {
  const user = await requireUser(request, env);
  const post = await env.DB.prepare('SELECT id, user_id FROM posts WHERE id = ? AND deleted_at IS NULL')
    .bind(postId)
    .first();
  if (!post) throw new HttpError(404, 'not_found', 'المنشور مش موجود.');
  if (post.user_id !== user.id) throw new HttpError(403, 'forbidden', 'ده مش منشورك.');
  await env.DB.prepare('UPDATE posts SET deleted_at = ? WHERE id = ?').bind(now(), postId).run();
  return json({ ok: true });
}

async function likePost(request, env, postId) {
  const user = await requireUser(request, env);
  await requireRate(env, `like:${user.id}`, 120, 10 * 60 * 1000, 'تفاعل كتير في وقت قصير.');
  const post = await env.DB.prepare('SELECT id FROM posts WHERE id = ? AND deleted_at IS NULL')
    .bind(postId)
    .first();
  if (!post) throw new HttpError(404, 'not_found', 'المنشور مش موجود.');
  await env.DB.prepare('INSERT OR IGNORE INTO likes (post_id, user_id, created_at) VALUES (?, ?, ?)')
    .bind(postId, user.id, now())
    .run();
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
    `SELECT r.id, r.text, r.created_at, r.user_id, u.display_name AS author_name,
            (SELECT count(*) FROM avatars a WHERE a.user_id = r.user_id) AS has_avatar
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
      author: {
        id: r.user_id,
        name: r.author_name,
        avatar: r.has_avatar ? `/api/avatar/${r.user_id}` : null,
      },
    })),
  });
}

async function createReply(request, env, postId) {
  const user = await requireUser(request, env);
  await requireRate(env, `reply:${user.id}`, 40, 10 * 60 * 1000, 'ردود كتير في وقت قصير.');
  const body = await readJson(request);
  const text = cleanText(body.text, REPLY_MAX);
  const post = await env.DB.prepare('SELECT id FROM posts WHERE id = ? AND deleted_at IS NULL')
    .bind(postId)
    .first();
  if (!post) throw new HttpError(404, 'not_found', 'المنشور مش موجود.');
  const id = newId();
  const ts = now();
  await env.DB.prepare('INSERT INTO replies (id, post_id, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(id, postId, user.id, text, ts)
    .run();
  return json(
    {
      reply: {
        id,
        text,
        created_at: ts,
        author: { id: user.id, name: user.display_name, avatar: `/api/avatar/${user.id}` },
      },
    },
    201
  );
}

/* ------------------------------------------------------------------ */
/* الناس                                                              */
/* ------------------------------------------------------------------ */

async function getPeople(request, env, url) {
  const user = await requireUser(request, env);
  const q = (url.searchParams.get('q') || '').trim();
  const stmt = q
    ? env.DB.prepare(
        `SELECT id, display_name, handle, bio,
                (SELECT count(*) FROM avatars a WHERE a.user_id = users.id) AS has_avatar
         FROM users WHERE handle LIKE ? AND id != ? ORDER BY last_seen_at DESC LIMIT 30`
      ).bind(`%${normalizeHandle(q)}%`, user.id)
    : env.DB.prepare(
        `SELECT id, display_name, handle, bio,
                (SELECT count(*) FROM avatars a WHERE a.user_id = users.id) AS has_avatar
         FROM users WHERE id != ? ORDER BY last_seen_at DESC LIMIT 30`
      ).bind(user.id);
  const { results } = await stmt.all();
  return json({
    people: (results || []).map((u) => ({
      id: u.id,
      name: u.display_name,
      handle: u.handle,
      bio: u.bio,
      avatar: u.has_avatar ? `/api/avatar/${u.id}` : null,
    })),
  });
}

/* ------------------------------------------------------------------ */
/* الغرف                                                              */
/* ------------------------------------------------------------------ */

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomRoomCode(length = 6) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let out = '';
  for (const b of bytes) out += ROOM_ALPHABET[b % ROOM_ALPHABET.length];
  return out;
}

export function validRoomCode(value) {
  const code = String(value ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9-]{4,12}$/.test(code)) {
    throw new HttpError(400, 'bad_room_code', 'كود الغرفة ٤ إلى ١٢ حرف إنجليزي أو رقم.');
  }
  return code;
}

async function createRoom(request, env) {
  const user = await requireUser(request, env);
  await requireRate(env, `room-create:${user.id}`, 10, 60 * 60 * 1000, 'غرف كتير في وقت قصير.');
  const body = await readJson(request);
  const title = cleanText(body.title || 'غرفة بدون اسم', 60);
  let code = body.code ? validRoomCode(body.code) : randomRoomCode();

  if (body.code) {
    const taken = await env.DB.prepare('SELECT code FROM rooms WHERE code = ?').bind(code).first();
    if (taken) throw new HttpError(409, 'code_taken', 'الكود ده مستخدم، جرّب كود تاني.');
  } else {
    for (let i = 0; i < 5; i++) {
      const taken = await env.DB.prepare('SELECT code FROM rooms WHERE code = ?').bind(code).first();
      if (!taken) break;
      code = randomRoomCode();
    }
  }

  const ts = now();
  await env.DB.prepare(
    'INSERT INTO rooms (code, title, host_id, created_at, last_active_at) VALUES (?, ?, ?, ?, ?)'
  )
    .bind(code, title, user.id, ts, ts)
    .run();
  return json({ room: { code, title, host_id: user.id, host_name: user.display_name, created_at: ts } }, 201);
}

async function listRooms(request, env) {
  await requireUser(request, env);
  const { results } = await env.DB.prepare(
    `SELECT r.code, r.title, r.host_id, r.created_at, r.last_active_at, u.display_name AS host_name
     FROM rooms r JOIN users u ON u.id = r.host_id
     WHERE r.closed_at IS NULL
     ORDER BY r.last_active_at DESC LIMIT 20`
  ).all();
  return json({ rooms: results || [] });
}

async function getRoom(request, env, code) {
  await requireUser(request, env);
  const room = await env.DB.prepare(
    `SELECT r.code, r.title, r.host_id, r.created_at, r.last_active_at, r.closed_at,
            u.display_name AS host_name
     FROM rooms r JOIN users u ON u.id = r.host_id WHERE r.code = ?`
  )
    .bind(code)
    .first();
  if (!room) throw new HttpError(404, 'not_found', 'الغرفة مش موجودة.');
  return json({ room });
}

/* ------------------------------------------------------------------ */
/* الراوتر                                                             */
/* ------------------------------------------------------------------ */

export async function handleApi(request, env, ctx, url) {
  const path = url.pathname.replace(/\/+$/, '') || '/api';
  const method = request.method;

  if (!env.SESSION_SECRET) {
    return fail(503, 'not_configured', 'SESSION_SECRET مش مضبوط على السيرفر.');
  }

  try {
    // الجلسة
    if (path === '/api/session' && method === 'POST') return await login(request, env);
    if (path === '/api/session' && method === 'DELETE') {
      return json({ ok: true }, 200, { 'set-cookie': clearCookie({ secure: isHttps(request) }) });
    }
    if (path === '/api/me' && method === 'GET') return await getMe(request, env);
    if (path === '/api/me' && (method === 'PATCH' || method === 'PUT')) return await patchMe(request, env);
    if (path === '/api/me/avatar' && method === 'PUT') return await putAvatar(request, env);

    const avatarMatch = /^\/api\/avatar\/([\w-]{8,64})$/.exec(path);
    if (avatarMatch && method === 'GET') return await getAvatar(env, avatarMatch[1], request);

    // التايملاين
    if (path === '/api/wall' && method === 'GET') return await getWall(request, env, url);
    if (path === '/api/posts' && method === 'POST') return await createPost(request, env);

    const postMatch = /^\/api\/posts\/([\w-]{8,64})$/.exec(path);
    if (postMatch && method === 'DELETE') return await deletePost(request, env, postMatch[1]);

    const likeMatch = /^\/api\/posts\/([\w-]{8,64})\/like$/.exec(path);
    if (likeMatch && method === 'POST') return await likePost(request, env, likeMatch[1]);
    if (likeMatch && method === 'DELETE') return await unlikePost(request, env, likeMatch[1]);

    const repliesMatch = /^\/api\/posts\/([\w-]{8,64})\/replies$/.exec(path);
    if (repliesMatch && method === 'GET') return await getReplies(request, env, repliesMatch[1]);
    if (repliesMatch && method === 'POST') return await createReply(request, env, repliesMatch[1]);

    // الناس
    if (path === '/api/people' && method === 'GET') return await getPeople(request, env, url);

    // الغرف
    if (path === '/api/rooms' && method === 'GET') return await listRooms(request, env);
    if (path === '/api/rooms' && method === 'POST') return await createRoom(request, env);
    const roomMatch = /^\/api\/rooms\/([A-Za-z0-9-]{4,12})$/.exec(path);
    if (roomMatch && method === 'GET') return await getRoom(request, env, roomMatch[1].toUpperCase());

    if (path === '/api/health') {
      const row = await env.DB.prepare('SELECT 1 AS ok').first();
      return json({ ok: !!row?.ok, time: now() });
    }

    return fail(404, 'not_found', 'المسار مش موجود.');
  } catch (error) {
    if (error instanceof HttpError) return fail(error.status, error.code, error.message);
    console.error('api_error', path, error?.stack || error);
    return fail(500, 'internal_error', 'حصل خطأ في السيرفر.');
  }
}
