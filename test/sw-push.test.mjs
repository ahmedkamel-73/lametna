// اختبار قابل للتكرار لمعالج الإشعارات في service worker (بدون متصفح).
// يشغّل public/sw.js داخل بيئة مزيفة و يفحص: العنوان و النص، الأيقونات، و نداءات التشخيص.
import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert';

const source = fs.readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');

function makeEnv({ failShow = false } = {}) {
  const listeners = {};
  const shown = [];
  const diag = [];
  const opened = [];
  const focused = [];
  const badges = [];
  const clients = [
    { url: 'https://lametna.us.ci/', focus: async () => focused.push('existing'), navigate: async (u) => opened.push(u) },
  ];
  const self = {
    location: { origin: 'https://lametna.us.ci' },
    addEventListener: (type, fn) => {
      (listeners[type] ||= []).push(fn);
    },
    skipWaiting: async () => {},
    registration: {
      showNotification: async (title, options) => {
        if (failShow) throw new Error('registration is not active');
        shown.push({ title, options });
      },
    },
    clients: {
      claim: async () => {},
      matchAll: async () => clients,
      openWindow: async (u) => {
        opened.push(u);
        return null;
      },
    },
    navigator: { setAppBadge: async (n) => badges.push(n) },
  };
  const sandbox = {
    self,
    caches: {
      open: async () => ({ addAll: async () => {}, match: async () => null, put: async () => {}, delete: async () => {} }),
      keys: async () => [],
      delete: async () => {},
    },
    fetch: async (url, init) => {
      diag.push({ url: String(url), body: init && init.body ? JSON.parse(init.body) : null });
      return { ok: true, json: async () => ({ ok: true }) };
    },
    Response: class {
      constructor(body, init) {
        this.body = body;
        this.init = init;
      }
      static redirect(u, s) {
        return { u, s };
      }
    },
    URL,
    console,
    setTimeout,
    clearTimeout,
    Date,
    JSON,
    String,
    Number,
    Promise,
    Error,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox, { filename: 'sw.js' });
  return { listeners, shown, diag, opened, focused, badges };
}

function pushEvent(payload, { json = true } = {}) {
  const waits = [];
  return {
    event: {
      data:
        payload === undefined
          ? null
          : {
              json: () => {
                if (!json) throw new Error('bad json');
                return payload;
              },
              text: () => String(payload),
            },
      waitUntil: (p) => waits.push(p),
    },
    waits,
  };
}

async function run() {
  const results = [];

  // ١) حمولة كاملة
  {
    const env = makeEnv();
    const { event, waits } = pushEvent({ title: 'لمتنا', body: 'اختبار — الإشعار بالنص شغال', url: '/p/abc123', tag: 'lametna-like', badge: 2 });
    env.listeners.push[0](event);
    await Promise.all(waits);
    const n = env.shown[0];
    assert.equal(n.title, 'لمتنا');
    assert.equal(n.options.body, 'اختبار — الإشعار بالنص شغال');
    assert.equal(n.options.dir, 'rtl');
    assert.equal(n.options.lang, 'ar');
    assert.equal(n.options.renotify, true);
    assert.equal(n.options.icon, 'https://lametna.us.ci/icons/icon-512.png?v=5');
    assert.equal(n.options.badge, 'https://lametna.us.ci/icons/badge-96.png?v=5');
    assert.equal(n.options.data.url, '/p/abc123');
    assert.deepEqual(env.diag.map((d) => d.body.event), ['push_received', 'push_shown']);
    assert.deepEqual(env.badges, [2]);
    results.push('١) حمولة كاملة: عنوان و نص صح، أيقونات مطلقة، rtl/ar، renotify، شارة 2، و تشخيص received+shown ✅');
  }

  // ٢) حمولة فاضية — لازم نص افتراضي
  {
    const env = makeEnv();
    const { event, waits } = pushEvent({});
    env.listeners.push[0](event);
    await Promise.all(waits);
    const n = env.shown[0];
    assert.equal(n.title, 'لمتنا');
    assert.equal(n.options.body, 'لديك جديد في لمتنا');
    results.push('٢) حمولة فاضية: «لمتنا» + «لديك جديد في لمتنا» — مفيش إشعار فاضي ✅');
  }

  // ٣) JSON تالف
  {
    const env = makeEnv();
    const { event, waits } = pushEvent('نص خام', { json: false });
    env.listeners.push[0](event);
    await Promise.all(waits);
    assert.equal(env.shown[0].options.body, 'نص خام');
    assert.ok(env.diag.some((d) => d.body.event === 'push_error' && /json/.test(d.body.detail)));
    results.push('٣) JSON تالف: push_error متسجّل و النص الخام اتعرض ✅');
  }

  // ٤) فشل العرض
  {
    const env = makeEnv({ failShow: true });
    const { event, waits } = pushEvent({ title: 'لمتنا', body: 'سيفشل' });
    env.listeners.push[0](event);
    await Promise.all(waits.map((p) => p.catch(() => {})));
    const errorRow = env.diag.find((d) => d.body.event === 'push_error');
    assert.ok(errorRow, 'لازم يسجّل push_error');
    assert.match(errorRow.body.detail, /showNotification/);
    results.push('٤) فشل العرض: اتسجّل push_error بنص الخطأ ✅');
  }

  // ٥) الضغط على الإشعار
  {
    const env = makeEnv();
    const waits = [];
    env.listeners.notificationclick[0]({
      notification: { data: { url: '/p/abc123' }, close: () => {} },
      waitUntil: (p) => waits.push(p),
    });
    await Promise.all(waits);
    assert.equal(env.focused[0], 'existing');
    assert.ok(env.diag.some((d) => d.body.event === 'push_click'));
    results.push('٥) الضغط على الإشعار: ركّز على التاب المفتوح و سجّل push_click ✅');
  }

  console.log(results.join('\n'));
}

run().catch((error) => {
  console.error('FAILED:', error && error.message ? error.message : error);
  process.exit(1);
});
