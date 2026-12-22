#!/usr/bin/env node
// اختبار شامل من الأول للآخر: HTTP + WebSocket + الأدوار + الإشارات.
// الاستخدام:
//   node test/e2e.mjs --base http://127.0.0.1:8787
//   node test/e2e.mjs --base https://lametna.us.ci

const args = process.argv.slice(2);
const baseArg = args.indexOf('--base');
const BASE = (baseArg >= 0 ? args[baseArg + 1] : 'http://127.0.0.1:8787').replace(/\/$/, '');

let passed = 0;
const failures = [];

function check(name, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failures.push(`${name}${detail ? ` — ${detail}` : ''}`);
    console.log(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const PNG_1PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

class Client {
  constructor(label) {
    this.label = label;
    this.cookie = '';
    this.token = '';
    this.user = null;
  }

  async req(path, { method = 'GET', body, headers = {} } = {}) {
    const init = { method, headers: { ...headers } };
    if (this.cookie) init.headers.cookie = this.cookie;
    if (this.token) init.headers.authorization = `Bearer ${this.token}`;
    if (body !== undefined) {
      init.headers['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const response = await fetch(`${BASE}${path}`, init);
    const setCookie = response.headers.get('set-cookie');
    if (setCookie) this.cookie = setCookie.split(';')[0];
    const text = await response.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: response.status, data, headers: response.headers, text };
  }

  async login(name, code) {
    const result = await this.req('/api/session', { method: 'POST', body: { name, code } });
    if (result.status === 200) {
      this.user = result.data.user;
      this.token = result.data.token;
    }
    return result;
  }
}

class Sock {
  constructor(url) {
    this.queue = [];
    this.waiters = [];
    this.closed = null;
    this.ws = new WebSocket(url);
    this.ws.addEventListener('message', (event) => {
      let data;
      try {
        data = JSON.parse(event.data);
      } catch {
        return;
      }
      const index = this.waiters.findIndex((w) => w.match(data));
      if (index >= 0) {
        const [waiter] = this.waiters.splice(index, 1);
        clearTimeout(waiter.timer);
        waiter.resolve(data);
      } else {
        this.queue.push(data);
      }
    });
    this.ws.addEventListener('close', (event) => {
      this.closed = { code: event.code, reason: event.reason };
      for (const waiter of this.waiters.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error(`socket closed ${event.code}`));
      }
    });
    this.opened = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', () => reject(new Error('socket error')));
    });
  }

  send(payload) {
    this.ws.send(JSON.stringify(payload));
  }

  next(match = () => true, timeout = 6000) {
    const index = this.queue.findIndex(match);
    if (index >= 0) return Promise.resolve(this.queue.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter = { match, resolve, reject };
      waiter.timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter);
        reject(new Error('timeout waiting for message'));
      }, timeout);
      this.waiters.push(waiter);
    });
  }

  ofType(type, timeout = 6000) {
    return this.next((m) => m.t === type, timeout);
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
  }
}

const wsUrl = (code, token) =>
  `${BASE.replace(/^http/, 'ws')}/ws/room/${code}?token=${encodeURIComponent(token)}`;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = Date.now().toString(36);

