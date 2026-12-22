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

const POST_MAX = 280;          // حد المنشور (سيرفر و واجهة)
const REPLY_MAX = 500;
const THREAD_MAX = 10;         // أقصى عدد منشورات في التسلسل الواحد
const BIO_MAX = 300;
const AVATAR_MAX_BYTES = 200 * 1024;

const AVATAR_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);

/* ------------------------------------------------------------------ */
/* الجلسة و الهوية                                                     */
/* ------------------------------------------------------------------ */

async function currentUser(request, env) {
  const token = tokenFrom(request);
  if (!token) return null;
  const session = await readSession(token, env.SESSION_SECRET);
  if (!session) return null;
  return env.DB.prepare(
    `SELECT id, handle, display_name, bio, created_at, role, status, verified, deleted_at
     FROM users WHERE id = ?`
  )
    .bind(session.uid)
    .first();
}

async function requireUser(request, env) {
  const user = await currentUser(request, env);
  if (!user || user.deleted_at) throw new HttpError(401, 'unauthorized', 'لازم تسجل دخول الأول.');
  if (user.status === 'banned') throw new HttpError(403, 'banned', 'الحساب موقوف نهائياً.');
  return user;
}

async function requireActiveUser(request, env) {
  const user = await requireUser(request, env);
  if (user.status === 'suspended') {
    throw new HttpError(403, 'suspended', 'الحساب موقوف مؤقتاً. مش ممكن تنشر دلوقتي.');
  }
  return user;
}

async function requireAdmin(request, env) {
  const user = await requireUser(request, env);
  if (user.role !== 'admin') throw new HttpError(403, 'forbidden', 'ده إجراء إدارة.');
  return user;
}

/** أول أدمن: لو مفيش أدمن خالص، أقدم حساب بياخده. بيشتغل مرة واحدة بس. */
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

async function login(request, env) {
  const ip = clientIp(request);
  await requireRate(env, `login:${ip}`, 20, 10 * 60 * 1000, 'محاولات دخول كتير. استنى ١٠ دقايق.');

  const body = await readJson(request);
  const displayName = validName(body.name);
  const code = validCode(body.code);
  const handle = normalizeHandle(displayName);

  const existing = await env.DB.prepare(
    `SELECT u.id, u.handle, u.display_name, u.bio, u.code_hash, u.role, u.status, u.verified,
            u.deleted_at,
            (SELECT count(*) FROM avatars a WHERE a.user_id = u.id) AS has_avatar
     FROM users u WHERE u.handle = ?`
  )
    .bind(handle)
    .first();

  let user;
  if (existing) {
    await requireRate(env, `login-user:${existing.id}`, 10, 10 * 60 * 1000, 'محاولات كتير على الحساب ده.');
    if (existing.deleted_at) throw new HttpError(403, 'deleted', 'الحساب ده اتحذف.');
    if (existing.status === 'banned') throw new HttpError(403, 'banned', 'الحساب موقوف نهائياً.');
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
      role: existing.role,
      status: existing.status,
      verified: existing.verified,
      has_avatar: existing.has_avatar > 0,
    };
  } else {
    const id = newId();
    const ts = now();
    const codeHash = await hashCode(code);
    const isFirst = !(await env.DB.prepare('SELECT id FROM users LIMIT 1').first());
    await env.DB.prepare(
      `INSERT INTO users (id, handle, display_name, bio, code_hash, created_at, last_seen_at, role)
       VALUES (?, ?, ?, '', ?, ?, ?, ?)`
    )
      .bind(id, handle, displayName, codeHash, ts, ts, isFirst ? 'admin' : 'user')
      .run();
    user = {
      id,
      handle,
      display_name: displayName,
      bio: '',
      role: isFirst ? 'admin' : 'user',
      status: 'active',
      verified: 0,
      has_avatar: 0,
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
    role: user.role || 'user',
    status: user.status || 'active',
    verified: !!user.verified,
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

  const fresh = await env.DB.prepare(
    'SELECT id, handle, display_name, bio, role, status, verified FROM users WHERE id = ?'
  )
    .bind(user.id)
    .first();
  const avatar = await env.DB.prepare('SELECT updated_at FROM avatars WHERE user_id = ?').bind(user.id).first();
  return json({ user: publicUser({ ...fresh, has_avatar: avatar ? 1 : 0 }) });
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

  // الحجم الحقيقي = طول البايتات المفكوكة، مش طول النص
  const b64 = match[2];
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  const byteLength = Math.floor((b64.length * 3) / 4) - padding;
  if (byteLength > AVATAR_MAX_BYTES) {
    throw new HttpError(413, 'image_too_large', 'أقصى حجم للصورة ٢٠٠ كيلوبايت.');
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
  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers: { etag } });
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
      'cache-control': 'public, max-age=86400',
      etag,
      'x-content-type-options': 'nosniff',
    },
  });
}

