// لمتنا — واجهة التطبيق
import { RoomClient } from './room-client.js?v=3';
import { maybeShowIosNotice } from './ios-notice.js';

/* ---------------- أدوات ---------------- */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

/* نافذة تأكيد بتصميم التطبيق بدل نافذة المتصفح */
let confirmResolve = null;
function askConfirm(message, { okText = 'تأكيد', danger = true } = {}) {
  return new Promise((resolve) => {
    const sheet = $('#confirm-sheet');
    const ok = $('#confirm-ok');
    if (!sheet || !ok) { resolve(window.confirm(message)); return; }
    $('#confirm-text').textContent = message;
    ok.textContent = okText;
    ok.classList.toggle('danger', danger);
    ok.classList.toggle('primary', !danger);
    sheet.hidden = false;
    confirmResolve = (value) => {
      sheet.hidden = true;
      confirmResolve = null;
      resolve(value);
    };
  });
}

// السكرول يبدأ من أول الصفحة أو من آخر رسالة، مش من مكان الزيارة القديمة
if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value; // لرسومات داخلية ثابتة فقط
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else node.setAttribute(key, value);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

const ICONS = {
  reply: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5 3 11l6 6v-4h5a5 5 0 0 1 5 5v1h2v-1a7 7 0 0 0-7-7H9z"/></svg>',
  repost: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h8v3l4-4-4-4v3H5v6h2zm10 10H9v-3l-4 4 4 4v-3h10v-6h-2z"/></svg>',
  like: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.35-9.33-8.5C1.1 8.6 2.6 5.5 5.7 5.1c1.9-.25 3.4.8 4.3 2 .9-1.2 2.4-2.25 4.3-2 3.1.4 4.6 3.5 3.03 6.4C19 15.65 12 20 12 20z"/></svg>',
  quote: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h4v6H8c0 2 1 3 3 3v2c-3.3 0-5-2-5-5zm8 0h4v6h-3c0 2 1 3 3 3v2c-3.3 0-5-2-5-5z"/></svg>',
  save: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z"/></svg>',
  more: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
  verified: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 2.4 2.1 3.1-.3 1 3 2.8 1.5-1 3 1 3-2.8 1.5-1 3-3.1-.3L12 22l-2.4-2.1-3.1.3-1-3L2.7 13l1-3-1-3L5.5 5.5l1-3 3.1.3z"/><path d="m10.6 15.4-2.9-2.9 1.4-1.4 1.5 1.5 4-4 1.4 1.4z" fill="#fff"/></svg>',
  photo: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm1 2v9l4-4 3 3 3-4 4 5V7z"/><circle cx="8.5" cy="9.5" r="1.5"/></svg>',
  chart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h16v2H4zM6 10h3v8H6zm5-5h3v13h-3zm5 8h3v5h-3z"/></svg>',
  pin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2l8 8-3 1-4 4-1 5-2-2-5 5-1-1 5-5-2-2 5-1 4-4z"/></svg>',
  official: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 2.4 2.1 3.1-.3 1 3 2.8 1.5-1 3 1 3-2.8 1.5-1 3-3.1-.3L12 22l-2.4-2.1-3.1.3-1-3L2.7 13l1-3-1-3L5.5 5.5l1-3 3.1.3z"/><path d="m12 7 1.4 3 3.3.4-2.4 2.3.6 3.3-2.9-1.6-2.9 1.6.6-3.3-2.4-2.3 3.3-.4z" fill="#fff"/></svg>',
  admin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 4 5v7c0 5 3.4 8.6 8 10 4.6-1.4 8-5 8-10V5z"/><path d="m10.7 15.2-3-3 1.4-1.4 1.6 1.6 3.9-3.9 1.4 1.4z" fill="#fff"/></svg>',
  founder: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8l4 3 5-6 5 6 4-3-2 11H5z"/><path d="M6 20h12v2H6z" fill="#fff"/></svg>',
  link: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1"/><path d="M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  share: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 16a3 3 0 0 0-2.2 1l-6.4-3.7a3.4 3.4 0 0 0 0-2.6L15.8 7A3 3 0 1 0 15 5.2L8.6 8.9a3 3 0 1 0 0 6.2L15 18.8A3 3 0 1 0 18 16z"/></svg>',
};

function iconEl(name, extraClass = '') {
  const span = el('span', { class: `ic ${extraClass}`.trim() });
  span.innerHTML = ICONS[name] || '';
  return span;
}

// شارات التوثيق: النوع في القيمة و اللون في متغير CSS واحد لكل نوع.
const BADGE_TITLES = { verified: 'موثّق', official: 'حساب رسمي', admin: 'إدارة', founder: 'مؤسس' };

function badgeEl(user, extraClass = '') {
  const kind = user && (user.badge || (user.verified ? 'verified' : ''));
  if (!kind || !BADGE_TITLES[kind]) return null;
  const span = el('span', {
    class: `ub ub-${kind} ${extraClass}`.trim(),
    title: BADGE_TITLES[kind],
    'aria-label': BADGE_TITLES[kind],
  });
  span.innerHTML = ICONS[kind] || ICONS.verified;
  return span;
}

let toastTimer = null;
function toast(message, bad = false) {
  const node = $('#toast');
  node.textContent = message;
  node.classList.toggle('bad', bad);
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (node.hidden = true), 3200);
}

// صيغة الجمع العربية: 1 مفرد، 2 مثنى، 3-10 جمع، 11+ مفرد منصوب
function arabicCount(n, one, two, few, many) {
  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return `${n} ${few}`;
  return `${n} ${many}`;
}

// فرق ساعة الجهاز عن ساعة السيرفر، بييجي مع كل رد من الـ API
let clockSkew = 0;
function noteServerNow(now) {
  if (typeof now === 'number' && Number.isFinite(now)) clockSkew = now - Date.now();
}
function nowMs() {
  return Date.now() + clockSkew;
}

function timeAgo(ts) {
  const diff = Math.max(0, nowMs() - ts);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'الآن';
  if (minutes < 60) return `قبل ${arabicCount(minutes, 'دقيقة', 'دقيقتين', 'دقائق', 'دقيقة')}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `قبل ${arabicCount(hours, 'ساعة', 'ساعتين', 'ساعات', 'ساعة')}`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'أمس';
  if (days === 2) return 'قبل يومين';
  if (days < 30) return `قبل ${arabicCount(days, 'يوم', 'يومين', 'أيام', 'يومًا')}`;
  return new Date(ts).toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'short' });
}

// عدّ المتابعين بصيغة صحيحة: «لا متابعون بعد» بدل «0 متابعون»
function followersLabel(count) {
  if (!count) return 'لا متابعون';
  return arabicCount(count, 'متابع', 'متابعان', 'متابعون', 'متابعًا');
}

// أجزاء زرار المتابعين: صفر = «لا متابعون»، غير كده = رقم + الكلمة الصح
function followerParts(count) {
  if (!count) return [document.createTextNode('لا متابعون')];
  const word = count === 1 ? 'متابع' : count === 2 ? 'متابعان' : count <= 10 ? 'متابعون' : 'متابعًا';
  return [el('strong', { text: String(count) }), document.createTextNode(' ' + word)];
}

async function api(path, { method = 'GET', body } = {}) {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  noteServerNow(data.now);
  if (!response.ok) {
    const error = new Error(data.message || 'حدث خطأ');
    error.code = data.error;
    error.status = response.status;
    throw error;
  }
  return data;
}

const avatarVersions = new Map();
const initial = (name = '?') => (name.trim()[0] || '?').toUpperCase();

function fillAvatar(target, user, size = '') {
  if (!target) return;
  // ما نمسحش كلاسات العنصر (زي pf-avatar) عشان التنسيق ما يضيعش
  target.classList.add('avatar');
  if (size) target.classList.add(size);
  target.replaceChildren();
  const version = avatarVersions.get(user.id);
  // الـAPI بيرجّع avatar_url، و بعض النداءات بتبعت avatar — نقبل الاتنين
  const avatarUrl = user.avatar || user.avatar_url || '';
  if (avatarUrl) {
    const base = avatarUrl.includes('?') ? avatarUrl : version ? `${avatarUrl}?v=${version}` : avatarUrl;
    // البديل (الحرف الأول) يظهر فورًا، و الصورة تستبدله أول ما تتحمّل — مش حلقة فاضية في النص
    target.textContent = initial(user.name);
    const img = el('img', { alt: '', src: base });
    img.addEventListener('load', () => {
      target.textContent = '';
      target.append(img);
    }, { once: true });
    img.addEventListener('error', () => {
      img.remove();
      if (!target.textContent) target.textContent = initial(user.name);
    }, { once: true });
  } else {
    target.textContent = initial(user.name);
  }
}

function avatarNode(user, size = '') {
  const node = el('span', { class: `avatar ${size}`.trim() });
  fillAvatar(node, user);
  return node;
}

/* ---------------- الحالة ---------------- */

const state = {
  me: null,
  view: 'timeline',
  posts: [],
  nextBefore: null,
  rooms: [],
  room: null,
  chatMode: 'public',
  publicLog: [],
  privateLog: [],
  replyTo: null,       // منشور بنرد عليه
  quoteOf: null,       // منشور بنقتبسه
  threadParent: null,  // بنكمل تسلسل
  threadExtra: [],     // نصوص إضافية في التسلسل
  adminTab: 'users',
};

const isAdmin = () => state.me?.role === 'admin';

/* رابط الدعوة: بنحفظ الكود من الرابط في الجهاز لحد ما التسجيل يتم */
const INVITE_KEY = 'lametna_invite_ref';

function readInviteRef() {
  try {
    return localStorage.getItem(INVITE_KEY) || '';
  } catch {
    return '';
  }
}

function captureInviteRef() {
  try {
    const ref = new URL(location.href).searchParams.get('ref');
    if (ref && /^[a-z0-9]{6,16}$/i.test(ref)) localStorage.setItem(INVITE_KEY, ref.toLowerCase());
  } catch {
    /* الرابط مش مفهوم: نتجاهل */
  }
}

captureInviteRef();



/* ---------------- الدخول ---------------- */

function showLogin(message) {
  $('#boot').hidden = true;
  $('#app').hidden = true;
  $('#screen-login').hidden = false;
  if (message) {
    const box = $('#login-error');
    box.textContent = message;
    box.hidden = false;
  }
}

function showApp() {
  $('#boot').hidden = true;
  $('#screen-login').hidden = true;
  $('#app').hidden = false;
  $('#tab-admin').hidden = !isAdmin();
  switchView('timeline');
  loadNotifBadge();
  refreshPushState();
}

$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('#login-submit');
  const errorBox = $('#login-error');
  errorBox.hidden = true;
  button.disabled = true;
  button.textContent = 'جارٍ المحاولة…';
  try {
    const data = await api('/api/session', {
      method: 'POST',
      body: {
        username: $('#login-username').value,
        name: $('#login-name').value || undefined,
        code: $('#login-code').value,
        invite: readInviteRef() || undefined,
      },
    });
    if (data.new_account) {
      try {
        localStorage.removeItem(INVITE_KEY);
      } catch {
        /* التخزين ممنوع: مفيش مشكلة */
      }
    }
    state.me = data.user;
    applySeriesVisibility();
    showApp();
    loadSeries();
    applySharedPayload();
    loadStories();
    refreshUnread();
    setInterval(refreshUnread, 45000);
    toast(data.new_account ? 'أهلًا بك في لمتنا' : 'أهلًا بك مرة أخرى');
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = 'دخول';
  }
});

/* ---------------- التنقل ---------------- */

// كل صفحة ليها عنوان في الـhash، عشان الريفريش يفضل في نفس المكان
const VIEW_HASH = { timeline: '', news: 'news', rooms: 'rooms', messages: 'messages', profile: 'me', admin: 'admin', notifications: 'notifications', search: 'search', user: 'user' };

// أثناء الإقلاع بنقرأ العنوان الموجود بدل ما نكتبه، عشان ما نمسحش صفحة المستخدم
let suppressHash = false;

function setViewHash(view) {
  if (suppressHash) return;
  const next = VIEW_HASH[view] ?? view;
  const current = location.hash.replace(/^#/, '');
  if (current === next) return;
  const target = next ? `#${next}` : `${location.pathname}${location.search}`;
  try {
    history.replaceState(null, '', target);
  } catch {
    /* مش حرج */
  }
}

function setRoomHash(code) {
  try {
    history.replaceState(null, '', `#room/${code}`);
  } catch {
    /* مش حرج */
  }
}

function switchView(view) {
  state.view = view;
  setViewHash(view);
  for (const tab of $$('.tab')) tab.classList.toggle('active', tab.dataset.view === view);
  for (const section of $$('.view')) section.hidden = section.id !== `view-${view}`;
  document.body.classList.toggle('view-timeline', view === 'timeline');
  if (view === 'timeline') { loadWall(true); loadStories(); loadLiveRooms(); loadScheduled(); }
  if (view === 'rooms') loadRooms();
  if (view === 'news') loadNews();
  if (view === 'messages') loadDm();
  if (view === 'profile') loadProfile();
  if (view === 'admin') loadAdmin();
  if (view === 'notifications') loadNotifications();
  if (view === 'search') setTimeout(() => $('#search-input')?.focus(), 60);
  if (view !== 'messages') stopDmPolling();
  syncFab();
  // لو الغرفة مفتوحة كاملة و المستخدم اتنقل، الغرفة تتحول لشريط صغير و الصوت يفضل شغال.
  if (state.room && $('#room') && !$('#room').hidden) collapseRoomToMini();
}
$('#tabs').addEventListener('click', (event) => {
  const tab = event.target.closest('.tab');
  if (tab) switchView(tab.dataset.view);
});
// اسم «لمتنا» فوق يرجّع للخط الزمني
$('#home-link')?.addEventListener('click', () => switchView('timeline'));

/* ---------------- الكتابة ---------------- */

function composerBoxes() {
  return $$('#composer-fields textarea');
}

/* صورة مع المنشور: نفس مسار القصة (تصغير في المتصفح ثم base64) */
function shrinkPostImage(file) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) return reject(new Error('اختر صورة.'));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('لم أتمكن من قراءة الصورة.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('الصورة غير صالحة.'));
      img.onload = () => {
        // 1280 بكسل و جودة 0.82 بتخلي الصور العادية 150-400 كيلو.
        // لو صورة مليانة تفاصيل طلعت أكبر من سقف السيرفر، بنعيدها أصغر.
        const encode = (maxSide, quality) => {
          const scale = Math.min(1, maxSide / img.width, maxSide / img.height);
          const canvas = document.createElement('canvas');
          canvas.width = Math.round(img.width * scale);
          canvas.height = Math.round(img.height * scale);
          canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
          return canvas.toDataURL('image/jpeg', quality);
        };
        let out = encode(1280, 0.82);
        if (out.length > 1600000) out = encode(1024, 0.7);
        if (out.length > 1600000) out = encode(800, 0.6);
        resolve(out);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

/* فيديو مع المنشور: تصغير في المتصفح (720p) ثم رفع مباشر لـR2 عبر السيرفر */
const VIDEO_MAX_MS = 60 * 1000;
const VIDEO_TARGET_BPS = 900000;   // ~6-8 ميجا للدقيقة مع الصوت

function setVideoProgress(percent, label) {
  const box = $('#composer-video-progress');
  if (!box) return;
  if (percent == null) {
    box.hidden = true;
    $('#composer-video-fill').style.width = '0%';
    return;
  }
  box.hidden = false;
  $('#composer-video-fill').style.width = `${Math.max(0, Math.min(100, Math.round(percent)))}%`;
  if (label) $('#composer-video-label').textContent = label;
}

function pickRecorderMime() {
  const options = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'];
  for (const type of options) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported(type)) return type;
  }
  return '';
}

function videoMeta(file) {
  return new Promise((resolve, reject) => {
    const el = document.createElement('video');
    el.preload = 'metadata';
    el.onloadedmetadata = () => resolve({ el, duration: el.duration * 1000, width: el.videoWidth, height: el.videoHeight });
    el.onerror = () => reject(new Error('الفيديو غير مقروء. اختر فيديو آخر.'));
    el.src = URL.createObjectURL(file);
  });
}

/** يعيد ترميز الفيديو إلى 720p بسرعة بت قليلة، و بيحافظ على الصوت. */
async function shrinkVideo(file, onProgress) {
  const { el, duration, width, height } = await videoMeta(file);
  if (!duration || duration > VIDEO_MAX_MS + 500) {
    throw new Error('أقصى مدة للفيديو 60 ثانية. اقتطعه ثم أعد المحاولة.');
  }
  const mime = pickRecorderMime();
  if (!mime) throw new Error('هذا المتصفح لا يستطيع تجهيز الفيديو.');

  const scale = Math.min(1, 720 / (height || 720));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round((width || 1280) * scale / 2) * 2;
  canvas.height = Math.round((height || 720) * scale / 2) * 2;
  const ctx = canvas.getContext('2d');

  let sourceStream = null;
  try {
    sourceStream = el.captureStream ? el.captureStream() : null;
  } catch {
    sourceStream = null;
  }
  const audioTracks = sourceStream ? sourceStream.getAudioTracks() : [];
  const canvasStream = canvas.captureStream(30);
  const tracks = [canvasStream.getVideoTracks()[0], ...audioTracks];
  const outStream = new MediaStream(tracks.filter(Boolean));

  const recorder = new MediaRecorder(outStream, {
    mimeType: mime,
    videoBitsPerSecond: VIDEO_TARGET_BPS,
    audioBitsPerSecond: 64000,
  });
  const chunks = [];
  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size) chunks.push(event.data);
  };

  const done = new Promise((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
  });

  el.muted = false;
  el.currentTime = 0;
  recorder.start(250);
  try {
    await el.play();
  } catch {
    el.muted = true;
    try {
      await el.play();
    } catch {
      /* هنسيب شبكة الأمان تحت تخلص */
    }
  }
  let raf = null;
  const draw = () => {
    if (!el.ended && !el.paused) {
      ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
      if (onProgress && duration) onProgress((el.currentTime * 1000 / duration) * 100);
      raf = requestAnimationFrame(draw);
    }
  };
  draw();

  await new Promise((resolve) => {
    el.onended = resolve;
    // شبكة أمان: لو الحدث ما وصلش
    setTimeout(resolve, Math.max(2000, duration + 5000));
  });
  if (raf) cancelAnimationFrame(raf);
  recorder.stop();
  outStream.getTracks().forEach((track) => track.stop());
  const blob = await done;
  if (!blob.size) throw new Error('لم أتمكن من تجهيز الفيديو. اختر فيديو آخر.');
  return { blob, durationMs: Math.round(duration) };
}

function setComposerVideo(video) {
  state.pendingVideo = video || null;
  const box = $('#composer-video-preview');
  const el = $('#composer-video-el');
  if (video) {
    el.src = URL.createObjectURL(video.blob);
    box.hidden = false;
  } else {
    el.removeAttribute('src');
    box.hidden = true;
  }
}

$('#composer-audio').addEventListener('click', () => {
  openAudioSheet('post', (clip) => {
    state.pendingAudio = clip;
    $('#composer-audio-preview').hidden = false;
    $('#composer-audio-dur').textContent = fmtClock(clip.durationMs);
    const player = $('#composer-audio-el');
    if (player) {
      player.src = URL.createObjectURL(clip.blob);
    }
    toast(`التسجيل جاهز (${fmtClock(clip.durationMs)})`);
  });
});
$('#composer-audio-clear')?.addEventListener('click', () => {
  state.pendingAudio = null;
  const preview = $('#composer-audio-preview');
  if (preview) preview.hidden = true;
  const player = $('#composer-audio-el');
  if (player) {
    player.pause?.();
    player.removeAttribute('src');
  }
  clearAudioDraft();
});
$('#composer-video').addEventListener('click', () => $('#composer-video-file').click());
$('#composer-video-clear').addEventListener('click', () => {
  setComposerVideo(null);
  setVideoProgress(null);
});
$('#composer-video-file').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    setVideoProgress(0, 'جارٍ تجهيز الفيديو…');
    const video = await shrinkVideo(file, (percent) =>
      setVideoProgress(percent, `جارٍ تجهيز الفيديو… ${Math.round(percent)}٪`)
    );
    setComposerVideo(video);
    setVideoProgress(null);
    const mb = (video.blob.size / (1024 * 1024)).toFixed(1);
    toast(`الفيديو جاهز (${mb} ميجابايت)`);
  } catch (error) {
    setVideoProgress(null);
    setComposerVideo(null);
    toast(error.message, true);
  } finally {
    event.target.value = '';
  }
});

/** رفع الفيديو بـXHR لعرض نسبة الرفع. */
function uploadVideo(postId, video, onProgress, path = `/api/posts/${postId}/video`) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `${path}?duration_ms=${video.durationMs}`);
    xhr.setRequestHeader('content-type', video.blob.type || 'video/webm');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) onProgress((event.loaded / event.total) * 100);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          resolve({});
        }
      } else {
        let message = 'فشل الرفع.';
        try {
          message = JSON.parse(xhr.responseText).message || message;
        } catch {}
        reject(new Error(message));
      }
    };
    xhr.onerror = () => reject(new Error('فشل الرفع. أعد المحاولة.'));
    xhr.send(video.blob);
  });
}

function setComposerPhoto(dataUrl) {
  state.pendingImage = dataUrl || null;
  const box = $('#composer-photo-preview');
  const img = $('#composer-photo-img');
  if (dataUrl) {
    img.src = dataUrl;
    box.hidden = false;
  } else {
    img.removeAttribute('src');
    box.hidden = true;
  }
}

$('#composer-photo').addEventListener('click', () => $('#composer-photo-file').click());
$('#composer-photo-clear').addEventListener('click', () => setComposerPhoto(null));
$('#composer-photo-file').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    setComposerPhoto(await shrinkPostImage(file));
  } catch (error) {
    toast(error.message, true);
  } finally {
    event.target.value = '';
  }
});

const POST_LIMIT = 20000;      // حد المنشور جوه سلسلة (نفس POST_MAX على السيرفر)
const PLAIN_LIMIT = 1000;      // حد المنشور العادي بدون سلسلة
const PLAIN_TOO_LONG = 'النص أطول من حد المنشور العادي. اختر سلسلة لنشر نص طويل.';

// الحد بيتغيّر حسب اختيار السلسلة في الكومبوزر
function currentPostLimit() {
  const select = $('#composer-series-select');
  const value = select ? select.value : '';
  return value ? POST_LIMIT : PLAIN_LIMIT;
}

function applyPostLimit() {
  const limit = currentPostLimit();
  for (const box of composerBoxes()) box.maxLength = limit;
  updateCounter();
}
const REPLY_LIMIT = 500;

// العداد يظهر في آخر 10% من الحد بس، و يتلوّن لما يقرّب، و الأحمر لما يتعدى الحد.
function paintCounter(node, used, limit) {
  if (!node) return;
  const remaining = limit - used;
  if (remaining > Math.floor(limit * 0.1)) {
    node.hidden = true;
    node.classList.remove('warn', 'over');
    return;
  }
  node.hidden = false;
  node.textContent = `${used} / ${limit}`;
  node.classList.toggle('warn', remaining <= Math.floor(limit * 0.05));
  node.classList.toggle('over', remaining < 0);
}

function updateCounter() {
  const boxes = composerBoxes();
  const used = boxes.reduce((sum, box) => sum + box.value.length, 0);
  const perPost = currentPostLimit();
  const limit = boxes.length * perPost;
  paintCounter($('#composer-count'), used, limit);
  const submit = $('#post-submit');
  if (submit) {
    const over = used > limit;
    submit.disabled = over;
    submit.title = over
      ? (perPost === PLAIN_LIMIT ? PLAIN_TOO_LONG : `النص أطول من الحد المسموح (${limit} حرفًا).`)
      : '';
  }
}

$('#composer-fields').addEventListener('input', updateCounter);

$('#thread-add').addEventListener('click', () => {
  const box = el('textarea', {
    class: 'composer-input',
    maxlength: String(currentPostLimit()),
    rows: '2',
    placeholder: 'أكمل التسلسل…',
    dir: 'auto',
  });
  box.addEventListener('input', updateCounter);
  $('#composer-fields').append(box);
  box.focus();
  updateCounter();
});

function resetComposer() {
  state.pendingAudio = null;
  const audioPreview = $('#composer-audio-preview');
  if (audioPreview) audioPreview.hidden = true;
  const fields = $('#composer-fields');
  fields.replaceChildren(
    el('textarea', {
      class: 'composer-input',
      maxlength: String(currentPostLimit()),
      rows: '2',
      placeholder: 'ما الذي يحدث؟',
      dir: 'auto',
    })
  );
  fields.firstChild.addEventListener('input', updateCounter);
  clearCover();
  state.quoteOf = null;
  state.threadParent = null;
  state.threadExtra = [];
  setComposerPhoto(null);
  setComposerVideo(null);
  setVideoProgress(null);
  updateCounter();
  renderQuotePreview();
}

function renderQuotePreview() {
  let preview = $('#quote-preview');
  if (!state.quoteOf) {
    preview?.remove();
    return;
  }
  if (!preview) {
    preview = el('div', { id: 'quote-preview', class: 'quote-preview' });
    $('#composer-fields').before(preview);
  }
  const post = state.quoteOf;
  preview.replaceChildren(
    el('div', { class: 'quote-preview-head', text: `اقتباس من ${post.author.name}` }),
    el('div', { class: 'quote-preview-text', text: post.text }),
    el('button', {
      class: 'btn ghost small',
      type: 'button',
      text: 'إلغاء الاقتباس',
      onclick: () => {
        state.quoteOf = null;
        renderQuotePreview();
      },
    })
  );
}

/* ---------------- السلاسل: اختيار سلسلة موجودة أو إنشاء سلسلة جديدة ---------------- */
let userSeries = [];
let pendingCover = null;   // غلاف السلسلة الجديدة (data URL) قبل النشر

function arChapters(n) {
  if (n === 1) return 'فصل واحد';
  if (n === 2) return 'فصلين';
  if (n >= 3 && n <= 10) return `${n} فصول`;
  return `${n} فصلًا`;
}

const COVER_MAX_BYTES = 5 * 1024 * 1024;
const COVER_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

const CARD_W = 1200;
const CARD_H = 630;

// نفس تقسيم السطور بتاع السيرفر (src/card.js) عشان المعاينة تطابق الكارت
function wrapCardText(text, maxChars, maxLines) {
  const words = String(text || '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length > maxChars && line) {
      lines.push(line);
      line = word;
      if (lines.length === maxLines) break;
    } else {
      line = next;
    }
  }
  if (lines.length < maxLines && line) lines.push(line);
  return lines.slice(0, maxLines);
}

// نفس قاعدة السيرفر: اسم الموقع مرة واحدة
function cardAuthorLine(name) {
  const value = String(name || '').trim();
  if (!value || value === 'لمتنا') return 'لمتنا';
  return `${value} · لمتنا`;
}

function cardText(text) {
  return String(text || '').replace(/\s+([:،.؛!؟])/g, '$1');
}

/** معاينة الكارت: نفس هندسة الرندرر على السيرفر (1200×630) مصغّرة بالـ transform. */
function renderCardPreview() {
  const canvas = $('#card-canvas');
  const box = $('#card-preview-box');
  const note = $('#card-preview-note');
  if (!canvas || !box) return;
  const seriesTitle = ($('#composer-series-title')?.value || '').trim() || 'اسم السلسلة';
  const chapterTitle = ($('#composer-chapter-title')?.value || '').trim() || 'عنوان الفصل';
  const author = (state.me?.name || state.me?.display_name || 'اسمك').trim();
  canvas.replaceChildren();

  if (pendingCover) {
    canvas.style.background = '#0b0b0c';
    const cover = el('img', { class: 'card-cover', src: pendingCover, alt: '' });
    canvas.append(cover);
    canvas.append(el('div', { class: 'card-series', text: seriesTitle }));
    const lines = wrapCardText(cardText(chapterTitle), 14, 3);
    const size = lines.length >= 3 ? 64 : lines.length === 2 ? 80 : 100;
    const lineHeight = Math.round(size * 1.32);
    const startY = 330 - ((lines.length - 1) * lineHeight) / 2 + size * 0.34;
    lines.forEach((line, i) => {
      canvas.append(el('div', {
        class: 'card-title',
        text: line,
        style: `font-size:${size}px;top:${Math.round(startY + i * lineHeight - size * 0.72)}px`,
      }));
    });
    canvas.append(el('div', { class: 'card-author', text: cardAuthorLine(author) }));
  } else {
    // بدون غلاف: نفس شبكة الكارت، بخلفية كريمي و ألوان غامقة
    canvas.style.background = '#fef7ec';
    canvas.append(el('div', { class: 'card-topbar' }));
    if (seriesTitle && seriesTitle !== 'اسم السلسلة') {
      canvas.append(el('div', { class: 'card-series cream-dark', text: seriesTitle }));
    }
    const lines = wrapCardText(cardText(chapterTitle), 14, 3);
    const size = lines.length >= 3 ? 64 : lines.length === 2 ? 80 : 100;
    const lineHeight = Math.round(size * 1.32);
    const startY = 330 - ((lines.length - 1) * lineHeight) / 2 + size * 0.34;
    lines.forEach((line, i) => {
      canvas.append(el('div', {
        class: 'card-title dark',
        text: line,
        style: `font-size:${size}px;top:${Math.round(startY + i * lineHeight - size * 0.72)}px`,
      }));
    });
    canvas.append(el('div', { class: 'card-author cream', text: cardAuthorLine(author) }));
  }
  scaleCardPreview();
}

function scaleCardPreview() {
  const canvas = $('#card-canvas');
  const box = $('#card-preview-box');
  if (!canvas || !box || box.hidden) return;
  const width = box.clientWidth || 1;
  const scale = width / CARD_W;
  canvas.style.transform = `scale(${scale})`;
  box.style.height = `${Math.round(CARD_H * scale)}px`;
}

function updateCoverPreview() {
  const box = $('#card-preview-box');
  const note = $('#card-preview-note');
  if (!box) return;
  const select = $('#composer-series-select');
  const show = select && select.value === 'new';
  box.hidden = !show;
  if (note) note.hidden = !show;
  const clearBtn = $('#composer-cover-clear');
  if (clearBtn) clearBtn.hidden = !(show && pendingCover);
  if (!show) return;
  renderCardPreview();
}

window.addEventListener('resize', () => window.requestAnimationFrame(scaleCardPreview));

function clearCover() {
  pendingCover = null;
  const file = $('#composer-cover-file');
  if (file) file.value = '';
  updateCoverPreview();
}

$('#composer-cover-btn')?.addEventListener('click', () => $('#composer-cover-file')?.click());
$('#composer-cover-clear')?.addEventListener('click', () => { clearCover(); toast('تم إزالة الغلاف'); });
$('#composer-series-title')?.addEventListener('input', updateCoverPreview);
$('#composer-chapter-title')?.addEventListener('input', updateCoverPreview);
$('#composer-cover-file')?.addEventListener('change', async (event) => {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  if (!COVER_TYPES.includes(file.type)) {
    toast('الغلاف لازم يكون صورة JPG أو PNG أو WebP.', true);
    event.target.value = '';
    return;
  }
  if (file.size > COVER_MAX_BYTES) {
    toast('حجم الغلاف أكبر من 5 ميجابايت.', true);
    event.target.value = '';
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    pendingCover = String(reader.result || '');
    updateCoverPreview();
  };
  reader.onerror = () => toast('تعذّر قراءة الصورة.', true);
  reader.readAsDataURL(file);
});

async function loadSeries() {
  try {
    const data = await api('/api/me/series');
    userSeries = data.series || [];
  } catch {
    userSeries = [];
  }
  const select = $('#composer-series-select');
  if (select) {
    const current = select.value;
    select.replaceChildren(
      el('option', { value: '', text: 'بدون سلسلة' }),
      el('option', { value: 'new', text: 'سلسلة جديدة' }),
      ...userSeries.map((item) => el('option', {
        value: item.id,
        text: item.title ? `${item.title} (${arChapters(item.chapters)})` : `سلسلة من ${arChapters(item.chapters)}`,
      }))
    );
    select.value = [...select.options].some((o) => o.value === current) ? current : '';
  }
  syncSeriesFields();
}

// صف السلسلة يظهر لأصحاب شارة الكاتب بس (و السيرفر بيفرضها كمان)
function applySeriesVisibility() {
  const block = $('#composer-series');
  if (block) block.hidden = !state.me?.can_series;
  const editSelect = $('#edit-thread');
  const editLabel = document.querySelector('label[for="edit-thread"]');
  const editHint = $('#edit-thread-hint');
  if (editSelect) editSelect.hidden = !state.me?.can_series;
  if (editLabel) editLabel.hidden = !state.me?.can_series;
  if (editHint) editHint.hidden = !state.me?.can_series;
}

function syncSeriesFields() {
  const select = $('#composer-series-select');
  const titleInput = $('#composer-series-title');
  const chapterInput = $('#composer-chapter-title');
  if (!select || !titleInput || !chapterInput) return;
  const value = select.value;
  titleInput.hidden = value !== 'new';
  chapterInput.hidden = value === '';
  if (value === '') chapterInput.value = '';
  if (value !== 'new') titleInput.value = '';
  const cover = $('#composer-cover');
  if (cover) cover.hidden = value !== 'new';
  if (value !== 'new') clearCover();
  updateCoverPreview();
}

$('#composer-series-select')?.addEventListener('change', () => { syncSeriesFields(); applyPostLimit(); });
$('#composer-series-select')?.addEventListener('focus', () => { if (!userSeries.length) loadSeries(); });

