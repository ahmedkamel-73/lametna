// Service Worker: الشبكة أولًا للواجهة (لتصل التحديثات فورًا)، و كاش احتياطي عند انقطاع الشبكة.
const CACHE = 'lametna-v3-006';
const SHARE_CACHE = 'lametna-share';
const SHELL = ['/', '/index.html', '/styles.css', '/app.js', '/room-client.js', '/manifest.json'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            // نمسح كل كاش قديم، ونسيب كاش المشاركة المعلّقة بس
            .filter((key) => key !== CACHE && key !== SHARE_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // استقبال المشاركة من تطبيق آخر (Web Share Target)
  if (event.request.method === 'POST' && url.pathname === '/share') {
    event.respondWith(
      (async () => {
        try {
          const form = await event.request.formData();
          const payload = {
            title: String(form.get('title') || ''),
            text: String(form.get('text') || ''),
            url: String(form.get('url') || ''),
            at: Date.now(),
          };
          const cache = await caches.open(SHARE_CACHE);
          await cache.put(
            '/__share',
            new Response(JSON.stringify(payload), { headers: { 'content-type': 'application/json' } })
          );
        } catch (error) {
          /* إن فشلت القراءة نكمل و نفتح التطبيق كما هو */
        }
        return Response.redirect('/?share=1', 303);
      })()
    );
    return;
  }

  if (event.request.method !== 'GET') return;
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws/')) return;

  // التنقل بين الصفحات: نجيب HTML من الشبكة دايمًا و نتخطى كاش المتصفح،
  // عشان أي نسخة قديمة محفوظة في التطبيق المثبّت ما تفضلش ظاهرة.
  const isNavigation = event.request.mode === 'navigate';
  event.respondWith(
    fetch(event.request, isNavigation ? { cache: 'no-store' } : undefined)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request).then((cached) => cached || caches.match('/index.html')))
  );
});

// ===== إشعارات الويب =====

// تشخيص: نبلّغ السيرفر بكل خطوة من غير ما نعطّل الإشعار
function reportDiag(event, detail) {
  try {
    const body = JSON.stringify({ event, detail: String(detail || '').slice(0, 480), at: Date.now() });
    fetch('/api/push/diag?t=' + Date.now(), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body,
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* التشخيص ما يكسرش الإشعار */
  }
}

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
    reportDiag('push_received', JSON.stringify({ tag: data.tag || '', badge: data.badge || 0, hasBody: !!data.body }));
  } catch (error) {
    reportDiag('push_error', 'json: ' + (error && error.message ? error.message : String(error)));
    try {
      data = { body: event.data ? event.data.text() : '' };
    } catch {
      data = {};
    }
  }
  // الإشعار ما يطلعش فاضي أبدًا: عنوان و نص افتراضيين لو الحمولة ناقصة
  const rawTitle = data && data.title != null ? String(data.title).trim() : '';
  const rawBody = data && data.body != null ? String(data.body).trim() : '';
  const title = rawTitle || 'لمتنا';
  const body = rawBody || 'لديك جديد في لمتنا';
  const origin = self.location.origin;
  const options = {
    body,
    icon: `${origin}/icons/icon-512.png?v=5`,
    badge: `${origin}/icons/badge-96.png?v=5`,
    dir: 'rtl',
    lang: 'ar',
    tag: (data && data.tag) || 'lametna',
    renotify: true,
    requireInteraction: false,
    silent: false,
    timestamp: Date.now(),
    data: { url: (data && data.url) || '/' },
  };
  event.waitUntil(
    (async () => {
      try {
        await self.registration.showNotification(title, options);
        reportDiag('push_shown', title);
      } catch (error) {
        reportDiag('push_error', 'showNotification: ' + (error && error.message ? error.message : String(error)));
        throw error;
      }
      // رقم على أيقونة التطبيق بعدد غير المقروء (لو المتصفح بيدعمه)
      try {
        const count = Number(data.badge) || 0;
        if (count > 0 && self.navigator.setAppBadge) await self.navigator.setAppBadge(count);
      } catch {
        /* مش مدعوم */
      }
    })()
  );
});

self.addEventListener('notificationclick', (event) => {
  reportDiag('push_click', (event.notification.data && event.notification.data.url) || '/');
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const client of all) {
        if (client.url === target && 'focus' in client) return client.focus();
      }
      for (const client of all) {
        if ('focus' in client) {
          await client.focus();
          if ('navigate' in client) return client.navigate(target);
        }
      }
      return self.clients.openWindow(target);
    })()
  );
});
