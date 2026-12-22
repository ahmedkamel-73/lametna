# لمتنا — مساحة حرة للحديث

تطبيق ويب (PWA) فيه تايملاين وغرف صوتية: تنشر، ترد، تعمل إعجاب، وتفتح غرفة صوت بكود تبعته لأصحابك.

النسخة دي مبنية من الأول على **Cloudflare Workers** (مش Pages)، بقاعدة **D1**، و **Durable Object** لكل غرفة صوت — عشان إشارات WebRTC تشتغل بجد.

- الموقع: https://lametna.us.ci
- نسخة العمال: https://lametna.ahmed73.workers.dev

---

## إيه اللي جوه

| الحاجة | التفاصيل |
| --- | --- |
| الواجهة | HTML/CSS/JS عادي، عربي RTL، من غير أي build step. PWA بمانيفست و service worker. |
| الهوية | الاسم + الرمز. الرمز بيتخزن مشفّر (PBKDF2-SHA256 + salt عشوائي)، والجلسة كوكي `HttpOnly` موقّع بـHMAC. |
| التايملاين | منشورات، ردود، إعجابات، حذف منشورك، نبذة وصورة شخصية. |
| الغرف الصوتية | كود غرفة، مضيف/مساعد/مستمع، رفع يد، كتم، طرد، انتقال المضيف تلقائياً، شات عام وخاص. |
| الصوت | WebRTC مباشر بين المتصفحات (mesh). السيرفر بيوصّل الإشارات بس، الصوت ما بيعديش عليه. |
| الحماية | مفيش CORS مفتوح، كل نص من المستخدم بيتعرض كـtext، CSP، وحدود معدل على الدخول والنشر والردود والتفاعل. |

## الهيكل

```
src/
  index.js      نقطة الدخول: /api، /ws/room/*، والملفات الثابتة
  api.js        كل مسارات الـAPI
  auth.js       تشفير الرمز، توقيع الجلسة، الكوكيز
  util.js       ردود JSON، تحقق المدخلات، حدود المعدل
  room.js       Durable Object للغرفة: حضور، أدوار، إشارات، شات
public/
  index.html    هيكل الصفحة
  app.js        منطق الواجهة
  room-client.js  WebRTC + WebSocket في المتصفح
  styles.css    التنسيق (RTL، موبايل أولاً)
  manifest.json / sw.js / icons/
migrations/
  0001_init.sql السكيما
test/
  e2e.mjs       اختبار كامل (HTTP + WebSocket + أدوار + إشارات)
wrangler.toml
```

## التشغيل المحلي

```bash
npm install
cp .dev.vars.example .dev.vars          # فيه SESSION_SECRET للتطوير
npx wrangler d1 migrations apply lametna --local
npx wrangler dev
```

بعدين افتح http://127.0.0.1:8787

> ملاحظة: لو حالة wrangler المحلية على قرص شبكي و ظهر `Bus error`، شغّل بـ `--persist-to /tmp/lametna-state` في الأمرين (migrations و dev).

## النشر على Cloudflare

1. **اعمل قاعدة D1** (مرة واحدة):

```bash
npx wrangler d1 create lametna
```

حطّ `database_id` اللي بيرجع في `wrangler.toml`.

2. **حط السيكرت** (مرة واحدة، وكل مرة تغيّره):

```bash
npx wrangler secret put SESSION_SECRET
```

اكتب قيمة عشوائية طويلة (مثلاً `openssl rand -base64 48`).

3. **طبّق السكيما على القاعدة الحقيقية**:

```bash
npx wrangler d1 migrations apply lametna --remote
```

4. **انشر**:

```bash
npx wrangler deploy
```

الأمر بيطلع Worker + الملفات الثابتة + الـDurable Object. أول نشرة بتعمل migration الـDO تلقائياً (`new_sqlite_classes` في `wrangler.toml`).

## ربط نطاق

النطاق لازم يكون **zone** على نفس حساب Cloudflare (NS بتاعته متحولة لـCloudflare). بعد كده ضيف في `wrangler.toml`:

```toml
routes = [
  { pattern = "lametna.us.ci", custom_domain = true }
]
```

و انشر تاني بـ `npx wrangler deploy`. Cloudflare بيعمل سجل DNS و شهادة SSL لوحده.

## الاختبار

```bash
# محلي
npx wrangler dev            # في تيرمنال تاني
node test/e2e.mjs --base http://127.0.0.1:8787

# على الموقع الحقيقي
node test/e2e.mjs --base https://lametna.us.ci
```

الاختبار بيغطي: الصحة، الواجهة، CSP، الدخول و الرمز الغلط، الصلاحيات، الصورة، التايملاين، الإعجاب والردود، الغرف، الإشارات، الأدوار، الكتم، الطرد، انتقال المضيف، الشات العام والخاص، حدود المعدل، و التوكن المزوّر. آخر تشغيل: **79 فحص، كلهم نجحوا**.

## ملاحظات مهمة

- **الصوت mesh**: كل واحد متصل بالباقي مباشرة. مناسب لغرفة عيلة أو أصحاب (لحد ~6–8). فوق كده محتاج SFU (زي Cloudflare Realtime).
- **STUN بس من غير TURN**: شبكات الشركات اللي بتقفل UDP ممكن الصوت ما يشتغلش فيها. الحل: ضيف TURN مدفوع أو مجاني لو احتجت.
- **الرمز هو كلمة السر**: اختار رمز طويل. الدخول محدود بـ20 محاولة/10 دقايق لكل IP و 10 لكل حساب.
- **PBKDF2 على Workers**: أقصى عدد لفات مدعوم 100 ألف، فالتشفير متظبط على 100 ألف (أقصى المسموح على المنصة).
- **الغرف مش بتتفضى لوحدها**: الشات بيتخزن في الـDO. لو عايز تنضيف دوري، ضيف cron trigger.

## الترخيص

MIT — شوف `LICENSE`.
