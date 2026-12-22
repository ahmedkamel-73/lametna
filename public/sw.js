// Service Worker: الشبكة أولًا للواجهة (لتصل التحديثات فورًا)، و كاش احتياطي عند انقطاع الشبكة.
const CACHE = 'lametna-v2-40';
const SHARE_CACHE = 'lametna-share';
const SHELL = ['/', '/index.html', '/styles.css', '/app.js', '/room-client.js', '/manifest.json'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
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

  event.respondWith(
    fetch(event.request)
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
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : '' };
  }
  const title = data.title || 'لمتنا';
  // مسارات مطلقة بالدومين: كروم بيرجع لحرف من اسم التطبيق لو الأيقونة ما تحمّلش
  const origin = self.location.origin;
  const options = {
    body: data.body || '',
    icon: `${origin}/icons/icon-512.png?v=4`,
    badge: `${origin}/icons/badge-96.png?v=4`,
    dir: 'rtl',
    lang: 'ar',
    tag: data.tag || 'lametna',
    data: { url: data.url || '/' },
  };
  event.waitUntil(
    (async () => {
      await self.registration.showNotification(title, options);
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
