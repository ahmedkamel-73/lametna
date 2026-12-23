// فحص صلاحية حذف المنشور: الأدمن يحذف أي منشور، و المستخدم يحذف منشوره، و غير كده يُرفض.
// التشغيل محليًا:  node test/delete-post.mjs --base http://127.0.0.1:8787 --d1 lametna --local
// التشغيل على ستيجنج: node test/delete-post.mjs --base https://lametna-staging.ahmed73.workers.dev --d1 lametna-staging --remote
// ملاحظة: الفحص بيعمل حسابات، فممنوع تشغيله على الإنتاج.
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : fallback;
};
const BASE = argOf('--base', 'http://127.0.0.1:8787');
const D1 = argOf('--d1', '');
const LOCAL = args.includes('--local');
const REMOTE = args.includes('--remote');

if (/lametna\.us\.ci/.test(BASE)) {
  console.error('مرفوض: هذا الفحص بيعمل حسابات، و الإنتاج ممنوع.');
  process.exit(2);
}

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

const stamp = Date.now().toString(36);

async function login(username, displayName) {
  const res = await fetch(`${BASE}/api/session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, name: displayName, code: '551133' }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`login ${username}: ${res.status} ${JSON.stringify(data).slice(0, 120)}`);
  return { cookie: (res.headers.get('set-cookie') || '').split(';')[0], user: data.user };
}

async function post(cookie, text) {
  const res = await fetch(`${BASE}/api/posts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ text }),
  });
  const data = await res.json().catch(() => ({}));
  const id = data.post?.id || data.id || '';
  if (!id) throw new Error(`post: ${res.status} ${JSON.stringify(data).slice(0, 120)}`);
  return id;
}

async function del(cookie, id) {
  const res = await fetch(`${BASE}/api/posts/${id}`, { method: 'DELETE', headers: { cookie } });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, code: data.error || '', message: data.message || '' };
}

async function stillLive(id, cookie) {
  const res = await fetch(`${BASE}/api/posts/${id}`, { headers: { accept: 'application/json', cookie } });
  if (res.status === 404 || res.status === 410) return false;
  const data = await res.json().catch(() => null);
  if (data?.post?.deleted_at) return false;
  return res.ok;
}

/** ترقية حساب لأدمن في قاعدة الفحص (محلي أو ستيجنج) — الإنتاج مرفوض فوق. */
function promoteToAdmin(userId) {
  if (!D1) return false;
  const flags = ['d1', 'execute', D1];
  if (REMOTE) flags.push('--remote');
  if (LOCAL) flags.push('--local');
  flags.push('--command', `UPDATE users SET role='admin' WHERE id='${userId}'`);
  execFileSync('npx', ['wrangler', ...flags], { stdio: 'ignore' });
  return true;
}

async function main() {
  const admin = await login(`del_adm_${stamp}`, `أدمن حذف ${stamp}`);
  const normal = await login(`del_usr_${stamp}`, `مستخدم حذف ${stamp}`);
  check('إنشاء حسابين للفحص', !!admin.user?.id && !!normal.user?.id);

  const promoted = promoteToAdmin(admin.user.id);
  if (promoted) {
    const me = await fetch(`${BASE}/api/me`, { headers: { cookie: admin.cookie } }).then((r) => r.json());
    const role = (me.user || me).role;
    check('الحساب الأول أدمن', role === 'admin', String(role));
  } else {
    console.log('  تخطي: مفيش --d1 للترقية، هنفحص حالة الأدمن بس لو الحساب أدمن بالفعل');
    const me = await fetch(`${BASE}/api/me`, { headers: { cookie: admin.cookie } }).then((r) => r.json());
    check('الحساب الأول أدمن', (me.user || me).role === 'admin', 'بدون ترقية');
  }

  // 1) أدمن يحذف منشور غيره
  const otherPost = await post(normal.cookie, `منشور المستخدم العادي ${stamp}`);
  const r1 = await del(admin.cookie, otherPost);
  check('أدمن يحذف منشور غيره', r1.status === 200, `${r1.status} ${r1.code}`);
  check('المنشور اختفى فعلًا', !(await stillLive(otherPost, normal.cookie)));

  // 2) مستخدم عادي يحاول يحذف منشور الأدمن
  const adminPost = await post(admin.cookie, `منشور الأدمن ${stamp}`);
  const r2 = await del(normal.cookie, adminPost);
  check('مستخدم عادي يُرفض عند حذف منشور غيره', r2.status === 403, `${r2.status} ${r2.code}`);
  check('رسالة الرفض تقول السبب الحقيقي', r2.message.includes('ليس منشورك'), r2.message);
  check('منشور الأدمن لسه موجود', await stillLive(adminPost, admin.cookie));

  // 3) مستخدم يحذف منشوره
  const mine = await post(normal.cookie, `منشور خاص بالمستخدم ${stamp}`);
  const r3 = await del(normal.cookie, mine);
  check('مستخدم يحذف منشوره', r3.status === 200, `${r3.status} ${r3.code}`);

  // 4) صاحب المنشور (الأدمن) يحذف منشوره — الحالة اللي كانت مكسورة
  const ownByAdmin = await post(admin.cookie, `منشور الأدمن الخاص ${stamp}`);
  const r4 = await del(admin.cookie, ownByAdmin);
  check('الأدمن يحذف منشوره', r4.status === 200, `${r4.status} ${r4.code}`);

  console.log(`\nالنتيجة: ${passed} نجح / ${failed} فشل`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error('فشل الفحص:', error.message);
  process.exit(1);
});
