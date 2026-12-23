#!/usr/bin/env node
import { readFileSync } from 'node:fs';
// اختبار المنشورات المجدولة: الجدولة، الإخفاء قبل الوقت، التعديل، الإلغاء، و النشر عند حان الوقت.
// الاستخدام: node test/scheduled.mjs --base http://127.0.0.1:8787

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

const usernameFor = (name) => `s${Buffer.from(name).toString('hex').slice(0, 13)}`;

class Client {
  constructor(label) {
    this.label = label;
    this.cookie = '';
    this.user = null;
  }

  async req(path, { method = 'GET', body } = {}) {
    const init = { method, headers: {} };
    if (this.cookie) init.headers.cookie = this.cookie;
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
    return { status: response.status, data, text, headers: response.headers };
  }

  async upload(path, bytes, contentType) {
    const init = { method: 'PUT', headers: { 'content-type': contentType }, body: bytes };
    if (this.cookie) init.headers.cookie = this.cookie;
    const response = await fetch(`${BASE}${path}`, init);
    const text = await response.text();
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
    return { status: response.status, data, text };
  }

  async raw(path) {
    const response = await fetch(`${BASE}${path}`, { headers: this.cookie ? { cookie: this.cookie } : {} });
    const buffer = Buffer.from(await response.arrayBuffer());
    return { status: response.status, bytes: buffer.length, type: response.headers.get('content-type') };
  }

  async login(name, code) {
    const result = await this.req('/api/session', {
      method: 'POST',
      body: { name, code, username: usernameFor(name) },
    });
    if (result.status === 200 || result.status === 201) {
      this.user = result.data.user;
      return true;
    }
    // الحساب موجود من تشغيل سابق: ندخل بالرمز نفسه
    const again = await this.req('/api/session', { method: 'POST', body: { name, code } });
    if (again.status === 200) {
      this.user = again.data.user;
      return true;
    }
    throw new Error(`login failed for ${name}: ${result.status} ${result.text}`);
  }
}