$('#post-submit').addEventListener('click', async () => {
  const button = $('#post-submit');
  const texts = composerBoxes()
    .map((box) => box.value.trim())
    .filter(Boolean);
  const hasMedia = !!(state.pendingVideo || state.pendingImage || state.pendingAudio);
  const seriesValue = $('#composer-series-select') ? $('#composer-series-select').value : '';
  const tooLongPlain = !seriesValue && texts.some((text) => text.length > PLAIN_LIMIT);
  if (tooLongPlain) {
    toast(PLAIN_TOO_LONG, true);
    return;
  }
  if (!texts.length && !hasMedia) {
    toast('اكتب نصًا أو أضف صورة أو فيديو أو تسجيلًا صوتيًا قبل النشر.', true);
    return;
  }
  button.disabled = true;
  // منشور بصورة أو فيديو بس: بننشر بلا نص
  const lines = texts.length ? texts : [''];
  let created = null;
  try {
    let parentId = state.threadParent?.id || null;
    let last = null;
    for (const text of lines) {
      const body = { text };
      const seriesSelect = $('#composer-series-select');
      const seriesValue = seriesSelect ? seriesSelect.value : '';
      const chapterTitle = ($('#composer-chapter-title')?.value || '').trim();
      if (seriesValue === 'new') {
        const seriesName = ($('#composer-series-title')?.value || '').trim();
        if (seriesName) body.series_title = seriesName;
        if (chapterTitle) body.chapter_title = chapterTitle;
      } else if (seriesValue) {
        // إضافة فصل لسلسلة موجودة: الأب هو أول فصل فيها
        parentId = seriesValue;
        if (chapterTitle) body.chapter_title = chapterTitle;
      }
      if (parentId) body.parent_id = parentId;
      if (state.quoteOf && !parentId) body.quoted_id = state.quoteOf.id;
      // المنشور ممكن يكون بلا نص لو معاه صورة أو فيديو أو صوت
      if (state.pendingImage || state.pendingVideo || state.pendingAudio) body.media = true;
      const data = await api('/api/posts', { method: 'POST', body });
      last = data.post;
      created = created || data.post;
      parentId = parentId || data.post.id;   // باقي السلسلة تتربط بالأول
    }
    if (pendingCover && created) {
      try {
        await api(`/api/posts/${created.id}/series-cover`, { method: 'PUT', body: { data: pendingCover } });
      } catch (error) {
        throw new Error(`لم يُحفظ غلاف السلسلة: ${error.message}`);
      }
    }
    if (state.pendingImage && last) {
      try {
        await api(`/api/posts/${last.id}/image`, { method: 'PUT', body: { data: state.pendingImage } });
      } catch (error) {
        throw new Error(`لم تُحفظ الصورة: ${error.message}`);
      }
    }
    if (state.pendingAudio && last) {
      setVideoProgress(0, 'جارٍ رفع التسجيل…');
      try {
        const uploaded = await uploadAudio('post', last.id, state.pendingAudio, (percent) =>
          setVideoProgress(percent, `جارٍ رفع التسجيل… ${Math.round(percent)}٪`)
        );
        last.audio = uploaded.audio;
        last.audio_ms = uploaded.duration_ms;
        last.audio_peaks = uploaded.peaks;
      } catch (error) {
        throw new Error(`لم يُرفع التسجيل: ${error.message}`);
      } finally {
        setVideoProgress(null);
      }
      await clearAudioDraft();
    }
    if (state.pendingVideo && last) {
      setVideoProgress(0, 'جارٍ رفع الفيديو…');
      try {
        await uploadVideo(last.id, state.pendingVideo, (percent) =>
          setVideoProgress(percent, `جارٍ رفع الفيديو… ${Math.round(percent)}٪`)
        );
      } catch (error) {
        throw new Error(`لم يُرفع الفيديو: ${error.message}`);
      } finally {
        setVideoProgress(null);
      }
    }
    const hadImage = Boolean(state.pendingImage);
    resetComposer();
    // المنشور يظهر في الخط الزمني فورًا، من غير ما نستنى الجلب
    const fresh = last || created;
    if (fresh && fresh.id) {
      const card = { ...fresh };
      if (hadImage && !card.image) card.image = `/api/post-image/${card.id}`;
      state.posts = [card, ...state.posts.filter((p) => p.id !== card.id)];
      renderWall();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
    await loadWall(true);
    toast(lines.length > 1 ? 'تم نشر السلسلة' : 'تم النشر');
    // طلب الإشعارات مرة واحدة، بعد أول منشور و بهدوء
    setTimeout(() => maybeAskPush(), 1500);
  } catch (error) {
    // لو المنشور اتعمل و الوسيط فشل، بنشيل المنشور الفاضي و نقول السبب
    if (created && lines.length === 1) {
      try {
        await api(`/api/posts/${created.id}`, { method: 'DELETE' });
      } catch {
        /* نسيب المنشور لو الحذف فشل */
      }
      await loadWall(true);
    }
    toast(error.message, true);
  } finally {
    button.disabled = false;
  }
});

/* ---------------- المنشورات المجدولة ---------------- */

const CAIRO_TZ = 'Africa/Cairo';
const SCHEDULE_FORMAT = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  timeZone: CAIRO_TZ,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
/** أرقام لاتينية دائمًا، حتى لو كتبها المستخدم عربية */
function latinDigits(value) {
  return String(value || '').replace(/[٠-٩۰-۹]/g, (digit) => {
    const arabic = AR_DIGITS.indexOf(digit);
    return String(arabic >= 0 ? arabic : FA_DIGITS.indexOf(digit));
  });
}

function cairoParts(date) {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: CAIRO_TZ,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const out = {};
  for (const part of dtf.formatToParts(date)) out[part.type] = part.value;
  return out;
}

/** فرق القاهرة عن UTC بالدقائق في لحظة معينة (يتغير مع التوقيت الصيفي). */
function cairoOffsetMinutes(date) {
  const p = cairoParts(date);
  const asUtc = Date.UTC(
    Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    Number(p.hour) % 24,
    Number(p.minute),
    Number(p.second)
  );
  return Math.round((asUtc - date.getTime()) / 60000);
}

/** «23/12/2026» أو «2026-12-23» → يوم و شهر و سنة */
function parseDateField(value) {
  const parts = latinDigits(value).trim().split(/[\/\-.\s]+/).filter(Boolean).map(Number);
  if (parts.length !== 3 || parts.some((part) => !Number.isFinite(part))) return null;
  let [first, second, third] = parts;
  if (first > 1900) return { year: first, month: second, day: third };
  if (third < 1000) third += 2000;
  return { day: first, month: second, year: third };
}

/** «18:36» → ساعة و دقيقة بنظام 24 ساعة */
function parseTimeField(value) {
  const match = /^(\d{1,2})[:.](\d{1,2})$/.exec(latinDigits(value).trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return null;
  return { hour, minute };
}

/** تاريخ و ساعة بتوقيت القاهرة → مللي ثانية UTC */
function cairoToUtc(dateValue, timeValue) {
  const date = parseDateField(dateValue);
  const time = parseTimeField(timeValue);
  if (!date || !time) return NaN;
  if (date.month < 1 || date.month > 12 || date.day < 1 || date.day > 31) return NaN;
  const naive = Date.UTC(date.year, date.month - 1, date.day, time.hour, time.minute, 0);
  // نتحقق أن التاريخ موجود فعلًا (مش 31 فبراير)
  const check = new Date(naive);
  if (check.getUTCMonth() !== date.month - 1 || check.getUTCDate() !== date.day) return NaN;
  let guess = naive - cairoOffsetMinutes(new Date(naive)) * 60000;
  guess = naive - cairoOffsetMinutes(new Date(guess)) * 60000;
  return guess;
}

function cairoDateValue(ms) {
  const p = cairoParts(new Date(ms));
  return `${p.day}/${p.month}/${p.year}`;
}

function cairoTimeValue(ms) {
  const p = cairoParts(new Date(ms));
  return `${String(Number(p.hour) % 24).padStart(2, '0')}:${p.minute}`;
}

const scheduleText = (ms) => SCHEDULE_FORMAT.format(new Date(ms));

function setScheduleError(message) {
  const box = $('#schedule-error');
  if (!box) return;
  box.textContent = message || '';
  box.hidden = !message;
}

function openSchedulePanel() {
  const panel = $('#schedule-panel');
  if (!panel) return;
  const start = Date.now() + 60 * 60 * 1000;
  const dateInput = $('#schedule-date');
  const timeInput = $('#schedule-time');
  if (dateInput && !dateInput.value) dateInput.value = cairoDateValue(start);
  if (timeInput && !timeInput.value) timeInput.value = cairoTimeValue(start);
  setScheduleError('');
  panel.hidden = false;
  $('#post-schedule')?.setAttribute('aria-expanded', 'true');
}

function closeSchedulePanel() {
  const panel = $('#schedule-panel');
  if (panel) panel.hidden = true;
  $('#post-schedule')?.setAttribute('aria-expanded', 'false');
}

$('#post-schedule')?.addEventListener('click', () => {
  const panel = $('#schedule-panel');
  if (panel && !panel.hidden) closeSchedulePanel();
  else openSchedulePanel();
});
$('#schedule-close')?.addEventListener('click', closeSchedulePanel);

$('#schedule-confirm')?.addEventListener('click', async () => {
  const button = $('#schedule-confirm');
  const texts = composerBoxes()
    .map((box) => box.value.trim())
    .filter(Boolean);
  const hasMedia = !!(state.pendingVideo || state.pendingImage || state.pendingAudio);
  if (texts.length > 1) {
    setScheduleError('الجدولة لمنشور واحد. أزل المنشورات الإضافية قبل الجدولة.');
    return;
  }
  if (!texts.length && !hasMedia) {
    setScheduleError('اكتب نصًا أو أضف صورة أو فيديو أو تسجيلًا صوتيًا قبل الجدولة.');
    return;
  }
  if (pendingCover) {
    setScheduleError('غلاف السلسلة لا يُجدول. ارفع الغلاف مع فصل يُنشر مباشرة، أو أزل الغلاف.');
    return;
  }
  const publishAt = cairoToUtc($('#schedule-date')?.value, $('#schedule-time')?.value);
  if (!Number.isFinite(publishAt)) {
    setScheduleError('التاريخ أو الساعة غير مقروءين. اكتب التاريخ يوم/شهر/سنة، و الساعة بنظام 24 ساعة.');
    return;
  }
  if (publishAt <= Date.now()) {
    setScheduleError('هذا الوقت فات. اختر وقتًا بعد الآن.');
    return;
  }

  const body = { text: texts[0] || '', publish_at: publishAt };
  if (hasMedia) body.media = true;
  const seriesSelect = $('#composer-series-select');
  const seriesValue = seriesSelect ? seriesSelect.value : '';
  const chapterTitle = ($('#composer-chapter-title')?.value || '').trim();
  let parentId = state.threadParent?.id || null;
  if (seriesValue === 'new') {
    const seriesName = ($('#composer-series-title')?.value || '').trim();
    if (seriesName) body.series_title = seriesName;
    if (chapterTitle) body.chapter_title = chapterTitle;
  } else if (seriesValue) {
    parentId = seriesValue;
    if (chapterTitle) body.chapter_title = chapterTitle;
  }
  if (parentId) body.parent_id = parentId;
  if (state.quoteOf && !parentId) body.quoted_id = state.quoteOf.id;

  button.disabled = true;
  setScheduleError('');
  try {
    const created = await api('/api/posts', { method: 'POST', body });
    const scheduledId = created?.item?.id;
    if (!scheduledId) throw new Error('لم تُحفظ الجدولة. أعد المحاولة.');
    if (state.pendingImage) {
      await api(`/api/scheduled/${scheduledId}/image`, { method: 'PUT', body: { data: state.pendingImage } });
    }
    if (state.pendingAudio) {
      setVideoProgress(0, 'جارٍ رفع التسجيل…');
      try {
        await uploadAudio('scheduled', scheduledId, state.pendingAudio, (percent) =>
          setVideoProgress(percent, `جارٍ رفع التسجيل… ${Math.round(percent)}٪`)
        );
      } finally {
        setVideoProgress(null);
      }
      await clearAudioDraft();
    }
    if (state.pendingVideo) {
      setVideoProgress(0, 'جارٍ رفع الفيديو…');
      try {
        await uploadVideo(
          scheduledId,
          state.pendingVideo,
          (percent) => setVideoProgress(percent, `جارٍ رفع الفيديو… ${Math.round(percent)}٪`),
          `/api/scheduled/${scheduledId}/video`
        );
      } finally {
        setVideoProgress(null);
      }
    }
    resetComposer();
    closeSchedulePanel();
    await loadScheduled();
    toast(`تمت الجدولة: ${scheduleText(publishAt)}`);
  } catch (error) {
    setScheduleError(error.message);
  } finally {
    button.disabled = false;
  }
});

async function loadScheduled() {
  const box = $('#scheduled-list');
  const items = $('#scheduled-items');
  if (!box || !items) return;
  if (!state.me) {
    box.hidden = true;
    return;
  }
  let data = { items: [] };
  try {
    data = await api('/api/scheduled');
  } catch {
    box.hidden = true;
    return;
  }
  const list = data.items || [];
  box.hidden = list.length === 0;
  items.replaceChildren(...list.map((item) => scheduledRow(item)));
}

function scheduledRow(item) {
  const row = el('div', { class: 'scheduled-item' });
  const main = el('div', { class: 'scheduled-main' });
  const head = el('div', { class: 'scheduled-head' });
  const seriesLabel = [item.series_title, item.chapter_title].filter(Boolean).join(' — ');
  if (seriesLabel) head.append(el('span', { class: 'scheduled-tag', text: seriesLabel }));
  const media = [];
  if (item.has_image) media.push('صورة');
  if (item.has_video) media.push('فيديو');
  if (item.has_audio) media.push('تسجيل صوتي');
  if (media.length) head.append(el('span', { class: 'scheduled-tag', text: `مع ${media.join(' و ')}` }));
  if (head.childNodes.length) main.append(head);
  main.append(el('p', { class: 'scheduled-text', dir: 'auto', text: item.text || '' }));
  const failed = item.status === 'failed' || Boolean(item.error);
  main.append(
    el('span', {
      class: failed ? 'scheduled-when scheduled-failed' : 'scheduled-when',
      text: failed
        ? `تعذّر النشر: ${item.error || 'سبب غير معروف'}. ألغِه و جرّب منشورًا جديدًا.`
        : `يُنشر ${scheduleText(item.publish_at)} بتوقيت القاهرة`,
    })
  );
  const actions = el('div', { class: 'scheduled-actions' });
  const edit = el('button', { class: 'btn ghost small', type: 'button', text: 'تعديل' });
  edit.addEventListener('click', () => editScheduledRow(row, item));
  const cancel = el('button', { class: 'btn ghost small', type: 'button', text: 'إلغاء الجدولة' });
  cancel.addEventListener('click', async () => {
    cancel.disabled = true;
    try {
      await api(`/api/scheduled/${item.id}`, { method: 'DELETE' });
      await loadScheduled();
      toast('أُلغيت الجدولة');
    } catch (error) {
      toast(error.message, true);
      cancel.disabled = false;
    }
  });
  actions.append(edit, cancel);
  row.append(main, actions);
  return row;
}

function editScheduledRow(row, item) {
  row.replaceChildren();
  const form = el('div', { class: 'scheduled-edit' });
  const area = el('textarea', {
    class: 'composer-input',
    rows: '3',
    maxlength: '20000',
    dir: 'auto',
    'aria-label': 'نص المنشور المجدول',
  });
  area.value = item.text || '';
  const fields = el('div', { class: 'schedule-fields' });
  const dateInput = el('input', {
    type: 'text',
    inputmode: 'numeric',
    dir: 'ltr',
    placeholder: 'يوم/شهر/سنة',
    'aria-label': 'تاريخ النشر',
  });
  const timeInput = el('input', {
    type: 'text',
    inputmode: 'numeric',
    dir: 'ltr',
    placeholder: 'الساعة 24',
    'aria-label': 'ساعة النشر',
  });
  dateInput.value = cairoDateValue(item.publish_at);
  timeInput.value = cairoTimeValue(item.publish_at);
  fields.append(
    el('label', { class: 'schedule-field' }, 'التاريخ', dateInput),
    el('label', { class: 'schedule-field' }, 'الساعة', timeInput)
  );
  const actions = el('div', { class: 'schedule-actions' });
  const save = el('button', { class: 'btn primary small', type: 'button', text: 'حفظ' });
  const back = el('button', { class: 'btn ghost small', type: 'button', text: 'إلغاء' });
  save.addEventListener('click', async () => {
    const publishAt = cairoToUtc(dateInput.value, timeInput.value);
    if (!Number.isFinite(publishAt)) {
      toast('التاريخ أو الساعة غير مقروءين. اكتب التاريخ يوم/شهر/سنة، و الساعة بنظام 24 ساعة.', true);
      return;
    }
    if (publishAt <= Date.now()) {
      toast('هذا الوقت فات. اختر وقتًا بعد الآن.', true);
      return;
    }
    save.disabled = true;
    try {
      await api(`/api/scheduled/${item.id}`, {
        method: 'PUT',
        body: { text: area.value.trim(), publish_at: publishAt },
      });
      await loadScheduled();
      toast('حُفظ التعديل');
    } catch (error) {
      toast(error.message, true);
      save.disabled = false;
    }
  });
  back.addEventListener('click', () => loadScheduled());
  actions.append(save, back);
  form.append(area, fields, actions);
  row.append(form);
}

/* ---------------- الخط الزمني ---------------- */

const WALL_CACHE_KEY = 'lametna_wall_v2';
const WALL_CACHE_TTL = 10 * 60 * 1000;

function readWallCache() {
  try {
    const raw = sessionStorage.getItem(WALL_CACHE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || !Array.isArray(data.posts) || !data.posts.length) return null;
    if (Date.now() - (data.at || 0) > WALL_CACHE_TTL) return null;
    return data;
  } catch {
    return null;
  }
}

function writeWallCache() {
  try {
    sessionStorage.setItem(
      WALL_CACHE_KEY,
      JSON.stringify({ posts: state.posts, next_before: state.nextBefore, at: Date.now() })
    );
  } catch {
    /* الكاش غير حرج */
  }
}

/** هيكل عظمي بدل شاشة فاضية لحد ما أول منشورات توصل. */
function renderSkeleton() {
  const wall = $('#wall');
  const rows = [];
  for (let i = 0; i < 3; i += 1) {
    rows.push(
      el(
        'div',
        { class: 'skeleton-post' },
        el('div', { class: 'sk-line w40' }),
        el('div', { class: 'sk-line w90' }),
        el('div', { class: 'sk-line w70' }),
        i === 0 ? el('div', { class: 'sk-line sk-media' }) : null
      )
    );
  }
  wall.replaceChildren(...rows);
}

function wallTab() {
  try {
    return localStorage.getItem('lametna_wall_tab') === 'following' ? 'following' : 'you';
  } catch {
    return 'you';
  }
}

function renderWallTabs() {
  const active = wallTab();
  for (const tab of $$('.wall-tab')) {
    const on = tab.dataset.wallTab === active;
    tab.classList.toggle('active', on);
    tab.setAttribute('aria-selected', String(on));
  }
}

async function loadWall(reset) {
  if (reset) {
    state.posts = [];
    state.nextBefore = null;
    const cached = readWallCache();
    if (cached) {
      // نرسم آخر خط زمني شفناه فوراً، و بعدين نحدّثه من السيرفر
      state.posts = cached.posts;
      state.nextBefore = cached.next_before || null;
      renderWall();
    } else {
      renderSkeleton();
    }
  }
  try {
    const tab = wallTab();
    const params = new URLSearchParams({ tab });
    if (reset) params.set('_', String(Date.now()));
    if (state.nextBefore) params.set('before', state.nextBefore);
    const data = await api(`/api/wall?${params.toString()}`);
    // دمج بلا تكرار، و ترتيب زمني حقيقي بعد كل تحديث
    const seen = new Set();
    const merged = (reset ? data.posts : [...state.posts, ...data.posts]).filter((post) => {
      if (!post || seen.has(post.id)) return false;
      seen.add(post.id);
      return true;
    });
    merged.sort((a, b) => (b.created_at || 0) - (a.created_at || 0));
    state.posts = merged;
    state.nextBefore = data.next_before;
    renderWall();
    writeWallCache();
    $('#load-more').hidden = !state.nextBefore;
  } catch (error) {
    if (error.status === 401) return showLogin('انتهت الجلسة، سجّل الدخول مرة أخرى.');
    toast(error.message, true);
  }
}

$('#load-more').addEventListener('click', () => loadWall(false));

$$('.wall-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    try {
      localStorage.setItem('lametna_wall_tab', tab.dataset.wallTab);
    } catch {
      /* ignore */
    }
    renderWallTabs();
    loadWall(true);
  });
});
renderWallTabs();

/* ---------------- بطاقة المستخدم و المتابعة ---------------- */

/** أرقام البروفايل: يتابع، متابعون، منشورات — كلها قابلة للضغط. */
function renderProfileStats(box, { userId, following, followers, posts, isMe }) {
  if (!box) return;
  const followingBtn = el('button', { class: 'pf-stat', type: 'button' });
  followingBtn.append(el('strong', { text: String(following) }), document.createTextNode(' يتابع'));
  followingBtn.addEventListener('click', () => showFollowList(userId, 'following'));

  const followersBtn = el('button', { class: 'pf-stat', type: 'button' });
  followersBtn.append(...followerParts(followers));
  followersBtn.addEventListener('click', () => showFollowList(userId, 'followers'));

  const postsBox = el('span', { class: 'pf-stat' });
  postsBox.append(el('strong', { text: String(posts) }), document.createTextNode(isMe ? ' منشوراتي' : ' منشورات'));

  box.replaceChildren(followingBtn, followersBtn, postsBox);
}

async function loadMyFollowCounts() {
  const box = $('#profile-stats');
  if (!box || !state.me?.id) return;
  try {
    const data = await api(`/api/users/${state.me.id}`);
    renderProfileStats(box, {
      userId: state.me.id,
      following: data.following || 0,
      followers: data.followers || 0,
      posts: data.user?.posts || 0,
      isMe: true,
    });
  } catch {
    /* لا شيء */
  }
}

/* ---------------- تبويبات البروفايل ---------------- */

function replyCard(reply) {
  return el(
    'article',
    {
      class: 'post reply-item',
      onclick: () => openThread(reply.post_id),
      role: 'button',
      tabindex: '0',
    },
    el('div', { class: 'post-time', text: timeAgo(reply.created_at) }),
    el('p', { class: 'post-text', text: reply.text }),
    el('p', { class: 'hint', text: `ردًا على: ${(reply.post_text || '').slice(0, 80)}` })
  );
}

async function loadProfileFeed(box, userId, tab) {
  if (!box) return;
  box.replaceChildren(el('p', { class: 'hint', text: 'جارٍ التحميل…' }));
  try {
    const data = await api(`/api/users/${userId}/posts?tab=${encodeURIComponent(tab)}`);
    if (tab === 'replies') {
      const list = data.replies || [];
      box.replaceChildren(
        ...(list.length ? list.map(replyCard) : [el('p', { class: 'hint', text: 'لا توجد ردود بعد.' })])
      );
      return;
    }
    const posts = data.posts || [];
    box.replaceChildren(
      ...(posts.length ? posts.map((post) => renderPost(post)) : [el('p', { class: 'hint', text: 'لا يوجد شيء هنا بعد.' })])
    );
  } catch (error) {
    box.replaceChildren(el('p', { class: 'hint', text: error.message }));
  }
}

function wireProfileTabs(container, box, userId, attr) {
  if (!container) return;
  container.addEventListener('click', (event) => {
    const tab = event.target.closest(`[data-${attr}]`);
    if (!tab) return;
    for (const button of container.querySelectorAll('.pf-tab')) button.classList.toggle('active', button === tab);
    loadProfileFeed(box, userId, tab.dataset[attr]);
  });
}

function closeUserCard() {
  $('#user-card').hidden = true;
}

$('#user-card-close').addEventListener('click', closeUserCard);
$('#user-card').addEventListener('click', (event) => {
  if (event.target === $('#user-card')) closeUserCard();
});

/** فتح بروفايل كامل لصفحة المستخدم. */
async function openUserCard(userId) {
  if (!userId) return;
  if (state.view !== 'user') state.viewBeforeUser = state.view;
  switchView('user');
  setUserHash(userId);
  await loadUserPage(userId);
}

function setUserHash(userId) {
  try {
    history.replaceState(null, '', `#user/${userId}`);
  } catch {
    /* مش حرج */
  }
}

async function startDmWith(userId) {
  const data = await api('/api/dm/threads', { method: 'POST', body: { user_id: userId } });
  await loadDm();
  const found = (dmState.threads || []).find((t) => t.id === data.thread?.id) || data.thread;
  if (found) await openDm(found);
}

/** بلاغ عن حساب (مش عن منشور): السبب بس، و السيرفر بيرفض التكرار و بلاغ النفس. */
async function reportUser(author) {
  if (!author || !author.id) return;
  if (state.me && author.id === state.me.id) {
    toast('لا يمكنك الإبلاغ عن حسابك', true);
    return;
  }
  const reason = prompt(`سبب البلاغ عن ${author.name}؟ (مثال: إساءة، سبام، حساب مزيف)`, 'إساءة');
  if (!reason) return;
  try {
    await api(`/api/users/${author.id}/report`, { method: 'POST', body: { reason } });
    toast('وصل البلاغ إلى الإدارة');
  } catch (error) {
    toast(error.message, true);
  }
}

function renderUserCard(data) {
  const box = $('#user-card-body');
  const { user } = data;
  const followButton = el('button', {
    class: `btn small ${data.is_following ? 'ghost' : 'primary'}`,
    type: 'button',
    text: data.is_following ? 'إلغاء المتابعة' : 'متابعة',
  });
  followButton.addEventListener('click', async () => {
    followButton.disabled = true;
    try {
      const res = await api(`/api/users/${user.id}/follow`, {
        method: 'POST',
        body: { action: data.is_following ? 'unfollow' : 'follow' },
      });
      data.is_following = res.is_following;
      data.followers = res.followers;
      renderUserCard(data);
      /* طلب الإشعارات بعد أول منشور فقط، مش بعد المتابعة */
    } catch (error) {
      toast(error.message, true);
      followButton.disabled = false;
    }
  });

  const followersBtn = el('button', { class: 'uc-count', type: 'button' });
  followersBtn.append(...followerParts(data.followers));
  followersBtn.addEventListener('click', () => showFollowList(user.id, 'followers'));

  const followingBtn = el('button', { class: 'uc-count', type: 'button' });
  followingBtn.append(el('strong', { text: String(data.following) }), document.createTextNode(' يتابع'));
  followingBtn.addEventListener('click', () => showFollowList(user.id, 'following'));

  box.replaceChildren(
    ...[
      el(
      'div',
      { class: 'uc-head' },
      avatarNode({ name: user.name, avatar_url: user.avatar_url }, 'small'),
      el(
        'div',
        {},
        el('div', { class: 'uc-name', text: user.name }),
        el('div', { class: 'profile-handle', dir: 'ltr', text: user.username ? `@${user.username}` : '' })
      )
    ),
    user.bio ? el('p', { class: 'hint', text: user.bio }) : null,
    el('div', { class: 'uc-counts' }, followersBtn, followingBtn),
      data.is_me ? el('p', { class: 'hint', text: 'هذا حسابك.' }) : followButton,
      data.is_me || user.owner
        ? null
        : el('button', {
            class: 'btn ghost small',
            type: 'button',
            text: 'الإبلاغ عن الحساب',
            onclick: () => reportUser({ id: user.id, name: user.name }),
          }),
    ].filter(Boolean)
  );
}

async function showFollowList(userId, type) {
  const box = $('#user-card-body');
  box.replaceChildren(el('p', { class: 'hint', text: 'جارٍ التحميل…' }));
  try {
    const data = await api(`/api/users/${userId}/follows?type=${type}`);
    const list = el('div', { class: 'uc-list' });
    if (!data.users.length) {
      list.append(el('p', { class: 'hint', text: type === 'followers' ? 'لا يوجد متابعون بعد.' : 'لا يتابع أحدًا بعد.' }));
    }
    for (const person of data.users) {
      const row = el(
        'div',
        { class: 'uc-row' },
        el('span', { class: 'uc-name' }, el('span', { text: person.name }), badgeEl(person, 'verified')),
        el('button', { class: 'btn ghost small', type: 'button', text: 'عرض', onclick: () => openUserCard(person.id) })
      );
      list.append(row);
    }
    box.replaceChildren(el('h3', { text: type === 'followers' ? 'المتابعون' : 'يتابع' }), list);
  } catch (error) {
    box.replaceChildren(el('p', { class: 'hint', text: error.message }));
  }
}

/* ---------------- التنبيهات ---------------- */

const NOTIF_TEXT = {
  like: 'أعجب بمنشورك',
  reply: 'رد عليك',
  mention: 'ذكرك',
  quote: 'اقتبس منشورك',
  repost: 'أعاد نشر منشورك',
  dm: 'أرسل إليك رسالة',
  follow: 'بدأ متابعتك',
  room: 'فتح غرفة صوتية',
};


// رقم على أيقونة التطبيق بعدد الإشعارات غير المقروءة (Badging API).
function syncAppBadge(count) {
  const value = Number(count) || 0;
  try {
    if (value > 0) {
      if (navigator.setAppBadge) {
        const done = navigator.setAppBadge(value);
        if (done && done.catch) done.catch(() => {});
      }
    } else if (navigator.clearAppBadge) {
      const done = navigator.clearAppBadge();
      if (done && done.catch) done.catch(() => {});
    }
  } catch {
    /* المتصفح مش بيدعم الرقم على الأيقونة: نتجاهل بهدوء */
  }
}

async function loadNotifBadge() {
  try {
    const data = await api('/api/notifications/unread');
    const badge = $('#notif-badge');
    if (!badge) return;
    badge.textContent = data.unread > 99 ? '99+' : String(data.unread);
    badge.hidden = !data.unread;
    syncAppBadge(data.unread);
  } catch {
    /* غير حرج */
  }
}

// تاريخ و وقت واضحين لتنبيه واحد
function notifStamp(ts) {
  if (!ts) return '';
  try {
    const date = new Date(ts);
    const day = date.toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'long' });
    const time = date.toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' });
    return `${day} — ${time}`;
  } catch {
    return timeAgo(ts);
  }
}

function renderNotification(item) {
  const row = el(
    'article',
    { class: `notif${item.read ? '' : ' unread'}` },
    authorLink(item.actor, avatarNode(item.actor, 'small')),
    el(
      'div',
      { class: 'notif-body' },
      el(
        'div',
        { class: 'notif-line' },
        authorLink(item.actor, el('span', { class: 'post-author', text: item.actor.name })),
        badgeEl(item.actor),
        el('span', { class: 'notif-kind', text: NOTIF_TEXT[item.kind] || '' })
      ),
      item.preview ? el('div', { class: 'notif-preview', text: item.preview }) : null,
      el('div', { class: 'post-time', text: notifStamp(item.created_at) })
    )
  );
  row.addEventListener('click', (event) => {
    if (event.target.closest('.author-link')) return;
    if (item.kind === 'dm') return switchView('messages');
    if (item.post_id) openThread(item.post_id);
  });
  return row;
}

async function loadNotifications() {
  const list = $('#notif-list');
  list.replaceChildren(el('p', { class: 'hint', text: 'جارٍ التحميل…' }));
  try {
    const data = await api('/api/notifications');
    if (!data.notifications.length) {
      list.replaceChildren(el('p', { class: 'hint', text: 'لا توجد تنبيهات بعد.' }));
    } else {
      list.replaceChildren(...data.notifications.map(renderNotification));
    }
    if (data.unread) await api('/api/notifications/read', { method: 'POST' });
    await loadNotifBadge();
  } catch (error) {
    list.replaceChildren(el('p', { class: 'hint', text: error.message }));
  }
}

$('#bell').addEventListener('click', () => switchView('notifications'));
$('#search-open').addEventListener('click', () => {
  switchView('search');
  if (!$('#search-input').value.trim()) {
    showSearchIdle(true);
    renderSearchIdle();
  }
});

/* ---------------- البحث ---------------- */

let searchTimer = null;

function renderPersonRow(person) {
  const row = el(
    'article',
    { class: 'notif person-row' },
    avatarNode(person, 'small'),
    el(
      'div',
      { class: 'notif-body' },
      el(
        'div',
        { class: 'notif-line' },
        el('span', { class: 'post-author', text: person.name }),
        badgeEl(person)
      ),
      person.username ? el('div', { class: 'post-time', text: `@${person.username}` }) : null
    )
  );
  row.addEventListener('click', () => {
    $('#search-input').value = person.name;
    runSearch(person.name);
  });
  return row;
}

const RECENT_SEARCH_KEY = 'lametna_recent_searches';

function readRecentSearches() {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_SEARCH_KEY) || '[]');
    return Array.isArray(raw) ? raw.filter((x) => typeof x === 'string').slice(0, 6) : [];
  } catch {
    return [];
  }
}

function rememberSearch(q) {
  const clean = String(q || '').trim();
  if (clean.length < 2) return;
  const next = [clean, ...readRecentSearches().filter((x) => x !== clean)].slice(0, 6);
  try {
    localStorage.setItem(RECENT_SEARCH_KEY, JSON.stringify(next));
  } catch {
    /* التخزين ممنوع في بعض المتصفحات */
  }
}

function showSearchIdle(show) {
  const idle = $('#search-idle');
  if (idle) idle.hidden = !show;
}

async function renderSearchIdle() {
  const recent = readRecentSearches();
  const recentBox = $('#search-recent');
  const recentTitle = $('#search-recent-title');
  if (recentBox) {
    recentBox.replaceChildren(
      ...recent.map((q) => el('button', { class: 'tag-chip', type: 'button', text: q, onclick: () => { const input = $('#search-input'); input.value = q; input.dispatchEvent(new Event('input')); } }))
    );
  }
  if (recentTitle) recentTitle.hidden = !recent.length;

  const trending = $('#search-trending');
  if (!trending || trending.dataset.loaded) return;
  try {
    const data = await api('/api/hashtags/trending');
    const tags = (data.tags || data.hashtags || []).slice(0, 10);
    trending.replaceChildren(
      ...(tags.length
        ? tags.map((tag) => el('a', { class: 'tag-chip', href: `/tags/${encodeURIComponent(tag.tag || tag.name || tag)}`, text: `#${tag.tag || tag.name || tag}` }))
        : [el('p', { class: 'hint', text: 'لا توجد وسوم شائعة بعد.' })])
    );
    trending.dataset.loaded = '1';
  } catch {
    trending.replaceChildren(el('p', { class: 'hint', text: 'تعذّر تحميل الوسوم الشائعة.' }));
  }
}

async function runSearch(query) {
  const box = $('#search-results');
  const q = String(query || '').trim();
  if (q.length < 2) {
    box.replaceChildren();
    showSearchIdle(true);
    await renderSearchIdle();
    return;
  }
  showSearchIdle(false);
  rememberSearch(q);
  box.replaceChildren(el('p', { class: 'hint', text: 'جارٍ البحث…' }));
  try {
    const data = await api(`/api/search?q=${encodeURIComponent(q)}`);
    const kids = [];
    if (data.people?.length) {
      kids.push(el('h2', { class: 'view-title', text: 'ناس' }));
      for (const person of data.people) kids.push(renderPersonRow(person));
    }
    if (data.posts?.length) {
      kids.push(el('h2', { class: 'view-title', text: 'منشورات' }));
      for (const post of data.posts) kids.push(renderPost(post));
    }
    if (!kids.length) kids.push(el('p', { class: 'hint', text: 'لا توجد نتائج.' }));
    box.replaceChildren(...kids);
  } catch (error) {
    box.replaceChildren(el('p', { class: 'hint', text: error.message }));
  }
}

// ---------- الخصوصية و تفضيلات الإشعارات ----------
const NOTIFY_TYPES = [
  ['reply', 'الردود'],
  ['follow', 'المتابعات'],
  ['like', 'الإعجابات'],
  ['message', 'الرسائل'],
  ['mention', 'الإشارات'],
  ['quote', 'الاقتباسات'],
  ['repost', 'إعادة النشر'],
];

async function loadPrivacyPanel() {
  const card = $('#privacy-card');
  if (!card) return;
  try {
    const data = await api('/api/me');
    const me = data.user || {};
    if ($('#privacy-private')) $('#privacy-private').checked = !!me.private_account;
    if ($('#privacy-dm')) $('#privacy-dm').value = me.dm_policy || 'everyone';
  } catch {
    /* مش حرج */
  }
}

