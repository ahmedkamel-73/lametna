// لمتنا — واجهة التطبيق
import { RoomClient } from './room-client.js';

/* ---------------- أدوات ---------------- */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value; // لرسومات داخلية ثابتة فقط
    else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else node.setAttribute(key, value);
  }
  for (const kid of kids.flat()) {
    if (kid == null || kid === false) continue;
    node.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return node;
}

const ICONS = {
  reply: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5 3 11l6 6v-4h5a5 5 0 0 1 5 5v1h2v-1a7 7 0 0 0-7-7H9z"/></svg>',
  repost: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h8v3l4-4-4-4v3H5v6h2zm10 10H9v-3l-4 4 4 4v-3h10v-6h-2z"/></svg>',
  like: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20s-7-4.35-9.33-8.5C1.1 8.6 2.6 5.5 5.7 5.1c1.9-.25 3.4.8 4.3 2 .9-1.2 2.4-2.25 4.3-2 3.1.4 4.6 3.5 3.03 6.4C19 15.65 12 20 12 20z"/></svg>',
  quote: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h4v6H8c0 2 1 3 3 3v2c-3.3 0-5-2-5-5zm8 0h4v6h-3c0 2 1 3 3 3v2c-3.3 0-5-2-5-5z"/></svg>',
  save: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h12v18l-6-4-6 4z"/></svg>',
  more: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>',
  verified: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 2.4 2.1 3.1-.3 1 3 2.8 1.5-1 3 1 3-2.8 1.5-1 3-3.1-.3L12 22l-2.4-2.1-3.1.3-1-3L2.7 13l1-3-1-3L5.5 5.5l1-3 3.1.3z"/><path d="m10.6 15.4-2.9-2.9 1.4-1.4 1.5 1.5 4-4 1.4 1.4z" fill="#fff"/></svg>',
  pin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2l8 8-3 1-4 4-1 5-2-2-5 5-1-1 5-5-2-2 5-1 4-4z"/></svg>',
};

function iconEl(name, extraClass = '') {
  const span = el('span', { class: `ic ${extraClass}`.trim() });
  span.innerHTML = ICONS[name] || '';
  return span;
}

let toastTimer = null;
function toast(message, bad = false) {
  const node = $('#toast');
  node.textContent = message;
  node.classList.toggle('bad', bad);
  node.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (node.hidden = true), 3200);
}

function timeAgo(ts) {
  const diff = Math.max(0, Date.now() - ts);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'الآن';
  if (minutes < 60) return `قبل ${minutes} دقيقة`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `قبل ${hours} ساعة`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'امبارح';
  if (days < 30) return `قبل ${days} يوم`;
  return new Date(ts).toLocaleDateString('ar-EG', { day: 'numeric', month: 'short' });
}

async function api(path, { method = 'GET', body } = {}) {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  if (!response.ok) {
    const error = new Error(data.message || 'حصل خطأ');
    error.code = data.error;
    error.status = response.status;
    throw error;
  }
  return data;
}

const avatarVersions = new Map();
const initial = (name = '?') => (name.trim()[0] || '?').toUpperCase();

function fillAvatar(target, user, size = '') {
  target.className = `avatar ${size}`.trim();
  target.replaceChildren();
  const version = avatarVersions.get(user.id);
  if (user.avatar) {
    const img = el('img', { alt: '', src: version ? `${user.avatar}?v=${version}` : user.avatar });
    img.addEventListener('error', () => {
      img.remove();
      target.textContent = initial(user.name);
    });
    target.append(img);
  } else {
    target.textContent = initial(user.name);
  }
}

function avatarNode(user, size = '') {
  const node = el('span', { class: `avatar ${size}`.trim() });
  fillAvatar(node, user);
  return node;
}

/* ---------------- الحالة ---------------- */

const state = {
  me: null,
  view: 'timeline',
  posts: [],
  nextBefore: null,
  rooms: [],
  room: null,
  chatMode: 'public',
  publicLog: [],
  privateLog: [],
  replyTo: null,       // منشور بنرد عليه
  quoteOf: null,       // منشور بنقتبسه
  threadParent: null,  // بنكمل تسلسل
  threadExtra: [],     // نصوص إضافية في التسلسل
  adminTab: 'users',
};

const isAdmin = () => state.me?.role === 'admin';

/* ---------------- الدخول ---------------- */

function showLogin(message) {
  $('#app').hidden = true;
  $('#screen-login').hidden = false;
  if (message) {
    const box = $('#login-error');
    box.textContent = message;
    box.hidden = false;
  }
}

function showApp() {
  $('#screen-login').hidden = true;
  $('#app').hidden = false;
  $('#tab-admin').hidden = !isAdmin();
  switchView('timeline');
}

$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('#login-submit');
  const errorBox = $('#login-error');
  errorBox.hidden = true;
  button.disabled = true;
  button.textContent = 'بنحاول…';
  try {
    const data = await api('/api/session', {
      method: 'POST',
      body: { name: $('#login-name').value, code: $('#login-code').value },
    });
    state.me = data.user;
    showApp();
    toast(data.new_account ? 'أهلاً بيك في لمتنا' : 'أهلاً بيك تاني');
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
  } finally {
    button.disabled = false;
    button.textContent = 'دخول';
  }
});

/* ---------------- التنقل ---------------- */

function switchView(view) {
  state.view = view;
  for (const tab of $$('.tab')) tab.classList.toggle('active', tab.dataset.view === view);
  for (const section of $$('.view')) section.hidden = section.id !== `view-${view}`;
  if (view === 'timeline') loadWall(true);
  if (view === 'rooms') loadRooms();
  if (view === 'profile') loadProfile();
  if (view === 'admin') loadAdmin();
}

