// عميل الغرفة: WebSocket للإشارات + WebRTC شبكي (كل واحد متصل بالباقي مباشرة).
// الصوت ما بيعديش على السيرفر خالص؛ السيرفر بيوصّل الإشارات والحضور والشات بس.

const ICE = {
  iceServers: [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
  ],
};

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
  }

  emit(type, detail = {}) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }

  async start() {
    await this.initMic();
    this.connect();
  }

  async initMic() {
    if (!navigator.mediaDevices?.getUserMedia) {
      this.micDenied = true;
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
      this.emit('mic-denied', { reason: error?.name || 'error' });
    }
  }

  connect() {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const url = `${scheme}://${location.host}/ws/room/${encodeURIComponent(this.code)}`;
    const ws = new WebSocket(url);
    this.ws = ws;

    ws.addEventListener('open', () => this.emit('status', { state: 'open' }));
    ws.addEventListener('close', (event) => {
      this.closed = true;
      this.teardown();
      this.emit('closed', { code: event.code, reason: event.reason });
    });
    ws.addEventListener('error', () => this.emit('status', { state: 'error' }));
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

  send(payload) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(payload));
  }

  async handle(msg) {
    switch (msg.t) {
      case 'welcome': {
        this.self = msg.self;
        this.members = msg.members || [];
        this.room = msg.room || null;
        this.emit('welcome', { self: this.self, members: this.members, room: this.room, messages: msg.messages || [] });
        // الوافد الجديد هو اللي بيبدأ العرض لكل الموجودون
        for (const member of this.members) {
          if (member.peerId === this.self.peerId) continue;
          this.createOffer(member.peerId);
        }
        this.send({ t: 'mic', muted: this.muted });
        break;
      }
      case 'peer-join':
        this.emit('peer-join', { member: msg.member });
        break;
      case 'peer-leave':
        this.dropPeer(msg.peerId);
        break;
      case 'presence':
        this.members = msg.members || [];
        this.emit('presence', { members: this.members });
        break;
      case 'signal':
        await this.onSignal(msg.from, msg.data);
        break;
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
        this.applyMute(true);
        this.emit('force-mute', { by: msg.by });
        break;
      case 'notice':
        this.emit('notice', { text: msg.text });
        break;
      case 'kicked':
        this.emit('kicked', { reason: msg.reason });
        break;
      case 'error':
        this.emit('server-error', { code: msg.code, message: msg.message });
        break;
      default:
        break;
    }
  }

  /* ---------------- WebRTC ---------------- */

  peerFor(peerId) {
    let entry = this.peers.get(peerId);
    if (entry) return entry;

    const pc = new RTCPeerConnection(ICE);
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.playsInline = true;
    document.getElementById('audio-sink')?.append(audio);

    entry = { pc, audio, pending: [] };
    this.peers.set(peerId, entry);

    if (this.stream) {
      for (const track of this.stream.getTracks()) pc.addTrack(track, this.stream);
    }

    pc.addEventListener('icecandidate', (event) => {
      if (event.candidate) this.send({ t: 'signal', to: peerId, data: { candidate: event.candidate } });
    });
    pc.addEventListener('track', (event) => {
      audio.srcObject = event.streams[0];
      audio.play().catch(() => {});
    });
    pc.addEventListener('connectionstatechange', () => {
      this.emit('peer-state', { peerId, state: pc.connectionState });
    });

    return entry;
  }

  async createOffer(peerId) {
    const { pc } = this.peerFor(peerId);
    try {
      const offer = await pc.createOffer({ offerToReceiveAudio: true });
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

  applyMute(muted) {
    this.muted = muted;
    if (this.stream) for (const track of this.stream.getAudioTracks()) track.enabled = !muted;
    this.send({ t: 'mic', muted });
    this.emit('mic', { muted });
  }

  toggleMic() {
    if (this.micDenied) {
      this.emit('server-error', { code: 'no_mic', message: 'المتصفح غير مسموح له باستخدام الميكروفون.' });
      return;
    }
    this.applyMute(!this.muted);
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
    for (const peerId of [...this.peers.keys()]) this.dropPeer(peerId);
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
  }

  leave() {
    this.closed = true;
    try {
      this.ws?.close(1000, 'left');
    } catch {
      /* ignore */
    }
    this.teardown();
  }
}