async function savePrivacy() {
  try {
    await api('/api/me/privacy', {
      method: 'PATCH',
      body: {
        private_account: $('#privacy-private').checked,
        dm_policy: $('#privacy-dm').value,
      },
    });
    toast('تم حفظ إعدادات الخصوصية');
  } catch (error) {
    toast(error.message || 'تعذّر الحفظ', true);
  }
}

async function loadNotifyPanel() {
  const box = $('#notify-types');
  if (!box) return;
  const data = await api('/api/me').catch(() => null);
  let prefs = {};
  try {
    prefs = data?.user?.notify_prefs ? JSON.parse(data.user.notify_prefs) : {};
  } catch {
    prefs = {};
  }
  box.replaceChildren(
    ...NOTIFY_TYPES.map(([key, label]) => {
      const input = el('input', { type: 'checkbox', 'data-notify': key });
      input.checked = prefs[key] !== false;
      input.addEventListener('change', async () => {
        try {
          await api('/api/me/notifications', { method: 'PATCH', body: { [key]: input.checked } });
          toast('تم حفظ تفضيلات الإشعارات');
        } catch (error) {
          toast(error.message || 'تعذّر الحفظ', true);
        }
      });
      return el('label', { class: 'notify-row' }, input, el('span', { text: label }));
    })
  );
  const mutesBox = $('#mute-list');
  if (mutesBox) {
    const mutes = await api('/api/me/mutes').catch(() => ({ mutes: [] }));
    mutesBox.replaceChildren(
      ...(mutes.mutes?.length
        ? mutes.mutes.map((person) =>
            el('div', { class: 'mute-row' },
              el('span', { text: person.name || person.username }),
              el('button', {
                class: 'btn ghost small',
                type: 'button',
                text: 'إلغاء الكتم',
                onclick: async () => {
                  try {
                    await api(`/api/me/mutes/${person.id}`, { method: 'DELETE' });
                    toast('تم إلغاء الكتم');
                    loadNotifyPanel();
                  } catch (error) {
                    toast(error.message, true);
                  }
                },
              })
            )
          )
        : [el('p', { class: 'hint', text: 'لا يوجد أحد مكتوم.' })])
    );
  }
}

document.addEventListener('lametna:settings-open', () => {
  loadPrivacyPanel();
  loadNotifyPanel();
});

$('#privacy-private')?.addEventListener('change', savePrivacy);
$('#privacy-dm')?.addEventListener('change', savePrivacy);

$('#export-data')?.addEventListener('click', async () => {
  const button = $('#export-data');
  button.disabled = true;
  try {
    const data = await api('/api/me/export');
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = el('a', { href: url, download: `lametna-${data.user?.username || 'data'}.json` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    toast('تم تصدير بياناتك');
  } catch (error) {
    toast(error.message || 'تعذّر التصدير', true);
  } finally {
    button.disabled = false;
  }
});

$('#tag-back')?.addEventListener('click', () => {
  history.pushState(null, '', '/');
  switchView('timeline');
});

$('#search-input').addEventListener('input', () => {
  clearTimeout(searchTimer);
  const q = $('#search-input').value.trim();
  if (q.length < 2) {
    $('#search-results').replaceChildren(el('p', { class: 'hint', text: 'اكتب حرفين على الأقل.' }));
    return;
  }
  searchTimer = setTimeout(() => runSearch(q), 300);
});

setInterval(() => {
  if (!document.hidden) loadNotifBadge();
}, 60000);

/* ---------------- أزرار عائمة: تحديث الخط الزمني و الرجوع لأول الصفحة ---------------- */

const FAB_TOP_AFTER = 480;
let fabBusy = false;

/** تُظهر الأزرار في الخط الزمني فقط، و زر «إلى الأعلى» بعد التمرير قليلًا. */
function syncFab() {
  const bar = $('#fab-bar');
  if (!bar) return;
  const inApp = !$('#app').hidden;
  const onTimeline = state.view === 'timeline' && inApp;
  // صفحة المنشور (thread) كمان فيها زر «إلى الأعلى»؛ زر التحديث في الخط الزمني بس
  const onThread = state.view === 'thread' && inApp;
  bar.hidden = !(onTimeline || onThread);
  const refresh = $('#fab-refresh');
  if (refresh) refresh.hidden = !onTimeline;
  // عند آخر الصفحة مش محتاجين زر «إلى الأعلى»، و كمان ما يغطّيش الفوتر
  const atBottom = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 96;
  $('#fab-top').hidden = !(onTimeline || onThread) || window.scrollY < FAB_TOP_AFTER || atBottom;
}

window.addEventListener('scroll', () => window.requestAnimationFrame(syncFab), { passive: true });
window.addEventListener('resize', () => window.requestAnimationFrame(syncFab), { passive: true });

$('#fab-refresh').addEventListener('click', async () => {
  if (fabBusy) return;
  fabBusy = true;
  const button = $('#fab-refresh');
  button.classList.add('spinning');
  const before = state.posts[0]?.id || null;
  try {
    await Promise.all([loadWall(true), loadStories()]);
    const fresh = Boolean(state.posts[0]?.id) && state.posts[0].id !== before;
    toast(fresh ? 'توجد منشورات جديدة' : 'الخط الزمني محدّث');
  } catch (error) {
    if (error.status !== 401) toast(error.message || 'فشل التحديث', true);
  } finally {
    fabBusy = false;
    button.classList.remove('spinning');
  }
});

/* المظهر: فاتح أو داكن أو حسب النظام، ويُحفظ في هذا الجهاز */
const THEME_KEY = 'lametna_theme';
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

function themeMode() {
  try {
    return localStorage.getItem(THEME_KEY) || 'system';
  } catch (error) {
    return 'system';
  }
}

function applyTheme(mode) {
  const dark = mode === 'dark' || (mode === 'system' && darkQuery.matches);
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', dark ? '#141210' : '#f59e0b');
  for (const button of document.querySelectorAll('[data-theme-choice]')) {
    button.classList.toggle('active', button.dataset.themeChoice === mode);
  }
}

applyTheme(themeMode());

darkQuery.addEventListener('change', () => {
  if (themeMode() === 'system') applyTheme('system');
});

for (const button of document.querySelectorAll('[data-theme-choice]')) {
  button.addEventListener('click', () => {
    const mode = button.dataset.themeChoice;
    try {
      localStorage.setItem(THEME_KEY, mode);
    } catch (error) {
      /* التخزين ممنوع في بعض المتصفحات؛ نطبّق الاختيار لهذه الجلسة فقط */
    }
    applyTheme(mode);
    toast(mode === 'dark' ? 'المظهر الداكن' : mode === 'light' ? 'المظهر الفاتح' : 'المظهر حسب النظام');
  });
}

$('#fab-top').addEventListener('click', () => {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
});

const footerTop = $('#footer-top');
if (footerTop) footerTop.addEventListener('click', () => {
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
});

/* تنبيه الآيفون: مرة واحدة، و بعد جهوزية الصفحة */
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => maybeShowIosNotice(), { once: true });
} else {
  maybeShowIosNotice();
}

function renderWall() {
  const wall = $('#wall');
  wall.replaceChildren();
  fillAvatar($('#composer-avatar'), state.me || { name: '?' }, 'small');
  updateCounter();
  if (!state.posts.length) {
    wall.append(el('p', { class: 'hint', text: 'لا توجد منشورات. ابدأ النشر.' }));
    return;
  }
  for (const post of state.posts) wall.append(renderPost(post));
  trackPostEvents('impression', state.posts.filter((p) => !p.mine).map((p) => p.id));
}

/** اسم صاحب المنشور و صورته: بيفتحوا البروفايل، و ما بيفتحوش المنشور. */
function authorLink(user, node) {
  const open = (event) => {
    event.stopPropagation();
    event.preventDefault();
    openUserCard(user.id);
  };
  return el(
    'span',
    {
      class: 'author-link',
      role: 'button',
      tabindex: '0',
      'aria-label': `الملف الشخصي: ${user.name || ''}`,
      onclick: open,
      onkeydown: (event) => {
        if (event.key === 'Enter' || event.key === ' ') open(event);
      },
    },
    node
  );
}

/** بطاقة منشور كاملة (أو مدمجة جوه اقتباس/إعادة نشر). */
function renderPost(post, { compact = false, chain = null, full = false } = {}) {
  const article = el('article', { class: `post${compact ? ' compact' : ''}` });

  if (post.pinned && !compact) {
    article.append(el('div', { class: 'pinned-tag' }, iconEl('pin'), el('span', { text: 'منشور مثبت' })));
  }

  if (post.kind === 'repost') {
    article.append(
      el('div', { class: 'repost-tag' }, iconEl('repost'), el('span', { text: `${post.author.name} أعاد النشر` }))
    );
    if (post.original) {
      article.append(renderPost({ ...post.original, kind: 'post' }, { compact: true }));
    } else {
      article.append(el('p', { class: 'hint', text: 'المنشور الأصلي غير متاح.' }));
    }
    return article;
  }

  const head = el(
    'div',
    { class: 'post-head' },
    authorLink(post.author, avatarNode(post.author, compact ? 'tiny' : 'small')),
    el(
      'div',
      { class: 'post-meta' },
      el(
        'div',
        { class: 'post-author-line' },
        authorLink(post.author, el('span', { class: 'post-author', text: post.author.name })),
        badgeEl(post.author, 'verified')
      ),
      el(
        'div',
        { class: 'post-time' },
        el('span', { text: timeAgo(post.created_at) }),
        post.edited_at
          ? el('span', {
              class: 'edited-tag',
              text: ` · عُدّل ${editStamp(post.edited_at)}`,
              title: `آخر تعديل: ${notifStamp(post.edited_at)}`,
            })
          : null
      )
    )
  );

  const parts = [head];
  // منشور بصورة أو فيديو بس: ما بنحطش سطر نص فاضي
  if (post.text && post.text.trim()) {
    // في الخط الزمني: 4 سطور بس (قصّ بصري) + «اقرأ المزيد». في صفحة المنشور/السلسلة: النص كامل.
    // القصّ عرض مش تعديل: النص كله موجود في الصفحة و في الرابط، ما بيتغيّرش حرف.
    const FOLD_CHARS = 220;
    // نفس القصّ في الردود المتسلسلة كمان: فصل طويل جوه سلسلة ما ياخدش الشاشة كلها
    const tooLong = !full && post.text.length > FOLD_CHARS;
    let shown = post.text;
    // لينك بيتحوّل لإمبيد: ما نعرضش نصه الخام فوق الفيديو
    const embedUrl = firstUrl(shown);
    if (embedUrl && videoEmbedFor(embedUrl)) {
      shown = shown.replace(embedUrl, '').replace(/\n{3,}/g, '\n\n').trim();
    }
    if (post.chapter_title) parts.push(el('p', { class: 'post-chapter', text: post.chapter_title }));
    if (shown.trim()) {
      parts.push(el('p', { class: `post-text${tooLong ? ' post-text-clamped' : ''}` }, ...textNodes(shown)));
    }
    if (tooLong) {
      const more = el('button', { class: 'read-more', type: 'button', text: 'اقرأ المزيد' });
      more.addEventListener('click', () => {
        if (post.short_code) location.href = `/p/${post.short_code}`;
        else openThread(post.id);
      });
      parts.push(more);
    }
  }
  if (post.video) {
    const video = el('video', {
      class: 'post-video',
      src: post.video,
      controls: '',
      playsinline: '',
      preload: 'metadata',
      'webkit-playsinline': '',
    });
    parts.push(video);
  }
  if (post.audio) parts.push(audioCard(post.audio, post.audio_ms, post.audio_peaks));
  const linkPart = renderLinkPart(post.text);
  if (linkPart) parts.push(linkPart);
  if (post.image) {
    parts.push(
      el(
        'div',
        { class: 'post-image-wrap' },
        el('img', {
          class: 'post-image',
          src: post.image,
          alt: 'صورة مع المنشور',
          loading: 'lazy',
          decoding: 'async',
        })
      )
    );
  }

  if (post.quoted) {
    const quotedCard = el(
      'div',
      {
        class: 'quoted',
        onclick: (event) => {
          event.stopPropagation();
          openThread(post.quoted.id);
        },
      },
      el(
        'div',
        { class: 'quoted-head' },
        authorLink(post.quoted.author, avatarNode(post.quoted.author, 'tiny')),
        authorLink(post.quoted.author, el('span', { class: 'post-author', text: post.quoted.author.name })),
        el('span', { class: 'post-time', text: `· ${timeAgo(post.quoted.created_at)}` })
      ),
      el('div', { class: 'quoted-text', text: post.quoted.text })
    );
    parts.push(quotedCard);
  }

  parts.push(renderActions(post));

  article.append(...parts);
  article.dataset.postId = post.id;

  if (post.thread?.length) {
    const chainBox = el('div', { class: 'chain' });
    for (const child of post.thread) chainBox.append(renderPost(child, { compact: true }));
    chainBox.append(
      el('button', {
        class: 'chain-more',
        type: 'button',
        text: 'اعرض التسلسل كاملًا',
        onclick: () => openThread(post.id),
      })
    );
    article.append(chainBox);
  }

  article.addEventListener('click', (event) => {
    // أي عنصر تفاعلي جوه المنشور (زرار، رابط، فيديو، اسم صاحبه) ما بيفتحش المنشور
    if (event.target.closest('button, a, video, input, .author-link, [data-noclick]')) return;
    if (compact) return;
    openThread(post.id);
  });
  return article;
}

/* إحصائيات المنشور: بتتسجل مرة واحدة لكل واحد، و بتتعرض لصاحب المنشور بس */
function trackPostEvents(kind, ids) {
  const list = (ids || []).filter(Boolean).slice(0, 50);
  if (!list.length) return;
  api('/api/posts/events', { method: 'POST', body: { kind, ids: list } }).catch(() => {});
}

/* رسم أعمدة بسيط: قيمة أساسية و قيمة ثانية داخلها، بلا مكتبات */
function barChart(rows, options = {}) {
  const max = Math.max(1, ...rows.map((row) => row.value));
  const every = Math.max(1, options.labelEvery || 1);
  const wrap = el('div', { class: 'bars', role: 'img', 'aria-label': options.label || 'رسم بياني' });
  rows.forEach((row, index) => {
    const height = Math.max(2, Math.round((row.value / max) * 100));
    const inner = row.second ? Math.max(2, Math.round((row.second / max) * 100)) : 0;
    const bar = el('div', { class: 'bar', title: `${row.full || row.label}: ${row.value}` },
      el('div', { class: 'bar-fill', style: `height:${height}%` },
        inner ? el('div', { class: 'bar-fill second', style: `height:${Math.round((inner / height) * 100)}%` }) : null
      )
    );
    const show = index % every === 0;
    wrap.append(
      el('div', { class: 'bar-col' }, bar, el('span', { class: 'bar-label', text: show ? row.label : '' }))
    );
  });
  return wrap;
}

/* تسمية اليوم: يوم/شهر، بالأرقام 1 2 3 */
function dayLabel(dayNumber) {
  const date = new Date(dayNumber * 86400000);
  return `${date.getDate()}/${date.getMonth() + 1}`;
}

async function toggleStats(post) {
  const node = document.querySelector(`[data-post-id="${post.id}"]`);
  const existing = node?.querySelector('.post-stats');
  if (existing) {
    existing.remove();
    return;
  }
  try {
    const data = await api(`/api/posts/${post.id}/stats`);
    const stats = data.stats;
    const cell = (label, value) =>
      el(
        'div',
        { class: 'stat-cell' },
        el('span', { class: 'stat-value', text: String(value) }),
        el('span', { class: 'stat-label', text: label })
      );
    const panel = el(
      'div',
      { class: 'post-stats' },
      cell('ظهور في الخط الزمني', stats.impressions),
      cell('فتحوا المنشور', stats.opens),
      cell('تفاعلوا', stats.interactions),
      el(
        'div',
        { class: 'stat-breakdown' },
        el('span', { text: `إعجابات ${stats.likes}` }),
        el('span', { text: `ردود ${stats.replies}` }),
        el('span', { text: `إعادة نشر ${stats.reposts}` }),
        el('span', { text: `اقتباس ${stats.quotes}` }),
        el('span', { text: `محفوظات ${stats.saves}` })
      ),
      el('div', { class: 'stat-note', text: 'الظهور في الخط الزمني يدل على أن المنشور عُرض في خط زمني، و ليس مشاهدة مؤكدة.' })
    );
    if (Array.isArray(stats.series) && stats.series.length) {
      panel.append(
        el('div', { class: 'stat-series-title', text: 'آخر 30 يومًا' }),
        barChart(
          stats.series.map((row) => ({
            label: dayLabel(row.day),
            full: dayLabel(row.day),
            value: row.impressions,
            second: row.opens,
          })),
          { label: 'ظهور و فتح المنشور يوميًا', labelEvery: 5 }
        )
      );
    }
    (node || document.body).append(panel);
  } catch (error) {
    toast(error.message, true);
  }
}

/* رابط في المنشور: فيديو من موقع يسمح بالتضمين، أو بطاقة رابط عادية */
function firstUrl(text) {
  const match = /(https?:\/\/[^\s<>"']+)/i.exec(text || '');
  return match ? match[1] : null;
}

function videoEmbedFor(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, '').replace(/^m\./, '');
  const path = url.pathname;

  if (host === 'youtu.be') {
    const id = path.slice(1).split('/')[0];
    return id ? { src: `https://www.youtube-nocookie.com/embed/${id}`, site: 'يوتيوب' } : null;
  }
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const v = url.searchParams.get('v');
    const shorts = /^\/shorts\/([\w-]+)/.exec(path);
    const embed = /^\/embed\/([\w-]+)/.exec(path);
    const id = v || (shorts && shorts[1]) || (embed && embed[1]);
    return id ? { src: `https://www.youtube-nocookie.com/embed/${id}`, site: 'يوتيوب' } : null;
  }
  if (host === 'vimeo.com') {
    const id = /^\/(\d{6,})/.exec(path);
    return id ? { src: `https://player.vimeo.com/video/${id[1]}`, site: 'فيميو' } : null;
  }
  if (host === 'dailymotion.com' || host === 'dai.ly') {
    const id = host === 'dai.ly' ? path.slice(1).split('/')[0] : (/^\/video\/([\w]+)/.exec(path) || [])[1];
    return id ? { src: `https://www.dailymotion.com/embed/video/${id}`, site: 'ديلي موشن' } : null;
  }
  if (host === 'tiktok.com') {
    const id = /\/video\/(\d+)/.exec(path);
    return id ? { src: `https://www.tiktok.com/embed/v2/${id[1]}`, site: 'تيك توك' } : null;
  }
  if (host === 'facebook.com' || host === 'fb.watch') {
    return {
      src: `https://www.facebook.com/plugins/video.php?show_text=false&href=${encodeURIComponent(url.href)}`,
      site: 'فيسبوك',
    };
  }
  return null;
}

/** يحوّل نص المنشور إلى عُقد، و الوسوم (#) تصبح قابلة للضغط. */
const TAG_SPLIT = /(^|[^\p{L}\p{N}_#])(#[\p{L}\p{N}_]{2,40})/gu;

function textNodes(text) {
  const value = String(text || '');
  const nodes = [];
  let last = 0;
  for (const m of value.matchAll(TAG_SPLIT)) {
    const start = m.index + m[1].length;
    const raw = m[2];
    if (start > last) nodes.push(document.createTextNode(value.slice(last, start)));
    const link = el('a', { class: 'tag', href: `/tags/${encodeURIComponent(raw.slice(1))}`, text: raw });
    link.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      openTag(raw.slice(1));
    });
    nodes.push(link);
    last = start + raw.length;
  }
  if (last < value.length) nodes.push(document.createTextNode(value.slice(last)));
  return nodes.length ? nodes : [document.createTextNode(value)];
}

let tagState = { tag: '', page: 1, pages: 1 };

async function openTag(tag) {
  tagState = { tag, page: 1, pages: 1 };
  switchView('tag');
  const box = $('#tag-posts');
  $('#tag-title').textContent = `#${tag}`;
  box.replaceChildren(el('p', { class: 'hint', text: 'جارٍ التحميل…' }));
  await loadTagPage(1, true);
}

async function loadTagPage(page, replace = false) {
  const box = $('#tag-posts');
  try {
    const data = await api(`/api/tags/${encodeURIComponent(tagState.tag)}?page=${page}`);
    tagState.page = data.page || page;
    tagState.pages = data.pages || 1;
    $('#tag-title').textContent = `#${data.tag} · ${data.total} منشور`;
    const parts = [];
    for (const post of data.posts || []) parts.push(renderPost(post));
    for (const reply of data.replies || []) {
      parts.push(el('div', { class: 'tag-reply' },
        el('div', { class: 'hint', text: `${reply.author.name} · ${timeAgo(reply.created_at)}` }),
        el('p', { class: 'post-text', text: reply.text })
      ));
    }
    if (!parts.length) {
      box.replaceChildren(el('p', { class: 'hint', text: 'لا توجد منشورات بهذا الوسم.' }));
      return;
    }
    if (replace) box.replaceChildren(...parts);
    else {
      box.querySelector('.tag-more')?.remove();
      box.append(...parts);
    }
    if (tagState.page < tagState.pages) {
      box.append(el('button', {
        class: 'btn ghost small tag-more',
        type: 'button',
        text: 'تحميل المزيد',
        onclick: (event) => { event.currentTarget.disabled = true; loadTagPage(tagState.page + 1); },
      }));
    }
  } catch (error) {
    box.replaceChildren(el('p', { class: 'hint', text: error.message }));
  }
}

function renderLinkPart(text) {
  const raw = firstUrl(text);
  if (!raw) return null;

  // رابط لمنشور داخل لمتنا: بطاقة تحوي صاحب المنشور و نصه و صورته
  let same = null;
  try {
    same = new URL(raw, location.href);
  } catch {
    same = null;
  }
  if (same && same.origin === location.origin) {
    const byCode = /^\/p\/([a-z0-9]{6,12})$/.exec(same.pathname);
    const byId = /^\/t\/([\w-]{8,64})$/.exec(same.pathname);
    if (byCode || byId) {
      const card = el('div', { class: 'post-quote-card' }, el('span', { class: 'hint', text: 'جارٍ تحميل المنشور…' }));
      fillPostCard(card, byCode ? byCode[1] : null, byId ? byId[1] : null);
      return card;
    }
  }

  const video = videoEmbedFor(raw);
  if (video) {
    return el(
      'div',
      { class: 'video-embed' },
      el('iframe', {
        src: video.src,
        title: `فيديو من ${video.site}`,
        loading: 'lazy',
        allowfullscreen: '',
        allow: 'encrypted-media; picture-in-picture; fullscreen',
        referrerpolicy: 'strict-origin-when-cross-origin',
        frameborder: '0',
      })
    );
  }
  let host = '';
  try {
    host = new URL(raw).hostname.replace(/^www\./, '');
  } catch {
    host = raw;
  }
  const card = el(
    'a',
    { class: 'link-card', href: raw, target: '_blank', rel: 'noopener noreferrer' },
    el('span', { class: 'link-card-host', text: host }),
    el('span', { class: 'link-card-url', text: raw })
  );
  fillExternalCard(card, raw);
  return card;
}

/** بطاقة رابط لمنشور آخر داخل التطبيق (صاحب + نص + صورة). */
async function fillPostCard(card, code, id) {
  try {
    const data = code
      ? await api(`/api/posts/by-code/${code}`)
      : await api(`/api/posts/${id}`);
    const post = data.post;
    card.replaceChildren(
      el(
        'div',
        { class: 'quoted-head' },
        avatarNode(post.author, 'tiny'),
        el('span', { class: 'post-author', text: post.author.name }),
        el('span', { class: 'post-time', text: `· ${timeAgo(post.created_at)}` })
      ),
      el('div', { class: 'quoted-text', text: post.text }),
      post.image ? el('img', { class: 'quoted-image', src: post.image, alt: '', loading: 'lazy' }) : null
    );
    card.addEventListener('click', (event) => {
      event.stopPropagation();
      openThread(post.id);
    });
  } catch {
    card.replaceChildren(el('span', { class: 'hint', text: 'المنشور غير متاح.' }));
  }
}

/** بطاقة رابط لموقع آخر: نجلب Open Graph من الخادم، و إن لم يوجد نعرض النطاق. */
async function fillExternalCard(card, raw) {
  try {
    const data = await api(`/api/link-preview?url=${encodeURIComponent(raw)}`);
    if (!data.title && !data.description && !data.image) return;
    card.classList.add('rich');
    const parts = [
      el('span', { class: 'link-card-site', text: data.site || '' }),
      data.title ? el('span', { class: 'link-card-title', text: data.title }) : null,
      data.description ? el('span', { class: 'link-card-desc', text: data.description }) : null,
    ];
    if (data.image) {
      const img = el('img', { class: 'link-card-image', src: data.image, alt: '', loading: 'lazy' });
      img.addEventListener('error', () => img.remove());
      parts.push(img);
    }
    card.replaceChildren(...parts.filter(Boolean));
  } catch {
    /* نسيب الكارت البسيط */
  }
}

function renderActions(post) {
  const reply = actionButton('reply', post.replies, 'رد', () => toggleReplies(post));
  const repost = actionButton('repost', post.reposts, post.reposted ? 'إلغاء إعادة النشر' : 'إعادة نشر', () =>
    toggleRepost(post)
  );
  if (post.reposted) repost.classList.add('on');
  const like = actionButton('like', post.likes, post.liked ? 'إلغاء الإعجاب' : 'إعجاب', () => toggleLike(post));
  if (post.liked) like.classList.add('on', 'liked');
  const quote = actionButton('quote', null, 'اقتباس', () => startQuote(post));
  const save = actionButton('save', null, post.saved ? 'إزالة من المحفوظات' : 'حفظ', () => toggleSave(post));
  if (post.saved) save.classList.add('on');
  const share = actionButton('share', null, 'مشاركة المنشور', () => sharePost(post));
  const more = actionButton('more', null, 'المزيد', () => openPostSheet(post));
  const buttons = [reply, repost, like, quote, save, share];
  if (post.mine) {
    buttons.push(actionButton('chart', null, 'إحصائيات المنشور', () => toggleStats(post)));
  }
  buttons.push(more);

  return el('div', { class: 'post-actions' }, ...buttons);
}

function postLink(post) {
  return `${location.origin}/p/${post.short_code || post.id}`;
}

// مشاركة المنشور: نص المنشور و رابطه (و صورته لو الجهاز يدعم مشاركة الملفات)،
// و لو قائمة المشاركة مش متاحة ننسخ النص و الرابط.
async function sharePost(post) {
  const link = postLink(post);
  openShareSheet(post, link);
}

function openShareSheet(post, link) {
  // المشاركة بالرابط فقط — نص المنشور ما يتبعتش أبداً (ده قرار صريح)
  const body = link;
  const sheet = $('#share-sheet');
  const box = $('#share-sheet-actions');
  if (!sheet || !box) return;
  const items = [
    el('a', {
      class: 'btn ghost wide share-item',
      href: `https://wa.me/?text=${encodeURIComponent(body)}`,
      target: '_blank',
      rel: 'noopener',
    }, iconEl('share'), el('span', { text: 'واتساب' })),
    el('a', {
      class: 'btn ghost wide share-item',
      href: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(link)}`,
      target: '_blank',
      rel: 'noopener',
    }, iconEl('share'), el('span', { text: 'فيسبوك' })),
    el('button', {
      class: 'btn ghost wide share-item',
      type: 'button',
      onclick: async () => {
        // النسخ ممكن يتعلّق لو المتصفح رفض صلاحية الحافظة؛ منستناش أكتر من 1.5 ثانية
        const copied = await Promise.race([
          navigator.clipboard.writeText(link).then(() => true).catch(() => false),
          new Promise((resolve) => setTimeout(() => resolve(false), 1500)),
        ]);
        toast(copied ? 'تم نسخ الرابط' : 'انسخ الرابط من الأعلى', !copied);
        if (copied) closeShareSheet();
      },
    }, iconEl('link'), el('span', { text: 'نسخ الرابط' })),
    navigator.share
      ? el('button', {
          class: 'btn ghost wide share-item',
          type: 'button',
          onclick: () => shareViaDevice(post, link),
        }, iconEl('share'), el('span', { text: 'تطبيقات أخرى' }))
      : null,
  ];
  box.replaceChildren(...items.filter(Boolean));
  $('#share-sheet-link').textContent = link;
  sheet.hidden = false;
  document.body.classList.add('sheet-open');
}

// صف مشاركة تحت المنشور نفسه — الرابط فقط، بلا نص المنشور (قرار صريح)
function postShareRow(post) {
  const link = postLink(post);
  const row = el('div', { class: 'post-share' });
  const chip = (tag, opts, label, icon) => {
    const node = el(tag, { class: 'share-chip', ...opts });
    if (icon) node.append(iconEl(icon));
    node.append(el('span', { text: label }));
    return node;
  };
  const items = [
    chip('a', { href: `https://wa.me/?text=${encodeURIComponent(link)}`, target: '_blank', rel: 'noopener' }, 'واتساب'),
    chip('a', { href: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(link)}`, target: '_blank', rel: 'noopener' }, 'فيسبوك'),
    chip('a', { href: `https://t.me/share/url?url=${encodeURIComponent(link)}`, target: '_blank', rel: 'noopener' }, 'تليجرام'),
    chip('button', {
      type: 'button',
      onclick: async () => {
        const copied = await Promise.race([
          navigator.clipboard.writeText(link).then(() => true).catch(() => false),
          new Promise((resolve) => setTimeout(() => resolve(false), 1500)),
        ]);
        toast(copied ? 'تم نسخ الرابط' : link, !copied);
      },
    }, 'نسخ الرابط', 'link'),
    navigator.share
      ? chip('button', { type: 'button', onclick: () => shareViaDevice(post, link) }, 'مشاركة أخرى', 'share')
      : chip('button', { type: 'button', onclick: () => openShareSheet(post, link) }, 'مشاركة أخرى', 'share'),
  ];
  row.append(...items);
  return row;
}

// روابط الفصل السابق/التالي في السلسلة — رابط مباشر لصفحة كل فصل
function chapterLinks(chain, index) {
  if (chain.length < 2) return null;
  const label = (item, at) => {
    const title = (item.chapter_title || '').trim();
    return title ? `الفصل ${at + 1}: ${title}` : `الفصل ${at + 1}`;
  };
  const row = el('div', { class: 'chapter-links' });
  const prev = index > 0 ? chain[index - 1] : null;
  const next = index < chain.length - 1 ? chain[index + 1] : null;
  if (prev) {
    row.append(el('a', {
      class: 'chapter-link prev',
      href: `/p/${prev.short_code || prev.id}`,
    }, el('span', { text: `← ${label(prev, index - 1)}` })));
  }
  if (next) {
    row.append(el('a', {
      class: 'chapter-link next',
      href: `/p/${next.short_code || next.id}`,
    }, el('span', { text: `${label(next, index + 1)} →` })));
  }
  return row.childNodes.length ? row : null;
}

function closeShareSheet() {
  const sheet = $('#share-sheet');
  if (!sheet) return;
  sheet.hidden = true;
  document.body.classList.remove('sheet-open');
}

async function shareViaDevice(post, link) {
  try {
    // الرابط فقط: النظام هو اللي يبني الكارت من OG tags
    await navigator.share({ url: link });
    closeShareSheet();
  } catch (error) {
    if (error && error.name === 'AbortError') return;
    try {
      await navigator.clipboard.writeText(link);
      toast('تم نسخ الرابط');
    } catch {
      toast(link);
    }
  }
}

function actionButton(name, count, label, onClick) {
  const button = el('button', { class: 'act', type: 'button', 'aria-label': label, title: label });
  button.append(iconEl(name));
  if (count != null && count > 0) button.append(el('span', { class: 'count', text: String(count) }));
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    onClick();
  });
  return button;
}

async function toggleLike(post) {
  try {
    const data = post.liked
      ? await api(`/api/posts/${post.id}/like`, { method: 'DELETE' })
      : await api(`/api/posts/${post.id}/like`, { method: 'POST' });
    post.liked = data.liked;
    post.likes = data.likes;
    refreshPost(post);
  } catch (error) {
    toast(error.message, true);
  }
}

async function toggleRepost(post) {
  try {
    if (post.reposted) {
      await api(`/api/posts/${post.id}/repost`, { method: 'DELETE' });
      toast('أُلغيت إعادة النشر');
    } else {
      await api(`/api/posts/${post.id}/repost`, { method: 'POST' });
      toast('تمت إعادة النشر');
    }
    await loadWall(true);
  } catch (error) {
    toast(error.message, true);
  }
}

async function toggleSave(post) {
  try {
    const data = post.saved
      ? await api(`/api/posts/${post.id}/save`, { method: 'DELETE' })
      : await api(`/api/posts/${post.id}/save`, { method: 'POST' });
    post.saved = data.saved;
    toast(data.saved ? 'تم الحفظ' : 'أُزيل من المحفوظات');
    refreshPost(post);
  } catch (error) {
    toast(error.message, true);
  }
}

function refreshPost(post) {
  const node = document.querySelector(`[data-post-id="${post.id}"]`);
  if (node) node.replaceWith(renderPost(post));
  else renderWall();
}

function startQuote(post) {
  state.quoteOf = post;
  renderQuotePreview();
  switchView('timeline');
  composerBoxes()[0]?.focus();
}

/* ---------------- الردود ---------------- */

async function toggleReplies(post) {
  const existing = document.querySelector(`[data-replies-for="${post.id}"]`);
  if (existing) {
    existing.remove();
    return;
  }
  const box = el('div', { class: 'replies', 'data-replies-for': post.id });
  box.append(el('p', { class: 'hint', text: 'جارٍ تحميل الردود…' }));
  const article = document.querySelector(`[data-post-id="${post.id}"]`) || $('#wall');
  article.after(box);
  try {
    const data = await api(`/api/posts/${post.id}/replies`);
    box.replaceChildren();
    if (!data.replies.length) box.append(el('p', { class: 'hint', text: 'لا توجد ردود بعد' }));
    for (const reply of data.replies) box.append(renderReply(reply));
    box.append(replyForm(post, box));
  } catch (error) {
    box.replaceChildren(el('p', { class: 'hint', text: error.message }));
  }
}

function renderReply(reply) {
  return el(
    'div',
    { class: 'reply' },
    avatarNode(reply.author, 'tiny'),
    el(
      'div',
      { class: 'reply-body' },
      el(
        'div',
        { class: 'reply-name' },
        el('span', { text: reply.author.name }),
        badgeEl(reply.author, 'verified'),
        el('span', { class: 'post-time', text: ` · ${timeAgo(reply.created_at)}` })
      ),
      reply.text ? el('div', { class: 'reply-text', text: reply.text }) : null,
      reply.audio ? audioCard(reply.audio, reply.audio_ms, reply.audio_peaks) : null
    )
  );
}