$('#tabs').addEventListener('click', (event) => {
  const tab = event.target.closest('.tab');
  if (tab) switchView(tab.dataset.view);
});

/* ---------------- الكتابة ---------------- */

function composerBoxes() {
  return $$('#composer-fields textarea');
}

function updateCounter() {
  const boxes = composerBoxes();
  const used = boxes.reduce((sum, box) => sum + box.value.length, 0);
  $('#composer-count').textContent = `${used} / ${boxes.length * 280}`;
}

$('#composer-fields').addEventListener('input', updateCounter);

$('#thread-add').addEventListener('click', () => {
  const box = el('textarea', {
    class: 'composer-input',
    maxlength: '280',
    rows: '2',
    placeholder: 'كمّل التسلسل…',
    dir: 'auto',
  });
  box.addEventListener('input', updateCounter);
  $('#composer-fields').append(box);
  box.focus();
  updateCounter();
});

function resetComposer() {
  const fields = $('#composer-fields');
  fields.replaceChildren(
    el('textarea', {
      class: 'composer-input',
      maxlength: '280',
      rows: '2',
      placeholder: 'ما الذي يحدث؟',
      dir: 'auto',
    })
  );
  fields.firstChild.addEventListener('input', updateCounter);
  state.quoteOf = null;
  state.threadParent = null;
  state.threadExtra = [];
  updateCounter();
  renderQuotePreview();
}

function renderQuotePreview() {
  let preview = $('#quote-preview');
  if (!state.quoteOf) {
    preview?.remove();
    return;
  }
  if (!preview) {
    preview = el('div', { id: 'quote-preview', class: 'quote-preview' });
    $('#composer-fields').before(preview);
  }
  const post = state.quoteOf;
  preview.replaceChildren(
    el('div', { class: 'quote-preview-head', text: `اقتباس من ${post.author.name}` }),
    el('div', { class: 'quote-preview-text', text: post.text }),
    el('button', {
      class: 'btn ghost small',
      type: 'button',
      text: 'إلغاء الاقتباس',
      onclick: () => {
        state.quoteOf = null;
        renderQuotePreview();
      },
    })
  );
}

$('#post-submit').addEventListener('click', async () => {
  const button = $('#post-submit');
  const texts = composerBoxes()
    .map((box) => box.value.trim())
    .filter(Boolean);
  if (!texts.length) return;
  button.disabled = true;
  try {
    let parentId = state.threadParent?.id || null;
    let last = null;
    for (const text of texts) {
      const body = { text };
      if (parentId) body.parent_id = parentId;
      if (state.quoteOf && !parentId) body.quoted_id = state.quoteOf.id;
      const data = await api('/api/posts', { method: 'POST', body });
      last = data.post;
      parentId = parentId || data.post.id;   // باقي السلسلة تتربط بالأول
    }
    resetComposer();
    await loadWall(true);
    toast(texts.length > 1 ? 'التسلسل اتنشر' : 'اتنشر');
  } catch (error) {
    toast(error.message, true);
  } finally {
    button.disabled = false;
  }
});

/* ---------------- التايملاين ---------------- */

async function loadWall(reset) {
  if (reset) {
    state.posts = [];
    state.nextBefore = null;
  }
  try {
    const query = state.nextBefore ? `?before=${state.nextBefore}` : '';
    const data = await api(`/api/wall${query}`);
    state.posts = reset ? data.posts : [...state.posts, ...data.posts];
    state.nextBefore = data.next_before;
    renderWall();
    $('#load-more').hidden = !state.nextBefore;
  } catch (error) {
    if (error.status === 401) return showLogin('الجلسة انتهت، سجّل دخول تاني.');
    toast(error.message, true);
  }
}

$('#load-more').addEventListener('click', () => loadWall(false));

function renderWall() {
  const wall = $('#wall');
  wall.replaceChildren();
  fillAvatar($('#composer-avatar'), state.me || { name: '?' }, 'small');
  updateCounter();
  if (!state.posts.length) {
    wall.append(el('p', { class: 'hint', text: 'لا توجد منشورات. ابدأ النشر.' }));
    return;
  }
  for (const post of state.posts) wall.append(renderPost(post));
}

/** بطاقة منشور كاملة (أو مدمجة جوه اقتباس/إعادة نشر). */
function renderPost(post, { compact = false, chain = null } = {}) {
  const article = el('article', { class: `post${compact ? ' compact' : ''}` });

  if (post.pinned && !compact) {
    article.append(el('div', { class: 'pinned-tag' }, iconEl('pin'), el('span', { text: 'منشور مثبت' })));
  }

  if (post.kind === 'repost') {
    article.append(
      el('div', { class: 'repost-tag' }, iconEl('repost'), el('span', { text: `${post.author.name} أعاد النشر` }))
    );
    if (post.original) {
      article.append(renderPost({ ...post.original, kind: 'post' }, { compact: true }));
    } else {
      article.append(el('p', { class: 'hint', text: 'المنشور الأصلي مش متاح.' }));
    }
    return article;
  }

  const head = el(
    'div',
    { class: 'post-head' },
    avatarNode(post.author, compact ? 'tiny' : 'small'),
    el(
      'div',
      { class: 'post-meta' },
      el(
        'div',
        { class: 'post-author-line' },
        el('span', { class: 'post-author', text: post.author.name }),
        post.author.verified ? iconEl('verified', 'verified') : null
      ),
      el('div', { class: 'post-time', text: timeAgo(post.created_at) })
    )
  );

  const text = el('p', { class: 'post-text', text: post.text });
  const parts = [head, text];

  if (post.quoted) {
    const quotedCard = el(
      'div',
      {
        class: 'quoted',
        onclick: (event) => {
          event.stopPropagation();
          openThread(post.quoted.id);
        },
      },
      el(
        'div',
        { class: 'quoted-head' },
        avatarNode(post.quoted.author, 'tiny'),
        el('span', { class: 'post-author', text: post.quoted.author.name }),
        el('span', { class: 'post-time', text: `· ${timeAgo(post.quoted.created_at)}` })
      ),
      el('div', { class: 'quoted-text', text: post.quoted.text })
    );
    parts.push(quotedCard);
  }

  parts.push(renderActions(post));

  article.append(...parts);

  if (post.thread?.length) {
    const chainBox = el('div', { class: 'chain' });
    for (const child of post.thread) chainBox.append(renderPost(child, { compact: true }));
    chainBox.append(
      el('button', {
        class: 'chain-more',
        type: 'button',
        text: 'اعرض التسلسل كامل',
        onclick: () => openThread(post.id),
      })
    );
    article.append(chainBox);
  }

  article.addEventListener('click', (event) => {
    if (event.target.closest('button')) return;
    if (compact) return;
    openThread(post.id);
  });
  return article;
}