/* ------------------------------------------------------------------ */
/* التايملاين                                                          */
/* ------------------------------------------------------------------ */

const POST_COLUMNS = `
  p.id, p.text, p.created_at, p.user_id, p.parent_id, p.quoted_id, p.repost_of,
  p.pinned, p.hidden,
  u.display_name AS author_name, u.handle AS author_handle, u.verified AS author_verified,
  (SELECT count(*) FROM likes l WHERE l.post_id = p.id) AS likes,
  (SELECT count(*) FROM replies r WHERE r.post_id = p.id AND r.deleted_at IS NULL) AS replies,
  (SELECT count(*) FROM posts rp WHERE rp.repost_of = p.id AND rp.deleted_at IS NULL) AS reposts,
  EXISTS(SELECT 1 FROM likes l2 WHERE l2.post_id = p.id AND l2.user_id = ?1) AS liked,
  EXISTS(SELECT 1 FROM saved s WHERE s.post_id = p.id AND s.user_id = ?1) AS saved,
  EXISTS(SELECT 1 FROM posts rp2 WHERE rp2.repost_of = p.id AND rp2.user_id = ?1 AND rp2.deleted_at IS NULL) AS reposted,
  (SELECT count(*) FROM avatars a WHERE a.user_id = p.user_id) AS has_avatar
`;