function replyForm(post, box) {
  const input = el('input', { type: 'text', maxlength: String(REPLY_LIMIT), placeholder: 'اكتب رداً', dir: 'auto' });
  const button = el('button', { class: 'btn primary small', type: 'button', text: 'رد' });
  const replyCount = el('span', { class: 'counter', dir: 'ltr', hidden: '' });
  input.addEventListener('input', () => {
    const used = input.value.length;
    paintCounter(replyCount, used, REPLY_LIMIT);
    const over = used > REPLY_LIMIT;
    button.disabled = over;
    button.title = over ? `النص أطول من الحد المسموح (${REPLY_LIMIT} حرفًا).` : '';
  });
  const mic = el('button', {
    class: 'btn ghost small',
    type: 'button',
    title: 'تعليق صوتي',
    'aria-label': 'تعليق صوتي',
    text: '🎙️',
  });
  let clip = null;
  const chip = el('div', { class: 'reply-audio-chip', hidden: '' });
  mic.addEventListener('click', () => {
    openAudioSheet('reply', (recorded) => {
      clip = recorded;
      chip.hidden = false;
      chip.replaceChildren(
        el('span', { class: 'audio-chip-icon', text: '🎙️' }),
        el('span', { class: 'audio-chip-dur', dir: 'ltr', text: fmtClock(recorded.durationMs) }),
        el('button', {
          class: 'btn ghost small',
          type: 'button',
          text: 'إزالة',
          onclick: () => {
            clip = null;
            chip.hidden = true;
            chip.replaceChildren();
          },
        })
      );
    });
  });
  const send = async () => {
    const text = input.value.trim();
    if (!text && !clip) return;
    button.disabled = true;
    try {
      const data = await api(`/api/posts/${post.id}/replies`, {
        method: 'POST',
        body: { text, audio_only: !!clip && !text },
      });
      if (clip) {
        try {
          const uploaded = await uploadAudio('reply', data.reply.id, clip);
          data.reply.audio = uploaded.audio;
          data.reply.audio_ms = uploaded.duration_ms;
          data.reply.audio_peaks = uploaded.peaks;
        } catch (error) {
          toast(`لم يُرفع التعليق الصوتي: ${error.message}`, true);
        }
        clip = null;
      }
      input.value = '';
      replyCount.hidden = true;
      chip.hidden = true;
      chip.replaceChildren();
      box.querySelector('.hint')?.remove();
      box.insertBefore(renderReply(data.reply), box.lastElementChild);
      post.replies += 1;
      refreshPost(post);
      await clearAudioDraft();
    } catch (error) {
      toast(error.message, true);
    } finally {
      button.disabled = false;
    }
  };
  button.addEventListener('click', send);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') send();
  });
  return el('div', { class: 'reply-form' }, chip, input, replyCount, mic, button);
}

/* ---------------- التسجيل الصوتي (منشور و رد) ---------------- */

const AUDIO_MAX_MS = 3 * 60 * 1000;
const AUDIO_DRAFT_KEY = 'lametna_audio_draft';

/** مسودة لكل وضع: المنشور، و كل محادثة على حدة. */
function audioDraftKey(mode, threadId) {
  if (mode === 'dm' && threadId) return `${AUDIO_DRAFT_KEY}_dm_${threadId}`;
  return AUDIO_DRAFT_KEY;
}

const audioRec = {
  mode: 'post',      // post أو reply أو dm
  draftKey: AUDIO_DRAFT_KEY,
  on: false,
  recorder: null,
  stream: null,
  ctx: null,
  chunks: [],
  startedAt: 0,
  timer: null,
  peaks: [],
  blob: null,
  restored: false,
  durationMs: 0,
  onDone: null,
};

function fmtClock(ms) {
  const total = Math.max(0, Math.round(ms / 1000));
  const m = Math.floor(total / 60);
  const sec = total % 60;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

/** مسودة التسجيل في IndexedDB: لو الصفحة اتقفلت في نص التسجيل ما يضيعش. */
function openDraftDb() {
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open('lametna-audio', 1);
      req.onupgradeneeded = () => req.result.createObjectStore('drafts');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function saveAudioDraft(blob, durationMs, peaks, mode, key = AUDIO_DRAFT_KEY) {
  const db = await openDraftDb();
  if (!db) return;
  try {
    const tx = db.transaction('drafts', 'readwrite');
    tx.objectStore('drafts').put({ blob, durationMs, peaks, mode, at: Date.now() }, key);
  } catch {
    /* المسودة مساعدة، مش حرجة */
  }
}

async function readAudioDraft(key = AUDIO_DRAFT_KEY) {
  const db = await openDraftDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const req = db.transaction('drafts', 'readonly').objectStore('drafts').get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function clearAudioDraft(key = AUDIO_DRAFT_KEY) {
  const db = await openDraftDb();
  if (!db) return;
  try {
    db.transaction('drafts', 'readwrite').objectStore('drafts').delete(key);
  } catch {
    /* ignore */
  }
}

function audioMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  for (const type of ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus']) {
    try {
      if (MediaRecorder.isTypeSupported(type)) return type;
    } catch {
      /* جرّب اللي بعده */
    }
  }
  return '';
}

function setAudioRecState() {
  const button = $('#audio-rec-btn');
  const label = $('#audio-rec-label');
  const timer = $('#audio-rec-timer');
  const live = $('#audio-rec-live');
  const preview = $('#audio-preview-el');
  const redo = $('#audio-redo');
  const use = $('#audio-use');
  if (!button) return;
  button.classList.toggle('on', audioRec.on);
  button.setAttribute('aria-pressed', String(audioRec.on));
  const stopLabel = audioRec.mode === 'dm' ? 'إيقاف و إرسال' : 'إيقاف و إرفاق';
  label.textContent = audioRec.on ? stopLabel : 'ابدأ التسجيل';
  timer.textContent = `${fmtClock(audioRec.on ? Date.now() - audioRec.startedAt : audioRec.durationMs)} / 3:00`;
  timer.classList.toggle('live', audioRec.on);
  live.hidden = !audioRec.on;
  const hasClip = !!audioRec.blob;
  // المعاينة و الاستخدام للمسودة المستعادة فقط؛ التسجيل الجديد بيمشي لوحده
  preview.hidden = !hasClip || audioRec.on;
  redo.hidden = !hasClip || audioRec.on;
  use.hidden = !(hasClip && audioRec.restored) || audioRec.on;
  use.textContent = audioRec.mode === 'dm' ? 'إرسال التسجيل المحفوظ' : 'استخدام التسجيل المحفوظ';
  if (hasClip && !audioRec.on && preview.src !== audioRec.url) {
    audioRec.url = URL.createObjectURL(audioRec.blob);
    preview.src = audioRec.url;
  }
}

async function openAudioSheet(mode, onDone, options = {}) {
  audioRec.mode = mode;
  audioRec.onDone = onDone;
  audioRec.draftKey = options.draftKey || audioDraftKey(mode, options.threadId);
  audioRec.blob = null;
  audioRec.url = '';
  audioRec.durationMs = 0;
  audioRec.peaks = [];
  audioRec.restored = false;
  $('#audio-sheet-title').textContent = mode === 'reply' ? 'تعليق صوتي' : mode === 'dm' ? 'رسالة صوتية' : 'تسجيل صوتي';
  $('#audio-sheet-hint').textContent =
    mode === 'dm'
      ? 'أقصى مدة 3 دقائق. عند الإيقاف تُرسل الرسالة مباشرة.'
      : mode === 'reply'
        ? 'أقصى مدة 3 دقائق. عند الإيقاف يُرفق التسجيل بالتعليق.'
        : 'أقصى مدة 3 دقائق. عند الإيقاف يُرفق التسجيل بالمنشور.';
  setAudioRecState();
  $('#audio-sheet').hidden = false;
  const draft = await readAudioDraft(audioRec.draftKey);
  if (draft && draft.mode === mode && Date.now() - (draft.at || 0) < 24 * 60 * 60 * 1000) {
    audioRec.blob = draft.blob;
    audioRec.durationMs = draft.durationMs || 0;
    audioRec.peaks = draft.peaks || [];
    audioRec.url = '';
    audioRec.restored = true;
    setAudioRecState();
    toast(`استعدنا تسجيلًا محفوظًا (${fmtClock(audioRec.durationMs)})`);
    return;
  }
  // خطوة واحدة: الضغطة على الميكروفون تبدأ التسجيل فورًا
  startAudioRecording();
}

function closeAudioSheet() {
  stopAudioRecording(true);
  const preview = $('#audio-preview-el');
  if (preview) {
    preview.pause?.();
    preview.removeAttribute('src');
  }
  $('#audio-sheet').hidden = true;
}

async function startAudioRecording() {
  if (audioRec.on) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    toast('المتصفح لا يدعم التسجيل.', true);
    return;
  }
  const mime = audioMime();
  if (!mime) {
    toast('هذا المتصفح لا يدعم تسجيل الصوت.', true);
    return;
  }
  try {
    audioRec.stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: false,
    });
  } catch (error) {
    const denied = error && (error.name === 'NotAllowedError' || error.name === 'SecurityError');
    toast(
      denied
        ? 'الميكروفون مرفوض. اسمح للمتصفح باستخدام الميكروفون من إعدادات الموقع، ثم أعد المحاولة.'
        : 'تعذّر الوصول إلى الميكروفون. تأكد أنه متصل و غير مستخدم في تطبيق آخر.',
      true
    );
    return;
  }
  audioRec.chunks = [];
  audioRec.peaks = [];
  audioRec.blob = null;
  audioRec.url = '';
  audioRec.startedAt = Date.now();
  let recorder;
  try {
    recorder = new MediaRecorder(audioRec.stream, { mimeType: mime, audioBitsPerSecond: 32000 });
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data && event.data.size) audioRec.chunks.push(event.data);
    });
    recorder.addEventListener('error', () => {
      toast('تعذّر إكمال التسجيل. أعد المحاولة.', true);
      stopAudioRecording(true);
    });
    recorder.start(1000);
  } catch (error) {
    // أي فشل في بدء التسجيل لازم يبان للمستخدم، مش يبقى زرار بلا رد فعل
    toast('تعذّر بدء التسجيل. تأكد من الميكروفون و جرّب مرة أخرى.', true);
    try {
      audioRec.stream?.getTracks().forEach((track) => track.stop());
    } catch {
      /* ignore */
    }
    audioRec.stream = null;
    audioRec.on = false;
    setAudioRecState();
    return;
  }
  audioRec.recorder = recorder;
  audioRec.on = true;
  setAudioRecState();
  // مقياس مستوى حي عشان المستخدم يشوف إن الصوت واصل
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    audioRec.ctx = new Ctx();
    audioRec.ctx.resume().catch(() => {});
    const source = audioRec.ctx.createMediaStreamSource(audioRec.stream);
    const analyser = audioRec.ctx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    audioRec.timer = setInterval(() => {
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (const value of data) {
        const diff = (value - 128) / 128;
        sum += diff * diff;
      }
      const level = Math.min(100, Math.round(Math.sqrt(sum / data.length) * 320));
      audioRec.peaks.push(level);
      const live = $('#audio-rec-live');
      if (live) {
        live.replaceChildren(
          ...audioRec.peaks.slice(-40).map((value) => el('span', { class: 'audio-bar', style: `height:${Math.max(6, value)}%` }))
        );
      }
      const timer = $('#audio-rec-timer');
      if (timer) timer.textContent = `${fmtClock(Date.now() - audioRec.startedAt)} / 3:00`;
      if (Date.now() - audioRec.startedAt >= AUDIO_MAX_MS) {
        toast('بلغت الحد الأقصى 3 دقائق، فأُوقف التسجيل.');
        stopAudioRecording();
      }
    }, 150);
  } catch {
    /* المقياس تحسين، مش أساسي */
  }
  // مسودة كل 5 ثوانٍ عشان لو الصفحة اتقفلت ما يضيعش التسجيل
  audioRec.draftTimer = setInterval(() => {
    if (!audioRec.on || !audioRec.chunks.length) return;
    saveAudioDraft(
      new Blob(audioRec.chunks, { type: mime }),
      Date.now() - audioRec.startedAt,
      audioRec.peaks.slice(-64),
      audioRec.mode,
      audioRec.draftKey
    );
  }, 5000);
}

function stopAudioRecording(discard = false) {
  if (!audioRec.on) return;
  audioRec.on = false;
  clearInterval(audioRec.timer);
  clearInterval(audioRec.draftTimer);
  try {
    if (audioRec.recorder && audioRec.recorder.state !== 'inactive') audioRec.recorder.stop();
  } catch {
    /* ignore */
  }
  try {
    audioRec.stream?.getTracks().forEach((track) => track.stop());
  } catch {
    /* ignore */
  }
  try {
    audioRec.ctx?.close();
  } catch {
    /* ignore */
  }
  audioRec.ctx = null;
  const durationMs = Date.now() - audioRec.startedAt;
  setTimeout(async () => {
    if (discard) {
      audioRec.chunks = [];
      audioRec.blob = null;
      setAudioRecState();
      return;
    }
    if (!audioRec.chunks.length) {
      toast('لم يُسجَّل أي صوت. تأكد من الميكروفون و جرّب مرة أخرى.', true);
      setAudioRecState();
      return;
    }
    audioRec.blob = new Blob(audioRec.chunks, { type: audioMime() || 'audio/webm' });
    audioRec.durationMs = Math.min(AUDIO_MAX_MS, durationMs);
    audioRec.url = '';
    setAudioRecState();
    await saveAudioDraft(audioRec.blob, audioRec.durationMs, audioRec.peaks.slice(-64), audioRec.mode, audioRec.draftKey);
    // من غير خطوة زيادة: الإيقاف بيكمّل على طول (إرسال في المحادثة، إرفاق في المنشور و الرد)
    finishAudioClip();
  }, 400);
}

$('#audio-rec-btn')?.addEventListener('click', () => {
  if (audioRec.on) stopAudioRecording();
  else startAudioRecording();
});
$('#audio-redo')?.addEventListener('click', () => {
  audioRec.blob = null;
  audioRec.url = '';
  audioRec.durationMs = 0;
  audioRec.restored = false;
  setAudioRecState();
  startAudioRecording();
});
$('#audio-cancel')?.addEventListener('click', () => closeAudioSheet());
/** التسجيل خلص: نسلّمه لصاحبه (إرسال أو إرفاق) و نقفل النافذة. */
function finishAudioClip() {
  if (!audioRec.blob) return;
  const done = audioRec.onDone;
  const clip = { blob: audioRec.blob, durationMs: audioRec.durationMs, peaks: audioRec.peaks.slice(-64) };
  audioRec.restored = false;
  closeAudioSheet();
  if (done) done(clip);
}

$('#audio-use')?.addEventListener('click', () => finishAudioClip());

/** رفع الصوت لنفس مسار الفيديو: R2 + صف في قاعدة البيانات. */
function uploadAudio(kind, ownerId, clip, onProgress) {
  return new Promise((resolve, reject) => {
    const params = new URLSearchParams({
      duration_ms: String(Math.round(clip.durationMs)),
      peaks: (clip.peaks || []).join(','),
    });
    const path =
      kind === 'reply'
        ? `/api/replies/${ownerId}/audio`
        : kind === 'dm'
          ? `/api/dm/messages/${ownerId}/audio`
          : kind === 'scheduled'
            ? `/api/scheduled/${ownerId}/audio`
            : `/api/posts/${ownerId}/audio`;
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `${path}?${params}`);
    xhr.setRequestHeader('content-type', clip.blob.type || 'audio/webm');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) onProgress((event.loaded / event.total) * 100);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          resolve({});
        }
      } else {
        let message = 'فشل رفع التسجيل.';
        try {
          message = JSON.parse(xhr.responseText).message || message;
        } catch {
          /* ignore */
        }
        reject(new Error(message));
      }
    };
    xhr.onerror = () => reject(new Error('فشل رفع التسجيل. أعد المحاولة.'));
    xhr.send(clip.blob);
  });
}

/** مشغل الصوت في التايملاين و الردود: زرار تشغيل + مدة + موجة. */
function audioCard(audioUrl, durationMs, peaksText) {
  const peaks = String(peaksText || '')
    .split(',')
    .map((value) => Number(value) || 0)
    .filter((_, index, arr) => arr.length <= 48 || index % Math.ceil(arr.length / 48) === 0);
  const bars = peaks.length ? peaks : [30, 55, 40, 70, 45, 60, 35, 50, 65, 42, 58, 38];
  const card = el('div', { class: 'audio-card' });
  const audio = el('audio', { src: audioUrl, preload: 'metadata' });
  const playBtn = el('button', { class: 'audio-play', type: 'button', 'aria-label': 'تشغيل التسجيل' });
  playBtn.append(el('span', { class: 'audio-play-icon', text: '▶' }));
  const wave = el('div', { class: 'audio-wave' });
  for (const value of bars) {
    wave.append(el('span', { class: 'audio-wave-bar', style: `height:${Math.max(12, Math.min(100, value))}%` }));
  }
  const time = el('span', { class: 'audio-dur', dir: 'ltr', text: fmtClock(durationMs || 0) });
  playBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    if (audio.paused) {
      document.querySelectorAll('audio').forEach((other) => {
        if (other !== audio) other.pause();
      });
      audio.play().catch(() => toast('تعذّر تشغيل التسجيل.', true));
    } else {
      audio.pause();
    }
  });
  audio.addEventListener('play', () => {
    playBtn.classList.add('playing');
    playBtn.querySelector('.audio-play-icon').textContent = '❚❚';
  });
  audio.addEventListener('pause', () => {
    playBtn.classList.remove('playing');
    playBtn.querySelector('.audio-play-icon').textContent = '▶';
  });
  audio.addEventListener('timeupdate', () => {
    const total = audio.duration && Number.isFinite(audio.duration) ? audio.duration * 1000 : durationMs || 0;
    const done = audio.currentTime * 1000;
    time.textContent = fmtClock(Math.max(0, total - done));
    const ratio = total ? Math.min(1, done / total) : 0;
    wave.style.setProperty('--progress', String(ratio));
  });
  audio.addEventListener('ended', () => {
    playBtn.classList.remove('playing');
    playBtn.querySelector('.audio-play-icon').textContent = '▶';
    time.textContent = fmtClock(durationMs || 0);
    wave.style.setProperty('--progress', '0');
  });
  card.append(playBtn, wave, time, audio);
  card.addEventListener('click', (event) => event.stopPropagation());
  return card;
}

/* ---------------- قائمة المنشور ---------------- */

let sheetPost = null;

/* تعديل المنشور: نفس القائمة بيفتح محرّر، و المنشور بيتحدّث في مكانه. */
let editingPost = null;

/** وقت التعديل بشكل قصير: الساعة لو النهاردة، و التاريخ لو قبله. */
function editStamp(ts) {
  if (!ts) return '';
  try {
    const date = new Date(ts);
    const time = date.toLocaleTimeString('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' });
    if (date.toDateString() === new Date().toDateString()) return time;
    return `${date.toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'long' })} — ${time}`;
  } catch {
    return timeAgo(ts);
  }
}

async function fillEditThreadOptions(post) {
  const select = $('#edit-thread');
  if (!select) return;
  select.replaceChildren(el('option', { value: '', text: 'منشور مستقل' }));
  try {
    const data = await api('/api/me/posts');
    const candidates = (data.posts || []).filter(
      (p) => p.id !== post.id && !p.parent_id && !p.repost_of
    );
    for (const candidate of candidates.slice(0, 20)) {
      const label = (candidate.text || 'منشور').replace(/\s+/g, ' ').slice(0, 50);
      select.append(el('option', { value: candidate.id, text: `${label} (#${candidate.short_code || ''})` }));
    }
    select.value = post.parent_id || '';
  } catch {
    /* لو فشل التحميل، الاختيار يفضل «منشور مستقل» */
  }
}

function openEditSheet(post) {
  editingPost = post;
  fillEditThreadOptions(post);
  const chapterBox = $('#edit-chapter-title');
  if (chapterBox) chapterBox.value = post.chapter_title || '';
  const box = $('#edit-text');
  box.value = post.text || '';
  updateEditCount();
  $('#edit-error').hidden = true;
  $('#edit-sheet').hidden = false;
  box.focus();
  try {
    box.setSelectionRange(box.value.length, box.value.length);
  } catch {
    /* بعض المتصفحات بترفض تحديد النص */
  }
}

function editLimit() {
  return editingPost && editingPost.parent_id ? POST_LIMIT : PLAIN_LIMIT;
}

function updateEditCount() {
  const box = $('#edit-text');
  const limit = editLimit();
  box.maxLength = limit;
  paintCounter($('#edit-count'), box.value.length, limit);
  const save = $('#edit-save');
  if (save) {
    const over = box.value.length > limit;
    save.disabled = over;
    save.title = over
      ? (limit === PLAIN_LIMIT ? PLAIN_TOO_LONG : `النص أطول من الحد المسموح (${limit} حرفًا).`)
      : '';
  }
}

function closeEditSheet() {
  $('#edit-sheet').hidden = true;
  editingPost = null;
}

/** يستبدل بطاقة المنشور في مكانها بعد التعديل، من غير إعادة تحميل الصفحة. */
function replacePostNode(post) {
  const node = document.querySelector(`[data-post-id="${post.id}"]`);
  if (node) {
    node.replaceWith(renderPost(post));
    return;
  }
  if (state.posts.some((p) => p.id === post.id)) renderWall();
}

$('#edit-text').addEventListener('input', updateEditCount);
$('#edit-cancel').addEventListener('click', closeEditSheet);
$('#confirm-ok').addEventListener('click', () => confirmResolve && confirmResolve(true));
$('#confirm-cancel').addEventListener('click', () => confirmResolve && confirmResolve(false));
$('#confirm-sheet').addEventListener('click', (event) => {
  if (event.target.id === 'confirm-sheet' && confirmResolve) confirmResolve(false);
});
$('#share-sheet-close').addEventListener('click', closeShareSheet);
$('#share-sheet').addEventListener('click', (event) => {
  if (event.target.id === 'share-sheet') closeShareSheet();
});
$('#edit-sheet').addEventListener('click', (event) => {
  if (event.target.id === 'edit-sheet') closeEditSheet();
});
$('#edit-save').addEventListener('click', async () => {
  const post = editingPost;
  if (!post) return;
  const text = $('#edit-text').value.trim();
  if (!text && !post.image && !post.video) {
    $('#edit-error').textContent = 'لا يمكن حفظ منشور بلا نص. أضف صورة أو فيديو أولًا.';
    $('#edit-error').hidden = false;
    return;
  }
  const button = $('#edit-save');
  button.disabled = true;
  button.textContent = 'جارٍ الحفظ…';
  try {
    const wantedParent = $('#edit-thread') ? $('#edit-thread').value : (post.parent_id || '');
    let threadChanged = false;
    if (String(wantedParent || '') !== String(post.parent_id || '')) {
      await api(`/api/posts/${post.id}/thread`, { method: 'PUT', body: { parent_id: wantedParent || null } });
      threadChanged = true;
    }
    const chapterBox = $('#edit-chapter-title');
    const editBody = { text };
    if (chapterBox) editBody.chapter_title = chapterBox.value.trim();
    const data = await api(`/api/posts/${post.id}`, { method: 'PUT', body: editBody });
    const updated = data.post;
    for (const p of state.posts) if (p.id === updated.id) Object.assign(p, updated);
    Object.assign(post, updated);
    if (post.quoted && updated.quoted) Object.assign(post.quoted, updated.quoted);
    closeEditSheet();
    replacePostNode(post);
    toast(data.unchanged && !threadChanged ? 'لا يوجد تغيير' : 'تم تعديل المنشور');
  } catch (error) {
    $('#edit-error').textContent = error.message;
    $('#edit-error').hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = 'حفظ التعديل';
  }
});

function openPostSheet(post) {
  sheetPost = post;
  $('#post-sheet-title').textContent = post.mine ? 'منشورك' : `منشور ${post.author.name}`;
  const del = $('[data-post-act="delete"]');
  del.hidden = !(post.mine || isAdmin());
  const edit = $('[data-post-act="edit"]');
  edit.hidden = !(post.mine && post.kind !== 'repost');
  const reportUserBtn = $('[data-post-act="report-user"]');
  reportUserBtn.hidden = !!post.mine || !!post.author.owner;
  $('#post-sheet').hidden = false;
}

$('#post-sheet').addEventListener('click', async (event) => {
  if (event.target.id === 'post-sheet') {
    $('#post-sheet').hidden = true;
    return;
  }
  const button = event.target.closest('[data-post-act]');
  if (!button) return;
  const act = button.dataset.postAct;
  const post = sheetPost;
  $('#post-sheet').hidden = true;
  if (act === 'cancel' || !post) return;

  if (act === 'edit') {
    openEditSheet(post);
    return;
  }
  if (act === 'report-user') {
    reportUser(post.author);
    return;
  }
  if (act === 'copy') {
    if (navigator.share) {
      await sharePost(post);
      return;
    }
    const link = postLink(post);
    try {
      await navigator.clipboard.writeText(link);
      toast('تم نسخ الرابط');
    } catch {
      toast(link);
    }
  }
  if (act === 'story') {
    try {
      await api('/api/stories', { method: 'POST', body: { kind: 'post', post_id: post.id } });
      toast('نُشر في قصتك');
      loadStories();
    } catch (error) {
      toast(error.message, true);
    }
  }
  if (act === 'save') toggleSave(post);
  if (act === 'report') {
    const reason = prompt('سبب البلاغ؟ (مثال: إساءة، سبام)', 'إساءة');
    if (!reason) return;
    try {
      await api(`/api/posts/${post.id}/report`, { method: 'POST', body: { reason } });
      toast('وصل البلاغ إلى الإدارة');
    } catch (error) {
      toast(error.message, true);
    }
  }
  if (act === 'delete') {
    if (!(await askConfirm('هل تريد حذف المنشور؟', { okText: 'حذف' }))) return;
    try {
      await api(`/api/posts/${post.id}`, { method: 'DELETE' });
      state.posts = state.posts.filter((p) => p.id !== post.id);
      renderWall();
      toast('تم الحذف');
    } catch (error) {
      toast(error.message, true);
    }
  }
});

/* ---------------- صفحة التسلسل ---------------- */

async function openThread(postId) {
  switchView('thread');
  const body = $('#thread-body');
  body.replaceChildren(el('p', { class: 'hint', text: 'جارٍ التحميل…' }));
  try {
    const data = await api(`/api/posts/${postId}`);
    body.replaceChildren();
    trackPostEvents('open', [postId]);
    const chain = data.thread?.length ? data.thread : [data.post];
    // وضع القراءة: الفصول الطويلة تتعرض بخط أكبر و عمود أضيق
    const totalChars = chain.reduce((sum, item) => sum + (item.text ? item.text.length : 0), 0);
    body.classList.toggle('reading', totalChars > 1200);
    for (let i = 0; i < chain.length; i += 1) {
      const item = chain[i];
      const node = renderPost(item, { full: true });
      node.dataset.postId = item.id;
      if (chain.length > 1) {
        const nav = el('div', { class: 'chain-nav' });
        if (i > 0) nav.append(el('button', { class: 'chain-btn', type: 'button', text: 'السابق', onclick: () => node.previousElementSibling?.scrollIntoView({ block: 'start', behavior: 'smooth' }) }));
        if (i < chain.length - 1) nav.append(el('button', { class: 'chain-btn', type: 'button', text: 'التالي', onclick: () => node.nextElementSibling?.scrollIntoView({ block: 'start', behavior: 'smooth' }) }));
        if (nav.childNodes.length) node.append(nav);
      }
      body.append(node);
      body.append(postShareRow(item));
      const links = chapterLinks(chain, i);
      if (links) body.append(links);
    }
  } catch (error) {
    body.replaceChildren(el('p', { class: 'hint', text: error.message }));
  }
}

$('#thread-back').addEventListener('click', () => switchView('timeline'));

/* ---------------- الغرف ---------------- */

/**
 * الغرف العامة تظهر في التايملاين لمتابعي المضيف أو أي عضو جوه الغرفة.
 * مفيش قايمة مفتوحة، و الغرف الخاصة ما تظهرش لأي حد.
 */
async function loadLiveRooms() {
  const bar = $('#live-rooms');
  if (!bar) return;
  try {
    const data = await api('/api/rooms/feed');
    const rooms = data.rooms || [];
    bar.hidden = rooms.length === 0;
    bar.replaceChildren();
    for (const room of rooms) {
      const card = el('div', { class: 'live-room-card' });
      card.append(
        el('span', { class: 'live-dot', 'aria-hidden': 'true' }),
        el(
          'div',
          { class: 'live-room-main' },
          el('div', { class: 'live-room-title', text: room.title || 'غرفة' }),
          el('div', { class: 'hint', text: `${room.host_name} · ${room.members || 1} داخل` })
        ),
        el('button', { class: 'btn primary small', type: 'button', text: 'دخول', onclick: () => openRoom(room.code) })
      );
      bar.append(card);
    }
  } catch {
    bar.hidden = true;
  }
}

const ROOMS_EMPTY = {
  all: 'لا توجد غرف بعد. أنشئ غرفة أو ادخل برمز.',
  live: 'لا توجد غرف مباشرة الآن. الغرف المباشرة تظهر هنا أول ما تفتح.',
  mine: 'لا توجد غرف لك الآن. أنشئ غرفة أو ادخل برمز.',
  following: 'لا توجد غرف تتابعها بعد.',
};

function roomRow(room) {
  return el(
    'div',
    { class: 'room-item' },
    el(
      'div',
      {},
      el('div', { text: room.title }),
      el('div', { class: 'hint', text: `${room.mine ? 'أنشأتها' : room.via === 'following' ? 'غرفة يتابعها ' + (room.host_name || '') : 'دخلتها'} · ${timeAgo(room.last_active_at)}` })
    ),
    el(
      'div',
      { class: 'room-item-actions' },
      el('span', { class: 'code', text: room.code }),
      el('button', { class: 'btn small', type: 'button', text: 'دخول', onclick: () => openRoom(room.code) })
    )
  );
}

/** إعادة رسم القايمة من state بس — بلا fetch */
function paintRooms() {
  const list = $('#rooms-list');
  if (!list) return;
  const filter = state.roomsFilter || 'all';
  const mine = state.roomsMine || [];
  const feed = state.roomsFeed || [];
  let items;
  if (filter === 'mine') items = mine.filter((r) => r.mine);
  else if (filter === 'live') items = feed;
  else if (filter === 'following') {
    const mineCodes = new Set(mine.map((r) => r.code));
    items = feed.filter((r) => !mineCodes.has(r.code));
  } else {
    const seen = new Set();
    items = [];
    for (const room of [...mine, ...feed]) {
      if (seen.has(room.code)) continue;
      seen.add(room.code);
      items.push(room);
    }
    items.sort((a, b) => Number(b.members > 0) - Number(a.members > 0) || (b.last_active_at || 0) - (a.last_active_at || 0));
  }
  list.replaceChildren();
  if (!items.length) {
    list.append(el('p', { class: 'hint', text: ROOMS_EMPTY[filter] || ROOMS_EMPTY.all }));
    return;
  }
  for (const room of items) list.append(roomRow(room));
}

function setRoomsFilter(filter) {
  state.roomsFilter = filter;
  for (const chip of document.querySelectorAll('.rooms-chip')) {
    const on = chip.dataset.filter === filter;
    chip.classList.toggle('is-active', on);
    chip.setAttribute('aria-selected', String(on));
  }
  paintRooms();
}

async function loadRooms() {
  loadLiveRooms();
  try {
    const [mineData, feedData] = await Promise.all([
      api('/api/rooms'),
      api('/api/rooms/feed').catch(() => ({ rooms: [] })),
    ]);
    state.rooms = mineData.rooms || [];
    state.roomsMine = mineData.rooms || [];
    state.roomsFeed = feedData.rooms || [];
    state.roomsFilter = state.roomsFilter || 'all';
    paintRooms();
  } catch (error) {
    if (error.status === 401) showLogin('انتهت الجلسة، سجّل الدخول مرة أخرى.');
    else toast(error.message, true);
  }
}

document.querySelectorAll('.rooms-chip').forEach((chip) => {
  chip.addEventListener('click', () => setRoomsFilter(chip.dataset.filter));
});

$('#create-room-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const title = $('#room-title').value.trim();
  try {
    const visibility = document.querySelector('input[name="room-visibility"]:checked')?.value || 'private';
    const data = await api('/api/rooms', {
      method: 'POST',
      body: { title: title || 'غرفة بدون اسم', visibility },
    });
    $('#room-title').value = '';
    toast(`رمز الغرفة: ${data.room.code}`);
    openRoom(data.room.code);
  } catch (error) {
    toast(error.message, true);
  }
});

/* ---------------- تسجيلات الغرف ---------------- */

function fmtDur(ms) {
  const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}