function renderActions(post) {
  const reply = actionButton('reply', post.replies, 'رد', () => toggleReplies(post));
  const repost = actionButton('repost', post.reposts, post.reposted ? 'إلغاء إعادة النشر' : 'إعادة نشر', () =>
    toggleRepost(post)
  );
  if (post.reposted) repost.classList.add('on');
  const like = actionButton('like', post.likes, post.liked ? 'إلغاء الإعجاب' : 'إعجاب', () => toggleLike(post));
  if (post.liked) like.classList.add('on', 'liked');
  const quote = actionButton('quote', null, 'اقتباس', () => startQuote(post));
  const save = actionButton('save', null, post.saved ? 'إزالة من المحفوظات' : 'حفظ', () => toggleSave(post));
  if (post.saved) save.classList.add('on');
  const more = actionButton('more', null, 'المزيد', () => openPostSheet(post));

  return el('div', { class: 'post-actions' }, reply, repost, like, quote, save, more);
}

function actionButton(name, count, label, onClick) {
  const button = el('button', { class: 'act', type: 'button', 'aria-label': label, title: label });
  button.append(iconEl(name));
  if (count != null && count > 0) button.append(el('span', { class: 'count', text: String(count) }));
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    onClick();
  });
  return button;
}

async function toggleLike(post) {
  try {
    const data = post.liked
      ? await api(`/api/posts/${post.id}/like`, { method: 'DELETE' })
      : await api(`/api/posts/${post.id}/like`, { method: 'POST' });
    post.liked = data.liked;
    post.likes = data.likes;
    refreshPost(post);
  } catch (error) {
    toast(error.message, true);
  }
}

async function toggleRepost(post) {
  try {
    if (post.reposted) {
      await api(`/api/posts/${post.id}/repost`, { method: 'DELETE' });
      toast('اتلغت إعادة النشر');
    } else {
      await api(`/api/posts/${post.id}/repost`, { method: 'POST' });
      toast('اتعملت إعادة نشر');
    }
    await loadWall(true);
  } catch (error) {
    toast(error.message, true);
  }
}

async function toggleSave(post) {
  try {
    const data = post.saved
      ? await api(`/api/posts/${post.id}/save`, { method: 'DELETE' })
      : await api(`/api/posts/${post.id}/save`, { method: 'POST' });
    post.saved = data.saved;
    toast(data.saved ? 'اتحفظ' : 'اتشال من المحفوظات');
    refreshPost(post);
  } catch (error) {
    toast(error.message, true);
  }
}

function refreshPost(post) {
  const node = document.querySelector(`[data-post-id="${post.id}"]`);
  if (node) node.replaceWith(renderPost(post));
  else renderWall();
}

function startQuote(post) {
  state.quoteOf = post;
  renderQuotePreview();
  switchView('timeline');
  composerBoxes()[0]?.focus();
}

/* ---------------- الردود ---------------- */

async function toggleReplies(post) {
  const existing = document.querySelector(`[data-replies-for="${post.id}"]`);
  if (existing) {
    existing.remove();
    return;
  }
  const box = el('div', { class: 'replies', 'data-replies-for': post.id });
  box.append(el('p', { class: 'hint', text: 'بنحمّل الردود…' }));
  const article = document.querySelector(`[data-post-id="${post.id}"]`) || $('#wall');
  article.after(box);
  try {
    const data = await api(`/api/posts/${post.id}/replies`);
    box.replaceChildren();
    if (!data.replies.length) box.append(el('p', { class: 'hint', text: 'لا توجد ردود بعد' }));
    for (const reply of data.replies) box.append(renderReply(reply));
    box.append(replyForm(post, box));
  } catch (error) {
    box.replaceChildren(el('p', { class: 'hint', text: error.message }));
  }
}

function renderReply(reply) {
  return el(
    'div',
    { class: 'reply' },
    avatarNode(reply.author, 'tiny'),
    el(
      'div',
      { class: 'reply-body' },
      el(
        'div',
        { class: 'reply-name' },
        el('span', { text: reply.author.name }),
        reply.author.verified ? iconEl('verified', 'verified') : null,
        el('span', { class: 'post-time', text: ` · ${timeAgo(reply.created_at)}` })
      ),
      el('div', { class: 'reply-text', text: reply.text })
    )
  );
}

