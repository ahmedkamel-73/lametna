// لمتنا — واجهة التطبيق
import { RoomClient } from './room-client.js';

/* ---------------- أدوات ---------------- */

const $ = (sel, root = document) => root.querySelector(sel);

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value; // للاستخدام الداخلي فقط، مش لنصوص المستخدم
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

function fillAvatar(target, user) {
  target.replaceChildren();
  const version = avatarVersions.get(user.id);
  if (user.avatar) {
    const img = el('img', {
      alt: '',
      src: version ? `${user.avatar}?v=${version}` : user.avatar,
    });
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
  const version = avatarVersions.get(user.id);
  if (user.avatar) {
    const img = el('img', { alt: '', loading: 'lazy', src: version ? `${user.avatar}?v=${version}` : user.avatar });
    img.addEventListener('error', () => {
      img.remove();
      node.textContent = initial(user.name);
    });
    node.append(img);
  } else {
    node.textContent = initial(user.name);
  }
  return node;
}

const initial = (name = '?') => (name.trim()[0] || '?').toUpperCase();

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
};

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
    const name = $('#login-name').value;
    const code = $('#login-code').value;
    const data = await api('/api/session', { method: 'POST', body: { name, code } });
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
  for (const tab of document.querySelectorAll('.tab')) {
    tab.classList.toggle('active', tab.dataset.view === view);
  }
  for (const section of document.querySelectorAll('.view')) {
    section.hidden = section.id !== `view-${view}`;
  }
  if (view === 'timeline') loadWall(true);
  if (view === 'rooms') loadRooms();
  if (view === 'profile') loadProfile();
}

$('#tabs').addEventListener('click', (event) => {
  const tab = event.target.closest('.tab');
  if (tab) switchView(tab.dataset.view);
});

/* ---------------- التايملاين ---------------- */

const postText = $('#post-text');
postText.addEventListener('input', () => {
  $('#post-count').textContent = `${postText.value.length} / 2000`;
});

$('#post-submit').addEventListener('click', async () => {
  const text = postText.value.trim();
  if (!text) return;
  const button = $('#post-submit');
  button.disabled = true;
  try {
    const data = await api('/api/posts', { method: 'POST', body: { text } });
    state.posts.unshift(data.post);
    postText.value = '';
    $('#post-count').textContent = '0 / 2000';
    renderWall();
  } catch (error) {
    toast(error.message, true);
  } finally {
    button.disabled = false;
  }
});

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
  fillAvatar($('#composer-avatar'), state.me || { name: '?' });

  if (!state.posts.length) {
    wall.append(el('p', { class: 'hint', text: 'لا توجد منشورات. ابدأ النشر.' }));
    return;
  }
  for (const post of state.posts) wall.append(renderPost(post));
}

function renderPost(post) {
  const article = el('article', { class: 'post' });
  const head = el(
    'div',
    { class: 'post-head' },
    avatarNode(post.author, 'small'),
    el(
      'div',
      {},
      el('div', { class: 'post-author', text: post.author.name }),
      el('div', { class: 'post-time', text: timeAgo(post.created_at) })
    )
  );

  const text = el('p', { class: 'post-text', text: post.text });

  const likeButton = el('button', {
    class: `act${post.liked ? ' on' : ''}`,
    type: 'button',
    text: `إعجاب${post.likes ? ` · ${post.likes}` : ''}`,
  });
  likeButton.addEventListener('click', async () => {
    try {
      const data = post.liked
        ? await api(`/api/posts/${post.id}/like`, { method: 'DELETE' })
        : await api(`/api/posts/${post.id}/like`, { method: 'POST' });
      post.liked = data.liked;
      post.likes = data.likes;
      likeButton.classList.toggle('on', post.liked);
      likeButton.textContent = `إعجاب${post.likes ? ` · ${post.likes}` : ''}`;
    } catch (error) {
      toast(error.message, true);
    }
  });

  const repliesBox = el('div', { class: 'replies', hidden: '' });
  const replyButton = el('button', {
    class: 'act',
    type: 'button',
    text: `ردود${post.replies ? ` · ${post.replies}` : ''}`,
  });

  replyButton.addEventListener('click', async () => {
    const open = repliesBox.hidden === false;
    if (open) {
      repliesBox.hidden = true;
      return;
    }
    repliesBox.hidden = false;
    repliesBox.replaceChildren(el('p', { class: 'hint', text: 'بنحمّل الردود…' }));
    try {
      const data = await api(`/api/posts/${post.id}/replies`);
      repliesBox.replaceChildren();
      if (!data.replies.length) repliesBox.append(el('p', { class: 'hint', text: 'لا توجد ردود بعد' }));
      for (const reply of data.replies) repliesBox.append(renderReply(reply));
      repliesBox.append(replyForm(post, repliesBox, replyButton));
    } catch (error) {
      repliesBox.replaceChildren(el('p', { class: 'hint', text: error.message }));
    }
  });

  const actions = el('div', { class: 'post-actions' }, likeButton, replyButton);

  if (post.mine) {
    const del = el('button', { class: 'act', type: 'button', text: 'حذف' });
    del.addEventListener('click', async () => {
      if (!confirm('تحذف المنشور؟')) return;
      try {
        await api(`/api/posts/${post.id}`, { method: 'DELETE' });
        state.posts = state.posts.filter((p) => p.id !== post.id);
        renderWall();
      } catch (error) {
        toast(error.message, true);
      }
    });
    actions.append(del);
  }

  article.append(head, text, actions, repliesBox);
  return article;
}

