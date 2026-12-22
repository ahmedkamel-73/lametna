// إشعارات الويب (Web Push): توليد VAPID، تخزين الاشتراكات، إرسال مشفّر (RFC 8291).
// كل الدوال هنا بتشتغل على WebCrypto فقط، من غير أي مكتبات خارجية.

const enc = new TextEncoder();

function b64uToBytes(value) {
  const s = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  const bin = atob(s + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64u(bytes) {
  let bin = '';
  const view = new Uint8Array(bytes);
  for (let i = 0; i < view.length; i++) bin += String.fromCharCode(view[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function concatBytes(...parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

async function hkdf(ikm, salt, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8);
  return new Uint8Array(bits);
}

// تشفير الحِمل حسب RFC 8291 (aes128gcm).
async function encryptPayload(payloadText, p256dh, auth) {
  const uaPublic = b64uToBytes(p256dh);
  const authSecret = b64uToBytes(auth);
  const asKeys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', asKeys.publicKey));
  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const shared = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asKeys.privateKey, 256)
  );
  const keyInfo = concatBytes(enc.encode('WebPush: info\u0000'), uaPublic, asPublic);
  const ikm = await hkdf(shared, authSecret, keyInfo, 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(ikm, salt, enc.encode('Content-Encoding: aes128gcm\u0000'), 16);
  const nonce = await hkdf(ikm, salt, enc.encode('Content-Encoding: nonce\u0000'), 12);
  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const plaintext = concatBytes(enc.encode(payloadText), new Uint8Array([2]));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, plaintext));
  const recordSize = new Uint8Array([0, 0, 16, 0]); // 4096
  const idLen = new Uint8Array([asPublic.length]);
  return concatBytes(salt, recordSize, idLen, asPublic, cipher);
}

// توقيع VAPID (ES256) من المفتاح الخاص المحفوظ كسر.
async function vapidHeaders(env, endpoint) {
  const publicKey = String(env.VAPID_PUBLIC_KEY || '');
  const privateJwkRaw = String(env.VAPID_PRIVATE_KEY || '');
  if (!publicKey || !privateJwkRaw) return null;
  let jwk;
  try {
    jwk = JSON.parse(privateJwkRaw);
  } catch {
    return null;
  }
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const audience = new URL(endpoint).origin;
  const header = bytesToB64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = bytesToB64u(
    enc.encode(
      JSON.stringify({
        aud: audience,
        exp: Math.floor(Date.now() / 1000) + 12 * 3600,
        sub: String(env.VAPID_SUBJECT || 'mailto:admin@lametna.us.ci'),
      })
    )
  );
  const signingInput = `${header}.${claims}`;
  const signature = new Uint8Array(
    await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(signingInput))
  );
  const jwt = `${signingInput}.${bytesToB64u(signature)}`;
  return { Authorization: `vapid t=${jwt}, k=${publicKey}`, 'Content-Encoding': 'aes128gcm' };
}

async function sendOne(env, sub, payloadText) {
  const headers = await vapidHeaders(env, sub.endpoint);
  if (!headers) return { ok: false, reason: 'no_keys' };
  let body;
  try {
    body = await encryptPayload(payloadText, sub.p256dh, sub.auth);
  } catch {
    return { ok: false, reason: 'encrypt_failed', gone: true };
  }
  let res;
  try {
    res = await fetch(sub.endpoint, {
      method: 'POST',
      headers: { ...headers, TTL: '86400', Urgency: 'normal' },
      body,
    });
  } catch {
    return { ok: false, reason: 'network' };
  }
  if (res.status === 404 || res.status === 410) return { ok: false, reason: 'gone', gone: true };
  if (!res.ok) return { ok: false, reason: `http_${res.status}` };
  return { ok: true };
}

// إرسال إشعار لمستخدم واحد: يجيب اشتراكاته، يبعت، يمسح الميت، و يحدّث آخر نجاح/فشل.
export async function sendPushToUser(env, userId, payload) {
  if (!userId || !env?.DB) return { sent: 0 };
  let rows = [];
  try {
    const { results } = await env.DB.prepare(
      'SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?1'
    )
      .bind(userId)
      .all();
    rows = results || [];
  } catch {
    return { sent: 0 };
  }
  if (!rows.length) return { sent: 0 };
  const payloadText = JSON.stringify(payload);
  let sent = 0;
  const stamp = Date.now();
  for (const sub of rows) {
    const result = await sendOne(env, sub, payloadText);
    try {
      if (result.ok) {
        sent += 1;
        await env.DB.prepare('UPDATE push_subscriptions SET last_ok_at = ?1, fail_count = 0 WHERE id = ?2')
          .bind(stamp, sub.id)
          .run();
      } else if (result.gone) {
        await env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?1').bind(sub.id).run();
      } else {
        await env.DB.prepare(
          'UPDATE push_subscriptions SET last_fail_at = ?1, fail_count = fail_count + 1 WHERE id = ?2'
        )
          .bind(stamp, sub.id)
          .run();
      }
    } catch {
      /* تحديث الحالة مش حرج */
    }
  }
  return { sent };
}

export function pushPublicKey(env) {
  return String(env.VAPID_PUBLIC_KEY || '');
}