function replyForm(post, box) {
  const input = el('input', { type: 'text', maxlength: '500', placeholder: 'اكتب رداً', dir: 'auto' });
  const button = el('button', { class: 'btn primary small', type: 'button', text: 'رد' });
  const send = async () => {
    const text = input.value.trim();
    if (!text) return;
    button.disabled = true;
    try {
      const data = await api(`/api/posts/${post.id}/replies`, { method: 'POST', body: { text } });
      input.value = '';
      box.querySelector('.hint')?.remove();
      box.insertBefore(renderReply(data.reply), box.lastElementChild);
      post.replies += 1;
      refreshPost(post);
    } catch (error) {
      toast(error.message, true);
    } finally {
      button.disabled = false;
    }
  };
  button.addEventListener('click', send);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') send();
  });
  return el('div', { class: 'reply-form' }, input, button);
}

/* ---------------- قائمة المنشور ---------------- */

let sheetPost = null;

function openPostSheet(post) {
  sheetPost = post;
  $('#post-sheet-title').textContent = post.mine ? 'منشورك' : `منشور ${post.author.name}`;
  const del = $('[data-post-act="delete"]');
  del.hidden = !(post.mine || isAdmin());
  $('#post-sheet').hidden = false;
}

$('#post-sheet').addEventListener('click', async (event) => {
  if (event.target.id === 'post-sheet') {
    $('#post-sheet').hidden = true;
    return;
  }
  const button = event.target.closest('[data-post-act]');
  if (!button) return;
  const act = button.dataset.postAct;
  const post = sheetPost;
  $('#post-sheet').hidden = true;
  if (act === 'cancel' || !post) return;

  if (act === 'copy') {
    const link = `${location.origin}/t/${post.id}`;
    try {
      await navigator.clipboard.writeText(link);
      toast('الرابط اتنسخ');
    } catch {
      toast(link);
    }
  }
  if (act === 'save') toggleSave(post);
  if (act === 'report') {
    const reason = prompt('سبب البلاغ؟ (مثال: إساءة، سبام)', 'إساءة');
    if (!reason) return;
    try {
      await api(`/api/posts/${post.id}/report`, { method: 'POST', body: { reason } });
      toast('البلاغ وصل للإدارة');
    } catch (error) {
      toast(error.message, true);
    }
  }
  if (act === 'delete') {
    if (!confirm('تحذف المنشور؟')) return;
    try {
      await api(`/api/posts/${post.id}`, { method: 'DELETE' });
      state.posts = state.posts.filter((p) => p.id !== post.id);
      renderWall();
      toast('اتحذف');
    } catch (error) {
      toast(error.message, true);
    }
  }
});

/* ---------------- صفحة التسلسل ---------------- */

async function openThread(postId) {
  switchView('thread');
  const body = $('#thread-body');
  body.replaceChildren(el('p', { class: 'hint', text: 'بنحمّل…' }));
  try {
    const data = await api(`/api/posts/${postId}`);
    body.replaceChildren();
    const chain = data.thread?.length ? data.thread : [data.post];
    for (const item of chain) {
      const node = renderPost(item);
      node.dataset.postId = item.id;
      body.append(node);
    }
  } catch (error) {
    body.replaceChildren(el('p', { class: 'hint', text: error.message }));
  }
}

$('#thread-back').addEventListener('click', () => switchView('timeline'));

/* ---------------- الغرف ---------------- */

async function loadRooms() {
  try {
    const data = await api('/api/rooms');
    state.rooms = data.rooms;
    const list = $('#rooms-list');
    list.replaceChildren();
    if (!data.rooms.length) {
      list.append(el('p', { class: 'hint', text: 'لا يوجد غرف حديثة' }));
      return;
    }
    for (const room of data.rooms) {
      list.append(
        el(
          'div',
          { class: 'room-item' },
          el(
            'div',
            {},
            el('div', { text: room.title }),
            el('div', { class: 'hint', text: `${room.host_name} · ${timeAgo(room.last_active_at)}` })
          ),
          el(
            'div',
            { class: 'room-item-actions' },
            el('span', { class: 'code', text: room.code }),
            el('button', { class: 'btn small', type: 'button', text: 'دخول', onclick: () => openRoom(room.code) })
          )
        )
      );
    }
  } catch (error) {
    if (error.status === 401) showLogin('الجلسة انتهت، سجّل دخول تاني.');
    else toast(error.message, true);
  }
}

$('#create-room-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const title = $('#room-title').value.trim();
  try {
    const data = await api('/api/rooms', { method: 'POST', body: { title: title || 'غرفة بدون اسم' } });
    $('#room-title').value = '';
    toast(`الكود: ${data.room.code}`);
    openRoom(data.room.code);
  } catch (error) {
    toast(error.message, true);
  }
});

$('#join-room-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const code = $('#join-code').value.trim().toUpperCase();
  if (!code) return;
  openRoom(code);
});

/* ---------------- الملف الشخصي ---------------- */

async function loadProfile() {
  try {
    const data = await api('/api/me');
    state.me = data.user;
    $('#profile-name').value = data.user.name;
    $('#profile-bio').value = data.user.bio || '';
    fillAvatar($('#avatar-button'), data.user, 'large');
    const stats = data.user.stats || {};
    $('#profile-stats').replaceChildren(
      statBox(stats.posts, 'منشورات'),
      statBox(stats.replies, 'ردود'),
      statBox(stats.likes_received, 'إعجابات'),
      statBox(stats.saved, 'محفوظات')
    );
    loadPeople('');
    loadProfilePanels();
  } catch (error) {
    if (error.status === 401) showLogin('الجلسة انتهت، سجّل دخول تاني.');
    else toast(error.message, true);
  }
}

const statBox = (value, label) =>
  el('div', { class: 'stat' }, el('b', { text: String(value ?? 0) }), el('span', { text: label }));

