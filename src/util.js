// أدوات صغيرة مشتركة: ردود JSON، تحقق من المدخلات، تحديد المعدل.

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
};

export function json(data, status = 200, extra = {}) {
  // نضيف ساعة السيرفر لكل رد، فيقدر العميل يحسب «قبل كذا» من غير ما يعتمد على ساعة جهازه
  let body = data;
  if (body && typeof body === 'object' && !Array.isArray(body) && body.now === undefined) {
    body = { ...body, now: Date.now() };
  }
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...JSON_HEADERS, ...extra },
  });
}

export function fail(status, code, message) {
  return json({ error: code, message }, status);
}

export async function readJson(request, maxBytes = 64 * 1024) {
  const type = request.headers.get('content-type') || '';
  if (!type.includes('application/json')) {
    throw new HttpError(415, 'unsupported_media_type', 'يجب أن يكون الطلب JSON.');
  }
  const text = await request.text();
  if (text.length > maxBytes) {
    throw new HttpError(413, 'too_large', 'الطلب أكبر من المسموح.');
  }
  try {
    const value = JSON.parse(text || '{}');
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('not an object');
    }
    return value;
  } catch {
    throw new HttpError(400, 'bad_json', 'صيغة JSON غير صحيحة.');
  }
}

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const now = () => Date.now();
export const newId = () => crypto.randomUUID();

/** اسم الدخول: تطبيع للمقارنة (NFC، مسافات مضغوطة، حروف صغيرة). */
export function normalizeHandle(name) {
  return String(name)
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase('ar');
}

/**
 * اسم المستخدم: فريد، بيتكتب بـ@، و بيفضل ثابت.
 * بيسمح بحروف عربي أو إنجليزي و أرقام و _ ، من 3 لـ 20.
 */
export function normalizeUsername(value) {
  const name = String(value ?? '')
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .replace(/^@+/, '')
    .replace(/\s+/g, '_')
    // توحيد العربي: التشكيل و التطويل و الأشكال المختلفة لنفس الحرف
    .replace(/[\u0610-\u061a\u064b-\u065f\u0670\u06d6-\u06ed]/g, '')
    .replace(/\u0640/g, '')
    .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627')
    .replace(/\u0629/g, '\u0647')
    .replace(/[\u0649\u064a]/g, '\u064a')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .toLocaleLowerCase('en');
  return name;
}

export function validUsername(value) {
  const name = normalizeUsername(value);
  if (name.length < 3 || name.length > 20) {
    throw new HttpError(400, 'bad_username', 'اسم المستخدم من 3 إلى 20 حرفًا.');
  }
  if (!/^[\p{L}\p{N}_]+$/u.test(name)) {
    throw new HttpError(400, 'bad_username', 'اسم المستخدم بحروف وأرقام و _ فقط.');
  }
  if (/^[\p{N}_]+$/u.test(name)) {
    throw new HttpError(400, 'bad_username', 'يجب أن يحتوي اسم المستخدم على حرف.');
  }
  return name;
}

/** نص المستخدم: تنظيف بدون تغيير المعنى، مع حد أقصى. */
export function cleanText(value, max) {
  if (typeof value !== 'string') {
    throw new HttpError(400, 'bad_text', 'النص مطلوب.');
  }
  const text = value
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
  if (!text) throw new HttpError(400, 'empty_text', 'النص فارغ.');
  if (text.length > max) {
    throw new HttpError(400, 'text_too_long', `النص أطول من الحد المسموح. أقصى طول ${max} حرفًا، و النص الحالي ${text.length} حرفًا.`);
  }
  return text;
}

/** نص اختياري: نفس تنظيف cleanText لكن بيسمح بالنص الفاضي (منشور بصورة أو فيديو بس). */
export function cleanTextOptional(value, max) {
  if (value == null) return '';
  if (typeof value !== 'string') {
    throw new HttpError(400, 'bad_text', 'النص غير مفهوم.');
  }
  const text = value
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
  if (text.length > max) {
    throw new HttpError(400, 'text_too_long', `النص أطول من الحد المسموح. أقصى طول ${max} حرفًا، و النص الحالي ${text.length} حرفًا.`);
  }
  return text;
}

export function validName(value) {
  const name = cleanText(value, 40).replace(/\s+/g, ' ');
  if (name.length < 2) throw new HttpError(400, 'bad_name', 'الاسم قصير جدًا.');
  if (name.length > 24) throw new HttpError(400, 'bad_name', 'الاسم أطول من 24 حرف.');
  if (!/[\p{L}\p{N}]/u.test(name)) throw new HttpError(400, 'bad_name', 'يجب أن يحتوي الاسم على حروف.');
  return name;
}

export function validCode(value) {
  const code = String(value ?? '').trim();
  if (code.length < 6) throw new HttpError(400, 'bad_code', 'الرمز 6 حروف أو أرقام على الأقل.');
  if (code.length > 64) throw new HttpError(400, 'bad_code', 'الرمز أطول من المسموح.');
  return code;
}

export function clientIp(request) {
  return (
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
    '0.0.0.0'
  );
}

/**
 * تحديد معدل بسيط على D1: نافذة زمنية ثابتة لكل bucket.
 * يرجع true لو الطلب مسموح.
 */
export async function allowRequest(env, bucket, limit, windowMs) {
  const windowStart = Math.floor(now() / windowMs) * windowMs;
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (bucket, window_start, count) VALUES (?, ?, 1)
     ON CONFLICT(bucket) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start = excluded.window_start
                    THEN rate_limits.count + 1 ELSE 1 END,
       window_start = excluded.window_start
     RETURNING count`
  )
    .bind(bucket, windowStart)
    .first();
  return (row?.count ?? 1) <= limit;
}

export function requireRate(env, bucket, limit, windowMs, message) {
  return allowRequest(env, bucket, limit, windowMs).then((ok) => {
    if (!ok) throw new HttpError(429, 'rate_limited', message || 'محاولات كثيرة، جرّب بعد قليل.');
  });
}
