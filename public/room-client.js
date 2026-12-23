// عميل الغرفة: WebSocket للإشارات + WebRTC شبكي (كل واحد متصل بالباقي مباشرة).
// الصوت ما بيعديش على السيرفر خالص؛ السيرفر بيوصّل الإشارات والحضور والشات بس.

// إعداد ICE: STUN دائمًا، و TURN من السيرفر لو المفتاح متظبط.
// إن لم يوجد المفتاح نكمل بـ STUN فقط بدلًا من توقف الغرفة.
const STUN_ONLY = {
  iceServers: [
    { urls: 'stun:stun.cloudflare.com:3478' },
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
  iceTransportPolicy: 'all',
  bundlePolicy: 'max-bundle',
};

function micReason(error) {
  const name = error?.name || '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') return 'missing';
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return 'busy';
  return 'error';
}

function platformName() {
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/.test(ua)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'desktop';
}

// تقليل استهلاك النت: Opus أحادي 32 كيلوبت/ثانية + كتم الصمت (DTX)

// ===== اشتراك أعلى 3 متكلمين (active-speaker subscription) =====
// بنقيس مستوى الصوت من getSynchronizationSources، و بنحتفظ بأعلى 3 بس.
// hysteresis: المتكلم يدخل التوب لما صوته يعدّي SPEAK_ON، و يخرج لما يفضل تحت SPEAK_OFF لمدة SPEAK_HOLD.
const SPEAK_TOP = 3;
const SPEAK_ON = 0.02;
const SPEAK_OFF = 0.008;
const SPEAK_HOLD = 2000;
const SPEAK_SAMPLE_MS = 2500;   // مدة أخذ عيّنة من متكلم بره التوب
const SPEAK_ROTATE_MS = 8000;   // كل قد إيه ناخد عيّنة من واحد بره التوب

const OPUS_PARAMS = 'maxaveragebitrate=32000;stereo=0;sprop-stereo=0;usedtx=1';
function opusParams(kbps) {
  return `maxaveragebitrate=${kbps};stereo=0;sprop-stereo=0;usedtx=1`;
}
function tuneOpus(sdp, kbps) {
  const params = opusParams(kbps || 32000);
  if (!sdp) return sdp;
  const m = /a=rtpmap:(\d+) opus\/48000\/(\d)/i.exec(sdp);
  if (!m) return sdp;
  const pt = m[1];
  const re = new RegExp('a=fmtp:' + pt + ' ([^\\r\\n]*)');
  if (re.test(sdp)) {
    return sdp.replace(re, (full, params) => {
      const cleaned = params.replace(/;?(maxaveragebitrate|stereo|sprop-stereo|usedtx)=\d+/g, '');
      return 'a=fmtp:' + pt + ' ' + cleaned + ';' + params;
    });
  }
  return sdp.replace('a=rtpmap:' + pt + ' opus/48000/2', 'a=rtpmap:' + pt + ' opus/48000/2\r\na=fmtp:' + pt + ' ' + params);
}

export class RoomClient extends EventTarget {
  constructor(code) {
    super();
    this.code = code;
    this.ws = null;
    this.stream = null;
    this.micDenied = false;
    this.muted = false;
    this.hand = false;
    this.self = null;
    this.members = [];
    this.room = null;
    this.peers = new Map(); // peerId -> { pc, audio, pending: [] }
    this.closed = false;
    this.ice = STUN_ONLY;
    this.hasTurn = false;
    this.relayUsed = false;
    this.directUsed = false;
    this.intentional = false;
    this.reconnectAttempts = 0;
    this.reconnects = 0;
    this.reconnectTimer = null;
    this.pingTimer = null;
    this.lastPong = 0;
    this.reported = false;
    // الجلسة = التاب ده: بتفضل ثابتة عبر إعادة الاتصال و إعادة التحميل،
    // عشان السيرفر يشيل القيد القديم بدل ما يضيف قيد تاني لنفس الجهاز.
    this.sessionId = RoomClient.sessionIdFor(code);
    this.sfu = { mode: 'mesh', publishSession: '', pubPc: null, subs: new Map(), speakerCap: 6, maxMembers: 10 };
    // تسجيل الغرفة: بيشتغل عند المضيف بس، و بيتبعت على أجزاء للسيرفر أول بأول
    this.micRequest = false;      // طلب ميكروفون معلق عند المضيف
    this.mutedBy = '';            // '' مفتوح، 'self' كتم نفسه، 'host' كتمه المضيف
    this.levels = new Map();      // trackId -> محلل مستوى الصوت
    this.meterCtx = null;
    this.meterTimer = null;
    this.speaking = {};           // peerId -> بيتكلم دلوقت
    this.rec = { on: false, id: '', recorder: null, ctx: null, dest: null, sources: new Map(), seq: 0, queue: [], busy: false, mime: '', startedAt: 0, sent: 0, failed: 0, roomState: { on: false } };
    this.onPageHide = () => {
      // بنسجّل بس لما الصفحة تختفي، و إلا الحدث بيجي مرتين و بيلخبط الطابور
      if (!this.rec.on) return;
      if (document.visibilityState === 'visible') return;
      this.flushRecording(true);
    };
  }

  emit(type, detail = {}) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  async start() {
    // فلاجين للاختبار على ستيجنج: ?relay=1 يجبر المسار على TURN، ?direct=1 يمنعه خالص
    const params = new URLSearchParams(location.search);
    this.forceRelay = params.get('relay') === '1';
    this.blockRelay = params.get('direct') === '1';
    // الاتصال الأول: منعلّقش دخول الغرفة على TURN و لا على إذن الميكروفون.
    // نافذة إذن المايك ممكن تفضل معلّقة أو الجهاز يبقى مفيهوش مايك، و ده كان بيأخّر
    // الـWebSocket 10 ثواني كاملة و المستخدم شايف «الموجودون 0» من غير أي مؤشر.
    this.connect();
    this.startMeters();
    this.loadIce().catch(() => {});
    this.initMic().catch(() => {});
  }