async function loadProfilePanels() {
  try {
    const [mine, saved, blocks] = await Promise.all([
      api('/api/me/posts'),
      api('/api/me/saved'),
      api('/api/me/blocks'),
    ]);
    $('#my-posts').replaceChildren(...(mine.posts.length ? mine.posts.map((p) => miniPost(p)) : [el('p', { class: 'hint', text: 'مفيش منشورات' })]));
    $('#my-saved').replaceChildren(...(saved.posts.length ? saved.posts.map((p) => miniPost(p)) : [el('p', { class: 'hint', text: 'مفيش محفوظات' })]));
    $('#my-blocks').replaceChildren(
      ...(blocks.blocked.length
        ? blocks.blocked.map((user) =>
            el(
              'div',
              { class: 'person' },
              avatarNode(user, 'tiny'),
              el('div', { class: 'person-name', text: user.name }),
              el('button', {
                class: 'btn small',
                type: 'button',
                text: 'إلغاء الحجب',
                onclick: async () => {
                  await api(`/api/users/${user.id}/block`, { method: 'DELETE' }).catch(() => {});
                  loadProfilePanels();
                },
              })
            )
          )
        : [el('p', { class: 'hint', text: 'مفيش محجوبين' })])
    );
  } catch {
    /* صامت */
  }
}

function miniPost(post) {
  return el(
    'div',
    { class: 'mini-post', onclick: () => openThread(post.id) },
    el('div', { class: 'mini-text', text: post.text || (post.kind === 'repost' ? 'إعادة نشر' : '') }),
    el('div', { class: 'post-time', text: timeAgo(post.created_at) })
  );
}

let peopleTimer = null;
$('#people-search').addEventListener('input', (event) => {
  clearTimeout(peopleTimer);
  const value = event.target.value;
  peopleTimer = setTimeout(() => loadPeople(value), 250);
});

async function loadPeople(query) {
  try {
    const data = await api(`/api/people?q=${encodeURIComponent(query || '')}`);
    const list = $('#people-list');
    list.replaceChildren();
    if (!data.people.length) {
      list.append(el('p', { class: 'hint', text: 'مفيش نتايج' }));
      return;
    }
    for (const person of data.people) {
      list.append(
        el(
          'div',
          { class: 'person' },
          avatarNode(person, 'tiny'),
          el(
            'div',
            { class: 'person-body' },
            el('div', { class: 'person-name', text: person.name }),
            el('div', { class: 'person-bio', text: person.bio || '' })
          ),
          el('button', {
            class: 'btn small ghost',
            type: 'button',
            text: 'حجب',
            onclick: async () => {
              if (!confirm(`تحجب ${person.name}؟ مش هتشوف منشوراته.`)) return;
              try {
                await api(`/api/users/${person.id}/block`, { method: 'POST' });
                toast('اتحجب');
                loadProfilePanels();
                loadWall(true);
              } catch (error) {
                toast(error.message, true);
              }
            },
          })
        )
      );
    }
  } catch {
    /* صامت */
  }
}

$('#profile-save').addEventListener('click', async () => {
  const button = $('#profile-save');
  button.disabled = true;
  try {
    const data = await api('/api/me', {
      method: 'PATCH',
      body: { display_name: $('#profile-name').value, bio: $('#profile-bio').value },
    });
    state.me = { ...state.me, ...data.user };
    toast('اتحفظ');
  } catch (error) {
    toast(error.message, true);
  } finally {
    button.disabled = false;
  }
});

$('#avatar-button').addEventListener('click', () => $('#avatar-input').click());

$('#avatar-input').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const dataUrl = await shrinkImage(file, 320);
    const data = await api('/api/me/avatar', { method: 'PUT', body: { data_url: dataUrl } });
    avatarVersions.set(state.me.id, data.avatar_version);
    state.me.avatar = `/api/avatar/${state.me.id}`;
    fillAvatar($('#avatar-button'), state.me, 'large');
    toast('الصورة اتغيرت');
    loadWall(false);
  } catch (error) {
    toast(error.message, true);
  } finally {
    event.target.value = '';
  }
});