function renderReply(reply) {
  return el(
    'div',
    { class: 'reply' },
    avatarNode(reply.author, 'small'),
    el(
      'div',
      { class: 'reply-body' },
      el('div', { class: 'reply-name', text: `${reply.author.name} · ${timeAgo(reply.created_at)}` }),
      el('div', { class: 'reply-text', text: reply.text })
    )
  );
}

function replyForm(post, box, replyButton) {
  const input = el('input', { type: 'text', maxlength: '1000', placeholder: 'اكتب رداً', dir: 'auto' });
  const button = el('button', { class: 'btn primary small', type: 'button', text: 'رد' });
  const send = async () => {
    const text = input.value.trim();
    if (!text) return;
    button.disabled = true;
    try {
      const data = await api(`/api/posts/${post.id}/replies`, { method: 'POST', body: { text } });
      input.value = '';
      const hint = box.querySelector('.hint');
      if (hint) hint.remove();
      box.insertBefore(renderReply(data.reply), box.lastElementChild);
      post.replies += 1;
      replyButton.textContent = `ردود · ${post.replies}`;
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
      const item = el(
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
          { style: 'display:flex;gap:.4rem;align-items:center' },
          el('span', { class: 'code', text: room.code }),
          el('button', { class: 'btn small', type: 'button', text: 'دخول', onclick: () => openRoom(room.code) })
        )
      );
      list.append(item);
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
    const avatarButton = $('#avatar-button');
    fillAvatar(avatarButton, data.user);
    const stats = data.user.stats || {};
    $('#profile-stats').replaceChildren(
      statBox(stats.posts, 'منشورات'),
      statBox(stats.replies, 'ردود'),
      statBox(stats.likes_received, 'إعجابات'),
      statBox(stats.followers, 'متابع')
    );
    loadPeople('');
  } catch (error) {
    if (error.status === 401) showLogin('الجلسة انتهت، سجّل دخول تاني.');
    else toast(error.message, true);
  }
}

const statBox = (value, label) =>
  el('div', { class: 'stat' }, el('b', { text: String(value ?? 0) }), el('span', { text: label }));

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
          avatarNode(person, 'small'),
          el(
            'div',
            {},
            el('div', { class: 'person-name', text: person.name }),
            el('div', { class: 'person-bio', text: person.bio || '' })
          )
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
    state.me = data.user;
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
    toast('الصورة اتغيرت');
    loadProfile();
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
      img.onerror = () => reject(new Error('الصورة مش صالحة.'));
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

$('#logout').addEventListener('click', async () => {
  try {
    await api('/api/session', { method: 'DELETE' });
  } catch {
    /* ignore */
  }
  state.me = null;
  showLogin();
});

/* ---------------- الغرفة ---------------- */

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
    if (event.detail.code === 4001) return; // الطرد متغطي فوق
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
  const button = $('#hand-toggle');
  button.setAttribute('aria-pressed', String(client.hand));
});
$('#chat-toggle').addEventListener('click', () => {
  $('#chat-text').focus();
});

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

/* --- شات الغرفة --- */

function setChatMode(mode) {
  state.chatMode = mode;
  for (const tab of document.querySelectorAll('.chat-tab')) {
    tab.classList.toggle('active', tab.dataset.chat === mode);
  }
  $('#dm-target').hidden = mode !== 'private';
  $('#chat-text').placeholder = mode === 'private' ? 'رسالة خاصة...' : 'رسالة عامة...';
  renderChat();
}

document.querySelector('.chat-tabs').addEventListener('click', (event) => {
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

/* --- خيارات عضو --- */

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
    if (act === 'promote' && member.role !== 'listener') button.hidden = true;
    if (act === 'demote' && member.role !== 'cohost') button.hidden = true;
    if (act === 'promote' && myRole !== 'host') button.hidden = true;
    if (act === 'demote' && myRole !== 'host') button.hidden = true;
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
      if (act === 'kick') {
        if (confirm(`${member.name} هيخرج من الغرفة`)) client.kick(member.peerId);
      }
    };
  });
}

/* ---------------- الإقلاع ---------------- */

async function boot() {
  try {
    const data = await api('/api/me');
    state.me = data.user;
    showApp();
  } catch {
    showLogin();
  }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
}

boot();