  // كريدنشيال TURN قصيرة العمر من السيرفر؛ لو فشلت نكمل بـ STUN.
  async loadIce() {
    try {
      const res = await fetch('/api/rooms/ice', { credentials: 'same-origin', headers: { accept: 'application/json' } });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.iceServers) && data.iceServers.length) {
          const policy = this.forceRelay && data.turn ? 'relay' : 'all';
          const servers = this.blockRelay
            ? data.iceServers.filter((entry) => !String(entry.urls).startsWith('turn'))
            : data.iceServers;
          this.ice = { iceServers: servers, iceTransportPolicy: policy, bundlePolicy: 'max-bundle' };
          this.hasTurn = !!data.turn;
          this.emit('ice', { turn: this.hasTurn });
          return;
        }
      }
    } catch {
      /* نكمل بـ STUN */
    }
    this.ice = STUN_ONLY;
    this.hasTurn = false;
    this.emit('ice', { turn: false });
  }

  async initMic() {
    if (!navigator.mediaDevices?.getUserMedia || typeof RTCPeerConnection === 'undefined') {
      this.micDenied = true;
      this.muted = true;
      this.emit('mic-denied', { reason: 'unsupported' });
      return;
    }
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
    } catch (error) {
      this.micDenied = true;
      this.muted = true;
      this.emit('mic-denied', { reason: micReason(error) });
    }
  }

  static sessionIdFor(code) {
    const key = `lam-session-${String(code || '').toUpperCase()}`;
    try {
      let id = sessionStorage.getItem(key);
      if (!id) {
        id = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`).replace(/[^A-Za-z0-9-]/g, '');
        sessionStorage.setItem(key, id);
      }
      return id;
    } catch {
      return `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    }
  }

  connect() {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const sid = encodeURIComponent(this.sessionId || '');
    const url = `${scheme}://${location.host}/ws/room/${encodeURIComponent(this.code)}?sid=${sid}`;
    // سوكيت قديم لسه مفتوح؟ نقفله قبل ما نفتح غيره، عشان ما يبقاش عندنا اتصالين.
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.close(4000, 'reconnect');
      } catch {
        /* ignore */
      }
    }
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.addEventListener('open', () => {
      const wasReconnect = this.reconnectAttempts > 0;
      this.reconnectAttempts = 0;
      if (wasReconnect) this.reconnects += 1;
      this.startPing();
      this.emit('status', { state: 'open', reconnected: wasReconnect });
    });
    ws.addEventListener('close', async (event) => {
      // سوكيت قديم اتقفل بعد ما فتحنا واحد جديد: مش بنعيد الاتصال بسببه.
      if (this.ws !== ws) return;
      this.stopPing();
      // 4002: جلسة أحدث من نفس الجهاز/التاب أخدت المكان — مش بنعمل ping-pong معاها.
      if (event.code === 4002) {
        this.closed = true;
        this.teardown();
        this.emit('replaced', {});
        this.emit('closed', { code: event.code, reason: 'replaced' });
        return;
      }
      if (this.intentional || event.code === 4001 || event.code === 4003 || event.code === 4004 || this.ended) {
        this.closed = true;
        this.teardown();
        this.emit('closed', { code: event.code, reason: event.reason });
        return;
      }
      // السوكيت قفل قبل الـupgrade (1006): نسأل السيرفر عن سبب حقيقي بدل ما نعيد المحاولة عبثًا
      if (event.code === 1006) {
        const terminal = await this.probeRoom();
        if (terminal) {
          this.closed = true;
          this.teardown();
          this.failReason = terminal;
          this.reportStats('failed');
          this.emit('closed', { code: event.code, reason: terminal });
          this.emit('gave-up', { reason: terminal });
          return;
        }
      }
      this.emit('closed', { code: event.code, reason: event.reason });
      this.scheduleReconnect();
    });
    ws.addEventListener('error', () => {
      if (this.ws !== ws) return;
      this.emit('status', { state: 'error' });
    });
    ws.addEventListener('message', (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      this.handle(msg);
    });
  }

  // لو الغرفة مش موجودة أو خلصت أو الجلسة انتهت، إعادة المحاولة مش هتنجح
  async probeRoom() {
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(this.code)}`, {
        credentials: 'same-origin',
        headers: { accept: 'application/json' },
      });
      if (res.status === 401 || res.status === 403) return 'auth';
      if (res.status === 404) return 'room_missing';
      if (res.status === 410) return 'room_ended';
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data?.room?.closed_at) return 'room_ended';
      }
      return '';
    } catch {
      return '';
    }
  }

  // إعادة اتصال تلقائي بتباعد متزايد بدل ما المستخدم يعمل كود جديد.
  scheduleReconnect() {
    if (this.intentional) return;
    this.reconnectAttempts += 1;
    if (this.reconnectAttempts > 6) {
      this.closed = true;
      this.gaveUp = true;
      this.teardown();
      this.reportStats('failed');
      this.emit('gave-up', {});
      return;
    }
    const delay = Math.min(1000 * 2 ** (this.reconnectAttempts - 1), 15000);
    this.emit('reconnecting', { attempt: this.reconnectAttempts, delay });
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      if (this.intentional) return;
      this.teardownPeers();
      this.connect();
    }, delay);
  }

  // نبضة كل 25 ثانية: لو السيرفر ما ردّش، نعتبر الاتصال ميت ونعيد المحاولة.
  startPing() {
    this.stopPing();
    this.lastPong = Date.now();
    this.pingTimer = setInterval(() => {
      if (this.ws?.readyState !== WebSocket.OPEN) return;
      if (Date.now() - this.lastPong > 45000) {
        try {
          this.ws.close(4000, 'timeout');
        } catch {
          /* ignore */
        }
        return;
      }
      this.send({ t: 'ping' });
    }, 25000);
  }

  stopPing() {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = null;
  }

  send(payload) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(payload));
  }

  // تسجيل نتيجة الاتصال في قاعدة البيانات بلا هوية: مباشر / عبر TURN / فشل.
  reportStats(outcome) {
    if (this.reported) return;
    this.reported = true;
    // مفيش أي peer اتصل: دي مش فشل اتصال، دي جلسة ما وصلتش لمرحلة الاتصال (سوكيت أو ميكروفون)
    const noPeers = this.peers.size === 0;
    const value = outcome === 'failed' && noPeers
      ? 'no_peers'
      : outcome || (this.relayUsed ? 'relay' : this.directUsed ? 'direct' : noPeers ? 'no_peers' : 'failed');
    try {
      fetch('/api/rooms/stat', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({
          outcome: value,
          peers: this.peers.size,
          platform: platformName(),
          reconnects: this.reconnects,
          mode: (this.sfu && this.sfu.mode) || 'mesh',
          reason: this.micDenied ? 'mic_denied' : this.failReason || (this.gaveUp ? 'socket' : ''),
        }),
      }).catch(() => {});
    } catch {
      /* ignore */
    }
  }

  async handle(msg) {
    switch (msg.t) {
      case 'welcome': {
        this.self = msg.self;
        this.members = msg.members || [];
        this.room = msg.room || null;
        this.sfu.speakerCap = Number(msg.speakerCap) || 6;
        this.sfu.maxMembers = Number(msg.maxMembers) || 10;
        this.rec.roomState = msg.recording || { on: false };
        this.emit('recording', { ...this.rec.roomState, mine: false });
        this.emit('welcome', {
          self: this.self,
          members: this.members,
          room: this.room,
          messages: msg.messages || [],
          speakerCap: this.sfu.speakerCap,
          maxMembers: this.sfu.maxMembers,
        });
        this.send({ t: 'mic', muted: this.muted });
        // نجرّب الصوت الوسيط (SFU) أولًا؛ و إن فشل نعود إلى طريقة mesh العادية.
        this.startSfu().then((ok) => {
          if (!ok) this.meshEveryone();
        });
        break;
      }
      case 'peer-join':
        this.emit('peer-join', { member: msg.member });
        // مهلة قصيرة: العضو الجديد يعلن SFU بعد لحظة من دخوله، فلا ننتقل إلى mesh فورًا.
        if (!msg.member?.sfuSession) {
          const peerId = msg.member?.peerId;
          clearTimeout(this.meshGraceTimer);
          this.meshGraceTimer = setTimeout(() => {
            if (this.members.some((m) => m.peerId === peerId && !m.sfuSession)) this.downgradeToMesh();
          }, 3500);
        }
        break;
      case 'peer-leave':
        this.dropPeer(msg.peerId);
        this.dropSub(msg.peerId);
        break;
      case 'sfu':
        clearTimeout(this.meshGraceTimer);
        if (msg.from) {
          const peer = this.members.find((m) => m.peerId === msg.from);
          if (peer) {
            peer.sfuSession = msg.sessionId;
            peer.sfuTrackName = msg.trackName || 'mic';
          }
        }
        if (this.sfu.mode === 'mesh') break;
        if (msg.from && msg.sessionId) this.subscribe(msg.from, msg.sessionId, msg.trackName || 'mic');
        break;
      case 'sfu-leave':
        this.dropSub(msg.peerId);
        break;
      case 'quality': {
        this.quality = msg.mode === 'performance' ? 'performance' : 'voice';
        this.emit('quality', { mode: this.quality, by: msg.by || '' });
        if (this.quality === 'performance') {
          // وضع العزف: نسمع المنظّم بس، و الباقي يقفل اشتراكه
          const hostId = this.room && this.room.hostId;
          const hostPeer = (this.members || []).find((m) => m.userId === hostId);
          for (const peerId of [...this.sfu.subs.keys()]) {
            if (!hostPeer || peerId !== hostPeer.peerId) this.dropSub(peerId);
          }
          if (this.isHost()) this.republish(64000).catch(() => {});
        } else {
          // رجوع للوضع العادي: نعيد الاشتراك في المتكلمين المفتوحين
          for (const member of this.members || []) {
            if (member.sfuSession && !member.muted) this.subscribe(member.peerId, member.sfuSession, member.sfuTrackName || 'mic');
          }
          if (this.isHost()) this.republish(32000).catch(() => {});
        }
        break;
      }

      case 'speaker-cap':
        this.sfu.speakerCap = Number(msg.value) || this.sfu.speakerCap;
        this.emit('speaker-cap', { value: this.sfu.speakerCap });
        break;
      case 'presence': {
        this.members = msg.members || [];
        const me = this.members.find((m) => m.peerId === this.self?.peerId);
        if (me) {
          this.muted = !!me.muted;
          this.mutedBy = me.mutedBy || '';
          if (me.role) this.self.role = me.role;
        }
        this.emit('presence', { members: this.members });
        this.syncRecordingGraph();
        break;
      }
      case 'signal':
        await this.onSignal(msg.from, msg.data);
        break;
      case 'recording': {
        this.rec.roomState = { on: !!msg.on, id: msg.id || '', by: msg.by || '', startedAt: msg.startedAt || 0 };
        this.emit('recording', {
          ...this.rec.roomState,
          mine: this.rec.on && this.rec.id === msg.id,
          endedByLeave: !!msg.endedByLeave,
        });
        return;
      }

      case 'chat':
        this.emit('chat', { message: msg.message });
        break;
      case 'dm':
        this.emit('dm', { message: msg.message });
        break;
      case 'role':
        if (this.self) this.self.role = msg.role;
        this.emit('role', { role: msg.role, reason: msg.reason });
        break;
      case 'force-mute':
        this.mutedBy = 'host';
        this.applyMute(true, true);
        this.emit('force-mute', { by: msg.by });
        break;
      case 'force-unmute':
        this.micRequest = false;
        this.mutedBy = '';
        this.applyMute(false, true);
        this.emit('force-unmute', { by: msg.by });
        break;
      case 'mic-request':
        this.emit('mic-request', { peerId: msg.peerId, name: msg.name });
        break;
      case 'mic-denied':
        this.micRequest = false;
        this.emit('mic-denied', { by: msg.by });
        break;
      case 'reaction':
        this.emit('reaction', { peerId: msg.peerId, name: msg.name, kind: msg.kind, at: msg.at });
        break;
      case 'pong':
        this.lastPong = Date.now();
        break;
      case 'notice':
        this.emit('notice', { text: msg.text });
        break;
      case 'room-ended':
        this.ended = true;
        this.emit('room-ended', { reason: msg.reason || 'انتهت هذه الغرفة.' });
        break;
      case 'kicked':
        this.emit('kicked', { reason: msg.reason });
        break;
      case 'error':
        this.lastError = { code: msg.code, message: msg.message };
        // جلسة أحدث من نفس التاب أخدت المكان: نقفل نفسنا و ما نعملش إعادة اتصال.
        if (msg.code === 'replaced') {
          this.intentional = true;
          this.closed = true;
          try {
            this.ws?.close(4002, 'replaced');
          } catch {
            /* ignore */
          }
          this.emit('replaced', {});
          return;
        }
        if (msg.code === 'muted_by_host') {
          this.muted = true;
          this.mutedBy = 'host';
          if (this.stream) for (const track of this.stream.getAudioTracks()) track.enabled = false;
          this.emit('mic', { muted: true });
        }
        if (msg.code === 'mic_limit') {
          this.muted = true;
          if (this.stream) for (const track of this.stream.getAudioTracks()) track.enabled = false;
          this.emit('mic', { muted: true });
          this.emit('mic-limit', { message: msg.message });
        }
        this.emit('server-error', { code: msg.code, message: msg.message });
        break;
      default:
        break;
    }
  }

  /* ---------------- الصوت الوسيط (SFU) ---------------- */

  async postJson(url, payload) {
    const res = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(payload || {}),
    });
    if (!res.ok) throw new Error(`${url} ${res.status}`);
    return res.json();
  }

  waitIce(pc, ms = 1500) {
    return new Promise((resolve) => {
      if (pc.iceGatheringState === 'complete') return resolve();
      const onChange = () => {
        if (pc.iceGatheringState === 'complete') done();
      };
      const done = () => {
        pc.removeEventListener('icegatheringstatechange', onChange);
        resolve();
      };
      pc.addEventListener('icegatheringstatechange', onChange);
      setTimeout(done, ms);
    });
  }

  // ننتظر اتصال الـPeerConnection مع مهلة، و نرجّع الحالة اللي وصلناها.
  waitConnected(pc, ms = 6000) {
    return new Promise((resolve) => {
      if (pc.connectionState === 'connected') return resolve('connected');
      const finish = (state) => {
        clearTimeout(timer);
        pc.removeEventListener('connectionstatechange', onChange);
        resolve(state);
      };
      const onChange = () => {
        if (pc.connectionState === 'connected' || pc.connectionState === 'failed') finish(pc.connectionState);
      };
      const timer = setTimeout(() => finish(pc.connectionState), ms);
      pc.addEventListener('connectionstatechange', onChange);
    });
  }

  meshEveryone() {
    for (const member of this.members) {
      if (member.peerId === this.self?.peerId) continue;
      this.createOffer(member.peerId);
    }
  }

  async startSfu() {
    try {
      const pub = await this.postJson('/api/rooms/sfu/session', {});
      if (!pub.sessionId) throw new Error('no_session');
      const pc = new RTCPeerConnection(this.ice);
      this.sfu.pubPc = pc;
      if (this.stream) {
        for (const track of this.stream.getAudioTracks()) pc.addTransceiver(track, { direction: 'sendonly' });
      } else {
        try {
          pc.addTransceiver('audio', { direction: 'recvonly' });
        } catch {
          /* ignore */
        }
      }
      const offer = await pc.createOffer();
      offer.sdp = tuneOpus(offer.sdp, this.quality === 'performance' ? 64000 : 32000);
      await pc.setLocalDescription(offer);
      await this.waitIce(pc);
      const mid = pc.getTransceivers()[0]?.mid || '0';
      const res = await this.postJson('/api/rooms/sfu/publish', {
        sessionId: pub.sessionId,
        sdp: pc.localDescription.sdp,
        trackName: 'mic',
        mid,
      });
      if (!res.sdp) throw new Error('no_answer');
      await pc.setRemoteDescription({ type: 'answer', sdp: res.sdp });
      this.sfu.publishSession = pub.sessionId;
      this.sfu.mode = 'sfu';
      this.startSpeakerManager();
      // نعلن الجلسة لباقي الغرفة بعد ما الاتصال يبقى قائم، عشان اللي يسحب المسار
      // ما يطلبش من جلسة لسه مش جاهزة.
      await this.waitConnected(pc, 6000);
      this.send({ t: 'sfu', sessionId: pub.sessionId, trackName: 'mic' });
      this.emit('sfu', { mode: 'sfu' });
      // قاعدة التوافق: إن وُجد أي عضو في الغرفة على mesh تتحول الغرفة كلها إلى mesh.
      if (this.hasMeshPeer()) {
        this.downgradeToMesh();
        return false;
      }
      for (const member of this.members) {
        if (member.peerId === this.self?.peerId) continue;
        if (member.sfuSession) this.subscribe(member.peerId, member.sfuSession, member.sfuTrackName || 'mic');
      }
      return true;
    } catch (error) {
      console.warn('sfu_unavailable', error?.message || error);
      this.sfu.mode = 'mesh';
      this.emit('sfu', { mode: 'mesh' });
      return false;
    }
  }

  hasMeshPeer() {
    return this.members.some((member) => member.peerId !== this.self?.peerId && !member.sfuSession);
  }

  // تحويل الغرفة كلها إلى mesh: نغلق جلسات SFU و نُجري اتصالًا مباشرًا مع الجميع.
  downgradeToMesh() {
    if (this.sfu.mode === 'mesh') return;
    this.sfu.mode = 'mesh';
    for (const peerId of [...this.sfu.subs.keys()]) this.dropSub(peerId);
    try {
      this.sfu.pubPc?.close();
    } catch {
      /* ignore */
    }
    if (this.sfu.publishSession) {
      this.postJson('/api/rooms/sfu/close', { sessionId: this.sfu.publishSession, tracks: [] }).catch(() => {});
      this.sfu.publishSession = '';
    }
    this.emit('sfu', { mode: 'mesh' });
    this.meshEveryone();
  }

  async subscribe(peerId, sessionId, trackName) {
    if (this.sfu.subs.has(peerId)) return;
    const entry = { pc: null, audio: null, sessionId: '' };
    this.sfu.subs.set(peerId, entry);
    try {
      const sess = await this.postJson('/api/rooms/sfu/session', {});
      if (!sess.sessionId) throw new Error('no_session');
      entry.sessionId = sess.sessionId;
      const pc = new RTCPeerConnection(this.ice);
      entry.pc = pc;
      const audio = document.createElement('audio');
      audio.autoplay = true;
      audio.playsInline = true;
      audio.dataset.peer = peerId;
      entry.audio = audio;
      document.getElementById('audio-sink')?.append(audio);
      pc.addEventListener('track', (event) => {
        audio.srcObject = event.streams[0] || new MediaStream([event.track]);
        audio.play().catch(() => {});
        this.syncRecordingGraph();
      });
      // وصفة Cloudflare للاستقبال: نطلب المسار من غير عرض محلي، فيرجّع الـSFU عرضه،
      // و نردّ عليه بـanswer و نبعته لـ/renegotiate. قبل كده كنا بنبعت عرض من عندنا
      // و نستنى answer، و الـSFU ما كانش بيرد، فكنا بنرجع لـmesh على طول.
      let res = null;
      for (let attempt = 0; attempt < 4; attempt++) {
        res = await this.postJson('/api/rooms/sfu/pull', {
          sessionId: sess.sessionId,
          tracks: [{ sessionId, trackName }],
        });
        if (res.sdp) break;
        // الجلسة عند الناشر قد تكون لسه بتتصل؛ نستنى شوية و نعيد.
        await new Promise((resolve) => setTimeout(resolve, 500 + attempt * 500));
      }
      if (!res || !res.sdp) throw new Error('no_offer');
      await pc.setRemoteDescription({ type: res.type || 'offer', sdp: res.sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await this.waitIce(pc);
      await this.postJson('/api/rooms/sfu/renegotiate', {
        sessionId: sess.sessionId,
        sdp: pc.localDescription.sdp,
      });
      this.emit('path', { peerId, relay: true });
    } catch (error) {
      console.warn('sfu_subscribe_failed', peerId, error?.message || error);
      this.dropSub(peerId);
      if (this.sfu.mode === 'mesh') this.createOffer(peerId);
    }
  }


  // ----- إدارة أعلى 3 متكلمين -----
  startSpeakerManager() {
    if (this.sfu.spk && this.sfu.spk.timer) return;
    this.sfu.spk = { timer: null, loudAt: new Map(), outAt: new Map(), sampling: new Set(), lastRotate: 0 };
    this.sfu.spk.timer = setInterval(() => {
      this.manageSpeakers().catch(() => {});
    }, 1000);
  }

  stopSpeakerManager() {
    if (this.sfu.spk && this.sfu.spk.timer) clearInterval(this.sfu.spk.timer);
    if (this.sfu.spk) this.sfu.spk.timer = null;
  }

  async subLevel(peerId) {
    const entry = this.sfu.subs.get(peerId);
    if (!entry || !entry.pc) return 0;
    let level = 0;
    for (const receiver of entry.pc.getReceivers()) {
      let sources = [];
      try {
        sources = receiver.getSynchronizationSources ? receiver.getSynchronizationSources() : [];
      } catch {
        sources = [];
      }
      for (const src of sources) {
        if (typeof src.audioLevel === 'number') level = Math.max(level, src.audioLevel);
      }
    }
    return level;
  }

  setAudible(peerId, audible) {
    const entry = this.sfu.subs.get(peerId);
    if (!entry || !entry.audio) return;
    const want = !audible;
    if (entry.audio.muted !== want) entry.audio.muted = want;
  }

  async manageSpeakers() {
    if (this.sfu.mode !== 'sfu' || !this.sfu.spk) return;
    const now = Date.now();
    const levels = [];
    for (const peerId of this.sfu.subs.keys()) levels.push([peerId, await this.subLevel(peerId)]);
    if (!levels.length) return;

    // سجّل آخر لحظة كان فيها المتكلم مسموع
    for (const [peerId, level] of levels) {
      if (level >= SPEAK_ON) this.sfu.spk.loudAt.set(peerId, now);
    }

    // المتكلم «مسموع» لو صوته فوق الحد أو كان فوقه خلال آخر SPEAK_HOLD
    const audible = levels
      .map(([peerId, level]) => {
        const loudAt = this.sfu.spk.loudAt.get(peerId) || 0;
        const holding = now - loudAt < SPEAK_HOLD;
        return { peerId, level, holding, audible: level >= SPEAK_ON || holding };
      })
      .sort((a, b) => b.level - a.level);

    // المنظّم (المضيف) مسموع دايمًا و ما بيتحسبش في التوب 3
    const hostId = this.room && this.room.hostId ? this.room.hostId : null;
    const hostPeer = hostId ? (this.members || []).find((m) => m.userId === hostId) : null;
    const top = new Set();
    if (hostPeer && this.sfu.subs.has(hostPeer.peerId)) {
      top.add(hostPeer.peerId);
      this.setAudible(hostPeer.peerId, true);
    }
    for (const item of audible) {
      if (top.size >= SPEAK_TOP + (hostPeer && top.has(hostPeer.peerId) ? 1 : 0)) break;
      if (item.audible) top.add(item.peerId);
    }
    // عيّنة من متكلم مفتوح و مش مشترك، عشان نعرف إذا دخل التوب من غير ما نفضل مشتركين في الكل
    if (now - (this.sfu.spk.lastRotate || 0) > SPEAK_ROTATE_MS) {
      const selfId = this.self && this.self.peerId;
      const candidate = (this.members || []).find(
        (m) => m.peerId && m.peerId !== selfId && m.sfuSession && m.muted === false && !this.sfu.subs.has(m.peerId)
      );
      if (candidate) {
        this.sfu.spk.lastRotate = now;
        this.subscribe(candidate.peerId, candidate.sfuSession, candidate.sfuTrackName || 'mic');
      }
    }

    // اللي صوته تحت الحد خالص و بره التوب: يخرج بعد SPEAK_HOLD
    for (const item of audible) {
      if (top.has(item.peerId)) {
        this.sfu.spk.outAt.delete(item.peerId);
        this.setAudible(item.peerId, true);
      } else if (item.level >= SPEAK_OFF) {
        this.sfu.spk.outAt.delete(item.peerId);
        this.setAudible(item.peerId, false);
      } else {
        this.setAudible(item.peerId, false);
        const since = this.sfu.spk.outAt.get(item.peerId) || now;
        this.sfu.spk.outAt.set(item.peerId, since);
        if (now - since > SPEAK_HOLD) {
          this.dropSub(item.peerId);
          this.sfu.spk.outAt.delete(item.peerId);
          this.sfu.spk.loudAt.delete(item.peerId);
        }
      }
    }
  }

  dropSub(peerId) {
    const entry = this.sfu.subs.get(peerId);
    if (!entry) return;
    try {
      entry.pc?.close();
    } catch {
      /* ignore */
    }
    entry.audio?.remove();
    this.sfu.subs.delete(peerId);
    if (entry.sessionId) {
      this.postJson('/api/rooms/sfu/close', { sessionId: entry.sessionId, tracks: [] }).catch(() => {});
    }
  }

  setSpeakerCap(value) {
    const num = Math.max(1, Math.min(10, Number(value) || 6));
    this.send({ t: 'speaker-cap', value: num });
    this.sfu.speakerCap = num;
    this.emit('speaker-cap', { value: num });
  }

  /* ---------------- WebRTC ---------------- */

  peerFor(peerId) {
    let entry = this.peers.get(peerId);
    if (entry) return entry;

    const pc = new RTCPeerConnection(this.ice);
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.playsInline = true;
    audio.dataset.peer = peerId;
    document.getElementById('audio-sink')?.append(audio);

    entry = { pc, audio, pending: [] };
    this.peers.set(peerId, entry);

    if (this.stream) {
      for (const track of this.stream.getTracks()) pc.addTrack(track, this.stream);
    } else {
      // بلا ميكروفون: يلزم مسار صوت للاستقبال، و إلا يبقى الاتصال «new» و لا يُسمع شيء.
      try {
        pc.addTransceiver('audio', { direction: 'recvonly' });
      } catch {
        /* ignore */
      }
    }

    pc.addEventListener('icecandidate', (event) => {
      if (event.candidate) this.send({ t: 'signal', to: peerId, data: { candidate: event.candidate } });
    });
    pc.addEventListener('track', (event) => {
      audio.srcObject = event.streams[0];
      audio.play().catch(() => {});
      this.syncRecordingGraph();
    });
    pc.addEventListener('connectionstatechange', () => {
      const state = pc.connectionState;
      this.emit('peer-state', { peerId, state });
      if (state === 'connected') this.inspectPair(peerId);
      if (state === 'failed') this.tryRestart(peerId);
    });
    pc.addEventListener('iceconnectionstatechange', () => {
      if (pc.iceConnectionState === 'failed') this.tryRestart(peerId);
    });

    return entry;
  }

  // ICE restart تلقائي عند فشل المسار أو تغيّر الشبكة.
  async tryRestart(peerId) {
    const entry = this.peers.get(peerId);
    if (!entry) return;
    entry.restarts = (entry.restarts || 0) + 1;
    // بعد محاولتين عاديتين، محاولة أخيرة تجبر المسار على TURN (بتنجح في الشبكات المقفولة)
    if (entry.restarts === 3 && this.hasTurn && entry.pc && !entry.relayTried) {
      entry.relayTried = true;
      this.emit('peer-restarting', { peerId, attempt: 3, relay: true });
      try {
        const turnServers = this.ice.iceServers.filter((s) => String(s.urls).startsWith('turn'));
        entry.pc.setConfiguration({ ...this.ice, iceServers: turnServers, iceTransportPolicy: 'relay' });
        const offer = await entry.pc.createOffer({ iceRestart: true, offerToReceiveAudio: true });
        await entry.pc.setLocalDescription(offer);
        this.send({ t: 'signal', to: peerId, data: { sdp: entry.pc.localDescription, restart: true } });
        return;
      } catch {
        /* نكمل للفشل العادي */
      }
    }
    if (entry.restarts > 4) {
      this.emit('peer-failed', { peerId });
      return;
    }
    this.emit('peer-restarting', { peerId, attempt: entry.restarts });
    try {
      const offer = await entry.pc.createOffer({ iceRestart: true, offerToReceiveAudio: true });
      await entry.pc.setLocalDescription(offer);
      this.send({ t: 'signal', to: peerId, data: { sdp: entry.pc.localDescription, restart: true } });
    } catch {
      this.emit('peer-failed', { peerId });
    }
  }

  // هل الصوت مباشر أم عبر TURN؟ من إحصاءات الاتصال نفسها.
  async inspectPair(peerId) {
    const entry = this.peers.get(peerId);
    if (!entry) return;
    try {
      const stats = await entry.pc.getStats();
      let selectedId = null;
      stats.forEach((report) => {
        if (report.type === 'transport' && report.selectedCandidatePairId) selectedId = report.selectedCandidatePairId;
      });
      let relay = null;
      stats.forEach((report) => {
        if (report.type !== 'candidate-pair') return;
        if (report.state !== 'succeeded') return;
        if (!report.selected && report.id !== selectedId) return;
        const local = stats.get(report.localCandidateId);
        if (local) relay = local.candidateType === 'relay';
      });
      if (relay === true) this.relayUsed = true;
      else if (relay === false) this.directUsed = true;
      if (relay !== null) this.emit('path', { peerId, relay });
    } catch {
      /* ignore */
    }
  }

  // تخفيف الجودة عند الحاجة: نحدّ سقف ما نبعته (الاستقبال بيتحدد من عدد المشتركين)
  // إعادة نشر الصوت بجودة مختلفة (وضع العزف 64 كيلو)
  async republish(kbps) {
    if (this.sfu.mode !== 'sfu') return;
    this.sfu.bitrate = kbps;
    if (this.sfu.publishSession) {
      this.postJson('/api/rooms/sfu/close', { sessionId: this.sfu.publishSession, tracks: [] }).catch(() => {});
      this.sfu.publishSession = '';
    }
    try {
      this.sfu.pubPc?.close();
    } catch {
      /* ignore */
    }
    this.sfu.pubPc = null;
    this.sfu.mode = 'mesh';
    await this.startSfu();
  }

  setQuality(on) {
    this.send({ t: 'quality', on: !!on });
  }

  async setUplinkBitrate(kbps) {
    const pcs = [];
    if (this.sfu && this.sfu.pubPc) pcs.push(this.sfu.pubPc);
    for (const entry of this.peers.values()) if (entry && entry.pc) pcs.push(entry.pc);
    for (const pc of pcs) {
      try {
        for (const sender of pc.getSenders()) {
          if (!sender.track || sender.track.kind !== 'audio') continue;
          const params = sender.getParameters();
          if (!params.encodings || !params.encodings.length) params.encodings = [{}];
          params.encodings[0].maxBitrate = kbps * 1000;
          await sender.setParameters(params);
        }
      } catch {
        /* متصفح ما بيدعمش */
      }
    }
    this.uplinkKbps = kbps;
  }

  // إجمالي البايتات المرسلة و المستقبلة (للعرض في واجهة الغرفة)
  async usage() {
    const pcs = [];
    if (this.sfu && this.sfu.pubPc) pcs.push(this.sfu.pubPc);
    for (const entry of this.peers.values()) if (entry && entry.pc) pcs.push(entry.pc);
    if (this.sfu && this.sfu.subs) for (const entry of this.sfu.subs.values()) if (entry && entry.pc) pcs.push(entry.pc);
    let sent = 0;
    let recv = 0;
    for (const pc of pcs) {
      try {
        const stats = await pc.getStats();
        stats.forEach((r) => {
          if (r.type === 'outbound-rtp' && r.kind === 'audio') sent += r.bytesSent || 0;
          if (r.type === 'inbound-rtp' && r.kind === 'audio') recv += r.bytesReceived || 0;
        });
      } catch {
        /* اتصال مقفول */
      }
    }
    return { sent, recv, total: sent + recv };
  }

  async createOffer(peerId) {
    const { pc } = this.peerFor(peerId);
    try {
      const offer = await pc.createOffer({ offerToReceiveAudio: true });
      offer.sdp = tuneOpus(offer.sdp);
      await pc.setLocalDescription(offer);
      this.send({ t: 'signal', to: peerId, data: { sdp: pc.localDescription } });
    } catch (error) {
      this.emit('peer-state', { peerId, state: 'failed' });
    }
  }

  async onSignal(peerId, data) {
    const entry = this.peerFor(peerId);
    const { pc } = entry;
    try {
      if (data.sdp) {
        await pc.setRemoteDescription(data.sdp);
        for (const candidate of entry.pending.splice(0)) {
          await pc.addIceCandidate(candidate).catch(() => {});
        }
        if (data.sdp.type === 'offer') {
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          this.send({ t: 'signal', to: peerId, data: { sdp: pc.localDescription } });
        }
      } else if (data.candidate) {
        if (pc.remoteDescription?.type) {
          await pc.addIceCandidate(data.candidate).catch(() => {});
        } else {
          entry.pending.push(data.candidate);
        }
      }
    } catch {
      this.emit('peer-state', { peerId, state: 'failed' });
    }
  }

  /* ---------------- تسجيل الغرفة (للمضيف فقط) ---------------- */

  isHost() {
    if (this.self?.role !== 'host') return false;
    // لو الغرفة اتعملت من صاحبها، التسجيل لصاحب الغرفة بس
    if (this.room?.hostId && this.self?.userId) return this.room.hostId === this.self.userId;
    return true;
  }

  recMime() {
    if (typeof MediaRecorder === 'undefined') return '';
    const list = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
    for (const type of list) {
      try {
        if (MediaRecorder.isTypeSupported(type)) return type;
      } catch {
        /* جرّب اللي بعده */
      }
    }
    return '';
  }

  /** كل مصادر الصوت اللي في الغرفة: ميكروفونك + اللي سامعهم (mesh أو SFU). */
  recordingStreams() {
    const out = [];
    if (this.stream) out.push(this.stream);
    for (const entry of this.peers.values()) {
      const stream = entry?.audio?.srcObject;
      if (stream) out.push(stream);
    }
    for (const entry of this.sfu.subs.values()) {
      const stream = entry?.audio?.srcObject;
      if (stream) out.push(stream);
    }
    return out;
  }

  /** نربط أي مصدر صوت جديد بالخلّاط من غير ما نفصل اللي متوصل. */
  syncRecordingGraph() {
    if (!this.rec.on || !this.rec.ctx || !this.rec.dest) return;
    for (const stream of this.recordingStreams()) {
      for (const track of stream.getAudioTracks()) {
        if (this.rec.sources.has(track.id)) continue;
        try {
          const source = this.rec.ctx.createMediaStreamSource(new MediaStream([track]));
          source.connect(this.rec.dest);
          this.rec.sources.set(track.id, source);
        } catch {
          /* مسار مقفول: نتجاهله */
        }
      }
    }
  }

  /** تشخيص على السيرفر: نسجّل سبب الفشل بالظبط بدل ما نخمّن. */
  diag(event, detail = {}) {
    try {
      const body = JSON.stringify({
        event,
        recordingId: this.rec?.id || '',
        detail: JSON.stringify(detail).slice(0, 700),
      });
      fetch(`/api/rooms/${encodeURIComponent(this.code)}/recording/diag`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body,
        keepalive: true,
      }).catch(() => {});
    } catch {
      /* التشخيص مش حرج */
    }
  }

  /** مصادر الصوت الحقيقية اللي ممكن تتسجل الآن (ميكروفونك + المشاركين). */
  audibleTracks() {
    const tracks = [];
    for (const stream of this.recordingStreams()) {
      for (const track of stream.getAudioTracks()) {
        if (track.readyState === 'live' && track.enabled) tracks.push(track);
      }
    }
    return tracks;
  }

  /** تنظيف خلّاط الصوت من غير ما نستنى close(): على أندرويد ممكن يعلّق للأبد. */
  disposeGraph() {
    for (const source of this.rec.sources?.values?.() || []) {
      try {
        source.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.rec.sources = new Map();
    const ctx = this.rec.ctx;
    this.rec.ctx = null;
    this.rec.dest = null;
    if (ctx) {
      try {
        Promise.resolve(ctx.close()).catch(() => {});
      } catch {
        /* ignore */
      }
    }
  }

  /** إلغاء تسجيل فاشل: بنقفل الصف على السيرفر (و السيرفر بيحذفه لو فاضي). */
  async abortRecording(reason = 'abort') {
    clearTimeout(this.rec.watch);
    clearInterval(this.rec.beat);
    window.removeEventListener('pagehide', this.onPageHide);
    document.removeEventListener('visibilitychange', this.onPageHide);
    try {
      if (this.rec.recorder && this.rec.recorder.state !== 'inactive') this.rec.recorder.stop();
    } catch {
      /* ignore */
    }
    const id = this.rec.id;
    this.rec.on = false;
    this.rec.id = '';
    this.rec.recorder = null;
    this.disposeGraph();
    this.diag('aborted', { reason });
    if (id) {
      try {
        await fetch(`/api/rooms/${encodeURIComponent(this.code)}/recording/${id}/stop`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'content-type': 'application/json' },
          body: '{}',
          keepalive: true,
        });
      } catch {
        /* السيرفر بيقفل الصف لوحده بعد دقيقة */
      }
      this.ws?.send(JSON.stringify({ t: 'recording', on: false, id }));
    }
    this.emit('recording', { on: false, id: '', mine: true, saved: null, empty: true });
  }

  /**
   * بدء التسجيل. لازم صوت حقيقي في الغرفة: من غير صوت كان التسجيل بيتحفظ صفر بايت
   * و يفضل معلّق في «تسجيلاتي».
   */
  async startRecording(opts = {}) {
    if (this.rec.on) return this.rec.id;
    if (!this.isHost()) throw new Error('التسجيل للمضيف وحده.');
    if (typeof MediaRecorder === 'undefined' || !(window.AudioContext || window.webkitAudioContext)) {
      throw new Error('هذا المتصفح لا يدعم تسجيل الصوت.');
    }
    const mime = this.recMime();
    if (!mime) throw new Error('هذا المتصفح لا يدعم تسجيل الصوت.');

    const tracks = this.audibleTracks();
    if (!tracks.length) {
      const reason = this.micDenied ? 'mic_denied' : this.muted ? 'muted_no_peers' : 'no_audio';
      this.diag('start_blocked', {
        reason,
        tracks: 0,
        micDenied: !!this.micDenied,
        muted: !!this.muted,
        peers: this.peers.size,
        sfu: this.sfu.subs.size,
      });
      if (this.micDenied) {
        throw new Error(
          'التسجيل يحتاج ميكروفونًا. اسمح للمتصفح باستخدام الميكروفون من إعدادات الموقع، ثم أعد المحاولة.'
        );
      }
      if (this.muted) {
        throw new Error('أنت مكتوم ولا يوجد مشارك آخر، فلا يوجد صوت للتسجيل. افتح الميكروفون أولًا.');
      }
      throw new Error('لا يوجد صوت في الغرفة الآن. افتح الميكروفون أو انتظر انضمام مشارك، ثم ابدأ التسجيل.');
    }

    // سياق الصوت لازم يشتغل في نفس لحظة الضغط؛ لو اتأخر أندرويد بيسيبه موقوف و ما بيتسجلش أي بايت
    const Ctx = window.AudioContext || window.webkitAudioContext;
    let ctx = opts.ctx && opts.ctx.state !== 'closed' ? opts.ctx : null;
    if (!ctx) ctx = new Ctx();
    if (ctx.state !== 'running') {
      try {
        await ctx.resume();
      } catch {
        /* نحاول نتحقق تحت */
      }
    }
    if (ctx.state !== 'running') {
      this.diag('start_blocked', { reason: `ctx_${ctx.state}` });
      throw new Error('لم يستطع المتصفح تشغيل الصوت. اضغط زر التسجيل مرة أخرى.');
    }

    const res = await fetch(`/api/rooms/${encodeURIComponent(this.code)}/recording/start`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mime }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || 'تعذّر بدء التسجيل.');

    this.rec.ctx = ctx;
    this.rec.dest = ctx.createMediaStreamDestination();
    this.rec.sources = new Map();
    this.rec.id = data.recording.id;
    this.rec.mime = mime;
    this.rec.seq = 0;
    this.rec.queue = [];
    this.rec.sent = 0;
    this.rec.failed = 0;
    this.rec.chunks = 0;
    this.rec.startedAt = Date.now();
    this.rec.on = true;
    this.syncRecordingGraph();
    this.diag('start_ok', {
      mime,
      ctx: ctx.state,
      tracks: tracks.length,
      peers: this.peers.size,
      sfu: this.sfu.subs.size,
    });

    let recorder;
    try {
      recorder = new MediaRecorder(this.rec.dest.stream, { mimeType: mime, audioBitsPerSecond: 32000 });
    } catch (error) {
      this.diag('recorder_init_failed', { name: error?.name || '', message: String(error?.message || '').slice(0, 200) });
      await this.abortRecording('recorder_init');
      throw new Error('تعذّر تشغيل المسجل في هذا المتصفح.');
    }
    this.rec.recorder = recorder;
    recorder.addEventListener('dataavailable', (event) => {
      if (event.data && event.data.size) {
        this.rec.chunks = (this.rec.chunks || 0) + 1;
        if (this.rec.chunks === 1) {
          this.diag('first_chunk', { size: event.data.size, ms: Date.now() - this.rec.startedAt });
        }
        this.queueRecordingChunk(event.data);
      } else {
        this.diag('empty_chunk', { ms: Date.now() - this.rec.startedAt });
      }
    });
    recorder.addEventListener('error', (event) => {
      this.diag('recorder_error', {
        name: event?.error?.name || '',
        message: String(event?.error?.message || '').slice(0, 200),
      });
      this.emit('notice', { text: 'تعذّر التسجيل، فأُوقف.' });
      this.stopRecording({ reason: 'recorder_error' }).catch(() => {});
    });
    recorder.start(6000); // جزء كل 6 ثوانٍ: لو الصفحة اتقفلت نخسر ثواني مش التسجيل كله
    this.diag('recorder_started', { state: recorder.state, timeslice: 6000 });

    // لو مفيش أي بايت وصل: التسجيل فاشل، فبنقفله و بنحذفه بدل ما يفضل معلّق
    this.rec.watch = setTimeout(() => {
      if (!this.rec.on || (this.rec.chunks || 0) > 0) return;
      this.diag('watchdog_no_audio', { ms: Date.now() - this.rec.startedAt, ctx: ctx.state, rec: recorder.state });
      this.emit('notice', { text: 'لم يصل أي صوت من الميكروفون، فأُلغي التسجيل ولم يُحفظ شيء.' });
      this.stopRecording({ reason: 'no_audio' }).catch(() => {});
    }, 10000);

    // نبضة كل 15 ثانية: السيرفر بيعرف بيها إن التسجيل لسه شغال، و لو الصفحة اتقفلت بيقفله
    this.rec.beat = setInterval(() => {
      if (!this.rec.on || !this.rec.id) return;
      fetch(`/api/rooms/${encodeURIComponent(this.code)}/recording/${this.rec.id}/heartbeat`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: '{}',
        keepalive: true,
      }).catch(() => {});
    }, 15000);

    window.addEventListener('pagehide', this.onPageHide);
    document.addEventListener('visibilitychange', this.onPageHide);
    this.ws?.send(JSON.stringify({ t: 'recording', on: true, id: this.rec.id }));
    this.emit('recording', { on: true, id: this.rec.id, mine: true, by: this.self?.name || '' });
    return this.rec.id;
  }

  queueRecordingChunk(blob) {
    this.rec.queue.push({ seq: this.rec.seq++, blob });
    this.pumpRecording();
  }

  /** رفع الأجزاء بالترتيب، مع إعادة محاولة، عشان ما يضيعش جزء من غير ما نعرف. */
  async pumpRecording() {
    if (this.rec.busy) return;
    this.rec.busy = true;
    while (this.rec.queue.length) {
      const item = this.rec.queue[0];
      let ok = false;
      let status = 0;
      for (let attempt = 0; attempt < 3 && !ok; attempt++) {
        try {
          const res = await fetch(
            `/api/rooms/${encodeURIComponent(this.code)}/recording/${this.rec.id}/chunk?seq=${item.seq}`,
            {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/octet-stream' },
              body: item.blob,
            }
          );
          ok = res.ok;
          status = res.status;
        } catch {
          ok = false;
          status = 0;
        }
        if (!ok) await new Promise((resolve) => setTimeout(resolve, 800 * (attempt + 1)));
      }
      if (ok) this.rec.sent += 1;
      else {
        this.rec.failed += 1;
        this.diag('chunk_failed', { seq: item.seq, size: item.blob.size, status });
      }
      this.rec.queue.shift();
      this.emit('recording-progress', { sent: this.rec.sent, failed: this.rec.failed, pending: this.rec.queue.length });
    }
    this.rec.busy = false;
  }

  /** إرسال آخر جزء و إغلاق التسجيل قبل ما الصفحة تتقفل (الغرفة بتتقفل أو الصفحة بتتخفي). */
  flushRecording(beacon = false) {
    if (!this.rec.on || !this.rec.recorder) return;
    try {
      if (this.rec.recorder.state !== 'inactive') this.rec.recorder.requestData();
    } catch {
      /* ignore */
    }
    if (!beacon) return;
    const base = `/api/rooms/${encodeURIComponent(this.code)}/recording/${this.rec.id}`;
    while (this.rec.queue.length) {
      const item = this.rec.queue.shift();
      try {
        navigator.sendBeacon?.(`${base}/chunk?seq=${item.seq}`, item.blob);
      } catch {
        /* مش حرج: الأجزاء اللي قبل كده محفوظة */
      }
    }
    // إغلاق التسجيل: من غيره الصف بيفضل «جارٍ» لحد ما السيرفر يقفله لوحده
    try {
      navigator.sendBeacon?.(`${base}/stop`, new Blob(['{}'], { type: 'application/json' }));
    } catch {
      /* ignore */
    }
    this.diag('pagehide_stop', { sent: this.rec.sent, failed: this.rec.failed });
  }

  /** إيقاف التسجيل و حفظه. الإيقاف بيوصل السيرفر قبل أي حاجة تانية ممكن تعلّق. */
  async stopRecording(opts = {}) {
    if (!this.rec.on) return null;
    this.rec.on = false;
    clearTimeout(this.rec.watch);
    clearInterval(this.rec.beat);
    window.removeEventListener('pagehide', this.onPageHide);
    document.removeEventListener('visibilitychange', this.onPageHide);
    const id = this.rec.id;
    const code = this.code;
    try {
      if (this.rec.recorder && this.rec.recorder.state !== 'inactive') this.rec.recorder.stop();
    } catch {
      /* ignore */
    }
    await new Promise((resolve) => setTimeout(resolve, 600));
    await this.pumpRecording();
    this.rec.recorder = null;
    this.disposeGraph();

    let data = null;
    let ok = false;
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(code)}/recording/${id}/stop`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: '{}',
        keepalive: true,
      });
      ok = res.ok;
      data = await res.json().catch(() => ({}));
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        navigator.sendBeacon?.(
          `/api/rooms/${encodeURIComponent(code)}/recording/${id}/stop`,
          new Blob(['{}'], { type: 'application/json' })
        );
      } catch {
        /* ignore */
      }
    }
    this.diag('stop', {
      reason: opts.reason || 'user',
      ok,
      sent: this.rec.sent,
      failed: this.rec.failed,
      empty: !!(data && data.empty),
    });
    this.ws?.send(JSON.stringify({ t: 'recording', on: false, id }));
    this.rec.id = '';
    const recording = data?.recording || null;
    const empty = !!(data && data.empty);
    this.emit('recording', { on: false, id: '', mine: true, saved: empty ? null : recording, empty });
    if (!ok && !recording) return null;
    return recording;
  }

  // تغيّر الشبكة (واي فاي ↔ بيانات): نعيد تشغيل ICE لكل الأقران.
  restartAll() {
    if (this.intentional) return;
    if (this.ws?.readyState !== WebSocket.OPEN) {
      clearTimeout(this.reconnectTimer);
      this.reconnectAttempts = 0;
      this.teardownPeers();
      this.connect();
      return;
    }
    for (const peerId of [...this.peers.keys()]) this.tryRestart(peerId);
  }

  teardownPeers() {
    for (const peerId of [...this.peers.keys()]) this.dropPeer(peerId);
  }

  dropPeer(peerId) {
    const entry = this.peers.get(peerId);
    if (!entry) return;
    try {
      entry.pc.close();
    } catch {
      /* ignore */
    }
    entry.audio.remove();
    this.peers.delete(peerId);
  }

  /* ---------------- أوامر ---------------- */

  /* ---------------- مؤشر المتحدث ---------------- */

  /** سياق صوت للتحليل بس (مش بيطلع صوت). المتصفح بيوقفه لحد أول لمسة. */
  meterContext() {
    if (this.meterCtx) return this.meterCtx;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    try {
      this.meterCtx = new Ctx();
    } catch {
      return null;
    }
    const resume = () => {
      try {
        this.meterCtx?.resume?.().catch(() => {});
      } catch {
        /* ignore */
      }
    };
    this.meterResume = resume;
    document.addEventListener('pointerdown', resume, { passive: true });
    document.addEventListener('keydown', resume);
    resume();
    return this.meterCtx;
  }

  /** كل المسارات اللي المفروض نقيس صوتها، و صاحب كل مسار. */
  meterStreams() {
    const out = [];
    const seen = new Set();
    if (this.stream) {
      out.push({ peerId: this.self?.peerId || '', stream: this.stream });
      seen.add(this.stream.id);
    }
    // الأهم: بنقيس اللي بيتشغّل فعلاً في الصفحة، مش بس اللي في الخرايط الداخلية،
    // عشان أي مسار بعيد بيوصل الصوت لازم يبان عليه المؤشر.
    for (const audio of document.querySelectorAll('#audio-sink audio[data-peer]')) {
      const stream = audio.srcObject;
      if (!stream || seen.has(stream.id)) continue;
      seen.add(stream.id);
      out.push({ peerId: audio.dataset.peer || '', stream });
    }
    const add = (peerId, entry) => {
      const stream = entry?.audio?.srcObject;
      if (stream) {
        if (!seen.has(stream.id)) {
          seen.add(stream.id);
          out.push({ peerId, stream });
        }
        return;
      }
      // لو المتصفح ما وصّلش المسار بعنصر صوت، بناخده من مستقبلات الاتصال نفسه
      try {
        const tracks = (entry?.pc?.getReceivers?.() || []).map((r) => r.track).filter((t) => t && t.kind === 'audio');
        if (tracks.length) out.push({ peerId, stream: new MediaStream(tracks) });
        return;
      } catch {
        /* ignore */
      }
    };
    for (const [peerId, entry] of this.peers) add(peerId, entry);
    for (const [peerId, entry] of this.sfu.subs) add(peerId, entry);
    return out;
  }

  startMeters() {
    this.meterContext();
    if (this.meterTimer) return;
    this.meterTimer = setInterval(() => this.sampleLevels(), 120);
  }

  stopMeters() {
    clearInterval(this.meterTimer);
    this.meterTimer = null;
    for (const meter of this.levels.values()) {
      try {
        meter.source?.disconnect();
      } catch {
        /* ignore */
      }
    }
    this.levels.clear();
    this.speaking = {};
    document.removeEventListener('pointerdown', this.meterResume || (() => {}));
    document.removeEventListener('keydown', this.meterResume || (() => {}));
    try {
      Promise.resolve(this.meterCtx?.close()).catch(() => {});
    } catch {
      /* ignore */
    }
    this.meterCtx = null;
  }

  /**
   * مستوى الصوت لكل مسار: عتبة عالية شوية عشان الضوضاء ما تشغّلش المؤشر،
   * و المؤشر بيفضل شغال 400 مللي بعد آخر صوت عشان ما يرفرفش، و بيقفل بسرعة لما يسكت.
   */
  sampleLevels() {
    const ctx = this.meterCtx;
    if (!ctx) return;
    if (ctx.state !== 'running') {
      try {
        ctx.resume().catch(() => {});
      } catch {
        /* ignore */
      }
      return;
    }
    const now = Date.now();
    const alive = new Set();
    const speaking = {};
    for (const { peerId, stream } of this.meterStreams()) {
      // المهم: المصدر بيتعمل من الـMediaStream الأصلي نفسه. لو لفّينا المسار البعيد
      // في MediaStream جديد، كروم بيخرجه صامت، و المؤشر ما بينورش للمشاركين.
      const tracks = stream.getAudioTracks().filter((track) => track.readyState === 'live');
      if (!tracks.length) continue;
      const key = stream.id || tracks[0].id;
      alive.add(key);
      let meter = this.levels.get(key);
      if (!meter) {
        try {
          const source = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 512;
          analyser.smoothingTimeConstant = 0.4;
          source.connect(analyser);
          meter = { source, analyser, data: new Uint8Array(analyser.fftSize), lastLoud: 0, peerId };
          this.levels.set(key, meter);
        } catch {
          continue;
        }
      }
      meter.peerId = peerId;
      meter.analyser.getByteTimeDomainData(meter.data);
      let sum = 0;
      for (const value of meter.data) {
        const diff = (value - 128) / 128;
        sum += diff * diff;
      }
      const rms = Math.sqrt(sum / meter.data.length);
      const anyEnabled = tracks.some((track) => track.enabled);
      if (anyEnabled && rms > 0.02) meter.lastLoud = now;
      if (peerId && meter.lastLoud && now - meter.lastLoud < 400) speaking[peerId] = true;
    }
    for (const key of [...this.levels.keys()]) {
      if (alive.has(key)) continue;
      try {
        this.levels.get(key).source?.disconnect();
      } catch {
        /* ignore */
      }
      this.levels.delete(key);
    }
    const before = Object.keys(this.speaking).sort().join(',');
    const after = Object.keys(speaking).sort().join(',');
    this.speaking = speaking;
    if (before !== after) this.emit('levels', { speaking });
  }

  /* ---------------- كتم الجميع و طلب الميكروفون ---------------- */

  react(kind) {
    const now = Date.now();
    if (this.lastReact && now - this.lastReact < 280) return;
    this.lastReact = now;
    this.send({ t: 'reaction', kind });
  }

  muteAll() {
    this.send({ t: 'mute-all' });
  }

  requestMic() {
    if (this.micRequest) return;
    this.micRequest = true;
    this.send({ t: 'mic-request' });
    this.emit('mic-request-sent', {});
  }

  decideMic(peerId, allow) {
    this.send({ t: 'mic-decision', target: peerId, allow: !!allow });
  }

  /** silent: الكتم جاي من السيرفر، فما بنبعتش تأكيد تاني يغيّر مصدر الكتم. */
  applyMute(muted, silent = false) {
    this.muted = muted;
    if (this.stream) for (const track of this.stream.getAudioTracks()) track.enabled = !muted;
    if (!silent) this.send({ t: 'mic', muted });
    this.emit('mic', { muted });
  }

  toggleMic() {
    if (this.micDenied) {
      this.emit('server-error', { code: 'no_mic', message: 'المتصفح غير مسموح له باستخدام الميكروفون.' });
      return;
    }
    // المكتوم بواسطة المضيف ما يقدرش يفتح ميكروفونه لوحده: يطلب من المضيف
    if (this.muted && this.mutedBy === 'host') {
      this.emit('server-error', { code: 'muted_by_host', message: 'كتمك المضيف. اطلب منه فك الكتم.' });
      return;
    }
    this.applyMute(!this.muted);
  }

  unmutePeer(peerId) {
    this.send({ t: 'unmute', target: peerId });
  }

  unmuteAll() {
    this.send({ t: 'unmute-all' });
  }

  toggleHand() {
    this.hand = !this.hand;
    this.send({ t: 'hand', raised: this.hand });
    this.emit('hand', { raised: this.hand });
  }

  sendChat(text) {
    this.send({ t: 'chat', text });
  }

  sendDm(peerId, text) {
    this.send({ t: 'dm', to: peerId, text });
  }

  promote(peerId) {
    this.send({ t: 'promote', target: peerId });
  }

  demote(peerId) {
    this.send({ t: 'demote', target: peerId });
  }

  mutePeer(peerId) {
    this.send({ t: 'mute', target: peerId });
  }

  kick(peerId) {
    this.send({ t: 'kick', target: peerId });
  }

  teardown() {
    this.stopPing();
    for (const peerId of [...this.peers.keys()]) this.dropPeer(peerId);
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
  }

  leave() {
    this.stopMeters();
    this.intentional = true;
    this.closed = true;
    clearTimeout(this.reconnectTimer);
    this.stopPing();
    this.reportStats();
    for (const peerId of [...this.sfu.subs.keys()]) this.dropSub(peerId);
    try {
      this.sfu.pubPc?.close();
    } catch {
      /* ignore */
    }
    if (this.sfu.publishSession) {
      this.postJson('/api/rooms/sfu/close', { sessionId: this.sfu.publishSession, tracks: [] }).catch(() => {});
    }
    try {
      this.ws?.close(1000, 'left');
    } catch {
      /* ignore */
    }
    this.teardown();
  }
}