function shrinkImage(file, size) {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) return reject(new Error('اختار صورة.'));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('مش قادر أقرأ الصورة.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('الصورة مش صالحة. جرّب صورة JPEG.'));
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const side = Math.min(img.width, img.height);
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
        resolve(canvas.toDataURL('image/jpeg', 0.86));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

$('#delete-account').addEventListener('click', async () => {
  const answer = prompt('اكتب رمزك للتأكيد. الحساب هيتحذف نهائياً.');
  if (!answer) return;
  if (!confirm('متأكد؟ مفيش رجوع.')) return;
  try {
    await api('/api/me', { method: 'DELETE', body: { code: answer } });
    state.me = null;
    showLogin('حسابك اتحذف.');
  } catch (error) {
    toast(error.message, true);
  }
});

$('#logout').addEventListener('click', async () => {
  try {
    await api('/api/session', { method: 'DELETE' });
  } catch {
    /* ignore */
  }
  state.me = null;
  showLogin();
});

/* ---------------- الإدارة ---------------- */

async function loadAdmin() {
  if (!isAdmin()) return switchView('timeline');
  try {
    const data = await api('/api/admin/stats');
    const s = data.stats;
    $('#admin-stats').replaceChildren(
      statBox(s.users, 'مستخدمين'),
      statBox(s.posts, 'منشورات'),
      statBox(s.rooms, 'غرف'),
      statBox(s.reports, 'بلاغات مفتوحة')
    );
  } catch (error) {
    toast(error.message, true);
  }
  renderAdminTab(state.adminTab);
}

$('#admin-tabs').addEventListener('click', (event) => {
  const button = event.target.closest('[data-admin]');
  if (!button) return;
  state.adminTab = button.dataset.admin;
  for (const seg of $$('.seg')) seg.classList.toggle('active', seg.dataset.admin === state.adminTab);
  renderAdminTab(state.adminTab);
});

async function renderAdminTab(tab) {
  const body = $('#admin-body');
  body.replaceChildren(el('p', { class: 'hint', text: 'بنحمّل…' }));
  try {
    if (tab === 'users') return renderAdminUsers(body);
    if (tab === 'posts') return renderAdminPosts(body);
    if (tab === 'reports') return renderAdminReports(body);
    if (tab === 'rooms') return renderAdminRooms(body);
  } catch (error) {
    body.replaceChildren(el('p', { class: 'hint', text: error.message }));
  }
}

async function renderAdminUsers(body) {
  const data = await api('/api/admin/users');
  body.replaceChildren();
  if (!data.users.length) return body.append(el('p', { class: 'hint', text: 'مفيش مستخدمين' }));
  for (const user of data.users) {
    const statusLabel = user.status === 'banned' ? 'موقوف نهائي' : user.status === 'suspended' ? 'موقوف مؤقت' : 'نشط';
    body.append(
      el(
        'div',
        { class: 'admin-row' },
        avatarNode({ id: user.id, name: user.display_name, avatar: user.has_avatar ? `/api/avatar/${user.id}` : null }, 'tiny'),
        el(
          'div',
          { class: 'admin-row-main' },
          el(
            'div',
            { class: 'admin-row-title' },
            el('span', { text: user.display_name }),
            user.verified ? iconEl('verified', 'verified') : null,
            user.role === 'admin' ? el('span', { class: 'badge', text: 'أدمن' }) : null
          ),
          el('div', { class: 'hint', text: `${statusLabel} · ${user.posts} منشور · ${timeAgo(user.created_at)}` })
        ),
        el(
          'div',
          { class: 'admin-actions' },
          el('button', {
            class: 'btn small',
            type: 'button',
            text: user.verified ? 'إلغاء التوثيق' : 'توثيق',
            onclick: () => adminUserSet(user.id, { verified: !user.verified }),
          }),
          el('button', {
            class: 'btn small',
            type: 'button',
            text: user.status === 'suspended' ? 'إلغاء الإيقاف' : 'إيقاف مؤقت',
            onclick: () => adminUserSet(user.id, { status: user.status === 'suspended' ? 'active' : 'suspended' }),
          }),
          el('button', {
            class: 'btn small danger',
            type: 'button',
            text: user.status === 'banned' ? 'فك الحظر' : 'حظر',
            onclick: () => adminUserSet(user.id, { status: user.status === 'banned' ? 'active' : 'banned' }),
          }),
          el('button', {
            class: 'btn small',
            type: 'button',
            text: user.role === 'admin' ? 'شيل الإدارة' : 'خليه أدمن',
            onclick: () => adminUserSet(user.id, { role: user.role === 'admin' ? 'user' : 'admin' }),
          })
        )
      )
    );
  }
}

async function adminUserSet(userId, patch) {
  try {
    await api(`/api/admin/users/${userId}`, { method: 'POST', body: patch });
    toast('اتحفظ');
    renderAdminTab('users');
  } catch (error) {
    toast(error.message, true);
  }
}

async function renderAdminPosts(body) {
  const data = await api('/api/admin/posts');
  body.replaceChildren();
  if (!data.posts.length) return body.append(el('p', { class: 'hint', text: 'مفيش منشورات' }));
  for (const post of data.posts) {
    body.append(
      el(
        'div',
        { class: 'admin-row column' },
        el('div', { class: 'admin-row-main' },
          el('div', { class: 'admin-row-title' }, el('span', { text: post.author_name }), post.pinned ? el('span', { class: 'badge', text: 'مثبت' }) : null, post.hidden ? el('span', { class: 'badge', text: 'مخفي' }) : null),
          el('div', { class: 'admin-text', text: post.text || '—' }),
          el('div', { class: 'hint', text: `${timeAgo(post.created_at)}${post.open_reports ? ` · ${post.open_reports} بلاغ` : ''}` })
        ),
        el('div', { class: 'admin-actions' },
          el('button', { class: 'btn small', type: 'button', text: post.pinned ? 'إلغاء التثبيت' : 'تثبيت', onclick: () => adminPostAct(post.id, { pinned: !post.pinned }) }),
          el('button', { class: 'btn small', type: 'button', text: post.hidden ? 'إظهار' : 'إخفاء', onclick: () => adminPostAct(post.id, { hidden: !post.hidden }) }),
          el('button', { class: 'btn small danger', type: 'button', text: 'حذف', onclick: () => adminPostAct(post.id, { delete: true }) })
        )
      )
    );
  }
}

async function adminPostAct(postId, body) {
  try {
    await api(`/api/admin/posts/${postId}`, { method: 'POST', body });
    toast('اتنفذ');
    renderAdminTab('posts');
  } catch (error) {
    toast(error.message, true);
  }
}

async function renderAdminReports(body) {
  const data = await api('/api/admin/reports');
  body.replaceChildren();
  if (!data.reports.length) return body.append(el('p', { class: 'hint', text: 'مفيش بلاغات مفتوحة' }));
  for (const report of data.reports) {
    body.append(
      el(
        'div',
        { class: 'admin-row column' },
        el('div', { class: 'admin-row-main' },
          el('div', { class: 'admin-row-title', text: `${report.reason} · ${report.target_name || '—'}` }),
          el('div', { class: 'admin-text', text: report.post_text || '—' }),
          el('div', { class: 'hint', text: `بلّغ: ${report.reporter_name} · ${timeAgo(report.created_at)}` })
        ),
        el('div', { class: 'admin-actions' },
          el('button', { class: 'btn small', type: 'button', text: 'تجاهل', onclick: () => resolveReport(report.id, 'dismiss') }),
          el('button', { class: 'btn small', type: 'button', text: 'احذف المنشور', onclick: () => resolveReport(report.id, 'remove_post') }),
          el('button', { class: 'btn small danger', type: 'button', text: 'احظر صاحب المنشور', onclick: () => resolveReport(report.id, 'ban_user') })
        )
      )
    );
  }
}

async function resolveReport(reportId, action) {
  try {
    await api(`/api/admin/reports/${reportId}`, { method: 'POST', body: { action } });
    toast('اتحفظ');
    loadAdmin();
  } catch (error) {
    toast(error.message, true);
  }
}

async function renderAdminRooms(body) {
  const data = await api('/api/admin/rooms');
  body.replaceChildren();
  if (!data.rooms.length) return body.append(el('p', { class: 'hint', text: 'مفيش غرف' }));
  for (const room of data.rooms) {
    body.append(
      el(
        'div',
        { class: 'admin-row' },
        el('div', { class: 'admin-row-main' },
          el('div', { class: 'admin-row-title', text: `${room.title} · ${room.code}` }),
          el('div', { class: 'hint', text: `${room.host_name} · ${room.live} موجود · ${timeAgo(room.last_active_at)}` })
        ),
        el('div', { class: 'admin-actions' },
          el('button', { class: 'btn small danger', type: 'button', text: 'اقفل الغرفة', onclick: () => closeRoom(room.code) })
        )
      )
    );
  }
}

async function closeRoom(code) {
  if (!confirm(`تقفل الغرفة ${code}؟`)) return;
  try {
    await api(`/api/admin/rooms/${code}/close`, { method: 'POST' });
    toast('الغرفة اتقفلت');
    renderAdminTab('rooms');
  } catch (error) {
    toast(error.message, true);
  }
}

/* ---------------- الغرفة (صوت) ---------------- */

function openRoom(code) {
  if (state.room) state.room.leave();
  state.publicLog = [];
  state.privateLog = [];
  state.chatMode = 'public';

  const client = new RoomClient(code.toUpperCase());
  state.room = client;

  $('#room').hidden = false;
  $('#room-name').textContent = 'غرفة ' + code.toUpperCase();
  $('#room-code').textContent = code.toUpperCase();
  $('#room-status').textContent = 'جارٍ الاتصال…';
  $('#members').replaceChildren();
  $('#chat-log').replaceChildren();
  $('#member-count').textContent = '0';
  setChatMode('public');
  showRoomNotice(null);

  client.addEventListener('status', (event) => {
    $('#room-status').textContent = event.detail.state === 'open' ? 'متصل' : 'جارٍ الاتصال…';
  });
  client.addEventListener('welcome', (event) => {
    const { self, room, messages } = event.detail;
    if (room?.title) $('#room-name').textContent = room.title;
    $('#room-status').textContent = self.role === 'host' ? 'أنت المضيف' : 'متصل';
    renderMembers(event.detail.members);
    state.publicLog = messages.slice();
    renderChat();
    if (client.micDenied) showRoomNotice('الميكروفون مقفول من المتصفح. تقدر تسمع وتكتب، وبعد ما تسمح بالميك من إعدادات الموقع هتقدر تتكلم.');
  });
  client.addEventListener('presence', (event) => renderMembers(event.detail.members));
  client.addEventListener('chat', (event) => {
    state.publicLog.push(event.detail.message);
    renderChat();
  });
  client.addEventListener('dm', (event) => {
    state.privateLog.push(event.detail.message);
    if (state.chatMode !== 'private') toast('وصلتك رسالة خاصة');
    renderChat();
  });
  client.addEventListener('role', (event) => {
    const label = event.detail.role === 'host' ? 'مضيف' : event.detail.role === 'cohost' ? 'مساعد' : 'مستمع';
    toast(`دورك بقى: ${label}`);
    renderMembers(client.members);
  });
  client.addEventListener('force-mute', (event) => {
    showRoomNotice(`اتكتمت بواسطة ${event.detail.by || 'المضيف'}.`);
    updateMicButton();
  });
  client.addEventListener('notice', (event) => showRoomNotice(event.detail.text));
  client.addEventListener('kicked', (event) => {
    showRoomNotice(event.detail.reason || 'اتطردت من الغرفة.');
    setTimeout(() => leaveRoom(true), 1500);
  });
  client.addEventListener('server-error', (event) => toast(event.detail.message, true));
  client.addEventListener('closed', (event) => {
    if (event.detail.code === 4001) return;
    if (!client.closedByMe) showRoomNotice('الاتصال بالغرفة اتقطع.');
    $('#room-status').textContent = 'غير متصل';
  });
  client.addEventListener('mic-denied', () => updateMicButton());
  client.addEventListener('mic', () => updateMicButton());

  client.start();
  updateMicButton();
}

function showRoomNotice(text) {
  const node = $('#room-notice');
  node.textContent = text || '';
  node.hidden = !text;
}

function renderMembers(members) {
  const client = state.room;
  const box = $('#members');
  box.replaceChildren();
  $('#member-count').textContent = String(members.length);
  for (const member of members) {
    const isMe = member.peerId === client?.self?.peerId;
    const roleLabel =
      member.role === 'host' ? 'مضيف' : member.role === 'cohost' ? 'مساعد' : member.hand ? 'رافع يد' : 'مستمع';
    const flags = `${member.muted ? '🔇' : '🎙️'}${member.hand ? ' ✋' : ''}`;
    const node = el(
      'div',
      { class: `member${isMe ? ' me' : ''}` },
      el('div', { class: 'member-name', text: isMe ? 'أنت' : member.name }),
      el('div', { class: 'member-role', text: roleLabel }),
      el('div', { class: 'member-flags', text: flags })
    );
    node.addEventListener('click', () => openMemberSheet(member, isMe));
    box.append(node);
  }
  renderDmTargets(members);
}

function updateMicButton() {
  const client = state.room;
  const button = $('#mic-toggle');
  const muted = client?.muted ?? true;
  button.classList.toggle('off', muted);
  button.setAttribute('aria-pressed', String(!muted));
  $('.ctrl-icon', button).textContent = muted ? '🔇' : '🎙️';
  $('.ctrl-label', button).textContent = muted ? 'ميك مغلق' : 'ميك مفتوح';
}

$('#mic-toggle').addEventListener('click', () => state.room?.toggleMic());
$('#hand-toggle').addEventListener('click', () => {
  const client = state.room;
  if (!client) return;
  client.toggleHand();
  $('#hand-toggle').setAttribute('aria-pressed', String(client.hand));
});
$('#chat-toggle').addEventListener('click', () => $('#chat-text').focus());

$('#room-code').addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText($('#room-code').textContent);
    toast('تم النسخ');
  } catch {
    toast('الكود: ' + $('#room-code').textContent);
  }
});