function fmtSize(bytes) {
  const value = Number(bytes) || 0;
  if (value < 1024) return `${value} بايت`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(0)} كيلو`;
  return `${(value / (1024 * 1024)).toFixed(1)} ميجا`;
}

function recordingRow(rec, { onDelete } = {}) {
  const row = el('div', { class: 'rec-row' });
  const title = rec.room_title || `غرفة ${rec.room_code}`;
  const when = notifStamp(rec.started_at);
  const meta = `${fmtDur(rec.duration_ms)} · ${fmtSize(rec.size_bytes)} · ${when}`;
  const play = el('button', { class: 'btn small', type: 'button', text: 'استماع' });
  const player = el('audio', { controls: '', preload: 'none', hidden: '' });
  const status = el('span', { class: 'hint', text: '' });

  play.addEventListener('click', async () => {
    if (player.src) {
      if (player.paused) player.play().catch(() => {});
      else player.pause();
      return;
    }
    play.disabled = true;
    status.textContent = 'جارٍ التحميل…';
    try {
      const res = await fetch(`/api/recordings/${rec.id}/audio`, { credentials: 'same-origin' });
      if (!res.ok) throw new Error('تعذّر جلب التسجيل');
      const blob = await res.blob();
      player.src = URL.createObjectURL(blob);
      player.hidden = false;
      status.textContent = '';
      player.play().catch(() => {});
    } catch (error) {
      status.textContent = error.message;
    } finally {
      play.disabled = false;
    }
  });

  const download = el('a', {
    class: 'btn ghost small',
    href: `/api/recordings/${rec.id}/audio?download=1`,
    text: 'تنزيل',
    rel: 'noopener',
  });

  const del = onDelete
    ? el('button', { class: 'btn ghost small danger', type: 'button', text: 'حذف', onclick: onDelete })
    : null;
  const parts = [
    el('div', { class: 'rec-head' }, el('strong', { text: title }), el('span', { class: 'hint', text: meta })),
    el('div', { class: 'rec-actions' }, play, download, del),
    status,
    player,
  ];
  if (rec.status === 'live') {
    parts.unshift(el('div', { class: 'hint', text: 'التسجيل لا يزال جاريًا في الغرفة' }));
  }
  row.append(...parts.filter(Boolean));
  return row;
}

async function loadRoomRecordings(code) {
  const box = $('#room-recs-list');
  const wrap = $('#room-recs');
  if (!box || !wrap) return;
  try {
    const data = await api(`/api/rooms/${code}/recordings`);
    if (!data.recordings.length) {
      wrap.hidden = true;
      return;
    }
    wrap.hidden = false;
    box.replaceChildren(...data.recordings.map((rec) => recordingRow(rec, { onDelete: () => deleteRecording(rec.id, () => loadRoomRecordings(code)) })));
  } catch {
    wrap.hidden = true;
  }
}

async function deleteRecording(id, after) {
  if (!(await askConfirm('هل تريد حذف التسجيل نهائيًا؟', { okText: 'حذف' }))) return;
  try {
    await api(`/api/recordings/${id}`, { method: 'DELETE' });
    toast('تم حذف التسجيل');
    after?.();
  } catch (error) {
    toast(error.message, true);
  }
}

async function loadMyRecordings() {
  const box = $('#my-recordings');
  if (!box) return;
  try {
    const data = await api('/api/me/recordings');
    $('#recordings-count').textContent = String(data.recordings.length);
    if (!data.recordings.length) {
      box.replaceChildren(el('p', { class: 'hint', text: 'لا توجد تسجيلات حتى الآن. إن كنت مضيفًا لغرفة، فزر «تسجيل» موجود داخل الغرفة.' }));
      return;
    }
    box.replaceChildren(
      ...data.recordings.map((rec) =>
        recordingRow(rec, { onDelete: () => deleteRecording(rec.id, loadMyRecordings) })
      )
    );
  } catch (error) {
    box.replaceChildren(el('p', { class: 'hint', text: error.message }));
  }
}

$('#rec-toggle').addEventListener('click', async () => {
  const client = state.room;
  if (!client) return;
  const button = $('#rec-toggle');
  if (client.rec.on) {
    button.disabled = true;
    try {
      await client.stopRecording();
    } catch (error) {
      toast(error.message, true);
    } finally {
      button.disabled = false;
    }
    return;
  }
  // سياق الصوت بيتعمل هنا فورًا في نفس لحظة الضغط: أندرويد بيعطّله لو اتأخر
  // لحد بعد انتظار الشبكة، و بعدها المسجل بيسجل صفر بايت.
  const Ctx = window.AudioContext || window.webkitAudioContext;
  let ctx = null;
  try {
    ctx = Ctx ? new Ctx() : null;
    if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
  } catch {
    ctx = null;
  }
  const ok = await askConfirm('سيبدأ التسجيل، وسيرى كل من في الغرفة أن التسجيل جارٍ. هل نبدأ؟', { okText: 'ابدأ', danger: false });
  if (!ok) {
    try {
      ctx?.close?.();
    } catch {
      /* ignore */
    }
    return;
  }
  button.disabled = true;
  try {
    await client.startRecording({ ctx });
    toast('بدأ التسجيل');
  } catch (error) {
    try {
      ctx?.close?.();
    } catch {
      /* ignore */
    }
    toast(error.message, true);
    showRoomNotice(error.message);
  } finally {
    button.disabled = false;
  }
});

$('#join-room-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const code = $('#join-code').value.trim().toUpperCase();
  if (!code) return;
  openRoom(code);
});

/* ---------------- الملف الشخصي ---------------- */

async function loadProfile() {
  try {
    const data = await api('/api/me');
    state.me = data.user;
    $('#profile-name').value = data.user.name;
    $('#profile-username').value = data.user.username || '';
    const handleLine = $('#profile-handle');
    if (handleLine) handleLine.textContent = data.user.username ? `@${data.user.username}` : '';
    $('#profile-bio').value = data.user.bio || '';
    $('#pf-self')?.classList.remove('is-loading');
    if ($('#pf-name')) $('#pf-name').textContent = data.user.name || '';
    if ($('#pf-bio')) $('#pf-bio').textContent = data.user.bio || 'لا توجد نبذة بعد.';
    fillAvatar($('#avatar-button'), data.user, 'large');
    const coverImg = $('#pf-cover-img');
    if (coverImg) {
      if (data.user.cover_url) {
        coverImg.src = data.user.cover_url;
        coverImg.hidden = false;
      } else {
        coverImg.removeAttribute('src');
        coverImg.hidden = true;
      }
    }
    loadMyFollowCounts();
    if (!state.profileTabsWired) {
      state.profileTabsWired = true;
      wireProfileTabs($('#pf-tabs'), $('#pf-feed'), data.user.id, 'ptab');
      loadProfileFeed($('#pf-feed'), data.user.id, 'posts');
    }
    loadPeople('');
    loadProfilePanels();
    loadVerification();
    loadInvite();
    loadMyRecordings();
  } catch (error) {
    // ما نسيبش السكيليتون عمالًا للأبد لو الطلب فشل
    $('#pf-self')?.classList.remove('is-loading');
    if (error.status === 401) showLogin('انتهت الجلسة، سجّل الدخول مرة أخرى.');
    else toast(error.message, true);
  }
}

/* رابط الدعوة: الرابط + عدد اللي انضموا + أسماؤهم */
$('#pf-edit')?.addEventListener('click', () => {
  const card = $('#profile-edit-card');
  if (!card) return;
  card.hidden = false;
  card.scrollIntoView({ block: 'start', behavior: 'smooth' });
  $('#profile-name')?.focus();
});
$('#profile-edit-close')?.addEventListener('click', () => {
  const card = $('#profile-edit-card');
  if (card) card.hidden = true;
});

/** غلاف البروفايل: تصغير في المتصفح ثم رفع. */
async function shrinkCover(file) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('لم أتمكن من قراءة الصورة.'));
    reader.onload = () => resolve(reader.result);
    reader.readAsDataURL(file);
  });
  const img = await new Promise((resolve, reject) => {
    const node = new Image();
    node.onload = () => resolve(node);
    node.onerror = () => reject(new Error('الصورة غير مقروءة.'));
    node.src = dataUrl;
  });
  const width = 1200;
  const height = 400;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const scale = Math.max(width / img.width, height / img.height);
  const w = img.width * scale;
  const h = img.height * scale;
  ctx.drawImage(img, (width - w) / 2, (height - h) / 2, w, h);
  return canvas.toDataURL('image/jpeg', 0.85);
}

$('#pf-cover-btn')?.addEventListener('click', () => $('#pf-cover-input')?.click());
$('#pf-cover-input')?.addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    toast('جارٍ تجهيز الغلاف…');
    const dataUrl = await shrinkCover(file);
    const data = await api('/api/me/cover', { method: 'PUT', body: { data_url: dataUrl } });
    if (state.me) state.me.cover_url = data.cover_url;
    const img = $('#pf-cover-img');
    if (img) {
      img.src = data.cover_url;
      img.hidden = false;
    }
    toast('تم تغيير الغلاف');
  } catch (error) {
    toast(error.message, true);
  } finally {
    event.target.value = '';
  }
});

/* ---------------- الأخبار ---------------- */

const NEWS_STATE = { category: 'top', categories: [], loading: false };

// هيكل عظمي للأخبار بدل نص «جارٍ التحميل» الطويل
function newsSkeleton(count = 5) {
  const cards = [];
  for (let i = 0; i < count; i += 1) {
    cards.push(
      el('div', { class: 'news-card skeleton-card', 'aria-hidden': 'true' },
        el('div', { class: 'sk sk-line sk-line-lg' }),
        el('div', { class: 'sk sk-line' }),
        el('div', { class: 'sk sk-line sk-line-sm' }),
        el('div', { class: 'sk sk-line sk-line-xs' })
      )
    );
  }
  return cards;
}

async function loadNews(force = false) {
  const list = $('#news-list');
  const cats = $('#news-cats');
  // الشرائح لازم تبدأ من أولها مش من نص شريحة
  if (cats) {
    cats.scrollLeft = 0;
    cats.scrollInlineStart = 0;
  }
  if (!list) return;
  if (NEWS_STATE.loading && !force) return;
  NEWS_STATE.loading = true;
  list.replaceChildren(...newsSkeleton());
  if (NEWS_STATE.category === 'trend') {
    try {
      const t = await api('/api/news/trends');
      paintNewsCategories(cats);
      await renderTrends(list, t);
    } catch (error) {
      list.replaceChildren(el('p', { class: 'hint', text: error.message }));
    } finally {
      NEWS_STATE.loading = false;
    }
    return;
  }
  try {
    const data = await api(`/api/news?category=${encodeURIComponent(NEWS_STATE.category)}`);
    NEWS_STATE.categories = data.categories || [];
    paintNewsCategories(cats);
    if (data.disabled) {
      list.replaceChildren(el('p', { class: 'hint', text: 'قسم الأخبار متوقف حاليًا.' }));
      return;
    }
    if (data.politics_off) {
      list.replaceChildren(el('p', { class: 'hint', text: 'قسم السياسة متوقف حاليًا.' }));
      return;
    }
    if (!data.items.length) {
      // أول تحميل بعد النشر: التحديث بيشتغل في الخلفية، فنجرب تاني بعد لحظات.
      list.replaceChildren(el('p', { class: 'hint', text: 'جارٍ تجهيز الأخبار…' }));
      if (!force) setTimeout(() => loadNews(true), 5000);
      else list.replaceChildren(el('p', { class: 'hint', text: 'لا توجد أخبار الآن. جرّب التحديث بعد قليل.' }));
      return;
    }
    const frag = document.createDocumentFragment();
    frag.append(el('p', { class: 'news-disclaimer', text: 'الأخبار مجمّعة من مصادر متعددة و تعبّر عن أصحابها. لا تتبنى المنصة أي وجهة نظر.' }));
    for (const item of data.items) {
      const link = el('a', { class: 'news-card', href: item.link, target: '_blank', rel: 'noopener noreferrer' });
      link.addEventListener('click', () => trackNewsClick(item.link, item.title, item.source));
      const badge = () => sourceBadge(item.source, item.source_id);
      if (item.image) {
        // كل الصور عبر وسيط عندنا: مفيش hotlink و لا Referer للمصدر.
        const img = el('img', {
          class: 'news-thumb',
          src: `/api/news/img?u=${encodeURIComponent(item.image)}`,
          alt: '',
          loading: 'lazy',
          decoding: 'async',
        });
        img.addEventListener('error', () => img.replaceWith(badge()));
        link.append(img);
      } else {
        // مفيش صورة في الـfeed: نجيب og:image من المقال (مخزّنة في D1)، و لو فشلت نعرض شعار المصدر.
        const img = el('img', {
          class: 'news-thumb',
          src: `/api/news/image?u=${encodeURIComponent(item.link)}`,
          alt: '',
          loading: 'lazy',
          decoding: 'async',
        });
        img.addEventListener('error', () => img.replaceWith(badge()));
        link.append(img);
      }
      link.append(
        el('div', { class: 'news-body' },
          el('div', { class: 'news-headline', text: item.title }),
          el('div', { class: 'news-meta' },
            el('span', { class: 'news-lang', text: item.lang === 'en' ? 'EN' : 'ع', title: item.lang === 'en' ? 'مصدر بالإنجليزية' : 'مصدر عربي' }),
            el('span', { class: 'news-source', text: item.source }),
            el('span', { text: '·' }),
            el('span', { text: timeAgo(item.published_at) })
          )
        )
      );
      frag.append(link);
    }
    list.replaceChildren(frag);
  } catch (error) {
    list.replaceChildren(el('p', { class: 'hint', text: error.message }));
  } finally {
    NEWS_STATE.loading = false;
  }
}

function paintNewsCategories(box) {
  if (!box) return;
  box.replaceChildren();
  const trendChip = el('button', {
    class: `news-chip${NEWS_STATE.category === 'trend' ? ' active' : ''}`,
    type: 'button',
    role: 'tab',
    text: 'تريند',
    'aria-selected': NEWS_STATE.category === 'trend' ? 'true' : 'false',
  });
  trendChip.addEventListener('click', () => {
    if (NEWS_STATE.category === 'trend') return;
    NEWS_STATE.category = 'trend';
    paintNewsCategories(box);
    loadNews(true);
  });
  box.append(trendChip);
  for (const cat of NEWS_STATE.categories) {
    const btn = el('button', {
      class: `news-chip${cat.id === NEWS_STATE.category ? ' active' : ''}`,
      type: 'button',
      role: 'tab',
      text: cat.label,
      'aria-selected': cat.id === NEWS_STATE.category ? 'true' : 'false',
    });
    btn.addEventListener('click', () => {
      if (NEWS_STATE.category === cat.id) return;
      NEWS_STATE.category = cat.id;
      paintNewsCategories(box);
      loadNews(true);
    });
    box.append(btn);
  }
}

async function renderTrends(list, data) {
  if (data.disabled) {
    list.replaceChildren(el('p', { class: 'hint', text: 'قسم تريند متوقف حاليًا.' }));
    return;
  }
  const frag = document.createDocumentFragment();
  // 1) الرائج عندنا من منشورات المنصة (عدد المستخدمين المختلفين)
  frag.append(el('h3', { class: 'trend-title', text: 'الرائج عندنا' }));
  try {
    const local = await api('/api/hashtags/trending');
    const items = local.items || [];
    if (!items.length) {
      frag.append(el('p', { class: 'hint', text: 'لم يكتب أحد هاشتاجًا بعد. ستظهر هنا عندما يكتب المستخدمون هاشتاجات مشتركة.' }));
    } else {
      const box = el('div', { class: 'trend-tags' });
      for (const item of items) {
        const chip = el('button', { class: 'trend-tag', type: 'button' });
        chip.append(el('span', { text: `#${item.tag}` }));
        chip.append(el('span', { class: 'trend-platform', text: `${item.users} مستخدم · ${item.posts} منشور` }));
        chip.addEventListener('click', () => openTag(item.tag));
        box.append(chip);
      }
      frag.append(box);
      if (local.window === '7d') frag.append(el('p', { class: 'hint', text: 'معروضة هاشتاجات آخر 7 أيام لعدم كفاية هاشتاجات اليوم.' }));
    }
  } catch {
    frag.append(el('p', { class: 'hint', text: 'تعذّر تحميل الرائج عندنا.' }));
  }
  const reads = data.most_read || [];
  if (reads.length) {
    frag.append(el('h3', { class: 'trend-title', text: 'الأكثر قراءة عندنا' }));
    for (const row of reads) {
      const link = el('a', { class: 'news-card', href: row.link, target: '_blank', rel: 'noopener noreferrer' });
      link.append(el('div', { class: 'news-body' },
        el('div', { class: 'news-headline', text: row.title }),
        el('div', { class: 'news-meta' },
          el('span', { class: 'news-source', text: row.source || 'لمتنا' }),
          el('span', { text: '·' }),
          el('span', { text: `${row.reads} قراءة` })
        )
      ));
      link.addEventListener('click', () => trackNewsClick(row.link, row.title, row.source));
      frag.append(link);
    }
  }
  list.replaceChildren(frag);
}

function openTrendSearch(tag) {
  const term = tag.replace(/^#/, '');
  state.searchTerm = term;
  switchView('search');
  const input = $('#search-input');
  if (input) {
    input.value = term;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

const SOURCE_COLORS = ['#1d6ff2', '#b8860b', '#d33b3b', '#1f9d55', '#6d4bd1', '#0f8b8d', '#b4521d', '#3d5a80'];
function sourceBadge(name, id) {
  const label = String(name || '').replace(/[^\p{L}\p{N}]/gu, '').slice(0, 2) || '؟';
  let hash = 0;
  for (const ch of String(id || name || '')) hash = (hash * 31 + ch.codePointAt(0)) % 997;
  const color = SOURCE_COLORS[hash % SOURCE_COLORS.length];
  const box = el('div', { class: 'news-thumb news-badge', title: name || '' });
  box.style.background = color;
  box.append(el('span', { text: label }));
  return box;
}

function trackNewsClick(link, title, source) {
  api('/api/news/click', { method: 'POST', body: { link, title, source } }).catch(() => {});
}

$('#news-refresh')?.addEventListener('click', () => loadNews(true));

// سحب لتحت للتحديث داخل قسم الأخبار
(() => {
  const list = $('#news-list');
  if (!list) return;
  let startY = 0;
  let pulling = false;
  list.addEventListener('touchstart', (event) => {
    if (window.scrollY <= 2 && event.touches.length === 1) {
      startY = event.touches[0].clientY;
      pulling = true;
    }
  }, { passive: true });
  list.addEventListener('touchmove', (event) => {
    if (!pulling) return;
    const dy = event.touches[0].clientY - startY;
    list.classList.toggle('pull-ready', dy > 70);
  }, { passive: true });
  list.addEventListener('touchend', () => {
    if (pulling && list.classList.contains('pull-ready')) loadNews(true);
    list.classList.remove('pull-ready');
    pulling = false;
  });
})();

async function renderAdminNews(body) {
  const data0 = await api('/api/admin/news');
  const data = await api('/api/admin/news');
  body.replaceChildren();
  const row = (label, key, value) => {
    const btn = el('button', {
      class: `btn small ${value ? '' : 'ghost'}`,
      type: 'button',
      text: value ? 'مفعّل' : 'متوقف',
      onclick: async () => {
        btn.disabled = true;
        try {
          await api('/api/admin/news', { method: 'POST', body: { [key]: !value } });
          toast('تم الحفظ');
          renderAdminNews(body);
        } catch (error) {
          toast(error.message, true);
          btn.disabled = false;
        }
      },
    });
    return el('div', { class: 'admin-row' }, el('div', { class: 'admin-row-main' }, el('div', { class: 'admin-row-title', text: label })), btn);
  };
  body.append(
    row('قسم الأخبار كله', 'enabled', data.settings.enabled),
    row('قسم السياسة', 'politics_enabled', data.settings.politics_enabled),
    row('قسم تريند', 'trend_enabled', data.settings.trend_enabled),
    el('p', { class: 'hint', text: 'كل مصدر له مفتاح مستقل. إيقاف مصدر يخفيه من التحديث القادم بدون حذف الأخبار الحالية.' })
  );
  for (const source of data0.sources || []) {
    const btn = el('button', {
      class: `btn small ${source.enabled ? '' : 'ghost'}`,
      type: 'button',
      text: source.enabled ? 'مفعّل' : 'متوقف',
      onclick: async () => {
        btn.disabled = true;
        try {
          await api('/api/admin/news', { method: 'POST', body: { source_id: source.id, source_enabled: !source.enabled } });
          toast('تم الحفظ');
          renderAdminNews(body);
        } catch (error) {
          toast(error.message, true);
          btn.disabled = false;
        }
      },
    });
    body.append(
      el('div', { class: 'admin-row' },
        el('div', { class: 'admin-row-main' },
          el('div', { class: 'admin-row-title' },
            el('span', { class: 'news-lang', text: source.lang === 'en' ? 'EN' : 'ع' }),
            el('span', { text: source.name })
          ),
          el('div', { class: 'hint', text: (source.cats || []).join(' · ') })
        ),
        btn
      )
    );
  }
}

/* ---------------- بروفايل مستخدم آخر ---------------- */

async function loadUserPage(userId) {
  state.userPageId = userId;
  const feed = $('#uf-feed');
  feed?.replaceChildren(el('p', { class: 'hint', text: 'جارٍ التحميل…' }));
  try {
    const data = await api(`/api/users/${userId}`);
    const { user } = data;
    $('#uf-name').textContent = user.name || '';
    const nameBadge = badgeEl(user, 'verified');
    if (nameBadge) $('#uf-name').append(nameBadge);
    $('#uf-handle').textContent = user.username ? `@${user.username}` : '';
    $('#uf-bio').textContent = user.bio || 'لا توجد نبذة.';
    const avatarBox = $('#uf-avatar');
    if (avatarBox) avatarBox.replaceChildren(avatarNode({ name: user.name, avatar_url: user.avatar_url }, 'large'));
    const cover = $('#uf-cover');
    if (cover) {
      if (user.cover_url) {
        cover.src = user.cover_url;
        cover.hidden = false;
      } else {
        cover.removeAttribute('src');
        cover.hidden = true;
      }
    }
    renderProfileStats($('#uf-stats'), {
      userId: user.id,
      following: data.following || 0,
      followers: data.followers || 0,
      posts: user.posts || 0,
      isMe: false,
    });

    const followBtn = $('#uf-follow');
    const msgBtn = $('#uf-message');
    if (data.is_me) {
      followBtn.hidden = true;
      msgBtn.hidden = true;
    } else {
      followBtn.hidden = false;
      msgBtn.hidden = false;
      const paint = () => {
        followBtn.textContent = data.is_following ? 'متابَع' : 'متابعة';
        followBtn.className = `btn ${data.is_following ? 'ghost' : 'primary'}`;
      };
      paint();
      followBtn.onclick = async () => {
        followBtn.disabled = true;
        try {
          const res = await api(`/api/users/${user.id}/follow`, {
            method: 'POST',
            body: { action: data.is_following ? 'unfollow' : 'follow' },
          });
          data.is_following = res.is_following;
          data.followers = res.followers;
          paint();
          renderProfileStats($('#uf-stats'), {
            userId: user.id,
            following: data.following || 0,
            followers: data.followers || 0,
            posts: user.posts || 0,
            isMe: false,
          });
          /* طلب الإشعارات بعد أول منشور فقط، مش بعد المتابعة */
        } catch (error) {
          toast(error.message, true);
        } finally {
          followBtn.disabled = false;
        }
      };
      msgBtn.onclick = () => {
        switchView('messages');
        startDmWith(user.id).catch(() => {});
      };
    }

    if (!state.userTabsWired) {
      state.userTabsWired = true;
      wireProfileTabs($('#uf-tabs'), $('#uf-feed'), userId, 'utab');
    }
    loadProfileFeed($('#uf-feed'), user.id, 'posts');
  } catch (error) {
    feed?.replaceChildren(el('p', { class: 'hint', text: error.message }));
  }
}

$('#user-back')?.addEventListener('click', () => switchView(state.viewBeforeUser || 'timeline'));

async function loadInvite() {
  const link = $('#invite-link');
  const countBox = $('#invite-count');
  if (!link || !countBox) return;
  try {
    const data = await api('/api/me/invite');
    link.value = data.link;
    countBox.textContent = data.count ? `${data.count}` : '0';
    const toggle = $('#invite-people-toggle');
    const list = $('#invite-people');
    if (data.count && data.invitees.length) {
      toggle.hidden = false;
      toggle.textContent = `عرض المنضمين (${data.count})`;
      list.replaceChildren(
        ...data.invitees.map((person) =>
          el(
            'div',
            { class: 'person' },
            avatarNode({ name: person.name, avatar_url: person.avatar }, 'tiny'),
            el(
              'div',
              { class: 'person-name' },
              el('span', { text: person.name }),
              el('span', { class: 'post-time', text: ` · ${notifStamp(person.joined_at)}` })
            )
          )
        )
      );
    } else {
      toggle.hidden = true;
      list.hidden = true;
    }
  } catch (error) {
    link.value = '';
    countBox.textContent = '—';
  }
}

/* التوثيق: الحالة محسوبة من نهاية المدة في السيرفر في كل قراءة */
function fmtDate(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' });
  } catch {
    return '';
  }
}

function priceText(plan) {
  if (plan.price_egp == null) return 'لم يُحدَّد السعر بعد';
  return `${plan.price_egp} جنيه`;
}

async function loadVerifyPlans() {
  const select = $('#verify-plan');
  const field = $('#verify-plan-field');
  if (!select) return [];
  try {
    const { plans } = await api('/api/verify/plans');
    select.replaceChildren(
      ...plans.map((plan) =>
        el('option', { value: String(plan.months), text: `${plan.label} — ${priceText(plan)}` })
      )
    );
    field.hidden = !plans.length;
    return plans;
  } catch {
    field.hidden = true;
    return [];
  }
}

async function loadVerification() {
  const line = $('#verify-line');
  const flag = $('#verify-flag');
  const requestBtn = $('#verify-request');
  const renewBtn = $('#verify-renew');
  if (!line) return;
  try {
    await loadVerifyPlans();
    const { verification } = await api('/api/verify/me');
    flag.hidden = verification.status !== 'active';
    requestBtn.hidden = !verification.can_request;
    renewBtn.hidden = !(verification.status === 'active' || verification.status === 'expired');
    line.classList.toggle('warn', !!verification.expiring_soon || verification.status === 'expired');
    const planField = $('#verify-plan-field');
    if (verification.status === 'owner') {
      if (planField) planField.hidden = true;
      flag.hidden = false;
      requestBtn.hidden = true;
      renewBtn.hidden = true;
      line.textContent = 'حساب صاحب الموقع — موثّق دائمًا، لا يحتاج طلبًا ولا تجديدًا، ولا يُحتسب في أي رقم أو قائمة للمستخدمين.';
      return;
    }
    if (planField) planField.hidden = false;
    if (verification.status === 'active' && verification.expiring_soon) {
      line.textContent = `ينتهي التوثيق بعد ${verification.days_left} يوم (${fmtDate(verification.period_end)}). جدّده كي لا تختفي الشارة.`;
    } else if (verification.status === 'active') {
      line.textContent = `التوثيق سارٍ — يتبقى ${verification.days_left} يوم (ينتهي في ${fmtDate(verification.period_end)}).`;
    } else if (verification.status === 'requested') {
      line.textContent = 'طلبك في انتظار موافقة الإدارة.';
    } else if (verification.status === 'expired') {
      line.textContent = `التوثيق انتهى في ${fmtDate(verification.period_end)} و الشارة اختفت. جدّده و ستعود الشارة.`;
    } else if (verification.status === 'rejected') {
      line.textContent = 'تم رفض الطلب. يمكنك تقديمه مرة أخرى إذا تغيّرت الأسباب.';
    } else if (verification.status === 'canceled') {
      line.textContent = 'تم إيقاف التوثيق. يمكنك تقديم طلب جديد.';
    } else {
      line.textContent = 'التوثيق غير مفعّل. اطلبه وتراجعه الإدارة.';
    }
  } catch (error) {
    line.textContent = 'لم أتمكن من جلب حالة التوثيق.';
  }
}

async function requestVerificationFromProfile() {
  try {
    const months = Number($('#verify-plan')?.value) || 1;
    await api('/api/verify/request', { method: 'POST', body: { months } });
    await loadVerification();
    toast('وصل طلبك للإدارة');
  } catch (error) {
    toast(error.message, true);
  }
}

$('#verify-request').addEventListener('click', requestVerificationFromProfile);
$('#verify-renew').addEventListener('click', requestVerificationFromProfile);

const statBox = (value, label) =>
  el('div', { class: 'stat' }, el('b', { text: String(value ?? 0) }), el('span', { text: label }));

async function loadProfilePanels() {
  loadPrivacyPanel();
  loadNotifyPanel();
  try {
    const [mine, saved, blocks] = await Promise.all([
      api('/api/me/posts'),
      api('/api/me/saved'),
      api('/api/me/blocks'),
    ]);
    $('#my-posts').replaceChildren(...(mine.posts.length ? mine.posts.map((p) => miniPost(p)) : [el('p', { class: 'hint', text: 'لا توجد منشورات' })]));
    $('#my-saved').replaceChildren(...(saved.posts.length ? saved.posts.map((p) => miniPost(p)) : [el('p', { class: 'hint', text: 'لا توجد محفوظات' })]));
    $('#my-blocks').replaceChildren(
      ...(blocks.blocked.length
        ? blocks.blocked.map((user) =>
            el(
              'div',
              { class: 'person' },
              avatarNode(user, 'tiny'),
              el('div', { class: 'person-name', text: user.name }),
              el('button', {
                class: 'btn small',
                type: 'button',
                text: 'إلغاء الحجب',
                onclick: async () => {
                  await api(`/api/users/${user.id}/block`, { method: 'DELETE' }).catch(() => {});
                  loadProfilePanels();
                },
              })
            )
          )
        : [el('p', { class: 'hint', text: 'لا يوجد محجوبون' })])
    );
  } catch {
    /* صامت */
  }
}

function miniPost(post) {
  return el(
    'div',
    { class: 'mini-post', onclick: () => openThread(post.id) },
    el('div', { class: 'mini-text', text: post.text || (post.kind === 'repost' ? 'إعادة نشر' : '') }),
    el('div', { class: 'post-time', text: timeAgo(post.created_at) })
  );
}

let peopleTimer = null;
$('#people-search').addEventListener('input', (event) => {
  clearTimeout(peopleTimer);
  const value = event.target.value;
  peopleTimer = setTimeout(() => loadPeople(value), 250);
});

async function loadPeople(query) {
  try {
    const data = await api(`/api/people?q=${encodeURIComponent(query || '')}`);
    const list = $('#people-list');
    list.replaceChildren();
    if (!data.people.length) {
      list.append(el('p', { class: 'hint', text: 'لا توجد نتائج' }));
      return;
    }
    for (const person of data.people) {
      list.append(
        el(
          'div',
          { class: 'person' },
          avatarNode(person, 'tiny'),
          el(
            'div',
            { class: 'person-body' },
            el('div', { class: 'person-name', text: person.name }),
            el('div', { class: 'person-handle', text: person.username ? `@${person.username}` : '' }),
            el('div', { class: 'person-bio', text: person.bio || '' })
          ),
          el('button', {
            class: 'btn small ghost',
            type: 'button',
            text: 'حجب',
            onclick: async () => {
              if (!(await askConfirm(`هل تحجب ${person.name}؟ لن ترى منشوراته.`, { okText: 'حجب' }))) return;
              try {
                await api(`/api/users/${person.id}/block`, { method: 'POST' });
                toast('تم الحجب');
                loadProfilePanels();
                loadWall(true);
              } catch (error) {
                toast(error.message, true);
              }
            },
          })
        )
      );
    }
  } catch {
    /* صامت */
  }
}

$('#invite-copy').addEventListener('click', async () => {
  const link = $('#invite-link');
  if (!link.value) return;
  try {
    await navigator.clipboard.writeText(link.value);
    toast('تم نسخ رابط الدعوة');
  } catch {
    link.select();
    toast('انسخ الرابط من الحقل', true);
  }
});

$('#invite-share').addEventListener('click', async () => {
  const link = $('#invite-link');
  if (!link.value) return;
  if (navigator.share) {
    try {
      await navigator.share({ title: 'لمتنا', text: 'انضم إلى لمتنا', url: link.value });
      return;
    } catch {
      /* المستخدم قفل قائمة المشاركة */
    }
  }
  $('#invite-copy').click();
});

$('#invite-people-toggle').addEventListener('click', () => {
  const list = $('#invite-people');
  list.hidden = !list.hidden;
});

$('#profile-save').addEventListener('click', async () => {
  const button = $('#profile-save');
  button.disabled = true;
  try {
    const data = await api('/api/me', {
      method: 'PATCH',
      body: {
        display_name: $('#profile-name').value,
        username: $('#profile-username').value,
        bio: $('#profile-bio').value,
      },
    });
    state.me = { ...state.me, ...data.user };
    const handleLine = $('#profile-handle');
    if (handleLine) handleLine.textContent = data.user.username ? `@${data.user.username}` : '';
    toast('تم الحفظ');
  } catch (error) {
    toast(error.message, true);
  } finally {
    button.disabled = false;
  }
});

$('#avatar-button').addEventListener('click', () => $('#avatar-input').click());

$('#avatar-input').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const dataUrl = await shrinkImage(file, 320);
    const data = await api('/api/me/avatar', { method: 'PUT', body: { data_url: dataUrl } });
    avatarVersions.set(state.me.id, data.avatar_version);
    state.me.avatar = `/api/avatar/${state.me.id}?v=${data.avatar_version}`;
    fillAvatar($('#avatar-button'), state.me, 'large');
    toast('تم تغيير الصورة');
    loadWall(false);
  } catch (error) {
    toast(error.message, true);
  } finally {
    event.target.value = '';
  }
});

