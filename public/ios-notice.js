// تنبيه الآيفون: الإشعارات على iOS لا تعمل من داخل سفاري، بل بعد إضافة الموقع
// إلى الشاشة الرئيسية. يظهر التنبيه مرة واحدة فقط، ولا يظهر إن كان الموقع مفتوحًا
// من الأيقونة أصلًا.

const SHOWN_KEY = 'lametna_ios_notice_v1';

/** هل الجهاز آيفون أو آيباد؟ (آيباد الحديث يعرّف نفسه كـ Macintosh مع شاشة لمس). */
export function isIosDevice(ua = '', maxTouchPoints = 0) {
  const value = String(ua || '');
  if (/iPhone|iPad|iPod/i.test(value)) return true;
  return /Macintosh/i.test(value) && Number(maxTouchPoints) > 1;
}

/** هل الموقع مفتوح كتطبيق مثبّت على الشاشة الرئيسية؟ */
export function isStandalone(nav = {}, matches = () => false) {
  if (nav.standalone === true) return true;
  try {
    return !!matches('(display-mode: standalone)') || !!matches('(display-mode: fullscreen)');
  } catch {
    return false;
  }
}

/** القرار كله في دالة واحدة قابلة للاختبار. */
export function shouldShowIosNotice({ ua = '', maxTouchPoints = 0, standalone = false, shown = false } = {}) {
  if (shown) return false;
  if (standalone) return false;
  return isIosDevice(ua, maxTouchPoints);
}

function readShown() {
  try {
    return localStorage.getItem(SHOWN_KEY) === '1';
  } catch {
    return false;
  }
}

function markShown() {
  try {
    localStorage.setItem(SHOWN_KEY, '1');
  } catch {
    /* التخزين ممنوع: يبقى التنبيه يظهر كل مرة، وهذا أهون من رسالة لا تظهر */
  }
}

/** يبني التنبيه و يعرضه. مستقل عن بقية الواجهة حتى لا يتعارض معها. */
export function showIosNotice() {
  if (document.getElementById('ios-notice')) return null;
  const box = document.createElement('div');
  box.id = 'ios-notice';
  box.className = 'ios-notice';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-live', 'polite');

  const text = document.createElement('p');
  text.className = 'ios-notice-text';
  text.textContent =
    'على الآيفون لا تعمل الإشعارات من داخل سفاري. أضف لمتنا إلى الشاشة الرئيسية: اضغط زر المشاركة، ثم «إضافة إلى الشاشة الرئيسية»، وافتحها من الأيقونة، وفعّل الإشعارات من الداخل.';

  const actions = document.createElement('div');
  actions.className = 'ios-notice-actions';
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'btn primary small';
  ok.textContent = 'حسنًا';
  ok.addEventListener('click', () => {
    markShown();
    box.remove();
  });
  actions.append(ok);

  box.append(text, actions);
  document.body.append(box);
  markShown();
  return box;
}

/** نقطة الدخول: يقرأ حالة الجهاز من المتصفح و يعرض إن لزم. */
export function maybeShowIosNotice() {
  const nav = navigator;
  const show = shouldShowIosNotice({
    ua: nav.userAgent || '',
    maxTouchPoints: nav.maxTouchPoints || 0,
    standalone: isStandalone(nav, (query) => window.matchMedia?.(query)?.matches ?? false),
    shown: readShown(),
  });
  if (!show) return false;
  showIosNotice();
  return true;
}