$('#room-leave').addEventListener('click', () => leaveRoom(false));

function leaveRoom(silent) {
  if (state.room) {
    state.room.closedByMe = true;
    state.room.leave();
    state.room = null;
  }
  $('#room').hidden = true;
  if (!silent) loadRooms();
}

function setChatMode(mode) {
  state.chatMode = mode;
  for (const tab of $$('.chat-tab')) tab.classList.toggle('active', tab.dataset.chat === mode);
  $('#dm-target').hidden = mode !== 'private';
  $('#chat-text').placeholder = mode === 'private' ? 'رسالة خاصة...' : 'رسالة عامة...';
  renderChat();
}

$('.chat-tabs').addEventListener('click', (event) => {
  const tab = event.target.closest('.chat-tab');
  if (tab) setChatMode(tab.dataset.chat);
});

function renderDmTargets(members) {
  const select = $('#dm-target');
  const previous = select.value;
  select.replaceChildren();
  for (const member of members) {
    if (member.peerId === state.room?.self?.peerId) continue;
    select.append(el('option', { value: member.peerId, text: member.name }));
  }
  if (previous) select.value = previous;
}

function renderChat() {
  const log = $('#chat-log');
  const list = state.chatMode === 'private' ? state.privateLog : state.publicLog;
  log.replaceChildren();
  const myPeer = state.room?.self?.peerId;
  for (const message of list) {
    const mine = message.from?.peerId === myPeer || message.from?.id === state.me?.id;
    log.append(
      el(
        'div',
        { class: `msg${mine ? ' mine' : ''}${message.kind === 'private' ? ' private' : ''}` },
        el('div', { class: 'who', text: `${message.from?.name || '؟'} · ${timeAgo(message.created_at)}` }),
        el('div', { class: 'body', text: message.text })
      )
    );
  }
  log.scrollTop = log.scrollHeight;
}