function shrinkImage(file, size) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) return reject(new Error('اختر صورة.'));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('لم أتمكن من قراءة الصورة.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('الصورة غير صالحة. اختر صورة أخرى.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const side = Math.min(img.width, img.height);
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
        resolve(canvas.toDataURL('image/jpeg', 0.86));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

$('#delete-account').addEventListener('click', async () => {
  const answer = prompt('اكتب رمزك للتأكيد. سيُحذف الحساب نهائيًا.');
  if (!answer) return;
  if (!(await askConfirm('هل أنت متأكد؟ لا رجعة في ذلك.', { okText: 'حذف' }))) return;
  try {
    await api('/api/me', { method: 'DELETE', body: { code: answer } });
    state.me = null;
    showLogin('تم حذف حسابك.');
  } catch (error) {
    toast(error.message, true);
  }
});

$('#logout').addEventListener('click', async () => {
  try {
    await api('/api/session', { method: 'DELETE' });
  } catch {
    /* ignore */
  }
  state.me = null;
  showLogin();
});

/* ---------------- الإدارة ---------------- */

async function loadAdmin() {
  if (!isAdmin()) return switchView('timeline');
  try {
    const data = await api('/api/admin/stats');
    const s = data.stats;
    $('#admin-stats').replaceChildren(
      statBox(s.users, 'المستخدمون'),
      statBox(s.posts, 'منشورات'),
      statBox(s.rooms, 'غرف'),
      statBox(s.reports, 'بلاغات مفتوحة')
    );
  } catch (error) {
    toast(error.message, true);
  }
  renderAdminTab(state.adminTab);
}

$('#admin-tabs').addEventListener('click', (event) => {
  const button = event.target.closest('[data-admin]');
  if (!button) return;
  state.adminTab = button.dataset.admin;
  for (const seg of $$('.seg')) seg.classList.toggle('active', seg.dataset.admin === state.adminTab);
  renderAdminTab(state.adminTab);
});

async function renderAdminTab(tab) {
  const body = $('#admin-body');
  body.replaceChildren(el('p', { class: 'hint', text: 'جارٍ التحميل…' }));
  try {
    if (tab === 'users') return renderAdminUsers(body);
    if (tab === 'posts') return renderAdminPosts(body);
    if (tab === 'reports') return renderAdminReports(body);
    if (tab === 'rooms') return renderAdminRooms(body);
    if (tab === 'verifications') return renderAdminVerifications(body);
    if (tab === 'contact') return renderAdminContact(body);
    if (tab === 'news') return renderAdminNews(body);
    if (tab === 'insights') return renderAdminInsights(body);
  } catch (error) {
    body.replaceChildren(el('p', { class: 'hint', text: error.message }));
  }
}

const BADGE_OPTIONS = [
  ['', 'بدون شارة'],
  ['verified', 'موثّق (أزرق)'],
  ['official', 'رسمي (ذهبي)'],
  ['admin', 'إدارة (أحمر)'],
  ['founder', 'مؤسس (أخضر)'],
];

async function renderAdminUsers(body) {
  const params = new URLSearchParams();
  if (state.adminQuery) params.set('q', state.adminQuery);
  if (state.adminBadge) params.set('badge', state.adminBadge);
  const data = await api(`/api/admin/users${params.toString() ? `?${params}` : ''}`);
  body.replaceChildren();

  const search = el('input', {
    type: 'search',
    class: 'admin-search',
    placeholder: 'بحث بالاسم أو اسم المستخدم',
    'aria-label': 'بحث عن مستخدم',
  });
  search.value = state.adminQuery || '';
  let searchTimer = null;
  search.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.adminQuery = search.value.trim();
      renderAdminUsers(body);
    }, 350);
  });

  const filter = el('select', { class: 'admin-badge-filter', 'aria-label': 'تصفية حسب الشارة' });
  for (const [value, label] of [['', 'كل الشارات'], ...BADGE_OPTIONS]) {
    const option = el('option', { value, text: label });
    if ((state.adminBadge || '') === value) option.selected = true;
    filter.append(option);
  }
  filter.addEventListener('change', () => {
    state.adminBadge = filter.value;
    renderAdminUsers(body);
  });

  body.append(el('div', { class: 'admin-badges-bar' }, search, filter));

  // قايمة الحسابات المسموح لها بالسلاسل (صلاحية داخلية، مش شارة ظاهرة)
  try {
    const writers = await api('/api/admin/series-writers');
    const names = (writers.writers || []).map((w) => w.display_name).filter(Boolean);
    body.append(el('p', {
      class: 'hint admin-writers',
      text: names.length ? `مسموح لهم بالسلاسل (${names.length}): ${names.join(' · ')}` : 'لا يوجد حساب مسموح له بالسلاسل حتى الآن.',
    }));
  } catch {
    /* القايمة مش حرجة */
  }

  if (!data.users.length) {
    body.append(el('p', { class: 'hint', text: 'لا يوجد مستخدمون مطابقون لهذا البحث.' }));
  }

  for (const user of data.users) {
    const statusLabel = user.status === 'banned' ? 'موقوف نهائيًا' : user.status === 'suspended' ? 'موقوف مؤقتًا' : 'نشط';
    const currentBadge = user.badge || '';
    const isOfficial = user.username === 'lametna';
    const isSelf = state.me && state.me.id === user.id;

    const badgeSelect = el('select', {
      class: `badge-select b-${currentBadge || 'none'}`,
      'aria-label': `شارة ${user.display_name}`,
      title: isOfficial ? 'حساب المنصة الرسمي، شارتة مقفولة.' : 'اختر شارة الحساب',
    });
    for (const [value, label] of BADGE_OPTIONS) {
      const option = el('option', { value, text: label });
      if (value === currentBadge) option.selected = true;
      badgeSelect.append(option);
    }
    if (isOfficial) badgeSelect.disabled = true;
    badgeSelect.addEventListener('change', () => {
      // نفس القيمة المعروضة = مفيش تغيير حقيقي، فما بنبعتش طلب (عشان ما نقلبش NULL بـ '').
      if (badgeSelect.value === currentBadge) return;
      adminBadgeSet(user.id, badgeSelect.value, badgeSelect);
    });

    body.append(
      el(
        'div',
        { class: 'admin-row column' },
        el(
          'div',
          { class: 'admin-row-head' },
          avatarNode({ id: user.id, name: user.display_name, avatar: user.has_avatar ? `/api/avatar/${user.id}` : null }, 'tiny'),
          el(
            'div',
            { class: 'admin-row-main' },
            el(
              'div',
              { class: 'admin-row-title' },
              el('span', { text: user.display_name }),
              badgeEl({ badge: currentBadge, verified: user.verified }),
              user.role === 'admin' ? el('span', { class: 'badge', text: 'مشرف' }) : null
            ),
            el('div', { class: 'hint', text: `${statusLabel} · ${user.posts} منشور · ${timeAgo(user.created_at)}` })
          ),
          badgeSelect
        ),
        isOfficial
          ? el('p', { class: 'hint official-note', text: 'حساب المنصة الرسمي: الشارة مقفولة و لا يمكن إيقافه أو حذفه.' })
          : null,
        el(
          'div',
          { class: 'admin-actions' },
          isSelf
            ? el('span', { class: 'hint', text: 'هذا حسابك: لا يمكن إيقافه أو حظره من هنا.' })
            : el('button', {
                class: 'btn small',
                type: 'button',
                text: user.status === 'suspended' ? 'إلغاء الإيقاف' : 'إيقاف مؤقت',
                onclick: () => adminUserSet(user.id, { status: user.status === 'suspended' ? 'active' : 'suspended' }),
              }),
          isSelf
            ? null
            : el('button', {
                class: 'btn small danger',
                type: 'button',
                text: user.status === 'banned' ? 'فك الحظر' : 'حظر',
                onclick: () => adminUserSet(user.id, { status: user.status === 'banned' ? 'active' : 'banned' }),
              }),
          isSelf
            ? null
            : el('button', {
                class: 'btn small',
                type: 'button',
                text: user.role === 'admin' ? 'إزالة الإدارة' : 'اجعله مشرفًا',
                onclick: () => adminUserSet(user.id, { role: user.role === 'admin' ? 'user' : 'admin' }),
              }),
          el('button', {
            class: `btn small${user.can_series ? ' primary' : ''}`,
            type: 'button',
            text: user.can_series ? 'السلاسل: مسموح' : 'السلاسل: موقوف',
            title: user.can_series ? 'إيقاف السماح بالسلاسل و النصوص الطويلة لهذا الحساب' : 'السماح لهذا الحساب بالسلاسل و النصوص الطويلة',
            onclick: async () => {
              try {
                await api(`/api/admin/users/${user.id}/series`, { method: 'POST', body: { enabled: !user.can_series } });
                toast(user.can_series ? 'تم إيقاف السماح بالسلاسل' : 'تم السماح بالسلاسل');
                renderAdminUsers(body);
              } catch (error) {
                toast(error.message, true);
              }
            },
          })
        )
      )
    );
  }

  try {
    const log = await api('/api/admin/badges/log');
    if (log.entries.length) {
      const list = el('div', { class: 'badge-log' });
      for (const entry of log.entries.slice(0, 20)) {
        const from = entry.old_badge ? BADGE_TITLES[entry.old_badge] || entry.old_badge : 'بدون شارة';
        const to = entry.new_badge ? BADGE_TITLES[entry.new_badge] || entry.new_badge : 'بدون شارة';
        list.append(
          el('div', { class: 'badge-log-row' },
            el('span', { class: 'badge-log-text', text: `${entry.actor_name} غيّر شارة ${entry.target_name}: ${from} ← ${to}` }),
            el('span', { class: 'hint', text: timeAgo(entry.created_at) }),
            el('button', {
              class: 'btn ghost small',
              type: 'button',
              text: 'إرجاع الشارة السابقة',
              onclick: (event) => {
                event.currentTarget.disabled = true;
                adminBadgeSet(entry.target_id, entry.old_badge || '');
              },
            })
          )
        );
      }
      body.append(el('h3', { class: 'admin-subtitle', text: 'آخر تغييرات الشارات' }), list);
    }
  } catch (error) {
    // السجل اختياري: فشله لا يمنع إدارة المستخدمين.
  }
}

async function adminBadgeSet(userId, badge, select) {
  if (select) select.disabled = true;
  try {
    await api(`/api/admin/users/${userId}`, { method: 'POST', body: { badge } });
    toast('تم حفظ الشارة');
  } catch (error) {
    toast(error.message, true);
  }
  renderAdminUsers($('#admin-body'));
}

async function adminUserSet(userId, patch) {
  try {
    await api(`/api/admin/users/${userId}`, { method: 'POST', body: patch });
    toast('تم الحفظ');
    renderAdminTab('users');
  } catch (error) {
    toast(error.message, true);
  }
}

async function renderAdminPosts(body) {
  const data = await api('/api/admin/posts');
  body.replaceChildren();
  if (!data.posts.length) return body.append(el('p', { class: 'hint', text: 'لا توجد منشورات' }));
  for (const post of data.posts) {
    body.append(
      el(
        'div',
        { class: 'admin-row column' },
        el('div', { class: 'admin-row-main' },
          el('div', { class: 'admin-row-title' }, el('span', { text: post.author_name }), post.pinned ? el('span', { class: 'badge', text: 'مثبت' }) : null, post.hidden ? el('span', { class: 'badge', text: 'مخفي' }) : null),
          el('div', { class: 'admin-text', text: post.text || '—' }),
          el('div', { class: 'hint', text: `${timeAgo(post.created_at)}${post.open_reports ? ` · ${post.open_reports} بلاغ` : ''}` })
        ),
        el('div', { class: 'admin-actions' },
          el('button', { class: 'btn small', type: 'button', text: post.pinned ? 'إلغاء التثبيت' : 'تثبيت', onclick: () => adminPostAct(post.id, { pinned: !post.pinned }) }),
          el('button', { class: 'btn small', type: 'button', text: post.hidden ? 'إظهار' : 'إخفاء', onclick: () => adminPostAct(post.id, { hidden: !post.hidden }) }),
          el('button', { class: 'btn small danger', type: 'button', text: 'حذف', onclick: () => adminPostAct(post.id, { delete: true }) })
        )
      )
    );
  }
}

async function adminPostAct(postId, body) {
  try {
    await api(`/api/admin/posts/${postId}`, { method: 'POST', body });
    toast('تم التنفيذ');
    renderAdminTab('posts');
  } catch (error) {
    toast(error.message, true);
  }
}

async function renderAdminInsights(body) {
  const data = await api('/api/admin/insights');
  body.replaceChildren();
  const t = data.totals;
  const cell = (label, value) =>
    el('div', { class: 'stat-cell' },
      el('span', { class: 'stat-value', text: String(value) }),
      el('span', { class: 'stat-label', text: label }));

  body.append(
    el('div', { class: 'card insights-card' },
      el('h3', { class: 'card-title', text: 'أرقام الموقع' }),
      el('div', { class: 'stats' },
        cell('حسابات', t.users),
        cell('منشورات', t.posts),
        cell('ردود', t.replies),
        cell('إعجابات', t.likes),
        cell('رسائل خاصة', t.messages),
        cell('رسائل «اتصل بنا»', t.contact_total),
        cell('رسائل لم تُقرأ', t.contact_unread),
        cell('غرف مفتوحة الآن', t.rooms_open)
      ),
      el('p', { class: 'hint', text: data.notes.owner_excluded })
    ),
    el('div', { class: 'card insights-card' },
      el('h3', { class: 'card-title', text: 'حسابات جديدة آخر 30 يومًا' }),
      barChart(data.series.accounts.map((row) => ({ label: dayLabel(row.day), value: row.count })), { label: 'حسابات جديدة يوميًا', labelEvery: 5 })
    ),
    el('div', { class: 'card insights-card' },
      el('h3', { class: 'card-title', text: 'منشورات آخر 30 يومًا' }),
      barChart(data.series.posts.map((row) => ({ label: dayLabel(row.day), value: row.count })), { label: 'منشورات يوميًا', labelEvery: 5 })
    ),
    el('div', { class: 'card insights-card' },
      el('h3', { class: 'card-title', text: 'ردود وإعجابات آخر 30 يومًا' }),
      barChart(data.series.replies.map((row, i) => ({
        label: dayLabel(row.day),
        value: row.count,
        second: data.series.likes[i]?.count || 0,
      })), { label: 'ردود وإعجابات يوميًا', labelEvery: 5 }),
      el('p', { class: 'hint', text: 'العمود الفاتح: ردود. الجزء الغامق داخله: إعجابات. المحور من اليمين (الأقدم) إلى اليسار (الأحدث).' })
    ),
    el('div', { class: 'card insights-card' },
      el('h3', { class: 'card-title', text: 'أسبوعيًا: آخر 8 أسابيع' }),
      barChart(data.weekly.accounts.map((row, i) => ({
        label: row.weeks_ago === 0 ? 'هذا' : String(row.weeks_ago),
        value: row.count,
        second: data.weekly.posts[i]?.count || 0,
      })), { label: 'حسابات ومنشورات أسبوعيًا' }),
      el('p', { class: 'hint', text: 'العمود الفاتح: حسابات جديدة. الجزء الغامق داخله: منشورات. المحور من اليمين (الأقدم) إلى اليسار (الأحدث)، والأرقام أسفل الأعمدة عدد الأسابيع إلى الوراء و«هذا» هو الأسبوع الحالي.' })
    ),
    el('div', { class: 'card insights-card' },
      el('h3', { class: 'card-title', text: 'النشِطون' }),
      el('div', { class: 'stats' },
        cell('نشِطوا آخر 7 أيام', data.active.last7),
        cell('نشِطوا آخر 30 يومًا', data.active.last30)
      ),
      el('p', { class: 'hint', text: 'النشيط من نشر أو ردّ أو أعجَب في المدة.' })
    ),
    el('div', { class: 'card insights-card' },
      el('h3', { class: 'card-title', text: 'أكثر المنشورات تفاعلًا' }),
      data.top_posts.length
        ? el('div', { class: 'insight-list' }, ...data.top_posts.map((post) =>
            el('div', { class: 'insight-row' },
              el('div', { class: 'insight-main' },
                el('div', { class: 'admin-text', text: (post.text || '').slice(0, 140) || '—' }),
                el('div', { class: 'hint', text: `${post.display_name} · ${timeAgo(post.created_at)}` })
              ),
              el('div', { class: 'insight-value', text: String(post.engagement) })
            )))
        : el('p', { class: 'hint', text: 'لا منشورات بعد' }),
      el('p', { class: 'hint', text: 'التفاعل هنا: إعجابات + ردود + إعادة نشر.' })
    ),
    el('div', { class: 'card insights-card' },
      el('h3', { class: 'card-title', text: 'الغرف' }),
      el('div', { class: 'stats' },
        cell('فُتحت آخر 30 يومًا', t.rooms_new),
        cell('استُخدمت فعلًا', t.rooms_used)
      ),
      data.top_rooms.length
        ? el('div', { class: 'insight-list' }, ...data.top_rooms.map((room) =>
            el('div', { class: 'insight-row' },
              el('div', { class: 'insight-main' },
                el('div', { class: 'admin-text', text: room.title || room.code }),
                el('div', { class: 'hint', text: `آخر نشاط ${timeAgo(room.last_active_at)}` })
              ),
              el('div', { class: 'insight-value', text: room.code })
            )))
        : el('p', { class: 'hint', text: 'لا غرف بعد' }),
      el('p', { class: 'hint', text: 'الغرفة «استُخدمت» إذا تجاوز نشاطها دقيقة بعد فتحها.' })
    ),
    el('div', { class: 'card insights-card' },
      el('h3', { class: 'card-title', text: 'تعبئة وسوم المنشورات القديمة' }),
      el('p', { class: 'hint', text: 'يعيد قراءة كل المنشورات الحيّة ويسجّل وسومها. آمن أن يعمل أكثر من مرة.' }),
      el('button', {
        class: 'btn small', type: 'button', text: 'شغّل التعبئة',
        onclick: async (event) => {
          event.target.disabled = true;
          try {
            const res = await api('/api/admin/tags/backfill', { method: 'POST', body: {} });
            toast(`قُرئ ${res.scanned} منشورًا، وأُضيف ${res.inserted} وسمًا`);
          } catch (error) {
            toast(error.message, true);
          } finally {
            event.target.disabled = false;
          }
        },
      })
    )
  );
}

async function renderAdminContact(body) {
  const data = await api('/api/admin/contact');
  body.replaceChildren();
  if (!data.messages.length) {
    return body.append(el('p', { class: 'hint', text: 'لا توجد رسائل' }));
  }
  for (const message of data.messages) {
    body.append(
      el(
        'div',
        { class: 'admin-row column' },
        el('div', { class: 'admin-row-main' },
          el('div', { class: 'admin-text', text: message.body }),
          el('div', {
            class: 'hint',
            text: `${timeAgo(message.created_at)}${message.read_at ? ' · مقروءة' : ' · جديدة'}`,
          })
        ),
        el('div', { class: 'admin-actions' },
          message.read_at
            ? null
            : el('button', { class: 'btn small', type: 'button', text: 'علّمها مقروءة', onclick: () => contactAction(message.id, 'read') }),
          el('button', { class: 'btn small danger', type: 'button', text: 'احذف', onclick: () => contactAction(message.id, 'delete') })
        )
      )
    );
  }
}

async function contactAction(id, action) {
  try {
    await api(`/api/admin/contact/${id}/${action}`, { method: 'POST', body: {} });
    toast('تم الحفظ');
    renderAdminTab('contact');
  } catch (error) {
    toast(error.message, true);
  }
}

async function renderAdminReports(body) {
  const data = await api('/api/admin/reports');
  body.replaceChildren();
  if (!data.reports.length) return body.append(el('p', { class: 'hint', text: 'لا توجد بلاغات مفتوحة' }));
  for (const report of data.reports) {
    const isUser = !!report.is_user_report;
    const target = report.target_name || 'حساب محذوف';
    const targetHandle = report.target_username ? ` (@${report.target_username})` : '';
    const openCount = report.target_open_reports || 0;
    const totalCount = report.target_total_reports || openCount;
    const reporter = `${report.reporter_name}${report.reporter_username ? ` (@${report.reporter_username})` : ''}`;
    body.append(
      el(
        'div',
        { class: 'admin-row column' },
        el('div', { class: 'admin-row-main' },
          el('div', {
            class: 'admin-row-title',
            text: `${isUser ? 'بلاغ عن حساب' : 'بلاغ عن منشور'} · ${target}${targetHandle}`,
          }),
          el('div', {
            class: 'admin-text',
            text: isUser
              ? `السبب: ${report.reason}${report.note ? ` — ${report.note}` : ''}`
              : `${report.reason}: ${report.post_text || '—'}`,
          }),
          el('div', {
            class: 'hint',
            text: `عدد البلاغات على نفس الحساب: ${openCount} مفتوح من ${totalCount}`,
          }),
          el('div', { class: 'hint', text: `بلّغ: ${reporter} · ${timeAgo(report.created_at)}` })
        ),
        el('div', { class: 'admin-actions' },
          el('button', { class: 'btn small', type: 'button', text: 'تجاهل', onclick: () => resolveReport(report.id, 'dismiss') }),
          isUser ? null : el('button', { class: 'btn small', type: 'button', text: 'احذف المنشور', onclick: () => resolveReport(report.id, 'remove_post') }),
          el('button', {
            class: 'btn small danger',
            type: 'button',
            text: isUser ? 'احظر الحساب' : 'احظر صاحب المنشور',
            onclick: () => resolveReport(report.id, 'ban_user'),
          })
        )
      )
    );
  }
}

async function resolveReport(reportId, action) {
  try {
    await api(`/api/admin/reports/${reportId}`, { method: 'POST', body: { action } });
    toast('تم الحفظ');
    loadAdmin();
  } catch (error) {
    toast(error.message, true);
  }
}

async function renderAdminPlans() {
  const box = el('div', { class: 'admin-plans' });
  box.append(el('h3', { class: 'card-title', text: 'مدد التوثيق و أسعارها' }));
  try {
    const { plans } = await api('/api/admin/verify-plans');
    for (const plan of plans) {
      const input = el('input', {
        type: 'number',
        min: '0',
        step: '1',
        class: 'plan-price',
        value: plan.price_egp == null ? '' : String(plan.price_egp),
        placeholder: 'السعر بالجنيه',
        'aria-label': `سعر ${plan.label}`,
      });
      box.append(
        el(
          'div',
          { class: 'admin-row' },
          el('b', { text: plan.label }),
          input,
          el('button', {
            class: 'btn ghost small',
            type: 'button',
            text: 'حفظ',
            onclick: async () => {
              try {
                await api(`/api/admin/verify-plans/${plan.months}`, {
                  method: 'POST',
                  body: { price_egp: input.value === '' ? null : Number(input.value) },
                });
                toast('تم الحفظ');
                renderAdminTab('verifications');
              } catch (error) {
                toast(error.message, true);
              }
            },
          })
        )
      );
    }
  } catch (error) {
    box.append(el('p', { class: 'hint', text: error.message }));
  }
  return box;
}

async function renderAdminVerifications(body) {
  body.replaceChildren(el('p', { class: 'hint', text: 'جارٍ التحميل…' }));
  const plansBox = await renderAdminPlans();
  try {
    const data = await api('/api/admin/verifications');
    if (!data.verifications.length) {
      body.replaceChildren(plansBox, el('p', { class: 'hint', text: 'لا توجد طلبات توثيق.' }));
      return;
    }
    const rows = data.verifications.map((item) => {
      const statusText =
        item.status === 'requested'
          ? 'طلب جديد'
          : item.status === 'active'
          ? `سارٍ — يتبقى ${item.days_left} يومًا (${item.months} شهر)`
          : item.status === 'expired'
          ? 'منتهي'
          : item.status === 'rejected'
          ? 'مرفوض'
          : 'متوقف';
      const actions = el('div', { class: 'row' });
      if (item.status === 'requested') {
        actions.append(
          el('button', {
            class: 'btn primary small',
            type: 'button',
            text: 'موافقة (شهر)',
            onclick: () => adminVerify(item.id, 'approve', 1),
          }),
          el('button', {
            class: 'btn ghost small',
            type: 'button',
            text: 'رفض',
            onclick: () => adminVerify(item.id, 'reject', 1),
          })
        );
      } else if (item.status === 'active' || item.status === 'expired') {
        actions.append(
          el('button', {
            class: 'btn ghost small',
            type: 'button',
            text: 'تجديد شهر',
            onclick: () => adminVerify(item.id, 'renew', 1),
          }),
          el('button', {
            class: 'btn ghost small',
            type: 'button',
            text: 'إيقاف',
            onclick: () => adminVerify(item.id, 'end', 1),
          })
        );
      }
      return el(
        'div',
        { class: 'admin-row' },
        el('div', { class: 'admin-row-main' },
          el('b', { text: item.user.name }),
          el('span', { class: 'hint', text: item.user.username ? `@${item.user.username}` : '' })
        ),
        el('span', { class: 'hint', text: statusText }),
        actions
      );
    });
    body.replaceChildren(plansBox, ...rows);
  } catch (error) {
    body.replaceChildren(el('p', { class: 'hint', text: error.message }));
  }
}

async function adminVerify(id, action, months) {
  try {
    await api(`/api/admin/verifications/${id}/${action}`, { method: 'POST', body: { months } });
    toast('تم');
    renderAdminTab('verifications');
  } catch (error) {
    toast(error.message, true);
  }
}

async function renderAdminRooms(body) {
  const data = await api('/api/admin/rooms');
  body.replaceChildren();
  if (!data.rooms.length) return body.append(el('p', { class: 'hint', text: 'لا توجد غرف' }));
  for (const room of data.rooms) {
    body.append(
      el(
        'div',
        { class: 'admin-row' },
        el('div', { class: 'admin-row-main' },
          el('div', { class: 'admin-row-title', text: `${room.title} · ${room.code}` }),
          el('div', { class: 'hint', text: `${room.host_name} · ${room.live} موجود · ${timeAgo(room.last_active_at)}` })
        ),
        el('div', { class: 'admin-actions' },
          el('button', { class: 'btn small danger', type: 'button', text: 'إغلاق الغرفة', onclick: () => closeRoom(room.code) })
        )
      )
    );
  }
}

async function closeRoom(code) {
  if (!(await askConfirm(`هل تريد إغلاق الغرفة ${code}؟`, { okText: 'إغلاق' }))) return;
  try {
    await api(`/api/admin/rooms/${code}/close`, { method: 'POST' });
    toast('الغرفة مغلقة');
    renderAdminTab('rooms');
  } catch (error) {
    toast(error.message, true);
  }
}

/* ---------------- الغرفة (صوت) ---------------- */

function openRoom(code) {
  if (state.room) state.room.leave();
  setRoomHash(String(code).toUpperCase());
  hideRoomMini();
  syncNavHeight();
  document.body.classList.add('room-open');
  state.publicLog = [];
  state.privateLog = [];
  state.chatMode = 'public';

  const client = new RoomClient(code.toUpperCase());
  state.room = client;
  // استهلاك النت في الغرفة: عرض صغير في الركن، يتحدّث كل 5 ثوانٍ
  if (state.usageTimer) clearInterval(state.usageTimer);
  const usageEl = $('#room-usage');
  if (usageEl) usageEl.hidden = true;
  const usageStart = { at: Date.now(), bytes: 0, limited: false };
  state.usageTimer = setInterval(async () => {
    try {
      const { total } = await client.usage();
      const el = $('#room-usage');
      if (el) {
        el.hidden = false;
        el.textContent = `البيانات ${(total / 1048576).toFixed(1)} ميجا`;
      }
      // السقف: 150 ميجا في ساعتين. لو التوقع عدّاه، ننزل الجودة تلقائيًا و نبلّغ المستخدم
      if (!usageStart.limited && usageStart.at) {
        const minutes = (Date.now() - usageStart.at) / 60000;
        if (minutes >= 1) {
          const projected = (total / 1048576) * (120 / minutes);
          if (projected > 150) {
            usageStart.limited = true;
            await client.setUplinkBitrate(24000);
            toast('تم تخفيف جودة الصوت لتقليل استهلاك النت.');
          }
        }
      }
    } catch {
      /* تجاهل */
    }
  }, 5000);
  // على بيئة الفحص بس: مرجع للتشخيص من الكونسول. ما بيشتغلش على الإنتاج.
  if (location.hostname.includes('staging')) window.__room = client;

  // وضع الجودة العالية (عزف/غناء): زرار للمنظّم بس
  const qualityBtn = $('#quality-toggle');
  if (qualityBtn) {
    qualityBtn.hidden = !client.isHost();
    qualityBtn.setAttribute('aria-pressed', 'false');
    qualityBtn.textContent = 'جودة عالية';
    qualityBtn.onclick = () => {
      const on = qualityBtn.getAttribute('aria-pressed') !== 'true';
      qualityBtn.setAttribute('aria-pressed', String(on));
      qualityBtn.textContent = on ? 'جودة عالية: مفتوحة' : 'جودة عالية';
      client.setQuality(on);
    };
  }
  client.addEventListener('quality', (event) => {
    const { mode } = event.detail;
    const on = mode === 'performance';
    if (qualityBtn) {
      qualityBtn.setAttribute('aria-pressed', String(on));
      qualityBtn.textContent = on ? 'جودة عالية: مفتوحة' : 'جودة عالية';
    }
    if (on && !client.isHost()) {
      showRoomNotice('المنظّم في وضع العزف، المايكات مقفولة مؤقتًا.');
    } else if (on) {
      showRoomNotice('وضع العزف مفتوح: صوتك بجودة 64 كيلوبت و المايكات الأخرى مقفولة.');
    }
  });
  // شريط الموجودين على الموبايل: مطوي في سطر رفيع، و يفتح بالدوس
  const membersPanel = document.getElementById('members-panel');
  if (membersPanel) membersPanel.classList.remove('expanded');
  const membersToggle = document.getElementById('members-toggle');
  if (membersToggle && !membersToggle.dataset.wired) {
    membersToggle.dataset.wired = '1';
    membersToggle.setAttribute('aria-expanded', 'false');
    membersToggle.addEventListener('click', () => {
      const open = !membersPanel.classList.contains('expanded');
      membersPanel.classList.toggle('expanded', open);
      membersToggle.setAttribute('aria-expanded', String(open));
    });
  }
  $('#room').hidden = false;
  $('#room-name').textContent = 'غرفة ' + code.toUpperCase();
  $('#room-code').textContent = code.toUpperCase();
  $('#room-status').textContent = 'جارٍ الاتصال…';
  $('#members').replaceChildren();
  $('#chat-log').replaceChildren();
  $('#member-count').textContent = '0';
  setChatMode('public');
  showRoomNotice(null);

  client.addEventListener('status', (event) => {
    $('#room-status').textContent = event.detail.state === 'open' ? 'متصل' : 'جارٍ الاتصال…';
    if (event.detail.state === 'open' && event.detail.reconnected) {
      showRoomNotice('عاد الاتصال بالغرفة.');
    }
  });
  client.addEventListener('welcome', (event) => {
    const { self, room, messages } = event.detail;
    if (room?.title) $('#room-name').textContent = room.title;
    $('#room-status').textContent = self.role === 'host' ? 'أنت المضيف' : 'متصل';
    renderMembers(event.detail.members);
    state.publicLog = messages.slice();
    renderChat();
    if (client.micDenied && !$('#room-notice').textContent) {
      showRoomNotice('الميكروفون مغلق. يمكنك السماع والكتابة، وبعد السماح بالميكروفون من إعدادات الموقع ستتمكن من التحدث.');
    }
    const recButton = $('#rec-toggle');
    recButton.hidden = !client.isHost();
    if (qualityBtn) qualityBtn.hidden = !client.isHost();
    const endButton = $('#room-end');
    if (endButton) endButton.hidden = !client.isHost();
    recButton.setAttribute('aria-pressed', 'false');
    recButton.querySelector('.ctrl-label').textContent = 'تسجيل';
    recButton.classList.remove('on');
    $('#rec-banner').hidden = !(event.detail.recording?.on);
    if (event.detail.recording?.on) {
      $('#rec-banner-text').textContent = self.role === 'host'
        ? 'جارٍ تسجيل الغرفة الآن — الجميع يرى أن التسجيل جارٍ'
        : 'الغرفة تُسجَّل الآن';
    }
    if (self.role === 'host') loadRoomRecordings(code);
  });
  client.addEventListener('presence', (event) => renderMembers(event.detail.members));
  client.addEventListener('levels', (event) => applySpeaking(event.detail.speaking));
  client.addEventListener('recording', (event) => {
    const on = !!event.detail.on;
    $('#rec-banner').hidden = !on;
    if (on) {
      $('#rec-banner-text').textContent = client.isHost()
        ? 'جارٍ تسجيل الغرفة الآن — الجميع يرى أن التسجيل جارٍ'
        : 'الغرفة تُسجَّل الآن';
    }
    const button = $('#rec-toggle');
    button.classList.toggle('on', on);
    button.setAttribute('aria-pressed', on ? 'true' : 'false');
    button.querySelector('.ctrl-label').textContent = on ? 'إيقاف التسجيل' : 'تسجيل';
    if (!on && event.detail.empty) {
      toast('لم يُحفظ أي صوت، فلا يوجد تسجيل. تأكد من فتح الميكروفون ثم أعد المحاولة.', true);
      loadRoomRecordings(code);
    } else if (!on && event.detail.saved) {
      toast('تم حفظ التسجيل');
      loadRoomRecordings(code);
    }
  });
  client.addEventListener('reaction', (event) => showReaction(event.detail.peerId, event.detail.kind));
  client.addEventListener('mic', () => syncRoomControls());
  client.addEventListener('mic-request', (event) => {
    if (client.self?.role === 'host' || client.self?.role === 'cohost') {
      toast(`${event.detail.name || 'مشارك'} يطلب الميكروفون`);
    }
    syncRoomControls();
  });
  client.addEventListener('mic-request-sent', () => {
    toast('وصل طلبك للمضيف');
    syncRoomControls();
  });
  client.addEventListener('mic-denied', () => {
    toast('رفض المضيف طلب الميكروفون', true);
    syncRoomControls();
  });
  client.addEventListener('force-unmute', () => {
    toast('وافق المضيف على فتح ميكروفونك');
    updateMicButton();
    syncRoomControls();
  });
  client.addEventListener('recording-progress', (event) => {
    if (!client.isHost() || !event.detail.pending) return;
    $('#rec-banner-text').textContent = `جارٍ الحفظ… المتبقي ${event.detail.pending}`;
  });
  client.addEventListener('chat', (event) => {
    state.publicLog.push(event.detail.message);
    renderChat();
  });
  client.addEventListener('dm', (event) => {
    state.privateLog.push(event.detail.message);
    if (state.chatMode !== 'private') toast('وصلت رسالة خاصة');
    renderChat();
  });
  client.addEventListener('role', (event) => {
    const label = event.detail.role === 'host' ? 'مضيف' : event.detail.role === 'cohost' ? 'مضيف شريك' : 'مستمع';
    toast(`جاء دورك: ${label}`);
    renderMembers(client.members);
    syncRoomControls();
  });
  client.addEventListener('force-mute', (event) => {
    showRoomNotice(`تم كتم صوتك بواسطة ${event.detail.by || 'المضيف'}.`);
    updateMicButton();
  });
  client.addEventListener('notice', (event) => showRoomNotice(event.detail.text));
  client.addEventListener('room-ended', (event) => {
    showRoomNotice(event.detail.reason || 'انتهت هذه الغرفة.');
    setTimeout(() => leaveRoom(true), 1500);
  });
  client.addEventListener('kicked', (event) => {
    showRoomNotice(event.detail.reason || 'تم طردك من الغرفة.');
    setTimeout(() => leaveRoom(true), 1500);
  });
  client.addEventListener('server-error', (event) => {
    if (event.detail.code === 'mic_limit') return;
    toast(event.detail.message, true);
  });
  client.addEventListener('mic-limit', (event) => {
    toast(event.detail.message, true);
    updateMicButton();
  });
  client.addEventListener('closed', (event) => {
    if (event.detail.code === 4001 || event.detail.code === 4004) return;
    if (event.detail.code === 4003) {
      $('#room-status').textContent = 'غير متصل';
      showRoomNotice(client.lastError?.message || 'الغرفة ممتلئة. الحد 6 أشخاص.');
      return;
    }
    if (client.closedByMe) return;
    $('#room-status').textContent = 'جارٍ إعادة الاتصال…';
    showRoomNotice('انقطع الاتصال بالغرفة. جارٍ إعادة المحاولة…');
  });
  client.addEventListener('reconnecting', (event) => {
    if (client.ended) return;
    $('#room-status').textContent = 'جارٍ إعادة الاتصال…';
    showRoomNotice(`انقطع الاتصال بالغرفة. جارٍ إعادة المحاولة (${event.detail.attempt})…`);
  });
  client.addEventListener('replaced', () => {
    $('#room-status').textContent = 'غير متصل';
    showRoomNotice('فتحت الغرفة من تاب أو جهاز آخر. هذه النسخة توقفت.');
  });
  client.addEventListener('gave-up', () => {
    $('#room-status').textContent = 'غير متصل';
    if ($('#room-mini') && !$('#room-mini').hidden) hideRoomMini();
    showRoomNotice('تعذّر إعادة الاتصال بالغرفة. اخرج ثم أعد الدخول بالرمز نفسه.');
  });
  client.addEventListener('peer-restarting', () => {
    showRoomNotice('تعذّر الاتصال الصوتي بأحد المشاركين. جارٍ إعادة المحاولة…');
  });
  client.addEventListener('peer-failed', () => {
    showRoomNotice('تعذّر الاتصال الصوتي بأحد المشاركين. اخرج ثم ادخل مرة أخرى.');
  });
  // ملاحظة: مفيش إشعار للمستخدم لما الغرفة تنزل من SFU لـmesh.
  // ده تفصيل نقل داخلي مش المستخدم يقدر يعمل حاجة فيه، و إشعار «الجودة أقل» ضوضاء.
  client.addEventListener('speaker-cap', (event) => {
    toast(`عدد المتحدثين في الغرفة: ${event.detail.value}`);
  });
  client.addEventListener('mic-denied', (event) => {
    const reason = event.detail?.reason || 'denied';
    const messages = {
      denied: 'لم تسمح للمتصفح باستخدام الميكروفون. يمكنك السماع والكتابة، وللسماح اضغط رمز القفل في شريط العنوان ثم أعد الدخول.',
      missing: 'لم نجد ميكروفونًا متصلًا بهذا الجهاز. يمكنك السماع والكتابة.',
      busy: 'الميكروفون مستخدم من تطبيق آخر. أغلق التطبيق الذي يستخدمه ثم أعد الدخول.',
      unsupported: 'متصفحك لا يدعم المكالمات الصوتية. استخدم أحدث إصدار من متصفحك.',
      error: 'تعذّر تشغيل الميكروفون. يمكنك السماع والكتابة.',
    };
    showRoomNotice(messages[reason] || messages.error);
    updateMicButton();
  });
  client.addEventListener('mic', () => updateMicButton());

  client.start();
  updateMicButton();
  // منفذ تشخيصي للفحص الآلي فقط (بلا أي بيانات حساسة).
  try {
    window.__room = client;
  } catch {
    /* ignore */
  }
}

