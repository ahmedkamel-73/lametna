// فحص جلسات الغرفة: نفس الجلسة ما تظهرش مرتين، و الشبح بيتشال.
// التشغيل: node test/room-session.mjs --base http://127.0.0.1:8787 [--stale]
import WebSocket from 'ws';

const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const BASE = argOf('--base', 'http://127.0.0.1:8787');
const STALE = args.includes('--stale');
const WS_BASE = BASE.replace(/^http/, 'ws');
const stamp = Date.now().toString(36);

let passed = 0;
let failed = 0;
function check(name, ok, extra = '') {
  if (ok) {
    passed += 1;
    console.log(`  ok   ${name}`);
  } else {
    failed += 1;
    console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`);
  }
}

async function login(username, displayName) {
  const res = await fetch(`${BASE}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, name: displayName, code: '739144' }),
  });
  if (!res.ok) throw new Error(`login ${username}: ${res.status} ${await res.text()}`);
  const cookie = (res.headers.get('set-cookie') || '').split(';')[0];
  return { cookie, user: await res.json() };
}

async function createRoom(cookie, title) {
  const res = await fetch(`${BASE}/api/rooms`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ title, visibility: 'private' }),
  });
  if (!res.ok) throw new Error(`createRoom: ${res.status} ${await res.text()}`);
  const data = await res.json();
  return data.room?.code || data.code;
}

/** فتح سوكيت و رجوع welcome + أي رسائل تالية. */
function openSocket(cookie, code, sid) {
  const ws = new WebSocket(`${WS_BASE}/ws/room/${code}?sid=${sid}`, { headers: { cookie } });
  const state = { ws, welcome: null, closed: null, presence: [] };
  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }
    if (msg.t === 'welcome') state.welcome = msg;
    if (msg.t === 'presence') state.presence.push(msg.members);
  });
  ws.on('close', (code2, reason) => {
    state.closed = { code: code2, reason: reason?.toString() || '' };
  });
  state.ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout waiting for welcome')), 15000);
    ws.on('message', (raw) => {
      try {
        if (JSON.parse(raw.toString()).t === 'welcome') {
          clearTimeout(timer);
          resolve();
        }
      } catch {
        /* ignore */
      }
    });
    ws.on('error', reject);
  });
  return state;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const membersOf = (msg) => (Array.isArray(msg?.members) ? msg.members : []);

async function main() {
  const a = await login(`sess_a_${stamp}`, `جلسة أ ${stamp}`);
  const code = await createRoom(a.cookie, 'غرفة فحص الجلسات');
  console.log(`room ${code}`);

  // 1) أول دخول
  const first = openSocket(a.cookie, code, 'sid-one');
  await first.ready;
  check('أول دخول: قيد واحد', membersOf(first.welcome).length === 1, `count=${membersOf(first.welcome).length}`);
  check('أول دخول: أنت المضيف', first.welcome.self?.role === 'host', first.welcome.self?.role);

  // 2) إعادة اتصال بنفس الجلسة (نفس التاب)
  const second = openSocket(a.cookie, code, 'sid-one');
  await second.ready;
  await wait(700);
  check(
    'إعادة اتصال بنفس الجلسة: القيد القديم اتقفل',
    first.closed?.code === 4002 || first.closed?.code === 1000 || first.closed?.code === 1005,
    JSON.stringify(first.closed)
  );
  check('إعادة اتصال بنفس الجلسة: الموجودون 1', membersOf(second.welcome).length === 1, `count=${membersOf(second.welcome).length}`);
  check('إعادة اتصال بنفس الجلسة: المضيف فضل معاك', second.welcome.self?.role === 'host', second.welcome.self?.role);
  const ids = membersOf(second.welcome).map((m) => m.peerId);
  check('إعادة اتصال بنفس الجلسة: قيد واحد بالظبط', new Set(ids).size === 1, ids.join(','));

  // 3) جهاز تاني بنفس الحساب (جلسة مختلفة) = قيدين، و ده مش عيب
  const other = openSocket(a.cookie, code, 'sid-two');
  await other.ready;
  await wait(500);
  check('جهاز تاني: الموجودون 2', membersOf(other.welcome).length === 2, `count=${membersOf(other.welcome).length}`);
  check('جهاز تاني: مش مضيف', other.welcome.self?.role !== 'host', other.welcome.self?.role);

  // 4) خروج نظيف للجهاز التاني: العدد يرجع 1
  other.ws.close();
  await wait(900);
  const lastPresence = second.presence[second.presence.length - 1];
  check('خروج: الموجودون رجعوا 1', membersOf({ members: lastPresence }).length === 1, `count=${lastPresence?.length}`);

  // 5) شبح: سوكيت بيسكت من غير نبضة، لازم يتشال بعد المهلة (90 ثانية)
  if (STALE) {
    const ghost = openSocket(a.cookie, code, 'sid-ghost');
    await ghost.ready;
    const ghostId = ghost.welcome.self?.peerId;
    check('الشبح دخل', !!ghostId, String(ghostId));
    console.log('  … ننتظر 100 ثانية: الشبح ساكت، و الجلسة الحقيقية بتنبض عادي');
    // الجلسة الحقيقية بتفضل حية (زي التاب المفتوح)، فما تتشالش مع الشبح.
    const keepAlive = setInterval(() => {
      if (second.ws.readyState === 1) second.ws.send(JSON.stringify({ t: 'ping' }));
    }, 10000);
    await wait(100000);
    clearInterval(keepAlive);
    check('الشبح اتقفل من السيرفر', ghost.closed?.code === 4005, JSON.stringify(ghost.closed));
    const after = openSocket(a.cookie, code, 'sid-after');
    await after.ready;
    const list = membersOf(after.welcome);
    check('الشبح مش في الموجودين', !list.some((m) => m.peerId === ghostId), list.map((m) => m.peerId).join(','));
    check('الموجودون بعد الشبح: 2', list.length === 2, `count=${list.length}`);
    after.ws.close();
    await wait(300);
  }

  second.ws.close();
  await wait(300);
  console.log(`\nالنتيجة: ${passed} نجح / ${failed} فشل`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error('فشل الفحص:', error.message);
  process.exit(1);
});