async function main() {
  console.log(`\n=== لمتنا e2e — ${BASE} ===\n`);

  console.log('١) الصحة والواجهة');
  const health = await new Client('anon').req('/api/health');
  check('GET /api/health = 200', health.status === 200, `status ${health.status}`);
  check('health.ok = true', health.data?.ok === true);

  const index = await fetch(`${BASE}/`);
  const html = await index.text();
  check('الصفحة الرئيسية = 200', index.status === 200, `status ${index.status}`);
  check('اللغة عربية RTL', /<html[^>]+lang="ar"[^>]+dir="rtl"/.test(html));
  check('العنوان اتغير من React Artifact', !html.includes('React Artifact'));
  check('سياسة CSP موجودة', !!index.headers.get('content-security-policy'));
  check('مفيش CORS مفتوح', index.headers.get('access-control-allow-origin') === null);
  const manifest = await fetch(`${BASE}/manifest.json`);
  check('manifest.json = 200', manifest.status === 200);

  console.log('\n٢) الهوية');
  const anon = new Client('anon');
  const unauth = await anon.req('/api/wall');
  check('التايملاين بدون دخول = 401', unauth.status === 401, `status ${unauth.status}`);

  const a = new Client('A');
  const signup = await a.login(`أحمد ${stamp}`, 'code-123456');
  check('إنشاء حساب = 200', signup.status === 200, JSON.stringify(signup.data).slice(0, 120));
  check('علم الحساب الجديد', signup.data?.new_account === true);
  check('كوكي الجلسة HttpOnly', /HttpOnly/i.test(signup.headers.get('set-cookie') || ''));
  check('توكن جلسة راجع', typeof signup.data?.token === 'string' && signup.data.token.length > 20);

  const wrong = await new Client('bad').login(`أحمد ${stamp}`, 'wrong-code-1');
  check('رمز غلط = 401', wrong.status === 401, `status ${wrong.status}`);

  const shortCode = await new Client('short').login(`اسم ${stamp}`, '123');
  check('رمز قصير مرفوض = 400', shortCode.status === 400, `status ${shortCode.status}`);

  const me = await a.req('/api/me');
  check('GET /api/me = 200', me.status === 200);
  check('الاسم رجع صح', me.data?.user?.name?.includes(stamp));
  check('إحصائيات موجودة', typeof me.data?.user?.stats?.posts === 'number');

  const relogin = await new Client('again').login(`أحمد ${stamp}`, 'code-123456');
  check('الدخول تاني بنفس الاسم والرمز', relogin.status === 200 && relogin.data?.new_account === false);
  check('نفس الحساب', relogin.data?.user?.id === signup.data?.user?.id);

  console.log('\n٣) التايملاين');
  const emptyWall = await a.req('/api/wall');
  check('التايملاين بيرجع مصفوفة', Array.isArray(emptyWall.data?.posts));

  const postText = `منشور تجريبي ${stamp}`;
  const created = await a.req('/api/posts', { method: 'POST', body: { text: postText } });
  check('نشر منشور = 201', created.status === 201, `status ${created.status}`);
  const postId = created.data?.post?.id;
  check('المنشور رجع بمعرّف', typeof postId === 'string');

  const emptyText = await a.req('/api/posts', { method: 'POST', body: { text: '   ' } });
  check('منشور فاضي مرفوض = 400', emptyText.status === 400, `status ${emptyText.status}`);

  const xss = await a.req('/api/posts', {
    method: 'POST',
    body: { text: '<img src=x onerror=alert(1)> <script>alert(2)</script>' },
  });
  check('نص فيه HTML اتخزن كنص', xss.status === 201 && xss.data?.post?.text.includes('<script>'));

  const wall = await a.req('/api/wall');
  check('المنشور ظهر في التايملاين', wall.data?.posts?.some((p) => p.id === postId));
  const minePost = wall.data?.posts?.find((p) => p.id === postId);
  check('الكاتب صح', minePost?.author?.id === a.user.id);
  check('mine = true لصاحبه', minePost?.mine === true);

  const like1 = await a.req(`/api/posts/${postId}/like`, { method: 'POST' });
  check('إعجاب = 200 وعدد 1', like1.status === 200 && like1.data?.likes === 1, JSON.stringify(like1.data));
  const like2 = await a.req(`/api/posts/${postId}/like`, { method: 'POST' });
  check('إعجاب مكرر مش بيزوّد العدد', like2.data?.likes === 1, `likes=${like2.data?.likes}`);
  const unlike = await a.req(`/api/posts/${postId}/like`, { method: 'DELETE' });
  check('إلغاء الإعجاب = 0', unlike.data?.likes === 0, `likes=${unlike.data?.likes}`);

  const reply = await a.req(`/api/posts/${postId}/replies`, { method: 'POST', body: { text: 'رد تجريبي' } });
  check('رد = 201', reply.status === 201, `status ${reply.status}`);
  const replies = await a.req(`/api/posts/${postId}/replies`);
  check('الردود بترجع', replies.data?.replies?.length === 1);

  console.log('\n٤) الصلاحيات');
  const b = new Client('B');
  const signupB = await b.login(`منى ${stamp}`, 'code-654321');
  check('حساب تاني = 200', signupB.status === 200);
  const bDelete = await b.req(`/api/posts/${postId}`, { method: 'DELETE' });
  check('مستخدم تاني مايقدرش يحذف = 403', bDelete.status === 403, `status ${bDelete.status}`);
  const bLike = await b.req(`/api/posts/${postId}/like`, { method: 'POST' });
  check('مستخدم تاني يعمل إعجاب', bLike.status === 200 && bLike.data?.likes === 1);
  const bWall = await b.req('/api/wall');
  check('mine = false عند غير صاحبه', bWall.data?.posts?.find((p) => p.id === postId)?.mine === false);

  console.log('\n٥) الصورة الشخصية');
  const avatar = await a.req('/api/me/avatar', { method: 'PUT', body: { data_url: PNG_1PX } });
  check('رفع صورة = 200', avatar.status === 200, `status ${avatar.status}`);
  const avatarGet = await fetch(`${BASE}/api/avatar/${a.user.id}`);
  check('الصورة بترجع', avatarGet.status === 200);
  check('نوع الصورة صح', avatarGet.headers.get('content-type') === 'image/png');
  const badAvatar = await a.req('/api/me/avatar', { method: 'PUT', body: { data_url: 'data:text/html;base64,AAA' } });
  check('صورة بنوع مرفوض = 400', badAvatar.status === 400, `status ${badAvatar.status}`);

  console.log('\n٦) الغرف');
  const room = await a.req('/api/rooms', { method: 'POST', body: { title: `غرفة ${stamp}` } });
  check('إنشاء غرفة = 201', room.status === 201, `status ${room.status}`);
  const code = room.data?.room?.code;
  check('الكود ٦ حروف', /^[A-Z0-9]{6}$/.test(code || ''), code);
  const roomsList = await a.req('/api/rooms');
  check('الغرفة في القايمة', roomsList.data?.rooms?.some((r) => r.code === code));
  const roomGet = await a.req(`/api/rooms/${code}`);
  check('جلب غرفة بالكود = 200', roomGet.status === 200 && roomGet.data?.room?.code === code);
  const missingRoom = await a.req('/api/rooms/ZZZZZZ');
  check('غرفة مش موجودة = 404', missingRoom.status === 404, `status ${missingRoom.status}`);

  const anonSock = new Sock(wsUrl(code, 'bad-token'));
  let anonRejected = false;
  try {
    await anonSock.opened;
  } catch {
    anonRejected = true;
  }
  check('WebSocket بدون جلسة مرفوض', anonRejected);
  anonSock.close();

  console.log('\n٧) غرفة صوت: اتصال، إشارات، أدوار');
  const sockA = new Sock(wsUrl(code, a.token));
  await sockA.opened;
  const welcomeA = await sockA.ofType('welcome');
  check('دخول A استقبل welcome', welcomeA.t === 'welcome');
  check('A بقى مضيف أول واحد', welcomeA.self?.role === 'host', welcomeA.self?.role);
  check('A عنده peerId', typeof welcomeA.self?.peerId === 'string');
  check('تاريخ الغرفة فاضي في الأول', Array.isArray(welcomeA.messages));

  const sockB = new Sock(wsUrl(code, b.token));
  await sockB.opened;
  const welcomeB = await sockB.ofType('welcome');
  check('دخول B استقبل welcome', welcomeB.t === 'welcome');
  check('B مستمع', welcomeB.self?.role === 'listener', welcomeB.self?.role);
  check('B شاف A في القايمة', welcomeB.members?.some((m) => m.peerId === welcomeA.self.peerId));

  const joinNotice = await sockA.ofType('peer-join');
  check('A اتبلّغ بدخول B', joinNotice.member?.peerId === welcomeB.self.peerId);

  const presenceB = await sockA.next((m) => m.t === 'presence' && m.members?.length === 2);
  check('الحضور اتحدث عند A', presenceB.members?.length === 2, `count=${presenceB.members?.length}`);

  // إشارات WebRTC
  sockA.send({ t: 'signal', to: welcomeB.self.peerId, data: { sdp: { type: 'offer', sdp: 'v=0-test' } } });
  const signalAtB = await sockB.ofType('signal');
  check('الإشارة وصلت من A لـB', signalAtB.from === welcomeA.self.peerId);
  check('محتوى الإشارة سليم', signalAtB.data?.sdp?.sdp === 'v=0-test');

  sockB.send({ t: 'signal', to: welcomeA.self.peerId, data: { candidate: { candidate: 'cand-1' } } });
  const signalAtA = await sockA.ofType('signal');
  check('المرشح رجع من B لـA', signalAtA.data?.candidate?.candidate === 'cand-1');

  // الأدوار
  sockB.send({ t: 'promote', target: welcomeA.self.peerId });
  const forbiddenPromote = await sockB.ofType('error');
  check('مستمع مايقدرش يرقّي = forbidden', forbiddenPromote.code === 'forbidden', forbiddenPromote.code);

  sockA.send({ t: 'promote', target: welcomeB.self.peerId });
  const roleAtB = await sockB.ofType('role');
  check('B اترقّى لمساعد', roleAtB.role === 'cohost', roleAtB.role);

  sockB.send({ t: 'kick', target: welcomeA.self.peerId });
  const forbiddenKick = await sockB.ofType('error');
  check('مساعد مايقدرش يطرد المضيف', forbiddenKick.code === 'forbidden');

  sockA.send({ t: 'mute', target: welcomeB.self.peerId });
  const forcedMute = await sockB.ofType('force-mute');
  check('B اتكتم بواسطة المضيف', forcedMute.by?.length > 0);

  // الشات
  sockA.send({ t: 'chat', text: `أهلاً ${stamp}` });
  const chatAtA = await sockA.ofType('chat');
  const chatAtB = await sockB.ofType('chat');
  check('رسالة عامة وصلت للاتنين', chatAtA.message?.text === chatAtB.message?.text && chatAtB.message.text.includes(stamp));
  check('الرسالة فيها اسم الكاتب', chatAtB.message?.from?.name?.includes(stamp));

  sockB.send({ t: 'dm', to: welcomeA.self.peerId, text: 'خاص سرّي' });
  const dmAtA = await sockA.ofType('dm');
  const dmAtB = await sockB.ofType('dm');
  check('الرسالة الخاصة وصلت للمرسل والمستقبل', dmAtA.message?.text === 'خاص سرّي' && dmAtB.message?.kind === 'private');

  // رسالة فاضية
  sockA.send({ t: 'chat', text: '   ' });
  const stillWaiting = await sockA
    .next((m) => m.t === 'chat' && m.message?.text === '', 800)
    .then(() => true)
    .catch(() => false);
  check('رسالة فاضية مابتتبعتش', stillWaiting === false);

  console.log('\n٨) الطرد وانتقال المضيف');
  const sockC = new Sock(wsUrl(code, (await new Client('C').login(`سامي ${stamp}`, 'code-777777')).data.token));
  await sockC.opened;
  const welcomeC = await sockC.ofType('welcome');
  check('عضو تالت دخل', welcomeC.t === 'welcome');

  sockA.send({ t: 'kick', target: welcomeC.self.peerId });
  const kicked = await sockC.ofType('kicked');
  check('العضو التالت اتطرد', kicked.reason?.length > 0);
  for (let i = 0; i < 40 && sockC.ws.readyState === 1; i++) await sleep(100);
  check('اتقفل عليه الاتصال بعد الطرد', sockC.ws.readyState !== 1, `readyState=${sockC.ws.readyState}`);
  const leaveNotice = await sockA.next((m) => m.t === 'peer-leave' && m.peerId === welcomeC.self.peerId, 4000).catch(() => null);
  check('المضيف شاف المطرود خرج', !!leaveNotice);

  // A (المضيف) يمشي → B (المساعد) يبقى مضيف
  sockA.close();
  const roleAfterLeave = await sockB.ofType('role');
  check('المضيف انتقل للمساعد لما خرج', roleAfterLeave.role === 'host', roleAfterLeave.role);

  // تاريخ الشات بيتحفظ جوّه الغرفة
  const sockD = new Sock(wsUrl(code, b.token));
  await sockD.opened;
  const welcomeD = await sockD.ofType('welcome');
  check('التاريخ بيرجع لما حد يدخل تاني', welcomeD.messages?.some((m) => m.text?.includes(stamp)));
  check('داخل جديد بياخد دور مستمع', welcomeD.self?.role === 'listener', welcomeD.self?.role);
  sockD.close();
  sockB.close();

  console.log('\n٩) حدود المعدل والحماية');
  const limiter = new Client('limit');
  await limiter.login(`محمد ${stamp}`, 'code-999999');
  let sawLimit = false;
  for (let i = 0; i < 15; i++) {
    const result = await limiter.req('/api/posts', { method: 'POST', body: { text: `سبام ${i}` } });
    if (result.status === 429) {
      sawLimit = true;
      break;
    }
  }
  check('حد النشر شغال (429)', sawLimit);

  const badJson = await fetch(`${BASE}/api/posts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: a.cookie, authorization: `Bearer ${a.token}` },
    body: '{oops',
  });
  check('JSON غلط = 400', badJson.status === 400, `status ${badJson.status}`);

  const unknown = await a.req('/api/nope');
  check('مسار مجهول = 404 JSON', unknown.status === 404 && unknown.data?.error === 'not_found');

  const tampered = await new Client('tamper').req('/api/me', {
    headers: { authorization: 'Bearer v1.eyJ1aWQiOiJ4IiwiZXhwIjo5OTk5OTk5OTk5OTk5fQ.forged' },
  });
  check('توكن مزوّر مرفوض = 401', tampered.status === 401, `status ${tampered.status}`);

  const spa = await fetch(`${BASE}/some/deep/route`);
  const spaBody = await spa.text();
  check('مسارات SPA بترجع الواجهة', spa.status === 200 && spaBody.includes('<title>لمتنا'));

  console.log(`\n=== النتيجة: ${passed} نجح، ${failures.length} فشل ===`);
  if (failures.length) {
    for (const failure of failures) console.log(`  ✗ ${failure}`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('\nالاختبار اتوقف:', error);
  process.exitCode = 1;
});