// تغيّر الشبكة (واي فاي ↔ بيانات): نعيد تشغيل ICE بدل ما الصوت يموت بصمت.
window.addEventListener('online', () => state.room?.restartAll?.());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && state.room) state.room.restartAll?.();
  // رجع للتطبيق: نظبط الرقم على اللي على السيرفر
  if (document.visibilityState === 'visible' && state.me) loadNotifBadge();
});
window.addEventListener('focus', () => {
  if (state.me) loadNotifBadge();
});

function showRoomNotice(text) {
  const node = $('#room-notice');
  node.textContent = text || '';
  node.hidden = !text;
}

/**
 * أرقام تمييز الأسماء المتطابقة: نفس الاسم من حسابين مختلفين بياخد « · 1» و « · 2».
 * الأرقام بتفضل مع العضو طول ما هو في الغرفة، و بتتحرر أول ما يخرج.
 */
function memberNumbers(list) {
  if (!state.memberNums) state.memberNums = new Map();
  const nums = state.memberNums;
  const present = new Set(list.map((m) => m.peerId));
  for (const peerId of [...nums.keys()]) if (!present.has(peerId)) nums.delete(peerId);
  const byName = new Map();
  for (const member of list) {
    const key = (member.name || 'ضيف').trim();
    if (!byName.has(key)) byName.set(key, []);
    byName.get(key).push(member);
  }
  for (const group of byName.values()) {
    if (group.length < 2) {
      for (const member of group) nums.delete(member.peerId);
      continue;
    }
    const used = new Set();
    for (const member of group) {
      const value = nums.get(member.peerId);
      if (value) used.add(value);
    }
    let next = 1;
    for (const member of group.slice().sort((a, b) => (a.joinedAt || 0) - (b.joinedAt || 0))) {
      if (nums.has(member.peerId)) continue;
      while (used.has(next)) next += 1;
      nums.set(member.peerId, next);
      used.add(next);
    }
  }
  return nums;
}

function renderMembers(members) {
  const client = state.room;
  const box = $('#members');
  box.replaceChildren();
  // أمان: قايمة السيرفر لازم تضم نفسك. لو وصل presence/دخول تاني بقايمة ناقصة،
  // منسيبش العدّاد يبقى 0 و أنت جوه الغرفة.
  const list = Array.isArray(members) ? members.slice() : [];
  if (client?.self?.peerId && !list.some((m) => m.peerId === client.self.peerId)) list.unshift(client.self);
  state.roomMembers = list;
  $('#member-count').textContent = String(list.length);
  // اسمين متطابقين من حسابين مختلفين: رقم صغير جانب الاسم، ثابت طول الجلسة.
  const nums = memberNumbers(list);
  // على الموبايل: أول 6 بس + شريحة «+N» تفتح القايمة كاملة (الشاشة ما تتمددش أفقيًا)
  const visible = list;
  for (const member of visible) {
    const isMe = member.peerId === client?.self?.peerId;
    // الدور في مكانه، و حالة الصوت في مكانها: «متحدث» أو «الميكروفون مغلق»، لا «مستمع» بجانب «ميك مفتوح».
    const roleLabel = member.role === 'host' ? 'مضيف' : member.role === 'cohost' ? 'مضيف شريك' : '';
    const stateLabel = member.muted
      ? member.mutedBy === 'host'
        ? 'مكتوم بواسطة المضيف'
        : 'الميكروفون مغلق'
      : 'متحدث';
    const flags = `${member.muted ? (member.mutedBy === 'host' ? '🔒' : '🔇') : '🎙️'}${member.hand ? ' ✋' : ''}${member.micRequest ? ' 🎤' : ''}`;
    const avatarNode = member.avatar
      ? el('img', { class: 'member-avatar', src: member.avatar, alt: '', loading: 'lazy' })
      : el('span', { class: 'member-avatar member-avatar-initial', text: (member.name || '؟').trim().charAt(0) });
    const num = nums.get(member.peerId);
    const node = el(
      'div',
      { class: `member${isMe ? ' me' : ''}${state.speaking?.[member.peerId] ? ' speaking' : ''}` },
      avatarNode,
      el(
        'div',
        { class: 'member-text' },
        el(
          'div',
          { class: 'member-name' },
          member.name || 'ضيف',
          num ? el('span', { class: 'member-num', text: ` · ${num}` }) : null
        ),
        el('div', { class: 'member-role', text: roleLabel ? `${roleLabel} · ${stateLabel}` : stateLabel })
      ),
      el('div', { class: 'member-flags', text: flags })
    );
    node.dataset.peer = member.peerId;
    node.addEventListener('click', () => openMemberSheet(member, isMe));
    box.append(node);
  }
  // على الموبايل: القايمة مطوية في سطر رفيع، و العدّاد في الهيدر بيقول العدد كامل.
  renderDmTargets(members);
  syncRoomControls();
  updateRoomMini();
}

/** مؤشر المتحدث: بنغيّر الكلاس بس من غير ما نعيد رسم القايمة كلها. */
function applySpeaking(speaking) {
  state.speaking = speaking || {};
  for (const node of $('#members').children) {
    node.classList.toggle('speaking', !!state.speaking[node.dataset.peer]);
  }
}

/** أزرار المضيف/المساعد و شريط طلب الميكروفون. */
function syncRoomControls() {
  const client = state.room;
  if (!client) return;
  const role = client.self?.role;
  const manager = role === 'host' || role === 'cohost';
  const muteAll = $('#mute-all');
  const unmuteAll = $('#unmute-all');
  const others = (client.members || []).filter((m) => m.peerId !== client.self?.peerId && m.role !== 'host');
  const hasOpen = others.some((m) => !m.muted);
  const hasMuted = others.some((m) => m.muted);
  // الأزرار ظاهرة دايمًا للمضيف و المضيف الشريك، و بتتعطّل بس لما مفيش حد تنفع معاه
  if (muteAll) {
    muteAll.hidden = !manager;
    muteAll.disabled = !hasOpen;
    muteAll.title = hasOpen ? 'كتم ميكروفون كل المتحدثين' : 'لا يوجد متحدث آخر مفتوح الآن';
  }
  if (unmuteAll) {
    unmuteAll.hidden = !manager;
    unmuteAll.disabled = !hasMuted;
    unmuteAll.title = hasMuted ? 'فك الكتم عن كل المكتومين' : 'لا يوجد مكتوم الآن';
  }
  updateMicButton();
  renderMicBar(manager);
}

function renderMicBar(manager) {
  const client = state.room;
  const bar = $('#mic-req-bar');
  const text = $('#mic-req-text');
  const ok = $('#mic-req-ok');
  const no = $('#mic-req-no');
  // لو الصفحة المحمّلة نسخة قديمة من الـHTML، العناصر دي مش موجودة: نتجاهل بهدوء
  if (!bar || !text || !ok || !no) return;
  bar.hidden = true;
  ok.hidden = true;
  no.hidden = true;
  ok.textContent = 'موافقة';
  if (!client) return;
  const pending = (client.members || []).filter((m) => m.micRequest && m.peerId !== client.self?.peerId);
  if (manager && pending.length) {
    const first = pending[0];
    text.textContent = pending.length > 1
      ? `${first.name} يطلب الميكروفون (و ${pending.length - 1} آخر).`
      : `${first.name} يطلب الميكروفون.`;
    ok.hidden = false;
    no.hidden = false;
    ok.onclick = () => client.decideMic(first.peerId, true);
    no.onclick = () => client.decideMic(first.peerId, false);
    bar.hidden = false;
    return;
  }
  if (manager) return;
  if (client.micRequest) {
    text.textContent = 'طلبك للميكروفون معلق عند المضيف.';
    bar.hidden = false;
    return;
  }
  if (client.muted && !client.micDenied) {
    text.textContent = client.mutedBy === 'host'
      ? 'كتمك المضيف. تقدر تطلب منه فك الكتم.'
      : 'الميكروفون مغلق. تقدر تطلب الميكروفون من المضيف.';
    ok.textContent = 'طلب الميكروفون';
    ok.hidden = false;
    ok.onclick = () => {
      client.requestMic();
      renderMicBar(false);
    };
    bar.hidden = false;
  }
}

/* ---------------- الرأيكشنات ---------------- */

const REACTIONS = [
  { kind: 'heart', icon: '❤️', label: 'قلب' },
  { kind: 'clap', icon: '👏', label: 'تصفيق' },
  { kind: 'laugh', icon: '😂', label: 'ضحك' },
  { kind: 'like', icon: '👍', label: 'إعجاب' },
  { kind: 'thanks', icon: '🙏', label: 'شكرًا' },
];

function reactionMeta(kind) {
  return REACTIONS.find((item) => item.kind === kind) || null;
}

function toggleReactBar(force) {
  const bar = $('#react-bar');
  const button = $('#react-toggle');
  if (!bar || !button) return;
  const open = typeof force === 'boolean' ? force : bar.hidden;
  bar.hidden = !open;
  button.setAttribute('aria-expanded', String(open));
  button.classList.toggle('on', open);
}

/** رأيكشن طاير من عند صاحب الاسم، و بيختفي لوحده بعد ثانيتين و نص. */
function showReaction(peerId, kind) {
  const meta = reactionMeta(kind);
  const layer = $('#react-layer');
  if (!meta || !layer) return;
  const row = [...$('#members').children].find((node) => node.dataset.peer === peerId);
  const box = layer.getBoundingClientRect();
  let x = box.width / 2;
  if (row) {
    const rect = row.getBoundingClientRect();
    x = rect.left - box.left + rect.width / 2;
  }
  // ما نزحمش الشاشة: 12 رأيكشن في المرة الواحدة
  while (layer.children.length >= 12) layer.firstElementChild?.remove();
  const node = el('span', { class: 'react-float', text: meta.icon });
  node.style.left = `${Math.max(8, Math.min(box.width - 40, x))}px`;
  node.style.bottom = '5.5rem';
  layer.append(node);
  setTimeout(() => node.remove(), 2700);
  if (row) {
    const ping = el('span', { class: 'react-ping', text: meta.icon });
    row.append(ping);
    setTimeout(() => ping.remove(), 950);
  }
  const live = $('#react-live');
  if (live) live.textContent = `${row ? row.querySelector('.member-name')?.textContent || '' : ''} أرسل ${meta.label}`;
}

$('#react-toggle')?.addEventListener('click', () => toggleReactBar());
$('#react-bar')?.addEventListener('click', (event) => {
  const button = event.target.closest('[data-react]');
  if (!button) return;
  const client = state.room;
  if (!client) return;
  client.react(button.dataset.react);
});

$('#unmute-all')?.addEventListener('click', () => {
  const client = state.room;
  if (!client) return;
  client.unmuteAll();
});

$('#mute-all')?.addEventListener('click', async () => {
  const client = state.room;
  if (!client) return;
  if (!(await askConfirm('سيُكتم ميكروفون كل المتحدثين في الغرفة. هل نكمل؟', { okText: 'كتم' }))) return;
  client.muteAll();
});

function updateMicButton() {
  const client = state.room;
  const button = $('#mic-toggle');
  const muted = client?.muted ?? true;
  button.classList.toggle('off', muted);
  button.setAttribute('aria-pressed', String(!muted));
  const byHost = muted && client?.mutedBy === 'host';
  $('.ctrl-icon', button).textContent = byHost ? '🔒' : muted ? '🔇' : '🎙️';
  $('.ctrl-label', button).textContent = 'الصوت';
  button.setAttribute('aria-label', byHost ? 'مكتوم بواسطة المضيف' : muted ? 'الميكروفون مغلق' : 'متحدث');
  updateRoomMini();
}

/* ---------------- تصغير الغرفة: الصوت يفضل شغال ---------------- */
function syncNavHeight() {
  const nav = $('.bottom-nav');
  if (nav) document.documentElement.style.setProperty('--nav-h', nav.offsetHeight + 'px');
}

// صيغة العدد بالعربي: واحد، مثنى، جمع (3-10)، و تمييز مفرد منصوب (11+).
function countText(count, forms) {
  if (count === 0) return forms.zero;
  if (count === 1) return forms.one;
  if (count === 2) return forms.two;
  if (count <= 10) return `${count} ${forms.few}`;
  return `${count} ${forms.many}`;
}

function speakerCountText(count) {
  return countText(count, { zero: 'لا أحد يتحدث', one: 'متحدث واحد', two: 'متحدثان', few: 'متحدثين', many: 'متحدثًا' });
}

function presentCountText(count) {
  return countText(count, { zero: 'لا أحد', one: 'حاضر واحد', two: 'حاضران', few: 'حاضرين', many: 'حاضرًا' });
}

function updateRoomMini() {
  const bar = $('#room-mini');
  if (!bar) return;
  const client = state.room;
  if (!client) { bar.hidden = true; document.body.classList.remove('room-min'); return; }
  $('#room-mini-name').textContent = $('#room-name').textContent || 'غرفة';
  const members = client.members || [];
  const speakers = members.filter((member) => !member.muted).length;
  $('#room-mini-meta').textContent = members.length
    ? `${speakerCountText(speakers)} · ${presentCountText(members.length)}`
    : 'جارٍ الاتصال…';
  const muted = client.muted ?? true;
  const button = $('#room-mini-mic');
  button.classList.toggle('off', muted);
  button.setAttribute('aria-pressed', String(!muted));
  $('.ctrl-icon', button).textContent = muted ? '🔇' : '🎙️';
  $('.ctrl-label', button).textContent = 'الصوت';
  button.setAttribute('aria-label', muted ? 'الميكروفون مغلق' : 'متحدث');
  if (!bar.hidden) syncMiniHeight();
}

function collapseRoomToMini() {
  if (!state.room) return;
  $('#room').hidden = true;
  document.body.classList.remove('room-open');
  $('#room-mini').hidden = false;
  document.body.classList.add('room-min');
  syncNavHeight();
  updateRoomMini();
  syncMiniHeight();
}

// ارتفاع الشريط المصغّر يتقاس من الصفحة نفسها، فالمحتوى ما يتغطاش تحته.
function syncMiniHeight() {
  const bar = $('#room-mini');
  const height = bar && !bar.hidden ? bar.offsetHeight : 0;
  document.documentElement.style.setProperty('--mini-h', height + 'px');
}

function minimizeRoom(view) {
  if (!state.room) return;
  collapseRoomToMini();
  if (view) switchView(view);
}

function restoreRoom() {
  if (!state.room) return;
  $('#room-mini').hidden = true;
  document.body.classList.remove('room-min');
  document.body.classList.add('room-open');
  $('#room').hidden = false;
  updateMicButton();
  syncFab();
}

function hideRoomMini() {
  const bar = $('#room-mini');
  if (bar) bar.hidden = true;
  document.body.classList.remove('room-min', 'room-open');
  document.documentElement.style.setProperty('--mini-h', '0px');
}

$('#mic-toggle').addEventListener('click', () => state.room?.toggleMic());
$('#hand-toggle').addEventListener('click', () => {
  const client = state.room;
  if (!client) return;
  client.toggleHand();
  $('#hand-toggle').setAttribute('aria-pressed', String(client.hand));
});


$('#room-code').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('#room-code').textContent);
    toast('تم النسخ');
  } catch {
    toast('رمز الغرفة: ' + $('#room-code').textContent);
  }
});

$('#room-leave').addEventListener('click', () => leaveRoom(false));
$('#room-end')?.addEventListener('click', async () => {
  if (!state.room) return;
  if (!(await askConfirm('إنهاء الغرفة؟ لن يستطيع أحد الدخول بعدها.', { okText: 'إنهاء' }))) return;
  const code = state.room.code || ($('#room-code')?.textContent || '').toUpperCase();
  try {
    await api(`/api/rooms/${encodeURIComponent(code)}/close`, { method: 'POST' });
    showRoomNotice('انتهت هذه الغرفة.');
    setTimeout(() => leaveRoom(true), 1200);
  } catch (error) {
    toast(error.message, true);
  }
});
$('#room-min').addEventListener('click', () => minimizeRoom('timeline'));
$('#room-mini-open').addEventListener('click', restoreRoom);
$('#room-mini-mic').addEventListener('click', () => state.room?.toggleMic());
$('#room-mini-leave').addEventListener('click', () => leaveRoom(false));
window.addEventListener('resize', () => { syncNavHeight(); syncMiniHeight(); });
syncNavHeight();

async function leaveRoom(silent) {
  if (state.room) {
    // لو التسجيل شغال، بنقفله و بنحفظ اللي اتسجل قبل المغادرة (بنستنى الحفظ قبل الخروج)
    if (state.room.rec?.on) {
      await state.room.stopRecording().catch(() => {});
    }
    state.room.closedByMe = true;
    state.room.leave();
    state.room = null;
  }
  state.speaking = {};
  toggleReactBar(false);
  setViewHash(state.view || 'rooms');
  $('#room').hidden = true;
  hideRoomMini();
  if (!silent) loadRooms();
}

function setChatMode(mode) {
  state.chatMode = mode;
  for (const tab of $$('.chat-tab')) tab.classList.toggle('active', tab.dataset.chat === mode);
  $('#dm-target').hidden = mode !== 'private';
  $('#chat-text').placeholder = mode === 'private' ? 'رسالة خاصة…' : 'رسالة عامة...';
  renderChat();
}

$('.chat-tabs').addEventListener('click', (event) => {
  const tab = event.target.closest('.chat-tab');
  if (tab) setChatMode(tab.dataset.chat);
});

function renderDmTargets(members) {
  const select = $('#dm-target');
  const previous = select.value;
  select.replaceChildren();
  for (const member of members) {
    if (member.peerId === state.room?.self?.peerId) continue;
    select.append(el('option', { value: member.peerId, text: member.name }));
  }
  if (previous) select.value = previous;
}

function renderChat() {
  const log = $('#chat-log');
  const list = state.chatMode === 'private' ? state.privateLog : state.publicLog;
  log.replaceChildren();
  const myPeer = state.room?.self?.peerId;
  for (const message of list) {
    const mine = message.from?.peerId === myPeer || message.from?.id === state.me?.id;
    const fromName = message.from?.name || '؟';
    const avatar = message.from?.avatar
      ? el('img', { class: 'msg-avatar', src: message.from.avatar, alt: '', loading: 'lazy' })
      : el('span', { class: 'msg-avatar msg-avatar-initial', text: fromName.trim().charAt(0) || '؟' });
    log.append(
      el(
        'div',
        { class: `msg${mine ? ' mine' : ''}${message.kind === 'private' ? ' private' : ''}` },
        el('div', { class: 'msg-head' }, avatar, el('div', { class: 'who', text: `${fromName} · ${timeAgo(message.created_at)}` })),
        el('div', { class: 'body', text: message.text })
      )
    );
  }
  log.scrollTop = log.scrollHeight;
}

$('#chat-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = $('#chat-text');
  const text = input.value.trim();
  if (!text || !state.room) return;
  if (state.chatMode === 'private') {
    const target = $('#dm-target').value;
    if (!target) return toast('اختر شخصًا للمحادثة الخاصة.', true);
    state.room.sendDm(target, text);
  } else {
    state.room.sendChat(text);
  }
  input.value = '';
});

function openMemberSheet(member, isMe) {
  const client = state.room;
  const myRole = client?.self?.role;
  if (isMe || (myRole !== 'host' && myRole !== 'cohost')) return;
  if (member.role === 'host') return;

  const sheet = $('#member-sheet');
  $('#sheet-title').textContent = member.name;
  sheet.hidden = false;
  const canManage = myRole === 'host' || member.role === 'listener';

  for (const button of sheet.querySelectorAll('[data-act]')) {
    const act = button.dataset.act;
    button.hidden = false;
    if (act === 'cancel') continue;
    if (!canManage) button.hidden = true;
    if (act === 'promote' && (member.role !== 'listener' || myRole !== 'host')) button.hidden = true;
    if (act === 'demote' && (member.role !== 'cohost' || myRole !== 'host')) button.hidden = true;
    if (act === 'mute') {
      // الزرار بيتبدّل حسب حالة العضو: كتم و لا فك كتم
      button.textContent = member.muted ? 'فك الكتم' : 'كتم الميكروفون';
      button.classList.toggle('danger', !member.muted);
      button.classList.toggle('primary', !!member.muted);
    }
  }

  sheet.onclick = (event) => {
    if (event.target === sheet) sheet.hidden = true;
  };

  sheet.querySelectorAll('[data-act]').forEach((button) => {
    button.onclick = async () => {
      const act = button.dataset.act;
      sheet.hidden = true;
      if (act === 'cancel') return;
      if (act === 'promote') client.promote(member.peerId);
      if (act === 'demote') client.demote(member.peerId);
      if (act === 'mute') {
        if (member.muted) client.unmutePeer(member.peerId);
        else client.mutePeer(member.peerId);
      }
      if (act === 'kick' && (await askConfirm(`${member.name} سيخرج من الغرفة`, { okText: 'إخراج' }))) client.kick(member.peerId);
    };
  });
}

/* ---------------- القصة ---------------- */

const storyState = { groups: [], gi: 0, si: 0, timer: null, image: null, bg: 'amber' };

async function loadStories() {
  try {
    const data = await api('/api/stories');
    storyState.groups = data.groups || [];
  } catch {
    storyState.groups = [];
  }
  renderStoriesBar();
}

function renderStoriesBar() {
  const bar = $('#stories-bar');
  if (!bar) return;
  bar.replaceChildren();
  const add = el('button', { class: 'story-chip', type: 'button', 'aria-label': 'أنشئ قصة جديدة' });
  const addRing = el('span', { class: 'story-ring add' });
  addRing.append(el('span', { class: 'story-plus', text: '+' }));
  add.append(addRing, el('span', { class: 'story-name', text: 'قصتك' }));
  add.addEventListener('click', openStoryMaker);
  bar.append(add);

  storyState.groups.forEach((group, gi) => {
    const fresh = group.stories.some((story) => !story.viewed);
    const chip = el('button', {
      class: 'story-chip',
      type: 'button',
      'aria-label': `قصة ${group.mine ? 'قصتك' : group.user.name}`,
    });
    const ring = el('span', { class: `story-ring${fresh ? ' unread' : ''}` });
    ring.append(avatarNode(group.user, 'story'));
    chip.append(ring, el('span', { class: 'story-name', text: group.mine ? 'أنت' : group.user.name }));
    chip.addEventListener('click', () => openStoryViewer(gi));
    bar.append(chip);
  });
}

function openStoryMaker() {
  storyState.image = null;
  storyState.bg = 'amber';
  $('#story-text').value = '';
  $('#story-counter').textContent = '0 / 280';
  const preview = $('#story-preview');
  preview.className = 'story-preview bg-amber';
  $('#story-preview-text').textContent = '';
  $('#story-preview-img').hidden = true;
  $('#story-preview-img').removeAttribute('src');
  $('#story-maker').hidden = false;
  $('#story-text').focus();
}

$('#story-text').addEventListener('input', () => {
  const text = $('#story-text').value;
  $('#story-counter').textContent = `${text.length} / 280`;
  $('#story-preview-text').textContent = text;
});

$('#story-bgs').addEventListener('click', (event) => {
  const dot = event.target.closest('.bg-dot');
  if (!dot) return;
  storyState.bg = dot.dataset.bg;
  $('#story-preview').className = `story-preview bg-${storyState.bg}`;
});

$('#story-photo').addEventListener('click', () => $('#story-file').click());

$('#story-file').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    storyState.image = await shrinkStory(file);
    const img = $('#story-preview-img');
    img.src = storyState.image;
    img.hidden = false;
  } catch (error) {
    toast(error.message, true);
  } finally {
    event.target.value = '';
  }
});

