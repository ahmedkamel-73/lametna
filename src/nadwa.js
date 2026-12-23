// ندوة الخميس: إعدادات أسبوعية (الخميس 19:00 بتوقيت القاهرة)، تسجيل القراءة، و الأرشيف.
// كل الحسابات بتوقيت القاهرة، و التخزين بتوقيت UTC (مللي ثانية).
import { json, readJson, HttpError, now, newId, cleanText } from './util.js';
import { sendPushToUser } from './push.js';

const CAIRO = 'Africa/Cairo';
export const WEEKDAY_NAMES = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

const pad = (n) => String(n).padStart(2, '0');

// إزاحة القاهرة عن UTC في لحظة معيّنة (بالمللي ثانية) — بتتعامل مع التوقيت الصيفي تلقائيًا
function cairoOffsetMs(utcMs) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: CAIRO,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = {};
  for (const p of dtf.formatToParts(new Date(utcMs))) parts[p.type] = p.value;
  const hour = Number(parts.hour) % 24;
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), hour, Number(parts.minute), Number(parts.second));
  return asUtc - utcMs;
}

// تاريخ و وقت القاهرة لأي لحظة
export function cairoParts(utcMs) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: CAIRO,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const parts = {};
  for (const p of dtf.formatToParts(new Date(utcMs))) parts[p.type] = p.value;
  const map = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    weekday: map[parts.weekday] ?? 0,
  };
}

// وقت حائط القاهرة ← لحظة UTC
function cairoWallToUtc(year, month, day, hour, minute) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const offset = cairoOffsetMs(guess);
  return guess - offset;
}

