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

const usernameFor = (name) => `u${Buffer.from(name).toString('hex').slice(0, 14)}`;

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

  async login(name, code, username = usernameFor(name)) {
    const result = await this.req('/api/session', { method: 'POST', body: { name, code, username } });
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

  console.log('\n١٠) صورة البروفايل (البايتات)');
  const avRes = await fetch(`${BASE}/api/avatar/${a.user.id}`);
  const avBuf = new Uint8Array(await avRes.arrayBuffer());
  const isPng = avBuf[0] === 0x89 && avBuf[1] === 0x50 && avBuf[2] === 0x4e && avBuf[3] === 0x47;
  const looksLikeText = avBuf[0] === 0x32 && avBuf[1] === 0x35;
  check('الصورة بترجع بايتات صورة حقيقية', isPng, `first bytes: ${[...avBuf.slice(0, 4)].join(',')}`);
  check('مش نص "255,216,..."', !looksLikeText);

  console.log('\n١١) حد الحروف ٢٨٠');
  const long280 = await a.req('/api/posts', { method: 'POST', body: { text: 'ا'.repeat(280) } });
  check('٢٨٠ حرف مسموح', long280.status === 201, `status ${long280.status}`);
  const longOver = await a.req('/api/posts', { method: 'POST', body: { text: 'ا'.repeat(20001) } });
  check('٢٠٠٠١ حرف مرفوض', longOver.status === 400 && longOver.data?.error === 'text_too_long', `status ${longOver.status}`);
  const longPostId = long280.data?.post?.id;

  console.log('\n١٢) الثريد');
  const root = await a.req('/api/posts', { method: 'POST', body: { text: `جذر التسلسل ${stamp}` } });
  const rootId = root.data?.post?.id;
  const child1 = await a.req('/api/posts', { method: 'POST', body: { text: 'التاني في التسلسل', parent_id: rootId } });
  check('إضافة منشور للتسلسل = 201', child1.status === 201, `status ${child1.status}`);
  check('الابن مربوط بالجذر', child1.data?.post?.parent_id === rootId);
  const child2 = await a.req('/api/posts', { method: 'POST', body: { text: 'التالت في التسلسل', parent_id: child1.data?.post?.id } });
  check('الابن التالت بيتربط بالجذر مش بالابن', child2.data?.post?.parent_id === rootId, child2.data?.post?.parent_id);
  const threadView = await a.req(`/api/posts/${rootId}`);
  check('صفحة التسلسل فيها ٣ منشورات', threadView.data?.thread?.length === 3, `count=${threadView.data?.thread?.length}`);
  const wallWithThread = await a.req('/api/wall');
  const rootInWall = wallWithThread.data?.posts?.find((p) => p.id === rootId);
  check('التسلسل بيظهر كوحدة في التايملاين', rootInWall?.thread?.length === 2, `thread=${rootInWall?.thread?.length}`);

  console.log('\n١٣) الاقتباس و إعادة النشر');
  const quote = await b.req('/api/posts', { method: 'POST', body: { text: 'تعليقي على الكلام ده', quoted_id: longPostId } });
  check('اقتباس = 201', quote.status === 201, `status ${quote.status}`);
  check('نوعه quote', quote.data?.post?.kind === 'quote', quote.data?.post?.kind);
  check('المنشور المقتبس جوه الاقتباس', quote.data?.post?.quoted?.id === longPostId);
  const repost = await b.req(`/api/posts/${longPostId}/repost`, { method: 'POST' });
  check('إعادة نشر = 201', repost.status === 201 || repost.data?.reposted === true, `status ${repost.status}`);
  const repostAgain = await b.req(`/api/posts/${longPostId}/repost`, { method: 'POST' });
  check('إعادة نشر مكررة مش بتكرر', repostAgain.status === 200);
  const wallAfterRepost = await b.req('/api/wall');
  const repostItem = wallAfterRepost.data?.posts?.find((p) => p.kind === 'repost' && p.original?.id === longPostId);
  check('إعادة النشر ظاهرة بالأصل', !!repostItem);
  check('نص إعادة النشر فاضي (مش مكرر)', repostItem?.text === '');
  const ownRepost = await a.req(`/api/posts/${longPostId}/repost`, { method: 'POST' });
  check('مش ممكن تعيد نشر منشورك', ownRepost.status === 400, `status ${ownRepost.status}`);
  const unrep = await b.req(`/api/posts/${longPostId}/repost`, { method: 'DELETE' });
  check('إلغاء إعادة النشر', unrep.status === 200 && unrep.data?.reposted === false);

  console.log('\n١٤) الحفظ و الحجب');
  const save1 = await a.req(`/api/posts/${longPostId}/save`, { method: 'POST' });
  check('حفظ منشور', save1.status === 200 && save1.data?.saved === true);
  const savedList = await a.req('/api/me/saved');
  check('المنشور في المحفوظات', savedList.data?.posts?.some((p) => p.id === longPostId));
  const unsave = await a.req(`/api/posts/${longPostId}/save`, { method: 'DELETE' });
  check('إزالة من المحفوظات', unsave.data?.saved === false);
  const blockRes = await b.req(`/api/users/${a.user.id}/block`, { method: 'POST' });
  check('حجب مستخدم', blockRes.status === 200 && blockRes.data?.blocked === true);
  const wallB = await b.req('/api/wall');
  check('منشورات المحجوب اختفت', !wallB.data?.posts?.some((p) => p.author?.id === a.user.id));
  const blocksList = await b.req('/api/me/blocks');
  check('قايمة المحجوبين فيها', blocksList.data?.blocked?.some((u) => u.id === a.user.id));
  await b.req(`/api/users/${a.user.id}/block`, { method: 'DELETE' });
  const wallB2 = await b.req('/api/wall');
  check('بعد فك الحجب رجعت المنشورات', wallB2.data?.posts?.some((p) => p.author?.id === a.user.id));

  console.log('\n١٥) البلاغات و الإدارة');
  const report = await b.req(`/api/posts/${longPostId}/report`, { method: 'POST', body: { reason: 'إساءة' } });
  check('بلاغ = 201', report.status === 201, `status ${report.status}`);
  const dupReport = await b.req(`/api/posts/${longPostId}/report`, { method: 'POST', body: { reason: 'إساءة' } });
  check('بلاغ مكرر مرفوض', dupReport.status === 409, `status ${dupReport.status}`);

  const meA = await a.req('/api/me');
  const adminExpected = meA.data?.user?.role === 'admin';
  check('دور الحساب معروف', ['admin', 'user'].includes(meA.data?.user?.role), meA.data?.user?.role);
  const normalAdmin = await b.req('/api/admin/stats');
  check('مستخدم عادي مرفوض من الإدارة = 403', normalAdmin.status === 403, `status ${normalAdmin.status}`);
  const normalUsers = await b.req('/api/admin/users');
  check('مستخدم عادي مرفوض من قايمة المستخدمين', normalUsers.status === 403);

  if (adminExpected) {
    const stats = await a.req('/api/admin/stats');
    check('إحصائيات الإدارة شغالة', stats.status === 200 && typeof stats.data?.stats?.users === 'number');
    const reports = await a.req('/api/admin/reports');
    check('البلاغات ظاهرة للإدارة', reports.data?.reports?.some((r) => r.post_id === longPostId));
    const suspend = await a.req(`/api/admin/users/${b.user.id}`, { method: 'POST', body: { status: 'suspended' } });
    check('إيقاف مستخدم', suspend.status === 200 && suspend.data?.user?.status === 'suspended');
    const suspendedPost = await b.req('/api/posts', { method: 'POST', body: { text: 'وأنا موقوف' } });
    check('الموقوف ما يقدرش ينشر = 403', suspendedPost.status === 403, `status ${suspendedPost.status}`);
    await a.req(`/api/admin/users/${b.user.id}`, { method: 'POST', body: { status: 'active' } });
    const verify = await a.req(`/api/admin/users/${b.user.id}`, { method: 'POST', body: { verified: true } });
    check('توثيق مستخدم', verify.data?.user?.verified === 1);
    const pin = await a.req(`/api/admin/posts/${longPostId}`, { method: 'POST', body: { pinned: true } });
    check('تثبيت منشور', pin.data?.pinned === true);
    const wallPinned = await a.req('/api/wall');
    check('المثبت أول التايملاين', wallPinned.data?.posts?.[0]?.id === longPostId, wallPinned.data?.posts?.[0]?.id);
    const unpin = await a.req(`/api/admin/posts/${longPostId}`, { method: 'POST', body: { pinned: false } });
    check('إلغاء التثبيت', unpin.data?.pinned === false);
    const openReport = reports.data.reports.find((r) => r.post_id === longPostId);
    const resolve = await a.req(`/api/admin/reports/${openReport.id}`, { method: 'POST', body: { action: 'dismiss' } });
    check('معالجة بلاغ', resolve.status === 200);
    const promote = await a.req(`/api/admin/users/${b.user.id}`, { method: 'POST', body: { role: 'admin' } });
    check('ترقية أدمن من اللوحة', promote.data?.user?.role === 'admin');
    const bAdmin = await b.req('/api/admin/stats');
    check('الأدمن الجديد يقدر يدخل', bAdmin.status === 200);
    await a.req(`/api/admin/users/${b.user.id}`, { method: 'POST', body: { role: 'user' } });
    const bDemoted = await b.req('/api/admin/stats');
    check('بعد سحب الإدارة مرفوض', bDemoted.status === 403);
    const selfDemote = await a.req(`/api/admin/users/${a.user.id}`, { method: 'POST', body: { role: 'user' } });
    check('مش ممكن تشيل الإدارة من نفسك', selfDemote.status === 400);
  }

  console.log('\n١٦) حذف الحساب');
  const tempUser = new Client('del');
  await tempUser.login(`مؤقت ${stamp}`, 'code-555555');
  const delWrong = await tempUser.req('/api/me', { method: 'DELETE', body: { code: 'wrong-code' } });
  check('حذف برمز غلط مرفوض = 401', delWrong.status === 401, `status ${delWrong.status}`);
  const delOk = await tempUser.req('/api/me', { method: 'DELETE', body: { code: 'code-555555' } });
  check('حذف الحساب = 200', delOk.status === 200, `status ${delOk.status}`);
  const afterDelete = await tempUser.req('/api/me');
  check('الجلسة بطلت بعد الحذف = 401', afterDelete.status === 401);
  const reLogin = await new Client('del2').login(`مؤقت ${stamp}`, 'code-555555');
  check('الحساب المحذوف مايدخلش تاني', reLogin.status === 403 || reLogin.data?.new_account === true);

  console.log('\n١٧) الرسائل الخاصة');
  const dmA = new Client('dmA');
  await dmA.login(`هدى ${stamp}`, 'code-313131');
  const dmB = new Client('dmB');
  await dmB.login(`كريم ${stamp}`, 'code-323232');
  const dmC = new Client('dmC');
  await dmC.login(`نور ${stamp}`, 'code-333333');

  const threadOpen = await dmA.req('/api/dm/threads', { method: 'POST', body: { user_id: dmB.user.id } });
  check('فتح محادثة = 200', threadOpen.status === 200, `status ${threadOpen.status}`);
  const threadId = threadOpen.data?.thread?.id;
  check('المحادثة ليها id', !!threadId);
  const threadAgain = await dmA.req('/api/dm/threads', { method: 'POST', body: { user_id: dmB.user.id } });
  check('نفس المحادثة مايتكررش', threadAgain.data?.thread?.id === threadId);
  const selfThread = await dmA.req('/api/dm/threads', { method: 'POST', body: { user_id: dmA.user.id } });
  check('محادثة مع النفس مرفوضة = 400', selfThread.status === 400);

  const send1 = await dmA.req(`/api/dm/threads/${threadId}/messages`, { method: 'POST', body: { body: 'إزيك يا كريم' } });
  check('إرسال رسالة = 201', send1.status === 201, `status ${send1.status}`);
  const send2 = await dmB.req(`/api/dm/threads/${threadId}/messages`, { method: 'POST', body: { body: 'الحمد لله، إنت عامل إيه؟' } });
  check('الرد من الطرف التاني', send2.status === 201);
  const emptyMsg = await dmA.req(`/api/dm/threads/${threadId}/messages`, { method: 'POST', body: { body: '   ' } });
  check('رسالة فاضية مرفوضة = 400', emptyMsg.status === 400, `status ${emptyMsg.status}`);
  const longMsg = await dmA.req(`/api/dm/threads/${threadId}/messages`, { method: 'POST', body: { body: 'ا'.repeat(1001) } });
  check('رسالة أطول من ١٠٠٠ مرفوضة = 400', longMsg.status === 400, `status ${longMsg.status}`);

  const send3 = await dmA.req(`/api/dm/threads/${threadId}/messages`, { method: 'POST', body: { body: 'وصلت الرسالة؟' } });
  check('رسالة تالتة من A', send3.status === 201);
  const inboxA = await dmA.req('/api/dm/threads');
  check('المحادثة ظاهرة عند A', inboxA.data?.threads?.some((t) => t.id === threadId));
  const inboxB = await dmB.req('/api/dm/threads');
  const bThread = inboxB.data?.threads?.find((t) => t.id === threadId);
  check('المحادثة ظاهرة عند B', !!bThread);
  check('B عنده رسالة غير مقروءة', bThread?.unread >= 1, `unread ${bThread?.unread}`);
  const unreadBefore = await dmB.req('/api/dm/unread');
  check('عدّاد غير المقروء فوق الصفر', unreadBefore.data?.unread >= 1, `unread ${unreadBefore.data?.unread}`);

  const messages = await dmB.req(`/api/dm/threads/${threadId}/messages`);
  check('الرسايل بتوصل للطرفين', messages.data?.messages?.length === 3, `count ${messages.data?.messages?.length}`);
  check('الرسالة الأولى من A', messages.data?.messages?.[0]?.mine === false);
  const read = await dmB.req(`/api/dm/threads/${threadId}/read`, { method: 'POST' });
  check('تعليم المحادثة كمقروءة', read.status === 200);
  const unreadAfter = await dmB.req('/api/dm/unread');
  check('العدّاد رجع صفر', unreadAfter.data?.unread === 0, `unread ${unreadAfter.data?.unread}`);

  const outsider = await dmC.req(`/api/dm/threads/${threadId}/messages`);
  check('طرف تالت مرفوض = 403', outsider.status === 403, `status ${outsider.status}`);
  const outsiderSend = await dmC.req(`/api/dm/threads/${threadId}/messages`, { method: 'POST', body: { body: 'أنا مش طرف' } });
  check('طرف تالت مايبعتش = 403', outsiderSend.status === 403, `status ${outsiderSend.status}`);
  const anonDm = await new Client('anonDm').req('/api/dm/threads');
  check('غير المسجل مرفوض = 401', anonDm.status === 401);

  await dmB.req(`/api/users/${dmA.user.id}/block`, { method: 'POST' });
  const blockedSend = await dmA.req(`/api/dm/threads/${threadId}/messages`, { method: 'POST', body: { body: 'وصلت؟' } });
  check('المحجوب مايوصلهوش رسالة = 403', blockedSend.status === 403, `status ${blockedSend.status}`);
  const blockedOpen = await dmA.req('/api/dm/threads', { method: 'POST', body: { user_id: dmB.user.id } });
  check('مش ممكن تفتح محادثة مع اللي حجبك = 403', blockedOpen.status === 403, `status ${blockedOpen.status}`);
  await dmB.req(`/api/users/${dmA.user.id}/block`, { method: 'DELETE' });

  console.log('\n١٨) الستوري');
  const storyText = await dmA.req('/api/stories', { method: 'POST', body: { kind: 'text', text: `ستوري تجربة ${stamp}`, bg: 'blue' } });
  check('نشر ستوري نصي = 201', storyText.status === 201, `status ${storyText.status}`);
  const storyId = storyText.data?.story?.id;
  const emptyStory = await dmA.req('/api/stories', { method: 'POST', body: { kind: 'text', text: '   ' } });
  check('ستوري فاضي مرفوض = 400', emptyStory.status === 400, `status ${emptyStory.status}`);
  const longStory = await dmA.req('/api/stories', { method: 'POST', body: { kind: 'text', text: 'ا'.repeat(281) } });
  check('ستوري أطول من ٢٨٠ مرفوض = 400', longStory.status === 400, `status ${longStory.status}`);

  const listB = await dmB.req('/api/stories');
  const groupA = listB.data?.groups?.find((g) => g.user.id === dmA.user.id);
  check('ستوري A ظاهر عند B', !!groupA, `groups ${listB.data?.groups?.length}`);
  check('ستوري B لسه مشافهوش', groupA?.stories?.[0]?.viewed === false);
  const viewStory = await dmB.req(`/api/stories/${storyId}/view`, { method: 'POST' });
  check('تعليم الستوري كمشاهد', viewStory.status === 200);
  const listB2 = await dmB.req('/api/stories');
  const viewedGroup = listB2.data?.groups?.find((g) => g.user.id === dmA.user.id);
  check('بقى متشاهد عند B', viewedGroup?.stories?.[0]?.viewed === true);

  const mineList = await dmA.req('/api/stories');
  const mineGroup = mineList.data?.groups?.find((g) => g.user.id === dmA.user.id);
  check('صاحب الستوري شايف عدد المشاهدات', mineGroup?.stories?.[0]?.views >= 1, `views ${mineGroup?.stories?.[0]?.views}`);
  check('ستوري صاحبه معلم mine', mineGroup?.stories?.[0]?.mine === true);

  const storyImage = await dmA.req('/api/stories', {
    method: 'POST',
    body: { kind: 'image', data: PNG_1PX, text: 'صورة' },
  });
  check('نشر ستوري صورة = 201', storyImage.status === 201, `status ${storyImage.status}`);
  const imageId = storyImage.data?.story?.id;
  const media = await fetch(`${BASE}/api/stories/${imageId}/media`);
  const mediaType = media.headers.get('content-type') || '';
  const mediaBytes = new Uint8Array(await media.arrayBuffer());
  check('صورة الستوري بترجع image/png', mediaType.startsWith('image/png'), mediaType);
  check('أول بايتات الصورة PNG', mediaBytes[0] === 0x89 && mediaBytes[1] === 0x50, `${mediaBytes[0]},${mediaBytes[1]}`);

  const storyDeleteOther = await dmB.req(`/api/stories/${storyId}`, { method: 'DELETE' });
  check('مش ممكن تحذف ستوري غيرك = 403', storyDeleteOther.status === 403, `status ${storyDeleteOther.status}`);
  const storyDelete = await dmA.req(`/api/stories/${storyId}`, { method: 'DELETE' });
  check('صاحب الستوري يحذفه', storyDelete.status === 200);
  const listAfterDelete = await dmB.req('/api/stories');
  const goneGroup = listAfterDelete.data?.groups?.find((g) => g.user.id === dmA.user.id);
  check('الستوري المحذوف اختفى', !goneGroup?.stories?.some((s) => s.id === storyId));

  await dmB.req(`/api/users/${dmA.user.id}/block`, { method: 'POST' });
  const blockedStories = await dmB.req('/api/stories');
  check('ستوري المحجوب مش ظاهر', !blockedStories.data?.groups?.some((g) => g.user.id === dmA.user.id));
  await dmB.req(`/api/users/${dmA.user.id}/block`, { method: 'DELETE' });

  console.log('\n١٩) أسماء المستخدمين');
  const userA = new Client('unA');
  await userA.login(`سالم ${stamp}`, 'code-414141');
  check('الحساب الجديد بياخد اسم مستخدم', !!userA.user.username, userA.user?.username);
  check('اسم المستخدم بيبدأ بحرف لاتيني', /^u[0-9a-f]+$/.test(userA.user.username || ''), userA.user.username);
  const meWithUsername = await userA.req('/api/me');
  check('/api/me بيرجّع اسم المستخدم', meWithUsername.data?.user?.username === userA.user.username);

  const checkTaken = await userA.req('/api/username-available?u=' + encodeURIComponent(userA.user.username));
  check('فحص اسم مستخدم ماخوذ بيرجّع مش متاح', checkTaken.data?.available === false, JSON.stringify(checkTaken.data));
  const checkFree = await userA.req('/api/username-available?u=' + encodeURIComponent(`free_${stamp}`));
  check('فحص اسم جديد بيرجّع متاح', checkFree.data?.available === true, JSON.stringify(checkFree.data));
  const dup = new Client('unDup');
  const dupResult = await dup.req('/api/session', {
    method: 'POST',
    body: { name: `سالم تاني ${stamp}`, username: userA.user.username, code: 'code-424242' },
  });
  check('محاولة انتحال اسم ماخوذ مرفوضة = 401', dupResult.status === 401, `status ${dupResult.status}`);

  const badUsername = await new Client('unBad').req('/api/session', {
    method: 'POST',
    body: { name: `سيء ${stamp}`, username: 'a!b', code: 'code-434343' },
  });
  check('اسم مستخدم فيه رمز مرفوض = 400', badUsername.status === 400, `status ${badUsername.status}`);

  const byUsername = new Client('unLogin');
  const byUsernameResult = await byUsername.req('/api/session', {
    method: 'POST',
    body: { username: `@${userA.user.username}`, code: 'code-414141' },
  });
  check('الدخول باسم المستخدم بـ@ = 200', byUsernameResult.status === 200, `status ${byUsernameResult.status}`);
  check('نفس الحساب اترجع', byUsernameResult.data?.user?.id === userA.user.id);

  const changeUsername = await userA.req('/api/me', {
    method: 'PATCH',
    body: { username: `salem_${stamp}`.slice(0, 20) },
  });
  check('تغيير اسم المستخدم = 200', changeUsername.status === 200, `status ${changeUsername.status}`);
  const newUsername = changeUsername.data?.user?.username;
  check('الاسم الجديد اتسجل', newUsername === `salem_${stamp}`.slice(0, 20), newUsername);

  const stealUsername = await userA.req('/api/me', { method: 'PATCH', body: { username: newUsername } });
  check('نفس الاسم لنفس الحساب مقبول = 200', stealUsername.status === 200, `status ${stealUsername.status}`);

  const userB = new Client('unB');
  const otherUsername = `manal_${stamp}`.slice(0, 20);
  await userB.login(`منال ${stamp}`, 'code-444444', otherUsername);
  const searchExact = await userA.req('/api/people?q=' + encodeURIComponent(`@${otherUsername}`));
  check('البحث بـ@ بيرجّع الحساب الصح', searchExact.data?.people?.[0]?.id === userB.user?.id, JSON.stringify(searchExact.data).slice(0, 200));
  const searchPartial = await userA.req('/api/people?q=' + encodeURIComponent(otherUsername.slice(0, 4)));
  check('البحث بجزء من الاسم بيرجّع نتايج', (searchPartial.data?.people || []).length >= 1, `${(searchPartial.data?.people || []).length}`);

  const postWithUsername = await userA.req('/api/posts', { method: 'POST', body: { text: `منشور باسم المستخدم ${stamp}` } });
  check('المنشور بيرجّع اسم المستخدم', !!postWithUsername.data?.post?.author?.username, postWithUsername.data?.post?.author?.username);
  check('اسم المستخدم في المنشور صح', postWithUsername.data?.post?.author?.username === newUsername);

  console.log('\n٢٠) اسم المستخدم العربي');
  const ar = new Client('ar');
  const arSignup = await ar.login(`حساب عربي ${stamp}`, 'code-515151', 'أحمد');
  check('تسجيل باسم عربي = 200', arSignup.status === 200, `status ${arSignup.status}`);
  check('الاسم اتخزن موحّد (أ → ا)', ar.user?.username === 'احمد', ar.user?.username);
  const arTaken = await ar.req('/api/username-available?u=' + encodeURIComponent('احمد'));
  check('نفس الاسم بدون همزة ماخوذ', arTaken.data?.available === false, JSON.stringify(arTaken.data));
  const arTashkeel = await ar.req('/api/username-available?u=' + encodeURIComponent('أَحْمَد'));
  check('نفس الاسم بالتشكيل ماخوذ', arTashkeel.data?.available === false, JSON.stringify(arTashkeel.data));
  const arTatweel = await ar.req('/api/username-available?u=' + encodeURIComponent('أحمـد'));
  check('نفس الاسم بالتطويل ماخوذ', arTatweel.data?.available === false, JSON.stringify(arTatweel.data));
  const arTa = await ar.req('/api/username-available?u=' + encodeURIComponent('فاطمة'));
  check('ة و ه نفس الحاجة', arTa.data?.username === 'فاطمه', JSON.stringify(arTa.data));
  const arLogin = await new Client('ar2').req('/api/session', {
    method: 'POST',
    body: { username: 'أحمد', code: 'code-515151' },
  });
  check('الدخول بالشكل الآخر لنفس الاسم = 200', arLogin.status === 200, `status ${arLogin.status}`);
  const arPost = await ar.req('/api/posts', { method: 'POST', body: { text: `منشور عربي ${stamp}` } });
  check('المنشور بيشيل الاسم العربي', arPost.data?.post?.author?.username === 'احمد', arPost.data?.post?.author?.username);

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