async function triggerCron() {
  // تشغيل مهمة الـcron محليًا (wrangler dev)
  const urls = [`${BASE}/cdn-cgi/local/scheduled`, `${BASE}/__scheduled?cron=*+*+*+*+*`];
  for (const url of urls) {
    try {
      const response = await fetch(url);
      if (response.ok) return true;
    } catch {
      /* جرّب المسار التالي */
    }
  }
  return false;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const PNG_1PX =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function main() {
  const owner = new Client('owner');
  const visitor = new Client('visitor');
  const stamp = String(Date.now()).slice(-6);
  await owner.login(`sched-owner-${stamp}`, '123456');
  await visitor.login(`sched-visitor-${stamp}`, '123456');
  check('دخول حسابين', !!owner.user?.id && !!visitor.user?.id);

  // بيئة الفحص: لو الحساب مالك، امنحه شارة الكاتب عشان بلوك السلاسل يقدر يشتغل
  if (owner.user?.role === 'admin' && !owner.user?.can_series) {
    const granted = await owner.req(`/api/admin/users/${owner.user.id}/series`, {
      method: 'POST',
      body: { enabled: true },
    });
    if (granted.status === 200) owner.user.can_series = 1;
  }

  const marker = `منشور مجدول ${Date.now()}`;

  // 1) وقت فات: رسالة خطأ واضحة
  const past = await owner.req('/api/posts', {
    method: 'POST',
    body: { text: marker, publish_at: Date.now() - 60 * 1000 },
  });
  check('الجدولة في وقت فات مرفوضة', past.status === 400, `status=${past.status}`);
  check('رسالة الخطأ واضحة', /فات/.test(past.data?.message || ''), past.data?.message || '');

  // 2) جدولة في المستقبل
  const publishAt = Date.now() + 4000;
  const created = await owner.req('/api/posts', { method: 'POST', body: { text: marker, publish_at: publishAt } });
  check('إنشاء منشور مجدول', created.status === 201, `status=${created.status} ${created.text.slice(0, 120)}`);
  const item = created.data?.item;
  check('الجدولة ترجع وقت النشر', Number(item?.publish_at) === Math.round(publishAt));

  // 3) لا يظهر في الخط الزمني و لا في البروفايل و لا في البحث، لا لصاحبه و لا لغيره
  const ownerWall = await owner.req('/api/wall');
  check('لا يظهر في خط صاحبه الزمني', !JSON.stringify(ownerWall.data || {}).includes(marker));
  const visitorWall = await visitor.req('/api/wall');
  check('لا يظهر في خط الزائر', !JSON.stringify(visitorWall.data || {}).includes(marker));
  const ownerPosts = await owner.req('/api/me/posts');
  check('لا يظهر في منشورات صاحبه', !JSON.stringify(ownerPosts.data || {}).includes(marker));
  const visitorProfile = await visitor.req(`/api/users/${owner.user.id}/posts`);
  check('لا يظهر في بروفايل صاحبه عند الزائر', !JSON.stringify(visitorProfile.data || {}).includes(marker));
  const search = await visitor.req(`/api/search?q=${encodeURIComponent(marker.slice(0, 18))}`);
  check('لا يظهر في البحث', !JSON.stringify(search.data || {}).includes(marker));

  // 4) القائمة لصاحبها فقط
  const ownerList = await owner.req('/api/scheduled');
  check('صاحبه يراه في قائمة المجدول', (ownerList.data?.items || []).some((row) => row.id === item.id));
  const visitorList = await visitor.req('/api/scheduled');
  check('الزائر لا يرى قائمة غيره', (visitorList.data?.items || []).length === 0);
  const visitorEdit = await visitor.req(`/api/scheduled/${item.id}`, { method: 'PUT', body: { text: 'تعديل غريب' } });
  check('الزائر لا يعدّل جدولة غيره', visitorEdit.status === 404, `status=${visitorEdit.status}`);
  const visitorCancel = await visitor.req(`/api/scheduled/${item.id}`, { method: 'DELETE' });
  check('الزائر لا يلغي جدولة غيره', visitorCancel.status === 404, `status=${visitorCancel.status}`);

  // 5) التعديل
  const edited = await owner.req(`/api/scheduled/${item.id}`, {
    method: 'PUT',
    body: { text: `${marker} — بعد التعديل`, publish_at: Date.now() + 5000 },
  });
  check('تعديل المنشور المجدول', edited.status === 200, `status=${edited.status} ${edited.text.slice(0, 120)}`);
  const afterEdit = await owner.req('/api/scheduled');
  check('التعديل ظاهر في القائمة', JSON.stringify(afterEdit.data || {}).includes('بعد التعديل'));

  // 6) الإلغاء
  const cancelTarget = await owner.req('/api/posts', {
    method: 'POST',
    body: { text: `منشور للإلغاء ${Date.now()}`, publish_at: Date.now() + 60 * 60 * 1000 },
  });
  const cancelId = cancelTarget.data?.item?.id;
  const cancelled = await owner.req(`/api/scheduled/${cancelId}`, { method: 'DELETE' });
  check('إلغاء الجدولة', cancelled.status === 200 && cancelled.data?.cancelled === true);
  const afterCancel = await owner.req('/api/scheduled');
  check('الملغى يختفي من القائمة', !(afterCancel.data?.items || []).some((row) => row.id === cancelId));

  // 7) الـcron ينشر ما حان وقته (متأخرًا عن وقته بـ4 ثوان)
  await sleep(6000);
  const cronOk = await triggerCron();
  check('تشغيل مهمة الـcron', cronOk);
  await sleep(1500);
  const afterCron = await owner.req('/api/scheduled');
  check('المنشور خرج من قائمة المجدول', !(afterCron.data?.items || []).some((row) => row.id === item.id));
  const wallAfter = await owner.req('/api/wall');
  const published = (wallAfter.data?.posts || []).find((post) => (post.text || '').includes('بعد التعديل'));
  check('المنشور ظهر في الخط الزمني بعد النشر', !!published);
  check('وقت النشر هو وقت التنفيذ لا وقت الجدولة', !!published && published.created_at >= publishAt);
  const visitorWallAfter = await visitor.req('/api/wall');
  check('الزائر يرى المنشور بعد نشره', JSON.stringify(visitorWallAfter.data || {}).includes('بعد التعديل'));

  // 8) الرابط المباشر و og بعد النشر
  if (published?.short_code) {
    const page = await fetch(`${BASE}/p/${published.short_code}`);
    const html = await page.text();
    check('صفحة المنشور تعمل بعد النشر', page.status === 200, `status=${page.status}`);
    check('وسم og:title موجود', /property="og:title"/.test(html));
  } else {
    check('صفحة المنشور تعمل بعد النشر', false, 'لا يوجد رمز قصير');
  }

  // 9) فصل مجدول داخل سلسلة، مع صورة
  const root = await owner.req('/api/posts', {
    method: 'POST',
    body: { text: `سلسلة الفحص ${Date.now()} — الفصل الأول`, series_title: `سلسلة مجدولة ${Date.now()}` },
  });
  const seriesOk = root.status === 201;
  check('إنشاء سلسلة للفحص (حساب كاتب)', seriesOk, `status=${root.status}`);
  if (seriesOk) {
    const rootId = root.data.post.id;
    const chapterText = `الفصل الثاني المجدول ${marker}`;
    const chapterAt = Date.now() + 4000;
    const chapter = await owner.req('/api/posts', {
      method: 'POST',
      body: { text: chapterText, parent_id: rootId, chapter_title: 'الفصل الثاني', publish_at: chapterAt },
    });
    check('جدولة فصل داخل سلسلة', chapter.status === 201, `status=${chapter.status} ${chapter.text.slice(0, 120)}`);
    const chapterId = chapter.data?.item?.id;
    check('الفصل المجدول مربوط بالسلسلة', chapter.data?.item?.parent_id === rootId);
    const wallBefore = await owner.req('/api/wall');
    check('الفصل المجدول غير ظاهر قبل وقته', !JSON.stringify(wallBefore.data || {}).includes(chapterText));
    const image = await owner.req(`/api/scheduled/${chapterId}/image`, { method: 'PUT', body: { data: PNG_1PX } });
    check('رفع صورة إلى منشور مجدول', image.status === 200, `status=${image.status} ${image.text.slice(0, 100)}`);
    const listWithImage = await owner.req('/api/scheduled');
    const rowImage = (listWithImage.data?.items || []).find((row) => row.id === chapterId);
    check('القائمة تُظهر أن معه صورة', rowImage?.has_image === true);
    const pastChapter = await owner.req(`/api/scheduled/${chapterId}`, {
      method: 'PUT',
      body: { publish_at: Date.now() - 5000 },
    });
    check('تعديل فصل مجدول إلى وقت فات مرفوض', pastChapter.status === 400, `status=${pastChapter.status}`);

    await sleep(5000);
    await triggerCron();
    await sleep(1500);
    const thread = await owner.req(`/api/posts/${rootId}`);
    const chain = thread.data?.thread || [];
    const publishedChapter = chain.find((post) => (post.text || '').includes(chapterText));
    check('الفصل ظهر داخل السلسلة بعد وقته', !!publishedChapter);
    check('صورة الفصل وصلت معه', !!(publishedChapter?.image_url || publishedChapter?.image));
    check('الفصل حمل عنوانه', publishedChapter?.chapter_title === 'الفصل الثاني');
  }

  // 10) فيديو و صوت مع منشور مجدول، و اقتباس
  const videoBytes = readFileSync(new URL('./fixtures/tiny-video.webm', import.meta.url));
  const audioBytes = readFileSync(new URL('./fixtures/tiny-audio.webm', import.meta.url));
  const mediaAt = Date.now() + 5000;

  const videoRow = await owner.req('/api/posts', {
    method: 'POST',
    body: { text: `منشور مجدول بفيديو ${stamp}`, media: true, publish_at: mediaAt },
  });
  const videoId = videoRow.data?.item?.id;
  check('جدولة منشور بفيديو', videoRow.status === 201, `status=${videoRow.status} ${videoRow.text.slice(0, 100)}`);
  const videoUp = await owner.upload(`/api/scheduled/${videoId}/video?duration_ms=1000`, videoBytes, 'video/webm');
  check('رفع فيديو إلى منشور مجدول', videoUp.status === 200, `status=${videoUp.status} ${videoUp.text.slice(0, 100)}`);

  const audioRow = await owner.req('/api/posts', {
    method: 'POST',
    body: { text: `منشور مجدول بتسجيل ${stamp}`, media: true, publish_at: mediaAt },
  });
  const audioId = audioRow.data?.item?.id;
  check('جدولة منشور بتسجيل صوتي', audioRow.status === 201, `status=${audioRow.status}`);
  const audioUp = await owner.upload(`/api/scheduled/${audioId}/audio?duration_ms=1000&peaks=10,50,90`, audioBytes, 'audio/webm');
  check('رفع تسجيل إلى منشور مجدول', audioUp.status === 200, `status=${audioUp.status} ${audioUp.text.slice(0, 100)}`);

  const visitorPost = await visitor.req('/api/posts', { method: 'POST', body: { text: `منشور الزائر للاقتباس ${stamp}` } });
  const visitorPostId = visitorPost.data?.post?.id;
  const quoteRow = await owner.req('/api/posts', {
    method: 'POST',
    body: { text: `اقتباس مجدول ${stamp}`, quoted_id: visitorPostId, publish_at: mediaAt },
  });
  check('جدولة منشور مقتبس', quoteRow.status === 201, `status=${quoteRow.status} ${quoteRow.text.slice(0, 100)}`);
  const notifBefore = await visitor.req('/api/notifications');
  check('إشعار الاقتباس ما وصلش قبل النشر', !JSON.stringify(notifBefore.data || {}).includes(`اقتباس مجدول ${stamp}`));

  const doomedRoot = await owner.req('/api/posts', {
    method: 'POST',
    body: { text: `سلسلة هتمسح ${stamp}`, series_title: `سلسلة مؤقتة ${stamp}` },
  });
  const doomedId = doomedRoot.data?.post?.id;
  const doomedChapter = await owner.req('/api/posts', {
    method: 'POST',
    body: { text: `فصل في سلسلة هتمسح ${stamp}`, parent_id: doomedId, publish_at: mediaAt },
  });
  check('جدولة فصل في سلسلة ستمسح', doomedChapter.status === 201);
  await owner.req(`/api/posts/${doomedId}`, { method: 'DELETE' });

  await sleep(6000);
  await triggerCron();
  await sleep(2000);

  const wallMedia = await owner.req('/api/wall');
  const videoPost = (wallMedia.data?.posts || []).find((post) => (post.text || '').includes(`بفيديو ${stamp}`));
  check('منشور الفيديو ظهر بعد النشر', !!videoPost);
  check('المنشور فيه مسار فيديو', !!(videoPost?.video_url || videoPost?.video));
  if (videoPost?.id) {
    const served = await owner.raw(`/api/post-video/${videoPost.id}`);
    check('الفيديو يُقدَّم من R2 كما رُفع', served.status === 200 && served.bytes === videoBytes.length, `status=${served.status} bytes=${served.bytes}/${videoBytes.length} type=${served.type}`);
  }
  const audioPost = (wallMedia.data?.posts || []).find((post) => (post.text || '').includes(`بتسجيل ${stamp}`));
  check('منشور التسجيل ظهر بعد النشر', !!audioPost);
  check('المنشور فيه مسار تسجيل', !!(audioPost?.audio_url || audioPost?.audio));
  if (audioPost?.id) {
    const servedAudio = await owner.raw(`/api/post-audio/${audioPost.id}`);
    check('التسجيل يُقدَّم كما رُفع', servedAudio.status === 200 && servedAudio.bytes === audioBytes.length, `status=${servedAudio.status} bytes=${servedAudio.bytes}/${audioBytes.length}`);
  }
  const quotePost = (wallMedia.data?.posts || []).find((post) => (post.text || '').includes(`اقتباس مجدول ${stamp}`));
  check('المنشور المقتبس نُشر', !!quotePost);
  check('المنشور المقتبس مربوط بالأصل', !!quotePost?.quoted);
  const notifAfter = await visitor.req('/api/notifications');
  const quoteNotif = (notifAfter.data?.notifications || []).find((row) => row.kind === 'quote' && String(row.preview || '').includes(`اقتباس مجدول ${stamp}`));
  check('إشعار الاقتباس وصل بعد النشر', !!quoteNotif);
  const failedList = await owner.req('/api/scheduled');
  const doomedRowId = doomedChapter.data?.item?.id;
  const failedRow = (failedList.data?.items || []).find((row) => row.id === doomedRowId);
  check('الفصل المعلق يظهر في «المجدول» بعد فشله', failedRow?.status === 'failed');
  check('سبب الفشل مكتوب بالفصحى لصاحبه', /السلسلة الأصلية لم تعد موجودة/.test(failedRow?.error || ''), failedRow?.error || '');

  // 11) تكرار تشغيل الـcron لا ينشر المنشور مرتين
  await triggerCron();
  await sleep(1000);
  const wallTwice = await owner.req('/api/wall');
  const copies = (wallTwice.data?.posts || []).filter((post) => (post.text || '').includes(`${marker} — بعد التعديل`)).length;
  check('لا تكرار عند تشغيل الـcron مرتين', copies === 1, `copies=${copies}`);

  console.log(`\n${passed} ناجح، ${failures.length} فاشل`);
  if (failures.length) {
    for (const failure of failures) console.log(` - ${failure}`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