$('#chat-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const input = $('#chat-text');
  const text = input.value.trim();
  if (!text || !state.room) return;
  if (state.chatMode === 'private') {
    const target = $('#dm-target').value;
    if (!target) return toast('اختار شخص للخاص.', true);
    state.room.sendDm(target, text);
  } else {
    state.room.sendChat(text);
  }
  input.value = '';
});

function openMemberSheet(member, isMe) {
  const client = state.room;
  const myRole = client?.self?.role;
  if (isMe || (myRole !== 'host' && myRole !== 'cohost')) return;
  if (member.role === 'host') return;

  const sheet = $('#member-sheet');
  $('#sheet-title').textContent = member.name;
  sheet.hidden = false;
  const canManage = myRole === 'host' || member.role === 'listener';

  for (const button of sheet.querySelectorAll('[data-act]')) {
    const act = button.dataset.act;
    button.hidden = false;
    if (act === 'cancel') continue;
    if (!canManage) button.hidden = true;
    if (act === 'promote' && (member.role !== 'listener' || myRole !== 'host')) button.hidden = true;
    if (act === 'demote' && (member.role !== 'cohost' || myRole !== 'host')) button.hidden = true;
  }

  sheet.onclick = (event) => {
    if (event.target === sheet) sheet.hidden = true;
  };

  sheet.querySelectorAll('[data-act]').forEach((button) => {
    button.onclick = () => {
      const act = button.dataset.act;
      sheet.hidden = true;
      if (act === 'cancel') return;
      if (act === 'promote') client.promote(member.peerId);
      if (act === 'demote') client.demote(member.peerId);
      if (act === 'mute') client.mutePeer(member.peerId);
      if (act === 'kick' && confirm(`${member.name} هيخرج من الغرفة`)) client.kick(member.peerId);
    };
  });
}

/* ---------------- الإقلاع ---------------- */

function routeFromPath() {
  const match = /^\/t\/([\w-]{8,64})$/.exec(location.pathname);
  return match ? match[1] : null;
}

async function boot() {
  try {
    const data = await api('/api/me');
    state.me = data.user;
    showApp();
    const threadId = routeFromPath();
    if (threadId) openThread(threadId);
  } catch {
    showLogin();
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {});
  }
}

boot();