export function dateKey(parts) {
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

export async function getNadwaSettings(env) {
  const row = await env.DB.prepare('SELECT * FROM nadwa_settings WHERE id = 1').first();
  const s = row || {};
  return {
    enabled: row ? !!row.enabled : true,
    weekday: Number.isFinite(s.weekday) ? s.weekday : 4,
    startMinute: Number.isFinite(s.start_minute) ? s.start_minute : 1140,
    durationMinutes: Number.isFinite(s.duration_minutes) ? s.duration_minutes : 90,
    title: s.title || 'ندوة الخميس',
    description: s.description || 'ندوة أدبية و فنية كل خميس',
    topic: s.topic || '',
    guest: s.guest || '',
    startDate: s.start_date || '',
    override: s.override === 'open' || s.override === 'closed' ? s.override : '',
  };
}

// الندوة الجاية: بترجع null لو الإعدادات موقوفة
export function nextOccurrence(settings, fromMs = now()) {
  if (!settings.enabled) return null;
  const duration = Math.max(15, settings.durationMinutes || 90) * 60000;
  for (let i = 0; i <= 15; i++) {
    const probe = fromMs + i * 86400000;
    const parts = cairoParts(probe);
    if (parts.weekday !== settings.weekday) continue;
    const startsAt = cairoWallToUtc(parts.year, parts.month, parts.day, Math.floor(settings.startMinute / 60), settings.startMinute % 60);
    const endsAt = startsAt + duration;
    const key = dateKey(parts);
    if (settings.startDate && key < settings.startDate) continue;
    if (endsAt > fromMs) {
      return {
        startsAt,
        endsAt,
        dateKey: key,
        live: fromMs >= startsAt && fromMs < endsAt,
      };
    }
  }
  return null;
}

async function readerCount(env, episodeDate) {
  const row = await env.DB.prepare('SELECT COUNT(*) AS c FROM nadwa_readers WHERE episode_date = ?').bind(episodeDate).first();
  return row?.c || 0;
}

// GET /api/nadwa — عام: الحالة الحالية + الندوة الجاية
export async function nadwaInfo(request, env, user) {
  const settings = await getNadwaSettings(env);
  const next = nextOccurrence(settings);
  let readers = 0;
  let mine = false;
  if (next) {
    readers = await readerCount(env, next.dateKey);
    if (user) {
      const row = await env.DB.prepare('SELECT id FROM nadwa_readers WHERE episode_date = ? AND user_id = ?')
        .bind(next.dateKey, user.id)
        .first();
      mine = !!row;
    }
  }
  return json({
    settings,
    weekdayName: WEEKDAY_NAMES[settings.weekday] || '',
    next,
    readers,
    registered: mine,
    serverNow: now(),
  });
}

// POST /api/nadwa/settings — للأدمن فقط
export async function nadwaSettingsUpdate(request, env) {
  const body = await readJson(request);
  const fields = [];
  const values = [];
  if (body.enabled !== undefined) {
    fields.push('enabled = ?');
    values.push(body.enabled ? 1 : 0);
  }
  if (body.weekday !== undefined) {
    const wd = Number(body.weekday);
    if (!Number.isInteger(wd) || wd < 0 || wd > 6) throw new HttpError(400, 'bad_weekday', 'اليوم غير صالح.');
    fields.push('weekday = ?');
    values.push(wd);
  }
  if (body.startMinute !== undefined) {
    const m = Number(body.startMinute);
    if (!Number.isInteger(m) || m < 0 || m > 1439) throw new HttpError(400, 'bad_time', 'الوقت غير صالح.');
    fields.push('start_minute = ?');
    values.push(m);
  }
  if (body.durationMinutes !== undefined) {
    const d = Number(body.durationMinutes);
    if (!Number.isInteger(d) || d < 15 || d > 300) throw new HttpError(400, 'bad_duration', 'المدة يجب أن تكون بين 15 و 300 دقيقة.');
    fields.push('duration_minutes = ?');
    values.push(d);
  }
  if (body.title !== undefined) {
    fields.push('title = ?');
    values.push(cleanText(body.title, 60) || 'ندوة الخميس');
  }
  if (body.description !== undefined) {
    fields.push('description = ?');
    values.push(cleanText(body.description, 160));
  }
  if (body.topic !== undefined) {
    fields.push('topic = ?');
    values.push(cleanText(body.topic, 120));
  }
  if (body.guest !== undefined) {
    fields.push('guest = ?');
    values.push(cleanText(body.guest, 60));
  }
  if (body.override !== undefined) {
    const ov = String(body.override || '');
    if (!['', 'open', 'closed'].includes(ov)) throw new HttpError(400, 'bad_override', 'قيمة غير صالحة.');
    fields.push('override = ?');
    values.push(ov);
  }
  if (body.startDate !== undefined) {
    const sd = String(body.startDate || '').trim();
    if (sd && !/^\d{4}-\d{2}-\d{2}$/.test(sd)) throw new HttpError(400, 'bad_start_date', 'تاريخ البداية غير صالح.');
    fields.push('start_date = ?');
    values.push(sd);
  }
  if (!fields.length) throw new HttpError(400, 'nothing_to_update', 'لا يوجد ما يُحدَّث.');
  fields.push('updated_at = ?');
  values.push(now());
  await env.DB.prepare(`UPDATE nadwa_settings SET ${fields.join(', ')} WHERE id = 1`).bind(...values).run();
  const settings = await getNadwaSettings(env);
  return json({ settings, weekdayName: WEEKDAY_NAMES[settings.weekday] || '', next: nextOccurrence(settings) });
}

// POST /api/nadwa/readers — تسجيل الحضور للقراءة في الندوة الجاية
export async function nadwaReaderSignup(request, env, user) {
  const settings = await getNadwaSettings(env);
  const next = nextOccurrence(settings);
  if (!next) throw new HttpError(400, 'nadwa_off', 'لا توجد ندوة قادمة الآن.');
  const body = await readJson(request);
  const name = cleanText(body.name, 40) || user.display_name || user.username || '';
  if (!name) throw new HttpError(400, 'bad_name', 'اكتب اسمك.');
  const existing = await env.DB.prepare('SELECT id FROM nadwa_readers WHERE episode_date = ? AND user_id = ?')
    .bind(next.dateKey, user.id)
    .first();
  if (existing) {
    await env.DB.prepare('UPDATE nadwa_readers SET name = ? WHERE id = ?').bind(name, existing.id).run();
    return json({ registered: true, updated: true, readers: await readerCount(env, next.dateKey) });
  }
  const maxRow = await env.DB.prepare('SELECT COALESCE(MAX(position), 0) AS p FROM nadwa_readers WHERE episode_date = ?')
    .bind(next.dateKey)
    .first();
  await env.DB.prepare('INSERT INTO nadwa_readers (id, episode_date, user_id, name, position, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(newId(), next.dateKey, user.id, name, (maxRow?.p || 0) + 1, now())
    .run();
  return json({ registered: true, updated: false, readers: await readerCount(env, next.dateKey) });
}

// DELETE /api/nadwa/readers/:id — للأدمن (أو صاحب التسجيل نفسه)
export async function nadwaReaderDelete(request, env, id, user) {
  const row = await env.DB.prepare('SELECT * FROM nadwa_readers WHERE id = ?').bind(id).first();
  if (!row) return json({ ok: true });
  if (row.user_id !== user.id && user.role !== 'admin') throw new HttpError(403, 'forbidden', 'غير مسموح.');
  await env.DB.prepare('DELETE FROM nadwa_readers WHERE id = ?').bind(id).run();
  return json({ ok: true });
}

// GET /api/nadwa/readers — للأدمن: قائمة المسجلين للقراءة
export async function nadwaReaders(request, env) {
  const settings = await getNadwaSettings(env);
  const next = nextOccurrence(settings);
  const key = next?.dateKey || '';
  const rows = key
    ? await env.DB.prepare('SELECT * FROM nadwa_readers WHERE episode_date = ? ORDER BY position ASC').bind(key).all()
    : { results: [] };
  return json({
    dateKey: key,
    readers: (rows.results || []).map((r) => ({ id: r.id, name: r.name, position: r.position, userId: r.user_id })),
  });
}

// GET /api/nadwa/archive — الندوات السابقة
export async function nadwaArchive(request, env) {
  const rows = await env.DB.prepare('SELECT * FROM nadwa_episodes ORDER BY episode_date DESC LIMIT 50').all();
  return json({
    episodes: (rows.results || []).map((e) => ({
      id: e.id,
      date: e.episode_date,
      topic: e.topic,
      guest: e.guest,
      recordingUrl: e.recording_url || null,
      postId: e.post_id || null,
    })),
  });
}

// ===== التذكيرات: قبلها بيوم، و قبلها ساعة =====
// مفيش cron على الخطة المجانية، فالتذكير بيتفحص مع أي طلب للـAPI (رخيص: قراءتين).
const REMINDER_WINDOW_MS = 6 * 60 * 60 * 1000;

function reminderText(settings, next, kind) {
  const start = cairoParts(next.startsAt);
  const hh = String(start.hour).padStart(2, '0');
  const mm = String(start.minute).padStart(2, '0');
  const subject = settings.topic ? `«${settings.topic}»` : settings.description;
  if (kind === 'day') {
    return {
      title: settings.title,
      body: `تذكير: ${WEEKDAY_NAMES[settings.weekday]} ${hh}:${mm} بتوقيت القاهرة — ${subject}`,
      tag: `nadwa-day-${next.dateKey}`,
    };
  }
  return {
    title: settings.title,
    body: `تبدأ بعد ساعة — ${subject}`,
    tag: `nadwa-hour-${next.dateKey}`,
  };
}

async function broadcastNadwa(env, payload, url = '/nadwa') {
  const rows = await env.DB.prepare('SELECT DISTINCT user_id FROM push_subscriptions').all();
  const ids = (rows.results || []).map((r) => r.user_id).filter(Boolean);
  let sent = 0;
  for (const id of ids.slice(0, 500)) {
    try {
      await sendPushToUser(env, id, { ...payload, url });
      sent++;
    } catch {
      /* مشترك واحد فشل ما يوقفش الباقي */
    }
  }
  return sent;
}

export async function maybeSendNadwaReminders(env) {
  const settings = await getNadwaSettings(env);
  const next = nextOccurrence(settings);
  if (!next) return { sent: 0 };
  const t = now();
  const plan = [
    { kind: 'day', at: next.startsAt - 86400000 },
    { kind: 'hour', at: next.startsAt - 3600000 },
  ];
  let total = 0;
  for (const item of plan) {
    if (t < item.at || t > item.at + REMINDER_WINDOW_MS) continue;
    const done = await env.DB.prepare('SELECT 1 AS x FROM nadwa_reminders WHERE episode_date = ? AND kind = ?')
      .bind(next.dateKey, item.kind)
      .first();
    if (done) continue;
    await env.DB.prepare('INSERT OR IGNORE INTO nadwa_reminders (episode_date, kind, sent_at) VALUES (?, ?, ?)')
      .bind(next.dateKey, item.kind, t)
      .run();
    const roomCode = await nadwaRoomCode(env, next.dateKey);
    const url = roomCode ? `/#room/${roomCode}` : '/nadwa';
    total += await broadcastNadwa(env, reminderText(settings, next, item.kind), url);
  }
  return { sent: total };
}


// ===== اللمة الأسبوعية: غرفة صوتية بتتفتح تلقائيًا في ميعادها =====
const AR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

function episodeDateText(dateKey) {
  const [y, m, d] = String(dateKey || '').split('-').map(Number);
  if (!y || !m || !d || m < 1 || m > 12) return String(dateKey || '');
  return `${d} ${AR_MONTHS[m - 1]}`;
}

function randomRoomCode() {
  const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
  let out = '';
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  for (const byte of bytes) out += alphabet[byte % alphabet.length];
  return out;
}

export async function nadwaRoomCode(env, dateKey) {
  try {
    const row = await env.DB.prepare('SELECT room_code FROM nadwa_episodes WHERE episode_date = ?').bind(dateKey).first();
    return row?.room_code || '';
  } catch {
    return '';
  }
}

async function nadwaHostId(env) {
  const row = await env.DB.prepare(
    'SELECT id FROM users WHERE is_owner = 1 AND deleted_at IS NULL ORDER BY created_at ASC LIMIT 1'
  ).first();
  return row?.id || '';
}

/** تفتح غرفة اللمة لو إحنا جوه وقت الحلقة و لسه مفيش غرفة. */
export async function maybeOpenNadwaRoom(env) {
  const settings = await getNadwaSettings(env);
  const t = now();
  const next = nextOccurrence(settings, t);
  if (!next) return { opened: false, code: '' };
  const state = nadwaState(settings, next, t);
  const existing = await nadwaRoomCode(env, next.dateKey);
  if (state.phase !== 'live' || existing) return { opened: false, code: existing };
  const hostId = await nadwaHostId(env);
  if (!hostId) return { opened: false, code: '' };
  const code = randomRoomCode();
  const title = `${settings.title} — ${episodeDateText(next.dateKey)}`;
  await env.DB.prepare(
    "INSERT INTO rooms (code, title, host_id, created_at, last_active_at, visibility) VALUES (?, ?, ?, ?, ?, 'public')"
  )
    .bind(code, title.slice(0, 60), hostId, t, t)
    .run();
  await env.DB.prepare(
    `INSERT INTO nadwa_episodes (id, episode_date, topic, guest, room_code, created_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(episode_date) DO UPDATE SET room_code = excluded.room_code`
  )
    .bind(newId(), next.dateKey, settings.topic || '', settings.guest || '', code, t)
    .run();
  return { opened: true, code, dateKey: next.dateKey, title };
}

// ===== صفحة الندوة العامة: /nadwa =====
// بتتقدّم لفيسبوك و واتساب كارت كامل، و بتشتغل لغير المسجلين (صفحة تعريفية + زرار دخول).
export function nadwaCardPath(dateKey) {
  return `/api/nadwa/card?d=${encodeURIComponent(dateKey || 'default')}`;
}

// الوقت بصيغة القارئ: 7 مساءً / 9 صباحًا (أرقام لاتينية)
export function nadwaTimeText(startMinute) {
  const total = Number.isFinite(startMinute) ? startMinute : 1140;
  const hour24 = Math.floor(total / 60) % 24;
  const minute = total % 60;
  const period = hour24 < 12 ? 'صباحًا' : 'مساءً';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return minute ? `${hour12}:${String(minute).padStart(2, '0')} ${period}` : `${hour12} ${period}`;
}

export function nadwaShareText(settings, next) {
  const start = next ? cairoParts(next.startsAt) : null;
  const dayName = WEEKDAY_NAMES[settings.weekday] || 'الخميس';
  const time = nadwaTimeText(settings.startMinute);
  const topic = settings.topic ? `«${settings.topic}»` : '';
  return {
    title: topic ? `${settings.title}: ${topic}` : settings.title,
    description: `${topic ? `${topic} — ` : ''}${dayName} ${time} بتوقيت القاهرة${settings.guest ? `، ضيف الأسبوع: ${settings.guest}` : ''}. ${settings.description}.`,
  };
}

// حالة الغرفة: قبل الميعاد، جوه الميعاد، بعد الميعاد (مع إمكانية فتح/قفل يدوي للأدمن)
const OPEN_BEFORE_MS = 15 * 60 * 1000;   // الغرفة تفتح قبل الميعاد بـ15 دقيقة
const CLOSE_AFTER_MS = 30 * 60 * 1000;   // و تقفل بعد نهاية الميعاد بنص ساعة (الميعاد نفسه 90 دقيقة)

export function nadwaState(settings, next, nowMs = now()) {
  if (!settings.enabled) return { phase: 'off', openAt: null, closeAt: null, forced: false };
  if (!next) return { phase: 'off', openAt: null, closeAt: null, forced: false };
  const openAt = next.startsAt - OPEN_BEFORE_MS;
  const closeAt = next.endsAt + CLOSE_AFTER_MS;
  let phase = nowMs < openAt ? 'before' : nowMs < closeAt ? 'live' : 'after';
  // «بعد الندوة»: آخر ندوة خلصت خلال 24 ساعة (الجدول أسبوعي، فالسابقة = الجاية ناقص أسبوع)
  if (phase === 'before') {
    const prevEnd = next.startsAt - 7 * 86400000 + (next.endsAt - next.startsAt);
    if (nowMs - prevEnd >= 0 && nowMs - prevEnd < 86400000) phase = 'after';
  }
  let forced = false;
  if (settings.override === 'open') { phase = 'live'; forced = true; }
  if (settings.override === 'closed') { phase = 'closed'; forced = true; }
  return { phase, openAt, closeAt, forced };
}