function shrinkStory(file) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) return reject(new Error('اختر صورة.'));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('لم أتمكن من قراءة الصورة.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('الصورة غير صالحة.'));
      img.onload = () => {
        const maxW = 720;
        const maxH = 1280;
        const scale = Math.min(1, maxW / img.width, maxH / img.height);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

$('#story-publish').addEventListener('click', async () => {
  const button = $('#story-publish');
  const text = $('#story-text').value.trim();
  if (!text && !storyState.image) return toast('اكتب شيئًا أو اختر صورة', true);
  button.disabled = true;
  try {
    const body = storyState.image
      ? { kind: 'image', data: storyState.image, text: text || undefined }
      : { kind: 'text', text, bg: storyState.bg };
    await api('/api/stories', { method: 'POST', body });
    $('#story-maker').hidden = true;
    toast('تم نشر القصة');
    await loadStories();
  } catch (error) {
    toast(error.message, true);
  } finally {
    button.disabled = false;
  }
});

$('#story-maker').addEventListener('click', (event) => {
  const act = event.target.closest('[data-story-act]')?.dataset.storyAct;
  if (act === 'cancel' || event.target.id === 'story-maker') $('#story-maker').hidden = true;
});

function currentStoryGroup() {
  return storyState.groups[storyState.gi];
}

function openStoryViewer(gi) {
  if (!storyState.groups[gi]) return;
  storyState.gi = gi;
  storyState.si = 0;
  $('#story-viewer').hidden = false;
  showStory();
}

function showStory() {
  clearTimeout(storyState.timer);
  const group = currentStoryGroup();
  if (!group) return closeStoryViewer();
  const story = group.stories[storyState.si];
  if (!story) return closeStoryViewer();

  $('#story-author').textContent = group.mine ? 'قصتك' : group.user.name;
  const progress = $('#story-progress');
  progress.replaceChildren(
    ...group.stories.map((_, i) => {
      const bar = el('span', { class: 'story-bar' });
      const fill = el('span', { class: 'story-fill' });
      if (i < storyState.si) fill.style.width = '100%';
      if (i === storyState.si) fill.classList.add('active');
      bar.append(fill);
      return bar;
    })
  );

  const body = $('#story-body');
  body.replaceChildren();
  body.className = `story-body bg-${story.bg || 'amber'}`;
  if (story.kind === 'image' && story.has_media) {
    body.append(el('img', { class: 'story-image', src: `/api/stories/${story.id}/media`, alt: '' }));
  }
  if (story.kind === 'post' && story.shared) {
    const card = el(
      'div',
      { class: 'story-post-card' },
      el('div', { class: 'story-post-author', text: story.shared.author }),
      el('div', { class: 'story-post-text', text: story.shared.text })
    );
    card.addEventListener('click', () => {
      closeStoryViewer();
      if (story.shared.code) openThreadByCode(story.shared.code);
    });
    body.append(card);
  }
  if (story.text) body.append(el('p', { class: 'story-text', text: story.text }));

  const foot = $('#story-foot');
  foot.replaceChildren();
  if (story.mine) {
    foot.append(el('span', { class: 'story-views', text: `${story.views} مشاهدة للقصة` }));
    const del = el('button', { class: 'btn ghost small danger', type: 'button', text: 'حذف' });
    del.addEventListener('click', async () => {
      try {
        await api(`/api/stories/${story.id}`, { method: 'DELETE' });
        closeStoryViewer();
        await loadStories();
        toast('تم حذف القصة');
      } catch (error) {
        toast(error.message, true);
      }
    });
    foot.append(del);
  } else {
    foot.append(el('span', { class: 'story-views', text: timeAgo(story.created_at) }));
    if (!story.viewed) {
      story.viewed = true;
      api(`/api/stories/${story.id}/view`, { method: 'POST' }).catch(() => {});
    }
  }

  const duration = story.kind === 'image' ? 6000 : 5000;
  // الشريط يتحرك بنفس مدة القصة عشان المستخدم يشوف المدة الباقية
  const fill = $('#story-progress .story-fill.active');
  if (fill) fill.style.animationDuration = `${duration}ms`;
  storyState.timer = setTimeout(() => nextStory(), duration);
}

function nextStory() {
  const group = currentStoryGroup();
  if (!group) return closeStoryViewer();
  if (storyState.si + 1 < group.stories.length) {
    storyState.si += 1;
    return showStory();
  }
  if (storyState.gi + 1 < storyState.groups.length) {
    storyState.gi += 1;
    storyState.si = 0;
    return showStory();
  }
  closeStoryViewer();
}

function prevStory() {
  if (storyState.si > 0) {
    storyState.si -= 1;
    return showStory();
  }
  if (storyState.gi > 0) {
    storyState.gi -= 1;
    storyState.si = Math.max(0, currentStoryGroup().stories.length - 1);
    return showStory();
  }
  showStory();
}

function closeStoryViewer() {
  clearTimeout(storyState.timer);
  storyState.timer = null;
  $('#story-viewer').hidden = true;
  renderStoriesBar();
  refreshUnread();
}

$('#story-next').addEventListener('click', nextStory);
$('#story-prev').addEventListener('click', prevStory);
$('#story-close').addEventListener('click', closeStoryViewer);

/* ---------------- الرسائل الخاصة ---------------- */

const dmState = { threads: [], thread: null, other: null, timer: null, unreadTimer: null };

async function refreshUnread() {
  try {
    const data = await api('/api/dm/unread');
    const badge = $('#dm-badge');
    badge.textContent = data.unread > 9 ? '9+' : String(data.unread || '');
    badge.hidden = !data.unread;
  } catch {
    /* لا مشكلة */
  }
}

async function loadDm() {
  const list = $('#dm-list');
  try {
    const data = await api('/api/dm/threads');
    dmState.threads = data.threads || [];
  } catch (error) {
    toast(error.message, true);
    dmState.threads = [];
  }
  list.replaceChildren();
  if (!dmState.threads.length) {
    list.append(el('p', { class: 'hint', text: 'لا توجد محادثات بعد. اضغط «محادثة جديدة» وأرسل إلى أحدهم.' }));
    return;
  }
  for (const thread of dmState.threads) {
    const row = el('button', { class: 'dm-row', type: 'button' });
    row.append(avatarNode(thread.other, 'small'));
    const main = el('div', { class: 'dm-row-main' });
    const nameRow = el('div', { class: 'dm-row-name' });
    nameRow.append(el('span', { text: thread.other.name }));
    const threadBadge = badgeEl(thread.other, 'tiny'); if (threadBadge) nameRow.append(threadBadge);
    const preview = thread.last_body || (thread.last_has_audio ? '🎙️ رسالة صوتية' : '—');
    main.append(nameRow, el('span', { class: 'dm-row-preview', text: preview }));
    row.append(main);
    if (thread.unread) row.append(el('span', { class: 'badge inline', text: String(thread.unread) }));
    row.addEventListener('click', () => openDm(thread));
    list.append(row);
  }
  refreshUnread();
}

async function openDm(thread) {
  dmState.thread = thread;
  // توكن تسلسل: أي رد متأخر من محادثة قديمة بيتجاهل، فما يسبش «جارٍ التحميل…» مكانها.
  dmState.openSeq = (dmState.openSeq || 0) + 1;
  const seq = dmState.openSeq;
  dmState.pending = [];
  dmState.other = thread.other;
  dmRenderSig = null;
  $('#dm-list-wrap').hidden = true;
  $('#dm-list-wrap').scrollTop = 0;
  $('#dm-conversation').hidden = false;
  const title = $('#dm-title');
  title.replaceChildren(el('span', { text: thread.other.name }));
  const titleBadge = badgeEl(thread.other, 'tiny'); if (titleBadge) title.append(titleBadge);
  $('#dm-messages').replaceChildren(el('p', { class: 'hint', text: 'جارٍ التحميل…' }));
  await loadDmMessages(false, seq);
  const dmBox = $('#dm-messages');
  if (dmBox) dmBox.scrollTop = dmBox.scrollHeight;
  renderDmVoiceDraft();
  if (state.dmPrefill) {
    $('#dm-input').value = state.dmPrefill;
    state.dmPrefill = null;
    hideShareBanner();
  }
  $('#dm-input').focus();
  clearInterval(dmState.timer);
  dmState.timer = setInterval(() => {
    if (document.visibilityState !== 'visible') return;
    if (state.view === 'messages' && dmState.thread) loadDmMessages(true, dmState.openSeq);
  }, 3000);
}

function closeDm() {
  // إغلاق المحادثة يلغي أي رد لسه في الطريق
  dmState.openSeq = (dmState.openSeq || 0) + 1;
  clearInterval(dmState.timer);
  dmState.timer = null;
  dmState.thread = null;
  dmRenderSig = null;
  $('#dm-conversation').hidden = true;
  $('#dm-list-wrap').hidden = false;
  loadDm();
}

/** علامة الحالة: ساعة و الرسالة بتتبعت، علامة أُرسلت، علامتين قُرئت، و تعذّر مع إعادة محاولة. */
function dmStatusNode(message) {
  if (!message.mine) return null;
  const state = message.status || (message.read ? 'read' : 'sent');
  if (state === 'sending') {
    return el('span', { class: 'dm-status sending', title: 'جارٍ الإرسال', text: '🕓' });
  }
  if (state === 'failed') {
    const retry = el('button', { class: 'dm-status failed', type: 'button', title: 'تعذّر الإرسال، اضغط لإعادة المحاولة', text: '⚠' });
    retry.addEventListener('click', (event) => {
      event.stopPropagation();
      retryDmMessage(message);
    });
    return retry;
  }
  return el('span', {
    class: `dm-status ${state}`,
    title: state === 'read' ? 'قُرئت' : 'أُرسلت',
    text: state === 'read' ? '✓✓' : '✓',
  });
}

/** نص الرسالة مع تحويل أي رابط لـ<a> بعلامة ellipsis بدل ما يتقطع في نصه. */
function dmTextNode(text) {
  const node = el('span', { class: 'dm-text' });
  const parts = String(text).split(/(https?:\/\/[^\s]+)/g);
  for (const part of parts) {
    if (/^https?:\/\//.test(part)) {
      const link = el('a', { class: 'dm-link', href: part, text: part, target: '_blank', rel: 'noopener noreferrer' });
      node.append(link);
    } else if (part) {
      node.append(document.createTextNode(part));
    }
  }
  return node;
}

function dmMediaNode(message) {
  if (message.media_kind === 'video' || (message.media_mime || '').startsWith('video/')) {
    const wrap = el('div', { class: 'dm-video-wrap' });
    wrap.append(el('video', { class: 'dm-video', src: message.media, controls: '', preload: 'metadata', playsinline: '' }));
    if (message.media_ms) {
      wrap.append(el('span', { class: 'dm-media-dur', dir: 'ltr', text: fmtClock(message.media_ms) }));
    }
    return wrap;
  }
  const img = el('img', {
    class: 'dm-image',
    src: message.media,
    alt: 'صورة في المحادثة',
    loading: 'lazy',
    decoding: 'async',
  });
  img.addEventListener('click', (event) => {
    event.stopPropagation();
    openImageViewer(message.media);
  });
  img.addEventListener('error', () => {
    const ph = el('div', { class: 'dm-image-ph', text: 'تعذّر تحميل الصورة.' });
    img.replaceWith(ph);
  });
  return img;
}

function openImageViewer(src) {
  const box = $('#image-viewer');
  if (!box) return;
  $('#image-viewer-img').src = src;
  box.hidden = false;
}

function dmBubble(message) {
  const bubble = el('div', { class: `dm-bubble${message.mine ? ' mine' : ''}${message.status === 'failed' ? ' failed' : ''}` });
  if (message.deleted) {
    bubble.classList.add('deleted');
    bubble.append(el('span', { class: 'dm-text dm-deleted', text: 'حُذفت الرسالة' }));
  }
  if (message.body) bubble.append(dmTextNode(message.body));
  if (message.audio) bubble.append(audioCard(message.audio, message.audio_ms, message.audio_peaks));
  if (message.media) bubble.append(dmMediaNode(message));
  else if (message.media_kind === 'image' || message.uploading) {
    bubble.append(el('div', { class: 'dm-image-ph', text: 'جارٍ رفع الصورة…' }));
  }
  const meta = el('span', { class: 'dm-meta' });
  meta.append(el('span', { class: 'dm-time', text: timeAgo(message.created_at) }));
  const status = dmStatusNode(message);
  if (status) meta.append(status);
  // حذف أي رسالة خاصة بعد إرسالها
  if (message.mine && !message.deleted && !String(message.id).startsWith('tmp-')) {
    const remove = el('button', {
      class: 'dm-del',
      type: 'button',
      title: 'حذف الرسالة',
      'aria-label': 'حذف الرسالة',
      text: '🗑',
    });
    remove.addEventListener('click', async (event) => {
      event.stopPropagation();
      if (!(await askConfirm('حذف الرسالة؟', { okText: 'حذف' }))) return;
      try {
        await api(`/api/dm/messages/${message.id}`, { method: 'DELETE' });
        // الرسالة بتفضل مكانها كأثر «حُذفت الرسالة» عند الطرفين
        dmState.thread.messages = (dmState.thread.messages || []).map((m) =>
          m.id === message.id ? { ...m, deleted: true, body: '', audio: null, media: null } : m
        );
        dmRenderSig = null;
        renderDmMessages(true);
        toast('حُذفت الرسالة');
      } catch (error) {
        toast(error.message, true);
      }
    });
    meta.append(remove);
  }
  bubble.append(meta);
  return bubble;
}

let dmRenderSig = '';

function renderDmMessages(force = false) {
  const box = $('#dm-messages');
  if (!box) return;
  const all = [...(dmState.thread?.messages || []), ...(dmState.pending || [])];
  // نفس المحتوى؟ ما نعيدش الرسم: إعادة الرسم بتقطع تشغيل الرسالة الصوتية
  const sig = all
    .map((m) => `${m.id}:${m.status || ''}:${m.audio || ''}:${(m.body || '').length}:${m.read ? 1 : 0}`)
    .join('|');
  if (!force && sig === dmRenderSig) return;
  const firstPaint = dmRenderSig === null;
  dmRenderSig = sig;
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80;
  box.replaceChildren();
  if (!all.length) box.append(el('p', { class: 'hint', text: 'لا توجد رسائل. ابدأ أنت.' }));
  for (const message of all) box.append(dmBubble(message));
  if (firstPaint || atBottom) box.scrollTop = box.scrollHeight;
}

async function loadDmMessages(silent = false, seq) {
  if (!dmState.thread) return;
  const threadId = dmState.thread.id;
  let data;
  try {
    data = await api(`/api/dm/threads/${threadId}/messages`);
  } catch (error) {
    if (seq !== undefined && seq !== dmState.openSeq) return;
    if (!silent) toast(error.message, true);
    return;
  }
  // محادثة تانية اتفتحت و إحنا في الطريق: الرد ده بقى قديم، ما نرسمهوش.
  if (seq !== undefined && seq !== dmState.openSeq) return;
  if (dmState.other && data.other) dmState.other = data.other;
  dmState.thread.messages = data.messages || [];
  // الرسائل اللي اتبعتت و اتأكدت بتتشال من قايمة الانتظار
  const serverIds = new Set(dmState.thread.messages.map((m) => m.id));
  dmState.pending = (dmState.pending || []).filter((m) => m.status !== 'sent' || !serverIds.has(m.id));
  renderDmMessages();
  await api(`/api/dm/threads/${dmState.thread.id}/read`, { method: 'POST' }).catch(() => {});
  refreshUnread();
}

/** إرسال فوري: الرسالة تظهر في نفس اللحظة، و الحالة بتتحدّث بعد رد السيرفر. */
async function sendDmBody(body) {
  const thread = dmState.thread;
  if (!thread || !body) return;
  dmState.pending = dmState.pending || [];
  const temp = {
    id: `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    body,
    created_at: Date.now(),
    mine: true,
    status: 'sending',
  };
  dmState.pending.push(temp);
  renderDmMessages();
  const box = $('#dm-messages');
  if (box) box.scrollTop = box.scrollHeight;
  try {
    const data = await api(`/api/dm/threads/${thread.id}/messages`, { method: 'POST', body: { body } });
    temp.status = 'sent';
    temp.id = data.message?.id || temp.id;
    temp.created_at = data.message?.created_at || temp.created_at;
    dmState.thread.messages = [...(dmState.thread.messages || []), { ...data.message, status: 'sent' }];
    dmState.pending = dmState.pending.filter((m) => m !== temp);
    renderDmMessages();
  } catch (error) {
    temp.status = 'failed';
    renderDmMessages();
    toast(error.message, true);
  }
}

function retryDmMessage(message) {
  dmState.pending = (dmState.pending || []).filter((m) => m !== message);
  if (message.clip && message.clip.kind) sendDmMedia(message.clip);
  else if (message.clip) sendDmVoice(message.clip);
  else sendDmBody(message.body);
}

/** رسالة صوتية: تظهر في نفس اللحظة، و الصوت بيترفع بعد ما السيرفر يرجع معرّف الرسالة. */
async function sendDmVoice(clip) {
  const thread = dmState.thread;
  if (!thread || !clip) return;
  dmState.pending = dmState.pending || [];
  const temp = {
    id: `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    body: '',
    audio: URL.createObjectURL(clip.blob),
    audio_ms: clip.durationMs,
    audio_peaks: (clip.peaks || []).join(','),
    created_at: Date.now(),
    mine: true,
    status: 'sending',
    clip,
  };
  dmState.pending.push(temp);
  renderDmMessages();
  const box = $('#dm-messages');
  if (box) box.scrollTop = box.scrollHeight;
  try {
    const data = await api(`/api/dm/threads/${thread.id}/messages`, { method: 'POST', body: { body: '', audio_only: true } });
    temp.id = data.message?.id || temp.id;
    temp.created_at = data.message?.created_at || temp.created_at;
    let uploaded;
    try {
      uploaded = await uploadAudio('dm', temp.id, clip);
    } catch (error) {
      temp.status = 'failed';
      renderDmMessages();
      toast(`لم تُرسل الرسالة الصوتية: ${error.message}`, true);
      return;
    }
    temp.status = 'sent';
    temp.audio = uploaded.audio;
    temp.audio_ms = uploaded.duration_ms;
    temp.audio_peaks = uploaded.peaks;
    const saved = { ...temp };
    delete saved.clip;
    dmState.thread.messages = [...(dmState.thread.messages || []), saved];
    dmState.pending = dmState.pending.filter((m) => m !== temp);
    renderDmMessages();
    await clearAudioDraft(audioDraftKey('dm', thread.id));
  } catch (error) {
    temp.status = 'failed';
    renderDmMessages();
    toast(error.message, true);
  }
}

/** لو فيه تسجيل محفوظ لهذه المحادثة، يظهر شريط لاستخدامه أو حذفه. */
async function renderDmVoiceDraft() {
  const box = $('#dm-audio-draft');
  if (!box) return;
  box.replaceChildren();
  box.hidden = true;
  if (!dmState.thread) return;
  const key = audioDraftKey('dm', dmState.thread.id);
  const draft = await readAudioDraft(key);
  if (!draft || !draft.blob || Date.now() - (draft.at || 0) > 24 * 60 * 60 * 1000) return;
  const send = el('button', { class: 'btn primary small', type: 'button', text: 'إرسال' });
  const remove = el('button', { class: 'btn ghost small', type: 'button', text: 'حذف' });
  box.hidden = false;
  box.append(
    el('span', { class: 'audio-chip-icon', text: '🎙️' }),
    el('span', { class: 'audio-chip-dur', dir: 'ltr', text: fmtClock(draft.durationMs || 0) }),
    el('span', { class: 'hint', text: 'تسجيل محفوظ لم يُرسل' }),
    send,
    remove
  );
  send.addEventListener('click', async () => {
    box.hidden = true;
    await sendDmVoice({ blob: draft.blob, durationMs: draft.durationMs || 0, peaks: draft.peaks || [] });
  });
  remove.addEventListener('click', async () => {
    box.hidden = true;
    box.replaceChildren();
    await clearAudioDraft(key);
  });
}

/* ---------- مرفقات المحادثة: صورة أو فيديو ---------- */

const dmMedia = { file: null, kind: '', blob: null, mime: '', width: 0, height: 0, durationMs: 0, url: '' };

function dmMediaReset() {
  if (dmMedia.url) URL.revokeObjectURL(dmMedia.url);
  dmMedia.file = null;
  dmMedia.blob = null;
  dmMedia.url = '';
  dmMedia.kind = '';
  dmMedia.durationMs = 0;
  const sheet = $('#dm-media-sheet');
  if (sheet) sheet.hidden = true;
  const preview = $('#dm-media-preview');
  if (preview) preview.replaceChildren();
  const progress = $('#dm-media-progress');
  if (progress) progress.hidden = true;
}

/** صورة المحادثة: تصغير في المتصفح حتى 1600 بكسل و ضغط JPEG. */
function shrinkDmImage(file) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) return reject(new Error('اختر صورة.'));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('لم أتمكن من قراءة الصورة.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('الصورة غير صالحة.'));
      img.onload = () => {
        const encode = (maxSide, quality) =>
          new Promise((done) => {
            const scale = Math.min(1, maxSide / img.width, maxSide / img.height);
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(img.width * scale);
            canvas.height = Math.round(img.height * scale);
            canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
            canvas.toBlob(
              (blob) => done({ blob, width: canvas.width, height: canvas.height }),
              'image/jpeg',
              quality
            );
          });
        (async () => {
          let out = await encode(1600, 0.82);
          if (!out.blob || out.blob.size > 5 * 1024 * 1024) out = await encode(1200, 0.7);
          if (!out.blob || out.blob.size > 5 * 1024 * 1024) out = await encode(900, 0.6);
          if (!out.blob) return reject(new Error('تعذّر تجهيز الصورة.'));
          resolve(out);
        })();
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

async function dmMediaPick(file) {
  if (!file) return;
  const isImage = (file.type || '').startsWith('image/');
  const isVideo = (file.type || '').startsWith('video/');
  if (!isImage && !isVideo) {
    toast('اختر صورة أو فيديو.', true);
    return;
  }
  const sheet = $('#dm-media-sheet');
  const preview = $('#dm-media-preview');
  const note = $('#dm-media-note');
  const title = $('#dm-media-title');
  try {
    if (isImage) {
      const out = await shrinkDmImage(file);
      dmMedia.kind = 'image';
      dmMedia.blob = out.blob;
      dmMedia.mime = 'image/jpeg';
      dmMedia.width = out.width;
      dmMedia.height = out.height;
      dmMedia.durationMs = 0;
      dmMedia.url = URL.createObjectURL(out.blob);
      title.textContent = 'إرسال صورة';
      preview.replaceChildren(el('img', { class: 'dm-media-thumb', src: dmMedia.url, alt: 'معاينة الصورة' }));
      note.textContent = `${Math.max(1, Math.round(out.blob.size / 1024))} كيلوبايت`;
    } else {
      const meta = await videoMeta(file);
      if (!meta.duration || meta.duration > VIDEO_MAX_MS + 500) {
        toast('أقصى مدة للفيديو 60 ثانية. اقتطعه ثم أعد المحاولة.', true);
        return;
      }
      title.textContent = 'جارٍ تجهيز الفيديو…';
      sheet.hidden = false;
      note.textContent = '';
      preview.replaceChildren();
      const shrunk = await shrinkVideo(file);
      dmMedia.kind = 'video';
      dmMedia.blob = shrunk.blob;
      dmMedia.mime = shrunk.blob.type || 'video/webm';
      dmMedia.width = meta.width || 0;
      dmMedia.height = meta.height || 0;
      dmMedia.durationMs = shrunk.durationMs || Math.round(meta.duration);
      dmMedia.url = URL.createObjectURL(shrunk.blob);
      title.textContent = 'إرسال فيديو';
      preview.replaceChildren(
        el('video', { class: 'dm-media-thumb', src: dmMedia.url, controls: '', playsinline: '' })
      );
      note.textContent = `${fmtClock(dmMedia.durationMs)} · ${Math.max(1, Math.round(shrunk.blob.size / 1024))} كيلوبايت`;
    }
    dmMedia.file = file;
    sheet.hidden = false;
  } catch (error) {
    toast(error.message || 'تعذّر تجهيز المرفق.', true);
    dmMediaReset();
  }
}

function dmMediaUpload(messageId, clip, onProgress) {
  return new Promise((resolve, reject) => {
    const params = new URLSearchParams({
      kind: clip.kind,
      duration_ms: String(clip.durationMs || 0),
      width: String(clip.width || 0),
      height: String(clip.height || 0),
    });
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `/api/dm/messages/${messageId}/media?${params}`);
    xhr.setRequestHeader('content-type', clip.mime || 'application/octet-stream');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && onProgress) onProgress((event.loaded / event.total) * 100);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch {
          resolve({});
        }
      } else {
        let message = 'فشل رفع المرفق.';
        try {
          message = JSON.parse(xhr.responseText).message || message;
        } catch {
          /* ignore */
        }
        reject(new Error(message));
      }
    };
    xhr.onerror = () => reject(new Error('فشل رفع المرفق. أعد المحاولة.'));
    xhr.send(clip.blob);
  });
}

async function sendDmMedia(existing) {
  const thread = dmState.thread;
  const clip = existing || { ...dmMedia };
  if (!thread || !clip.blob) return;
  dmState.pending = dmState.pending || [];
  const temp = {
    id: `tmp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    body: '',
    deleted: false,
    media: clip.url,
    media_kind: clip.kind,
    media_mime: clip.mime,
    media_ms: clip.durationMs,
    created_at: Date.now(),
    mine: true,
    status: 'sending',
    clip,
  };
  dmState.pending.push(temp);
  if (!existing) dmMediaReset();
  renderDmMessages();
  const box = $('#dm-messages');
  if (box) box.scrollTop = box.scrollHeight;
  try {
    const data = await api(`/api/dm/threads/${thread.id}/messages`, {
      method: 'POST',
      body: { body: '', media_only: true },
    });
    temp.id = data.message?.id || temp.id;
    temp.created_at = data.message?.created_at || temp.created_at;
    let uploaded;
    try {
      uploaded = await dmMediaUpload(temp.id, clip, (percent) => {
        const fill = $('#dm-media-fill');
        if (fill) fill.style.width = `${Math.round(percent)}%`;
      });
    } catch (error) {
      temp.status = 'failed';
      renderDmMessages();
      toast(`لم يُرسل المرفق: ${error.message}`, true);
      return;
    }
    temp.status = 'sent';
    temp.media = uploaded.media;
    temp.media_kind = uploaded.kind;
    temp.media_mime = uploaded.mime;
    temp.media_ms = uploaded.duration_ms;
    const saved = { ...temp };
    delete saved.clip;
    dmState.thread.messages = [...(dmState.thread.messages || []), saved];
    dmState.pending = dmState.pending.filter((m) => m !== temp);
    renderDmMessages();
  } catch (error) {
    temp.status = 'failed';
    renderDmMessages();
    toast(error.message, true);
  }
}

$('#dm-attach')?.addEventListener('click', () => {
  if (!dmState.thread) return;
  const input = $('#dm-media-file');
  if (input) {
    input.value = '';
    input.click();
  }
});
$('#dm-media-file')?.addEventListener('change', (event) => {
  const file = event.target.files && event.target.files[0];
  dmMediaPick(file);
});
$('#dm-media-send')?.addEventListener('click', () => sendDmMedia());
$('#dm-media-cancel')?.addEventListener('click', () => dmMediaReset());
$('#dm-media-sheet')?.addEventListener('click', (event) => {
  if (event.target.id === 'dm-media-sheet') dmMediaReset();
});
$('#image-viewer')?.addEventListener('click', () => {
  $('#image-viewer').hidden = true;
  $('#image-viewer-img').removeAttribute('src');
});

$('#dm-mic')?.addEventListener('click', () => {
  if (!dmState.thread) return;
  openAudioSheet(
    'dm',
    (clip) => {
      sendDmVoice(clip);
    },
    { threadId: dmState.thread.id }
  );
});

$('#dm-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = $('#dm-input');
  const body = input.value.trim();
  if (!body || !dmState.thread) return;
  input.value = '';
  await sendDmBody(body);
});

$('#dm-back').addEventListener('click', closeDm);

// قايمة «محادثة جديدة»: تفتح على ناس جاهزين من غير كتابة، و الكتابة تلغي القايمة الافتراضية
const DM_PEOPLE_DEFAULT = 20;
let dmDefaultSeq = 0;

function dmPersonRow(person) {
  const row = el('button', { class: 'dm-row', type: 'button' });
  const label = person.username ? `${person.name} · @${person.username}` : person.name;
  row.append(avatarNode(person, 'small'), el('span', { class: 'dm-row-name', text: label }));
  row.addEventListener('click', async () => {
    try {
      const created = await api('/api/dm/threads', { method: 'POST', body: { user_id: person.id } });
      $('#dm-new-sheet').hidden = true;
      await loadDm();
      const thread = dmState.threads.find((item) => item.id === created.thread.id)
        || { id: created.thread.id, other: created.thread.other, messages: [] };
      openDm(thread);
    } catch (error) {
      toast(error.message, true);
    }
  });
  return row;
}

async function loadDefaultPeople() {
  const box = $('#dm-search-results');
  const seq = ++dmDefaultSeq;
  box.replaceChildren(el('p', { class: 'hint', text: 'جارٍ التحميل…' }));
  try {
    const data = await api('/api/people?q=');
    if (seq !== dmDefaultSeq) return;          // المستخدم كتب قبل ما الرد يوصل
    box.replaceChildren();
    const people = (data.people || []).slice(0, DM_PEOPLE_DEFAULT);
    if (!people.length) {
      box.append(el('p', { class: 'hint', text: 'لا يوجد أحد بعد.' }));
      return;
    }
    for (const person of people) box.append(dmPersonRow(person));
  } catch (error) {
    if (seq === dmDefaultSeq) box.replaceChildren(el('p', { class: 'hint', text: error.message }));
  }
}

$('#dm-new').addEventListener('click', () => {
  $('#dm-search').value = '';
  $('#dm-search-results').replaceChildren();
  $('#dm-new-sheet').hidden = false;
  $('#dm-search').focus();
  loadDefaultPeople();
});

let dmSearchTimer = null;
$('#dm-search').addEventListener('input', () => {
  clearTimeout(dmSearchTimer);
  dmDefaultSeq += 1;                          // أي كتابة تلغي القايمة الافتراضية
  const query = $('#dm-search').value.trim();
  if (!query) {
    loadDefaultPeople();
    return;
  }
  dmSearchTimer = setTimeout(async () => {
    const box = $('#dm-search-results');
    try {
      const data = await api(`/api/people?q=${encodeURIComponent(query)}`);
      box.replaceChildren();
      if (!data.people?.length) {
        box.append(el('p', { class: 'hint', text: 'لا يوجد أحد بهذا الاسم.' }));
        return;
      }
      for (const person of data.people.slice(0, 12)) box.append(dmPersonRow(person));
    } catch (error) {
      box.replaceChildren(el('p', { class: 'hint', text: error.message }));
    }
  }, 250);
});

$('#dm-new-sheet').addEventListener('click', (event) => {
  if (event.target.closest('[data-dm-act="cancel"]') || event.target.id === 'dm-new-sheet') {
    $('#dm-new-sheet').hidden = true;
  }
});

function stopDmPolling() {
  clearInterval(dmState.timer);
  dmState.timer = null;
}

/* ---------------- فحص اسم المستخدم ---------------- */

let usernameCheckTimer = null;
$('#login-username').addEventListener('input', () => {
  const hint = $('#login-username-hint');
  const value = $('#login-username').value.trim();
  clearTimeout(usernameCheckTimer);
  if (!value) {
    hint.hidden = true;
    return;
  }
  usernameCheckTimer = setTimeout(async () => {
    try {
      const data = await api(`/api/username-available?u=${encodeURIComponent(value)}`);
      hint.hidden = false;
      if (data.available) {
        hint.textContent = `@${data.username} متاح`;
        hint.className = 'field-hint ok';
      } else if (data.reason === 'invalid') {
        hint.textContent = data.message || 'اسم المستخدم غير صالح.';
        hint.className = 'field-hint bad';
      } else {
        hint.textContent = `@${data.username} مستخدم بالفعل — إن كان هذا حسابك فاكتب رمزك، أو اختر اسمًا آخر.`;
        hint.className = 'field-hint bad';
      }
    } catch {
      hint.hidden = true;
    }
  }, 400);
});

/* ---------------- المشاركة من تطبيق آخر (Web Share Target) ---------------- */

const SHARE_CACHE = 'lametna-share';

async function takeSharedPayload() {
  if (!('caches' in window)) return null;
  try {
    const cache = await caches.open(SHARE_CACHE);
    const response = await cache.match('/__share');
    if (!response) return null;
    const data = await response.json();
    await cache.delete('/__share');
    return data;
  } catch {
    return null;
  }
}

function sharedComposerText(payload) {
  const text = (payload.text || '').trim();
  const url = (payload.url || '').trim();
  const parts = [];
  if (text) parts.push(text);
  if (url && !text.includes(url)) parts.push(url);
  let out = parts.join('\n');
  if (out.length > 280) out = `${out.slice(0, 279).trimEnd()}…`;
  return out;
}

function showShareBanner(text) {
  const banner = $('#share-banner');
  if (!banner) return;
  $('#share-banner-text').textContent = text;
  banner.hidden = false;
}

function hideShareBanner() {
  const banner = $('#share-banner');
  if (banner) banner.hidden = true;
  state.shared = null;
}

function payloadFromUrl() {
  const params = new URLSearchParams(location.search);
  if (!params.has('share') && !params.has('text') && !params.has('url')) return null;
  const payload = {
    title: params.get('title') || '',
    text: params.get('text') || '',
    url: params.get('url') || '',
  };
  return payload.text || payload.url ? payload : null;
}

async function applySharedPayload() {
  const payload = (await takeSharedPayload()) || payloadFromUrl();
  if (!payload) return false;
  // بنشيل بارامترات المشاركة بس، و نسيب الـhash بتاع الصفحة زي ما هو
  if (location.search) history.replaceState(null, '', `${location.pathname}${location.hash}`);
  const text = sharedComposerText(payload);
  if (!text) return false;
  state.shared = text;
  switchView('timeline');
  const box = composerBoxes()[0];
  if (box) {
    box.value = text;
    updateCounter();
    box.focus();
  }
  showShareBanner(text);
  toast('وصلت مشاركة — جاهزة للنشر');
  return true;
}

$('#share-clear').addEventListener('click', () => {
  hideShareBanner();
  resetComposer();
});

$('#share-to-dm').addEventListener('click', () => {
  if (!state.shared) return;
  state.dmPrefill = state.shared;
  $('#dm-search').value = '';
  $('#dm-search-results').replaceChildren();
  $('#dm-new-sheet').hidden = false;
  $('#dm-search').focus();
  loadDefaultPeople();
});


/* ---------------- إشعارات الويب على التليفون ---------------- */

const PUSH_ASKED_KEY = 'lametna_push_asked';

function pushSupported() {
  return typeof navigator !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function b64uToU8(value) {
  const s = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = s.length % 4 ? '='.repeat(4 - (s.length % 4)) : '';
  const bin = atob(s + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pushSubscription() {
  if (!pushSupported()) return null;
  try {
    const reg = await navigator.serviceWorker.ready;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

const PUSH_DENIED_HELP =
  'الإشعارات موقوفة من المتصفح لهذا الموقع. افتحها من أيقونة القفل بجانب العنوان ← الأذونات ← الإشعارات ← سماح، أو من إعدادات Chrome ← إعدادات المواقع ← الإشعارات ← لمتنا ← سماح، ثم اضغط «إعادة المحاولة».';

function pushDeniedHelp() {
  const hint = $('#push-hint');
  if (hint) hint.textContent = PUSH_DENIED_HELP;
  const toggle = $('#push-toggle');
  if (toggle) {
    toggle.textContent = 'إعادة المحاولة';
    toggle.disabled = false;
    toggle.setAttribute('aria-pressed', 'false');
  }
  toast('الإشعارات موقوفة من المتصفح — افتحها من إعدادات الموقع.', true);
}

function pushFail(reason) {
  const text = `تعذّر تشغيل الإشعارات: ${reason}`;
  try {
    console.error('push_failed', reason);
  } catch {
    /* ignore */
  }
  toast(text, true);
  const hint = $('#push-hint');
  if (hint) hint.textContent = text;
}

// الجزء اللي بعد الإذن: مفتاح السيرفر، الاشتراك، و حفظه. كل خطأ بيظهر بسببه.
async function completePushSubscribe() {
  if (!pushSupported()) {
    pushFail('المتصفح لا يدعم الإشعارات.');
    return false;
  }
  try {
    let key = '';
    try {
      const data = await api('/api/push/key');
      key = data?.key || '';
    } catch (error) {
      pushFail(`لم يُعِد الخادم مفتاح الإشعارات (${error?.message || 'خطأ في الشبكة'}).`);
      return false;
    }
    if (!key) {
      pushFail('مفتاح الإشعارات (VAPID) غير مضبوط على الخادم.');
      return false;
    }
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      try {
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToU8(key) });
      } catch (error) {
        pushFail(`الاشتراك فشل في المتصفح (${error?.name || 'خطأ'}: ${error?.message || ''}).`.trim());
        return false;
      }
    }
    const raw = sub.toJSON();
    try {
      await api('/api/push/subscribe', {
        method: 'POST',
        body: { endpoint: raw.endpoint, keys: raw.keys, ua: navigator.userAgent.slice(0, 180) },
      });
    } catch (error) {
      pushFail(`رفض الخادم حفظ الاشتراك (${error?.message || 'خطأ غير معروف'}).`);
      return false;
    }
    localStorage.setItem(PUSH_ASKED_KEY, 'yes');
    hidePushAsk();
    refreshPushState();
    toast('تم تشغيل الإشعارات');
    return true;
  } catch (error) {
    pushFail(`${error?.name || 'خطأ'}: ${error?.message || ''}`.trim());
    return false;
  }
}

async function disablePush() {
  try {
    const sub = await pushSubscription();
    if (sub) {
      await api('/api/push/subscribe', { method: 'DELETE', body: { endpoint: sub.endpoint } }).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    } else {
      await api('/api/push/subscribe', { method: 'DELETE', body: {} }).catch(() => {});
    }
    toast('تم إيقاف الإشعارات');
  } catch {
    toast('تعذّر إيقاف الإشعارات.', true);
  }
  refreshPushState();
}

async function refreshPushState() {
  const toggle = $('#push-toggle');
  const hint = $('#push-hint');
  if (!toggle || !hint) return;
  if (!pushSupported()) {
    toggle.disabled = true;
    toggle.textContent = 'غير مدعوم';
    hint.textContent = 'هذا المتصفح لا يدعم الإشعارات. جرّب متصفحًا أحدث أو أضف التطبيق إلى الشاشة الرئيسية.';
    return;
  }
  if (Notification.permission === 'denied') {
    toggle.disabled = false;
    toggle.textContent = 'إعادة المحاولة';
    toggle.classList.remove('danger');
    toggle.setAttribute('aria-pressed', 'false');
    hint.textContent = PUSH_DENIED_HELP;
    return;
  }
  const sub = await pushSubscription();
  const on = !!sub && Notification.permission === 'granted';
  toggle.disabled = false;
  toggle.textContent = on ? 'إيقاف' : 'تشغيل';
  toggle.classList.toggle('danger', on);
  toggle.setAttribute('aria-pressed', on ? 'true' : 'false');
  hint.textContent = on
    ? 'الإشعارات مفعّلة على هذا الجهاز. تصلك الردود والمتابعات والرسائل والغرف.'
    : 'تصلك تنبيهات الردود و المتابعات و الرسائل حتى لو التطبيق مقفول.';
}

function hidePushAsk() {
  const box = $('#push-ask');
  if (box) box.hidden = true;
}

// نسأل مرة واحدة، و بعد فعل من المستخدم (نشر/متابعة/دخول غرفة) — مش أول ما الصفحة تفتح.
function maybeAskPush() {
  if (!pushSupported()) return;
  if (Notification.permission !== 'default') return;
  if (localStorage.getItem(PUSH_ASKED_KEY)) return;
  const box = $('#push-ask');
  if (!box) return;
  box.hidden = false;
}

/* ---------------- الإقلاع ---------------- */


/** الزائر اللي كتب رد قبل التسجيل: بنرجّع نصه في مربع الكتابة */
function restorePendingReply() {
  let saved = '';
  try {
    saved = localStorage.getItem('lametna_pending_reply') || '';
  } catch {
    return;
  }
  if (!saved.trim()) return;
  const box = $('#composer-fields textarea');
  if (!box) return;
  if (!box.value.trim()) box.value = saved;
  try {
    localStorage.removeItem('lametna_pending_reply');
  } catch {}
  box.focus();
  box.setSelectionRange(box.value.length, box.value.length);
  toast('ردّك الذي كتبته قبل التسجيل موجود في المربع — أرسله الآن.');
}

function routeFromPath() {
  const byCode = /^\/p\/([a-z0-9]{6,12})$/.exec(location.pathname);
  if (byCode) return { code: byCode[1] };
  const bySeries = /^\/s\/([a-z0-9]{6,12})$/.exec(location.pathname);
  if (bySeries) return { code: bySeries[1] };
  const byTag = /^\/tags\/(.+)$/.exec(location.pathname);
  if (byTag) return { tag: decodeURIComponent(byTag[1]) };
  const match = /^\/t\/([\w-]{8,64})$/.exec(location.pathname);
  return match ? { id: match[1] } : null;
}

/** يرجّع المستخدم لنفس الصفحة اللي كان فيها قبل الريفريش. */
function restoreFromHash() {
  const hash = location.hash.replace(/^#/, '');
  if (!hash) return;
  if (hash.startsWith('room/')) {
    const code = hash.slice(5).toUpperCase();
    if (/^[A-Z0-9-]{4,12}$/.test(code)) {
      switchView('rooms');
      openRoom(code);
    }
    return;
  }
  if (hash.startsWith('user/')) {
    const userId = hash.slice(5);
    if (/^[\w-]{8,64}$/.test(userId)) openUserCard(userId);
    return;
  }
  const view = Object.keys(VIEW_HASH).find((name) => VIEW_HASH[name] === hash);
  if (view && view !== 'timeline') switchView(view);
}

window.addEventListener('hashchange', () => {
  if (!state.me) return;
  const hash = location.hash.replace(/^#/, '');
  if (hash.startsWith('room/')) return;   // الغرفة بتتفتح من boot أو من القايمة
  const view = Object.keys(VIEW_HASH).find((name) => VIEW_HASH[name] === hash);
  if (view && view !== state.view) switchView(view);
});

async function openThreadByCode(code) {
  try {
    const data = await api(`/api/posts/by-code/${code}`);
    openThread(data.post.id);
  } catch {
    toast('المنشور غير موجود.', true);
  }
}

async function boot() {
  window.__boot = 'started';
  try {
    const data = await api('/api/me');
    state.me = data.user;
    suppressHash = true;
    showApp();
    loadSeries();
    applySharedPayload();
    restorePendingReply();
    const threadId = routeFromPath();
    if (threadId?.id) openThread(threadId.id);
    else if (threadId?.code) openThreadByCode(threadId.code);
    else if (threadId?.tag) openTag(threadId.tag);
    else restoreFromHash();
    suppressHash = false;
  } catch {
    showLogin();
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        // نسأل عن نسخة جديدة في كل فتح، عشان التطبيق المثبّت ياخد التحديث بسرعة
        reg.update?.().catch(() => {});
      })
      .catch(() => {});
    // أول مرة نسخة جديدة تاخد السيطرة: نعيد التحميل مرة واحدة بس (بحماية من التكرار)
    // لو مفيش controller قبل كده، دي أول تثبيت مش تحديث — ما نعملش reload عشان ما يبقاش loop
    const hadController = !!navigator.serviceWorker.controller;
    if (!window.__swReloaded && hadController) {
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (window.__swReloaded) return;
        window.__swReloaded = true;
        try {
          if (sessionStorage.getItem('sw-reloaded') === '1') return;
          sessionStorage.setItem('sw-reloaded', '1');
        } catch {
          return;
        }
        location.reload();
      });
    }
  }
}

$('#push-toggle')?.addEventListener('click', () => {
  // لازم نطلب الإذن كأول حاجة جوه الضغطة نفسها، قبل أي await، و إلا كروم يرفضه.
  if (!pushSupported()) {
    pushFail('المتصفح لا يدعم الإشعارات.');
    return;
  }
  const permission = Notification.permission;
  if (permission === 'granted') {
    const sub = pushSubscription();
    sub.then((current) => (current ? disablePush() : completePushSubscribe()));
    return;
  }
  if (permission === 'denied') {
    pushDeniedHelp();
    return;
  }
  Notification.requestPermission()
    .then((result) => {
      if (result === 'granted') completePushSubscribe();
      else if (result === 'denied') pushDeniedHelp();
      else toast('لم يتم اختيار السماح بالإشعارات.');
    })
    .catch((error) => pushFail(`${error?.name || 'خطأ'}: ${error?.message || ''}`.trim()));
});
$('#push-ask-yes')?.addEventListener('click', () => {
  if (!pushSupported()) return pushFail('المتصفح لا يدعم الإشعارات.');
  const permission = Notification.permission;
  if (permission === 'granted') return void completePushSubscribe();
  if (permission === 'denied') return pushDeniedHelp();
  Notification.requestPermission()
    .then((result) => {
      if (result === 'granted') completePushSubscribe();
      else if (result === 'denied') pushDeniedHelp();
      else toast('لم يتم اختيار السماح بالإشعارات.');
    })
    .catch((error) => pushFail(`${error?.name || 'خطأ'}: ${error?.message || ''}`.trim()));
});
$('#push-ask-no')?.addEventListener('click', () => {
  localStorage.setItem(PUSH_ASKED_KEY, 'later');
  hidePushAsk();
});

boot();