function shapePost(row, viewerId, extra = {}) {
  return {
    id: row.id,
    text: row.text,
    created_at: row.created_at,
    parent_id: row.parent_id || null,
    kind: row.repost_of ? 'repost' : row.quoted_id ? 'quote' : 'post',
    author: {
      id: row.user_id,
      name: row.author_name,
      handle: row.author_handle,
      verified: !!row.author_verified,
      avatar: row.has_avatar ? `/api/avatar/${row.user_id}` : null,
    },
    likes: row.likes,
    replies: row.replies,
    reposts: row.reposts,
    liked: !!row.liked,
    saved: !!row.saved,
    reposted: !!row.reposted,
    pinned: !!row.pinned,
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

  const { results } = await env.DB.prepare(
    `SELECT ${POST_COLUMNS} FROM posts p JOIN users u ON u.id = p.user_id
     WHERE p.deleted_at IS NULL AND p.hidden = 0 AND p.parent_id IS NULL
       AND p.created_at < ?2${blockFilter}
     ORDER BY p.pinned DESC, p.created_at DESC LIMIT ?${blockedIds.length ? blockedIds.length + 3 : 3}`
  )
    .bind(...binds, limit)
    .all();

  const posts = [];
  for (const row of results || []) {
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
  return json({
    posts,
    next_before: posts.length === limit ? posts[posts.length - 1].created_at : null,
  });
}

async function createPost(request, env) {
  const user = await requireActiveUser(request, env);
  await requireRate(env, `post:${user.id}`, 12, 10 * 60 * 1000, 'نشر كتير في وقت قصير.');
  const body = await readJson(request);
  const text = cleanText(body.text, POST_MAX);

  let parentId = null;
  if (body.parent_id) {
    const parent = await env.DB.prepare(
      'SELECT id, parent_id FROM posts WHERE id = ? AND deleted_at IS NULL'
    )
      .bind(String(body.parent_id))
      .first();
    if (!parent) throw new HttpError(404, 'not_found', 'المنشور الأصلي مش موجود.');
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
  if (body.quoted_id) {
    const quoted = await env.DB.prepare('SELECT id FROM posts WHERE id = ? AND deleted_at IS NULL')
      .bind(String(body.quoted_id))
      .first();
    if (!quoted) throw new HttpError(404, 'not_found', 'المنشور اللي بتقتبسه مش موجود.');
    quotedId = quoted.id;
  }

  const id = newId();
  const ts = now();
  await env.DB.prepare(
    'INSERT INTO posts (id, user_id, text, created_at, parent_id, quoted_id) VALUES (?, ?, ?, ?, ?, ?)'
  )
    .bind(id, user.id, text, ts, parentId, quotedId)
    .run();
  const post = await fetchPost(env, id, user.id);
  return json({ post }, 201);
}

async function repostPost(request, env, postId) {
  const user = await requireActiveUser(request, env);
  await requireRate(env, `repost:${user.id}`, 60, 10 * 60 * 1000, 'إعادة نشر كتير في وقت قصير.');
  const original = await env.DB.prepare(
    'SELECT id, user_id, repost_of FROM posts WHERE id = ? AND deleted_at IS NULL'
  )
    .bind(postId)
    .first();
  if (!original) throw new HttpError(404, 'not_found', 'المنشور مش موجود.');
  if (original.repost_of) throw new HttpError(400, 'cannot_repost', 'مش ممكن تعيد نشر إعادة نشر.');
  if (original.user_id === user.id) throw new HttpError(400, 'own_post', 'ده منشورك أصلاً.');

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
  if (!post) throw new HttpError(404, 'not_found', 'المنشور مش موجود.');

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

async function deletePost(request, env, postId) {
  const user = await requireUser(request, env);
  const post = await env.DB.prepare('SELECT id, user_id FROM posts WHERE id = ? AND deleted_at IS NULL')
    .bind(postId)
    .first();
  if (!post) throw new HttpError(404, 'not_found', 'المنشور مش موجود.');
  if (post.user_id !== user.id && user.role !== 'admin') {
    throw new HttpError(403, 'forbidden', 'ده مش منشورك.');
  }
  await env.DB.prepare('UPDATE posts SET deleted_at = ? WHERE id = ?').bind(now(), postId).run();
  return json({ ok: true });
}

async function likePost(request, env, postId) {
  const user = await requireActiveUser(request, env);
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
    `SELECT r.id, r.text, r.created_at, r.user_id, u.display_name AS author_name, u.verified AS author_verified,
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
        verified: !!r.author_verified,
        avatar: r.has_avatar ? `/api/avatar/${r.user_id}` : null,
      },
    })),
  });
}

async function createReply(request, env, postId) {
  const user = await requireActiveUser(request, env);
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
/* الحفظ و البلوك و البلاغات                                            */
/* ------------------------------------------------------------------ */

async function toggleSave(request, env, postId, save) {
  const user = await requireUser(request, env);
  if (save) {
    const post = await env.DB.prepare('SELECT id FROM posts WHERE id = ? AND deleted_at IS NULL')
      .bind(postId)
      .first();
    if (!post) throw new HttpError(404, 'not_found', 'المنشور مش موجود.');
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
  if (targetId === user.id) throw new HttpError(400, 'self_block', 'مش ممكن تحجب نفسك.');
  const target = await env.DB.prepare('SELECT id FROM users WHERE id = ? AND deleted_at IS NULL')
    .bind(targetId)
    .first();
  if (!target) throw new HttpError(404, 'not_found', 'المستخدم مش موجود.');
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
            (SELECT count(*) FROM avatars a WHERE a.user_id = u.id) AS has_avatar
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
      avatar: u.has_avatar ? `/api/avatar/${u.id}` : null,
    })),
  });
}

async function createReport(request, env, postId) {
  const user = await requireUser(request, env);
  await requireRate(env, `report:${user.id}`, 20, 60 * 60 * 1000, 'بلاغات كتير.');
  const body = await readJson(request);
  const reason = cleanText(body.reason || 'أخرى', 80);
  const note = body.note ? cleanText(body.note, 300) : null;
  const post = await env.DB.prepare('SELECT id, user_id FROM posts WHERE id = ? AND deleted_at IS NULL')
    .bind(postId)
    .first();
  if (!post) throw new HttpError(404, 'not_found', 'المنشور مش موجود.');
  const existing = await env.DB.prepare(
    "SELECT id FROM reports WHERE post_id = ? AND reporter_id = ? AND status = 'open'"
  )
    .bind(postId, user.id)
    .first();
  if (existing) throw new HttpError(409, 'already_reported', 'انت بلّغت عن المنشور ده قبل كده.');

  await env.DB.prepare(
    `INSERT INTO reports (id, post_id, target_user_id, reporter_id, reason, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(newId(), postId, post.user_id, user.id, reason, note, now())
    .run();
  return json({ ok: true }, 201);
}

async function deleteAccount(request, env) {
  const user = await requireUser(request, env);
  const body = await readJson(request);
  const code = validCode(body.code);
  const row = await env.DB.prepare('SELECT code_hash FROM users WHERE id = ?').bind(user.id).first();
  if (!(await verifyCode(code, row.code_hash))) {
    throw new HttpError(401, 'wrong_code', 'الرمز غلط. الحساب ما اتحذفش.');
  }
  const ts = now();
  await env.DB.prepare(
    `UPDATE users SET deleted_at = ?, handle = ?, display_name = ?, bio = '',
       code_hash = 'deleted', role = 'user', status = 'deleted'
     WHERE id = ?`
  )
    .bind(ts, `deleted-${user.id}`, 'حساب محذوف', user.id)
    .run();
  await env.DB.prepare('UPDATE posts SET deleted_at = ? WHERE user_id = ? AND deleted_at IS NULL')
    .bind(ts, user.id)
    .run();
  await env.DB.prepare('DELETE FROM avatars WHERE user_id = ?').bind(user.id).run();
  await env.DB.prepare('DELETE FROM saved WHERE user_id = ?').bind(user.id).run();
  await env.DB.prepare('DELETE FROM blocks WHERE blocker_id = ? OR blocked_id = ?').bind(user.id, user.id).run();
  return json({ ok: true }, 200, { 'set-cookie': clearCookie({ secure: isHttps(request) }) });
}

/* ------------------------------------------------------------------ */
/* الناس                                                              */
/* ------------------------------------------------------------------ */

async function getPeople(request, env, url) {
  const user = await requireUser(request, env);
  const q = (url.searchParams.get('q') || '').trim();
  const stmt = q
    ? env.DB.prepare(
        `SELECT id, display_name, handle, bio, verified,
                (SELECT count(*) FROM avatars a WHERE a.user_id = users.id) AS has_avatar
         FROM users WHERE handle LIKE ? AND id != ? AND deleted_at IS NULL AND status != 'banned'
         ORDER BY last_seen_at DESC LIMIT 30`
      ).bind(`%${normalizeHandle(q)}%`, user.id)
    : env.DB.prepare(
        `SELECT id, display_name, handle, bio, verified,
                (SELECT count(*) FROM avatars a WHERE a.user_id = users.id) AS has_avatar
         FROM users WHERE id != ? AND deleted_at IS NULL AND status != 'banned'
         ORDER BY last_seen_at DESC LIMIT 30`
      ).bind(user.id);
  const { results } = await stmt.all();
  return json({
    people: (results || []).map((u) => ({
      id: u.id,
      name: u.display_name,
      handle: u.handle,
      bio: u.bio,
      verified: !!u.verified,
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
  const user = await requireActiveUser(request, env);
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
/* لوحة الإدارة                                                        */
/* ------------------------------------------------------------------ */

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
       (SELECT count(*) FROM reports WHERE status = 'open') AS reports`
  ).first();
  return json({ stats: row });
}

async function adminUsers(request, env, url) {
  await requireAdmin(request, env);
  const q = (url.searchParams.get('q') || '').trim();
  const status = url.searchParams.get('status') || '';
  const filters = [];
  const binds = [];
  if (q) {
    filters.push('(u.handle LIKE ? OR u.display_name LIKE ?)');
    binds.push(`%${normalizeHandle(q)}%`, `%${q}%`);
  }
  if (status) {
    filters.push('u.status = ?');
    binds.push(status);
  }
  filters.push('u.deleted_at IS NULL');

  const { results } = await env.DB.prepare(
    `SELECT u.id, u.display_name, u.handle, u.role, u.status, u.verified, u.created_at, u.last_seen_at,
            (SELECT count(*) FROM posts p WHERE p.user_id = u.id AND p.deleted_at IS NULL) AS posts,
            (SELECT count(*) FROM avatars a WHERE a.user_id = u.id) AS has_avatar
     FROM users u WHERE ${filters.join(' AND ')}
     ORDER BY u.created_at DESC LIMIT 100`
  )
    .bind(...binds)
    .all();
  return json({ users: results || [] });
}

async function adminUserActivity(request, env, userId) {
  await requireAdmin(request, env);
  const user = await env.DB.prepare(
    `SELECT id, display_name, handle, role, status, verified, created_at, last_seen_at, bio
     FROM users WHERE id = ?`
  )
    .bind(userId)
    .first();
  if (!user) throw new HttpError(404, 'not_found', 'المستخدم مش موجود.');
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
  const body = await readJson(request);
  const fields = [];
  const values = [];

  if (body.status !== undefined) {
    const status = String(body.status);
    if (!['active', 'suspended', 'banned'].includes(status)) {
      throw new HttpError(400, 'bad_status', 'حالة غير معروفة.');
    }
    if (userId === admin.id && status !== 'active') {
      throw new HttpError(400, 'self_status', 'مش ممكن توقف حسابك انت.');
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
      throw new HttpError(400, 'self_role', 'مش ممكن تشيل الإدارة من نفسك.');
    }
    fields.push('role = ?');
    values.push(role);
  }
  if (!fields.length) throw new HttpError(400, 'nothing_to_update', 'مفيش حاجة تتعدل.');

  const target = await env.DB.prepare('SELECT id FROM users WHERE id = ? AND deleted_at IS NULL')
    .bind(userId)
    .first();
  if (!target) throw new HttpError(404, 'not_found', 'المستخدم مش موجود.');

  await env.DB.prepare(`UPDATE users SET ${fields.join(', ')} WHERE id = ?`)
    .bind(...values, userId)
    .run();
  const fresh = await env.DB.prepare(
    'SELECT id, display_name, handle, role, status, verified FROM users WHERE id = ?'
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
  if (!post) throw new HttpError(404, 'not_found', 'المنشور مش موجود.');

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
  throw new HttpError(400, 'nothing_to_do', 'مفيش إجراء.');
}

async function adminReports(request, env, url) {
  await requireAdmin(request, env);
  const status = url.searchParams.get('status') || 'open';
  const { results } = await env.DB.prepare(
    `SELECT r.id, r.post_id, r.target_user_id, r.reason, r.note, r.status, r.created_at,
            rp.text AS post_text, ru.display_name AS target_name,
            cu.display_name AS reporter_name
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
  if (!report) throw new HttpError(404, 'not_found', 'البلاغ مش موجود.');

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
    if (path === '/api/me' && method === 'DELETE') return await deleteAccount(request, env);
    if (path === '/api/me/avatar' && method === 'PUT') return await putAvatar(request, env);
    if (path === '/api/me/posts' && method === 'GET') return await myPosts(request, env);
    if (path === '/api/me/saved' && method === 'GET') return await listSaved(request, env);
    if (path === '/api/me/blocks' && method === 'GET') return await listBlocks(request, env);

    const avatarMatch = /^\/api\/avatar\/([\w-]{8,64})$/.exec(path);
    if (avatarMatch && method === 'GET') return await getAvatar(env, avatarMatch[1], request);

    // التايملاين
    if (path === '/api/wall' && method === 'GET') return await getWall(request, env, url);
    if (path === '/api/posts' && method === 'POST') return await createPost(request, env);

    const postMatch = /^\/api\/posts\/([\w-]{8,64})$/.exec(path);
    if (postMatch && method === 'GET') return await getPost(request, env, postMatch[1]);
    if (postMatch && method === 'DELETE') return await deletePost(request, env, postMatch[1]);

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

    const repliesMatch = /^\/api\/posts\/([\w-]{8,64})\/replies$/.exec(path);
    if (repliesMatch && method === 'GET') return await getReplies(request, env, repliesMatch[1]);
    if (repliesMatch && method === 'POST') return await createReply(request, env, repliesMatch[1]);

    const blockMatch = /^\/api\/users\/([\w-]{8,64})\/block$/.exec(path);
    if (blockMatch && method === 'POST') return await blockUser(request, env, blockMatch[1], true);
    if (blockMatch && method === 'DELETE') return await blockUser(request, env, blockMatch[1], false);

    // الناس
    if (path === '/api/people' && method === 'GET') return await getPeople(request, env, url);

    // الغرف
    if (path === '/api/rooms' && method === 'GET') return await listRooms(request, env);
    if (path === '/api/rooms' && method === 'POST') return await createRoom(request, env);
    const roomMatch = /^\/api\/rooms\/([A-Za-z0-9-]{4,12})$/.exec(path);
    if (roomMatch && method === 'GET') return await getRoom(request, env, roomMatch[1].toUpperCase());

    // الإدارة
    if (path === '/api/admin/stats' && method === 'GET') return await adminStats(request, env);
    if (path === '/api/admin/users' && method === 'GET') return await adminUsers(request, env, url);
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

    return fail(404, 'not_found', 'المسار مش موجود.');
  } catch (error) {
    if (error instanceof HttpError) return fail(error.status, error.code, error.message);
    console.error('api_error', path, error?.stack || error);
    return fail(500, 'internal_error', 'حصل خطأ في السيرفر.');
  }
}
