// Service Worker: شبكة أولاً للواجهة (عشان التحديثات توصل فوراً)، و كاش احتياطي لما النت يقطع.
const CACHE = 'lametna-v2-10';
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

  // استقبال المشاركة من تطبيق تاني (Web Share Target)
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
          /* لو القراءة فشلت، بنكمّل و بنفتح التطبيق زي ما هو */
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
