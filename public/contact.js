// صفحة «اتصل بنا»: إرسال الرسالة إلى الـAPI، وحفظ النص فقط.
const form = document.getElementById('contact-form');
const body = document.getElementById('contact-body');
const send = document.getElementById('contact-send');
const msg = document.getElementById('contact-msg');
const count = document.getElementById('contact-count');
const loginNote = document.getElementById('contact-login-note');

function setMsg(text, kind) {
  msg.textContent = text || '';
  msg.className = 'contact-msg' + (kind ? ' ' + kind : '');
}

body.addEventListener('input', () => {
  count.textContent = String(body.value.length);
});

// هل المستخدم مسجّل للدخول؟ نتحقق من الجلسة بدون كشف بيانات.
(async () => {
  try {
    const res = await fetch('/api/me', { credentials: 'include' });
    if (!res.ok) {
      send.disabled = true;
      loginNote.hidden = false;
    }
  } catch {
    /* لو فشل الفحص نترك الإرسال متاحًا؛ الـAPI يرد بالرسالة المناسبة */
  }
})();

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const text = body.value.trim();
  if (text.length < 10) return setMsg('الرسالة قصيرة جدًا. اكتب 10 أحرف على الأقل.', 'err');
  if (text.length > 2000) return setMsg('الرسالة أطول من الحد المسموح (2000 حرف).', 'err');
  send.disabled = true;
  setMsg('جارٍ الإرسال…');
  try {
    const res = await fetch('/api/contact', {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: text }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      setMsg(data?.error?.message || 'تعذّر الإرسال. أعد المحاولة بعد قليل.', 'err');
      if (res.status === 401) loginNote.hidden = false;
    } else {
      body.value = '';
      count.textContent = '0';
      setMsg('وصلت رسالتك. شكرًا لك.', 'ok');
    }
  } catch {
    setMsg('تعذّر الإرسال. تأكد من الاتصال ثم أعد المحاولة.', 'err');
  } finally {
    send.disabled = false;
  }
});
