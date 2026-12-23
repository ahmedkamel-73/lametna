// غرفة صوت واحدة = Durable Object واحد.
// بيدير: الحضور، الأدوار (مضيف/مساعد/مستمع)، إشارات WebRTC، الشات العام والخاص، وكتم/طرد.
// بيستخدم WebSocket Hibernation API فالتكلفة بتقف لما الغرفة تهدى.

const MAX_TEXT = 800;
// سقف الغرفة: 6 أشخاص، منهم 4 متحدثين بحد أقصى. مفروض هنا على السيرفر، لا في الواجهة.
const MAX_MEMBERS = 10;
const MAX_SPEAKERS = 6;
const MAX_SPEAKERS_CEILING = 10;
const HISTORY = 100;
const EMPTY_ROOM_TTL_MS = 12 * 60 * 1000;
// الجلسة = التاب/الجهاز، مش الاسم: نفس الجلسة ما تظهرش مرتين لو أعادت الاتصال.
// و اللي يسكت أكتر من 90 ثانية (العميل بيبعت نبضة كل 25 ثانية) بيتشال تلقائيًا.
const STALE_PEER_MS = 90 * 1000;
const SWEEP_INTERVAL_MS = 30 * 1000; // 12 دقيقة: مهلة كافية لانقطاع شبكة قصير، و قصيرة عشان الغرف الميتة ما تتراكمش
const ROLE_HOST = 'host';
const ROLE_COHOST = 'cohost';
const ROLE_LISTENER = 'listener';
// الرأيكشنات: أنواع محددة، و سقف 3 في الثانية لكل مشارك عشان ما تبقاش زحمة.
const REACTION_KINDS = ['heart', 'clap', 'laugh', 'like', 'thanks'];
const REACTION_PER_SECOND = 3;

const encoder = new TextEncoder();

function safeSend(ws, payload) {
  try {
    ws.send(JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

function decodeHeader(value) {
  if (!value) return '';
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function cleanMessage(value) {
  const text = String(value ?? '')
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  return text.slice(0, MAX_TEXT);
}

export class RoomDO {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS messages (
      id          TEXT PRIMARY KEY,
      kind        TEXT NOT NULL,
      from_id     TEXT NOT NULL,
      from_name   TEXT NOT NULL,
      to_id       TEXT,
      text        TEXT NOT NULL,
      created_at  INTEGER NOT NULL
    )`);
    // ترحيل آمن: صورة المرسل مع الرسالة، عشان الرسايل القديمة تطلع بصورها زي الجديدة
    try {
      this.sql.exec(`ALTER TABLE messages ADD COLUMN from_avatar TEXT NOT NULL DEFAULT ''`);
    } catch {
      /* العمود موجود */
    }
    this.sql.exec(`CREATE INDEX IF NOT EXISTS idx_messages_time ON messages(created_at DESC)`);
    this.sql.exec(`CREATE TABLE IF NOT EXISTS room_meta (key TEXT PRIMARY KEY, value TEXT)`);
  }

  /* ---------------- اتصال ---------------- */

  async fetch(request) {
    const path = new URL(request.url).pathname;
    // إنهاء الغرفة: المضيف قرر يقفلها، أو انتهت مهلتها
    if (path === '/end') {
      await this.endRoom('المضيف أنهى الغرفة');
      return new Response(JSON.stringify({ ok: true }), { headers: { 'content-type': 'application/json' } });
    }
    // إحصائية الحضور للإدارة (مش WebSocket)
    if (path === '/stats') {
      const members = this.members();
      return new Response(
        JSON.stringify({
          members: members.length,
          roles: members.reduce((acc, m) => {
            acc[m.role] = (acc[m.role] || 0) + 1;
            return acc;
          }, {}),
          names: members.slice(0, 12).map((m) => m.name),
        }),
        { headers: { 'content-type': 'application/json' } }
      );
    }
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('expected websocket', { status: 426 });
    }
    const userId = request.headers.get('x-user-id');
    const userName = decodeHeader(request.headers.get('x-user-name')) || 'ضيف';
    const code = request.headers.get('x-room-code') || '';
    const roomHostId = request.headers.get('x-room-host') || '';
    const title = decodeHeader(request.headers.get('x-room-title')) || '';
    const avatar = request.headers.get('x-user-avatar') || '';
    const sessionId = (request.headers.get('x-session-id') || '').slice(0, 64);

    if (!userId) return new Response('unauthorized', { status: 401 });

    if (title) {
      this.sql.exec('INSERT OR IGNORE INTO room_meta (key, value) VALUES (?, ?)', 'title', title);
    }
    if (code) {
      this.sql.exec(
        "INSERT INTO room_meta (key, value) VALUES ('code', ?) ON CONFLICT(key) DO UPDATE SET value = ?",
        code,
        code
      );
    }
    // فيه حد دخل: نلغي مهلة الإنهاء
    try {
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.delete('empty_since');
    } catch {
      /* ignore */
    }

    // نفس الجلسة (نفس التاب/الجهاز) بتدخل تاني: نقفل السوكيت القديم قبل ما نضيف الجديد،
    // عشان ما يبقاش فيه قيدين لنفس الشخص في الموجودين و الدور ما يتلخبطش.
    if (sessionId) {
      for (const oldWs of this.ctx.getWebSockets()) {
        let oldPeer = null;
        try {
          oldPeer = oldWs.deserializeAttachment();
        } catch {
          oldPeer = null;
        }
        if (!oldPeer || oldPeer.sessionId !== sessionId) continue;
        oldPeer.replaced = true;
        try {
          oldWs.serializeAttachment(oldPeer);
        } catch {
          /* ignore */
        }
        safeSend(oldWs, { t: 'error', code: 'replaced', message: 'فتحت جلسة جديدة من نفس الجهاز.' });
        try {
          oldWs.close(4002, 'replaced');
        } catch {
          /* ignore */
        }
      }
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);

    const existing = this.members().filter((m) => !sessionId || m.sessionId !== sessionId);
    if (existing.length >= MAX_MEMBERS) {
      // الغرفة ممتلئة: نقبل الاتصال لحظة واحدة عشان نبلّغ السبب، و بعدها نقفله برمز 4003.
      safeSend(server, { t: 'error', code: 'room_full', message: 'الغرفة ممتلئة. الحد 6 أشخاص.' });
      try {
        server.close(4003, 'room_full');
      } catch {
        /* ignore */
      }
      return new Response(null, { status: 101, webSocket: client });
    }
    // المضيف هو صاحب الغرفة لو موجود؛ لو مش موجود، أول واحد يدخل يبقى مضيف مؤقتًا.
    const hostPresent = existing.some((m) => m.role === ROLE_HOST);
    const role = roomHostId && userId === roomHostId && !hostPresent ? ROLE_HOST : hostPresent ? ROLE_LISTENER : ROLE_HOST;
    const peer = {
      peerId: crypto.randomUUID().slice(0, 8),
      sessionId,
      lastSeen: Date.now(),
      replaced: false,
      userId,
      name: userName.slice(0, 40),
      avatar: avatar.slice(0, 200),
      role,
      // الجميع يدخل صامتًا، و الميكروفون يُفتح بطلب صريح من صاحبه (و هنا يُفرض سقف المتحدثين).
      muted: true,
      hand: false,
      micRequest: false,
      // '' مفتوح، 'self' كتم نفسه، 'host' كتمه المضيف أو المضيف الشريك
      mutedBy: '',
      sfuSession: '',
      sfuTrackName: '',
      joinedAt: Date.now(),
    };
    server.serializeAttachment(peer);

    safeSend(server, {
      t: 'welcome',
      peerId: peer.peerId,
      self: peer,
      room: { code, title: this.roomTitle(), hostId: roomHostId },
      members: [...existing, peer],
      messages: this.history(),
      speakerCap: this.speakerCap(),
      quality: this.quality || 'voice',
      maxMembers: MAX_MEMBERS,
      recording: this.recordingState(),
    });

    this.broadcast({ t: 'peer-join', member: peer }, peer.peerId);
    this.broadcastPresence();
    // مسح دوري للأشباح ما دام فيه حد في الغرفة.
    try {
      await this.ctx.storage.setAlarm(Date.now() + SWEEP_INTERVAL_MS);
    } catch {
      /* ignore */
    }

    return new Response(null, { status: 101, webSocket: client });
  }

  /* ---------------- رسائل ---------------- */

  async webSocketMessage(ws, raw) {
    let peer = ws.deserializeAttachment();
    if (!peer) return;
    peer = this.touch(ws, peer);
    let msg;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      return safeSend(ws, { t: 'error', code: 'bad_json', message: 'رسالة غير مفهومة.' });
    }
    if (!msg || typeof msg !== 'object') return;

    switch (msg.t) {
      case 'ping':
        return safeSend(ws, { t: 'pong' });

      case 'signal': {
        const target = this.findSocket(msg.to);
        if (target) safeSend(target, { t: 'signal', from: peer.peerId, data: msg.data });
        return;
      }

      case 'mic': {
        const wantsUnmuted = !msg.muted;
        if (wantsUnmuted && peer.mutedBy === 'host') {
          return safeSend(ws, {
            t: 'error',
            code: 'muted_by_host',
            message: 'كتمك المضيف. اطلب منه فك الكتم.',
          });
        }
        if (wantsUnmuted && peer.muted) {
          const speakers = this.members().filter((m) => m.peerId !== peer.peerId && !m.muted).length;
          if (speakers >= this.speakerCap()) {
            safeSend(ws, {
              t: 'error',
              code: 'mic_limit',
              message: 'الحد 4 متحدثين في الغرفة. يمكنك الاستماع والكتابة.',
            });
            return;
          }
        }
        peer.muted = !!msg.muted;
        peer.mutedBy = peer.muted ? 'self' : '';
        if (!peer.muted) peer.micRequest = false;
        ws.serializeAttachment(peer);
        return this.broadcastPresence();
      }

      case 'hand': {
        peer.hand = !!msg.raised;
        ws.serializeAttachment(peer);
        return this.broadcastPresence();
      }

      case 'sfu': {
        peer.sfuSession = String(msg.sessionId || '').slice(0, 64);
        peer.sfuTrackName = String(msg.trackName || 'mic').slice(0, 64);
        ws.serializeAttachment(peer);
        this.broadcast(
          { t: 'sfu', from: peer.peerId, sessionId: peer.sfuSession, trackName: peer.sfuTrackName },
          peer.peerId
        );
        return;
      }

      case 'quality': {
        // وضع الجودة العالية (عزف/غناء): للمنظّم فقط، و بيقفل باقي المايكات
        if (peer.role !== ROLE_HOST && peer.role !== ROLE_COHOST) {
          return safeSend(ws, { t: 'error', code: 'forbidden', message: 'وضع الجودة العالية للمنظّم فقط.' });
        }
        const on = !!msg.on;
        this.quality = on ? 'performance' : 'voice';
        if (on) {
          for (const target of this.ctx.getWebSockets()) {
            const targetPeer = target.deserializeAttachment();
            if (!targetPeer || targetPeer.peerId === peer.peerId) continue;
            if (targetPeer.muted) continue;
            targetPeer.muted = true;
            targetPeer.mutedBy = 'quality';
            targetPeer.micRequest = false;
            target.serializeAttachment(targetPeer);
            safeSend(target, { t: 'force-mute', muted: true, by: peer.name });
          }
        }
        this.broadcast({ t: 'quality', mode: this.quality, by: peer.name });
        return this.broadcastPresence();
      }

      case 'speaker-cap': {
        if (peer.role !== ROLE_HOST) {
          return safeSend(ws, { t: 'error', code: 'host_only', message: 'المضيف وحده يحدد عدد المتحدثين.' });
        }
        const value = Math.max(1, Math.min(MAX_SPEAKERS_CEILING, Number(msg.value) || MAX_SPEAKERS));
        this.sql.exec(
          "INSERT INTO room_meta (key, value) VALUES ('speaker_cap', ?) ON CONFLICT(key) DO UPDATE SET value = ?",
          String(value),
          String(value)
        );
        return this.broadcast({ t: 'speaker-cap', value });
      }

      case 'recording': {
        // التسجيل للمضيف وحده، و الكل لازم يعرف إنه شغال
        if (peer.role !== ROLE_HOST) {
          return safeSend(ws, { t: 'error', code: 'host_only', message: 'التسجيل للمضيف وحده.' });
        }
        const on = !!msg.on;
        const state = { on, id: on ? String(msg.id || '').slice(0, 64) : '', startedAt: on ? Date.now() : 0, by: peer.name };
        this.sql.exec(
          "INSERT INTO room_meta (key, value) VALUES ('recording', ?) ON CONFLICT(key) DO UPDATE SET value = ?",
          JSON.stringify(state),
          JSON.stringify(state)
        );
        return this.broadcast({ t: 'recording', ...state });
      }

      case 'mute-all': {
        if (peer.role !== ROLE_HOST && peer.role !== ROLE_COHOST) {
          return safeSend(ws, { t: 'error', code: 'forbidden', message: 'كتم الجميع للمضيف والمضيف الشريك فقط.' });
        }
        let count = 0;
        for (const target of this.ctx.getWebSockets()) {
          const targetPeer = target.deserializeAttachment();
          if (!targetPeer || targetPeer.peerId === peer.peerId) continue;
          if (targetPeer.role === ROLE_HOST) continue;
          if (targetPeer.role === ROLE_COHOST && peer.role !== ROLE_HOST) continue;
          if (targetPeer.muted) continue;
          targetPeer.muted = true;
          targetPeer.mutedBy = 'host';
          targetPeer.micRequest = false;
          target.serializeAttachment(targetPeer);
          safeSend(target, { t: 'force-mute', muted: true, by: peer.name });
          count += 1;
        }
        safeSend(ws, {
          t: 'notice',
          text: count ? 'تم كتم جميع المتحدثين.' : 'لا يوجد متحدثون مفتوحون الآن.',
        });
        return this.broadcastPresence();
      }

      case 'mic-request': {
        if (peer.role === ROLE_HOST) return;
        if (!peer.muted || peer.micRequest) return;
        peer.micRequest = true;
        ws.serializeAttachment(peer);
        for (const target of this.ctx.getWebSockets()) {
          const targetPeer = target.deserializeAttachment();
          if (!targetPeer) continue;
          if (targetPeer.role !== ROLE_HOST && targetPeer.role !== ROLE_COHOST) continue;
          safeSend(target, { t: 'mic-request', peerId: peer.peerId, name: peer.name });
        }
        return this.broadcastPresence();
      }

      case 'mic-decision': {
        if (peer.role !== ROLE_HOST && peer.role !== ROLE_COHOST) {
          return safeSend(ws, { t: 'error', code: 'forbidden', message: 'الموافقة على الميكروفون للمضيف والمضيف الشريك فقط.' });
        }
        const target = this.findSocket(msg.target);
        if (!target) return;
        const targetPeer = target.deserializeAttachment();
        if (!targetPeer || targetPeer.role === ROLE_HOST) return;
        targetPeer.micRequest = false;
        if (msg.allow) {
          const speakers = this.members().filter((m) => m.peerId !== targetPeer.peerId && !m.muted).length;
          if (speakers >= this.speakerCap()) {
            return safeSend(ws, {
              t: 'error',
              code: 'mic_limit',
              message: 'الحد الأقصى للمتحدثين مكتمل. اكتم أحد المتحدثين أولًا.',
            });
          }
          targetPeer.muted = false;
          targetPeer.mutedBy = '';
          target.serializeAttachment(targetPeer);
          safeSend(target, { t: 'force-unmute', by: peer.name });
        } else {
          target.serializeAttachment(targetPeer);
          safeSend(target, { t: 'mic-denied', by: peer.name });
        }
        return this.broadcastPresence();
      }

      case 'reaction': {
        const kind = REACTION_KINDS.includes(msg.kind) ? msg.kind : '';
        if (!kind) return;
        const nowMs = Date.now();
        const recent = (peer.reactions || []).filter((t) => nowMs - t < 1000);
        if (recent.length >= REACTION_PER_SECOND) return;
        recent.push(nowMs);
        peer.reactions = recent;
        ws.serializeAttachment(peer);
        // ما بنخزنهاش: رأيكشن لحظي للكل، و بيختفي لوحده في الواجهة
        return this.broadcast({ t: 'reaction', peerId: peer.peerId, name: peer.name, kind, at: nowMs });
      }

      case 'chat': {
        const text = cleanMessage(msg.text);
        if (!text) return;
        const record = this.save({ kind: 'public', from: peer, toId: null, text });
        return this.broadcast({ t: 'chat', message: record });
      }

      case 'dm': {
        const text = cleanMessage(msg.text);
        const target = this.findSocket(msg.to);
        if (!text || !target) {
          return safeSend(ws, { t: 'error', code: 'no_target', message: 'هذا الشخص ليس في الغرفة.' });
        }
        const targetPeer = target.deserializeAttachment();
        const record = this.save({ kind: 'private', from: peer, toId: targetPeer.peerId, text });
        safeSend(target, { t: 'dm', message: record });
        return safeSend(ws, { t: 'dm', message: record });
      }

      case 'promote':
        return this.changeRole(ws, peer, msg.target, ROLE_COHOST);

      case 'demote':
        return this.changeRole(ws, peer, msg.target, ROLE_LISTENER);

      case 'mute': {
        if (peer.role !== ROLE_HOST && peer.role !== ROLE_COHOST) {
          return safeSend(ws, { t: 'error', code: 'forbidden', message: 'الكتم للمضيف والمضيف الشريك فقط.' });
        }
        const target = this.findSocket(msg.target);
        if (!target) return;
        const targetPeer = target.deserializeAttachment();
        if (targetPeer.role === ROLE_HOST) {
          return safeSend(ws, { t: 'error', code: 'forbidden', message: 'لا يمكنك كتم المضيف.' });
        }
        if (targetPeer.role === ROLE_COHOST && peer.role !== ROLE_HOST) {
          return safeSend(ws, { t: 'error', code: 'forbidden', message: 'المضيف وحده يكتم المضيف الشريك.' });
        }
        targetPeer.muted = true;
        targetPeer.mutedBy = 'host';
        targetPeer.micRequest = false;
        target.serializeAttachment(targetPeer);
        safeSend(target, { t: 'force-mute', muted: true, by: peer.name });
        return this.broadcastPresence();
      }

      case 'unmute': {
        if (peer.role !== ROLE_HOST && peer.role !== ROLE_COHOST) {
          return safeSend(ws, { t: 'error', code: 'forbidden', message: 'فك الكتم للمضيف والمضيف الشريك فقط.' });
        }
        const target = this.findSocket(msg.target);
        if (!target) return;
        const targetPeer = target.deserializeAttachment();
        if (!targetPeer || targetPeer.role === ROLE_HOST) return;
        if (targetPeer.role === ROLE_COHOST && peer.role !== ROLE_HOST) {
          return safeSend(ws, { t: 'error', code: 'forbidden', message: 'المضيف وحده يفك كتم المضيف الشريك.' });
        }
        if (!targetPeer.muted) {
          return safeSend(ws, { t: 'notice', text: 'ميكروفون هذا العضو مفتوح بالفعل.' });
        }
        const speakers = this.members().filter((m) => m.peerId !== targetPeer.peerId && !m.muted).length;
        if (speakers >= this.speakerCap()) {
          return safeSend(ws, {
            t: 'error',
            code: 'mic_limit',
            message: 'الحد الأقصى للمتحدثين مكتمل. اكتم أحد المتحدثين أولًا.',
          });
        }
        targetPeer.muted = false;
        targetPeer.mutedBy = '';
        targetPeer.micRequest = false;
        target.serializeAttachment(targetPeer);
        safeSend(target, { t: 'force-unmute', by: peer.name });
        return this.broadcastPresence();
      }

      case 'unmute-all': {
        if (peer.role !== ROLE_HOST && peer.role !== ROLE_COHOST) {
          return safeSend(ws, { t: 'error', code: 'forbidden', message: 'فك الكتم للمضيف والمضيف الشريك فقط.' });
        }
        let opened = 0;
        let skipped = 0;
        for (const target of this.ctx.getWebSockets()) {
          const targetPeer = target.deserializeAttachment();
          if (!targetPeer || targetPeer.peerId === peer.peerId) continue;
          if (targetPeer.role === ROLE_HOST) continue;
          if (targetPeer.role === ROLE_COHOST && peer.role !== ROLE_HOST) continue;
          if (!targetPeer.muted) continue;
          const speakers = this.members().filter((m) => m.peerId !== targetPeer.peerId && !m.muted).length;
          if (speakers >= this.speakerCap()) {
            skipped += 1;
            continue;
          }
          targetPeer.muted = false;
          targetPeer.mutedBy = '';
          targetPeer.micRequest = false;
          target.serializeAttachment(targetPeer);
          safeSend(target, { t: 'force-unmute', by: peer.name });
          opened += 1;
        }
        let text = 'لا يوجد مكتومون الآن.';
        if (opened) text = `تم فك الكتم عن ${opened} ${opened === 1 ? 'عضو' : 'أعضاء'}.`;
        if (skipped) text += ` و ${skipped} ما زالوا مكتومين لأن الحد الأقصى للمتحدثين مكتمل.`;
        safeSend(ws, { t: 'notice', text });
        return this.broadcastPresence();
      }

      case 'kick': {
        if (peer.role !== ROLE_HOST && peer.role !== ROLE_COHOST) {
          return safeSend(ws, { t: 'error', code: 'forbidden', message: 'الطرد للمضيف والمضيف الشريك فقط.' });
        }
        const target = this.findSocket(msg.target);
        if (!target) return;
        const targetPeer = target.deserializeAttachment();
        if (targetPeer.role === ROLE_HOST) {
          return safeSend(ws, { t: 'error', code: 'forbidden', message: 'لا يمكنك طرد المضيف.' });
        }
        if (targetPeer.role === ROLE_COHOST && peer.role !== ROLE_HOST) {
          return safeSend(ws, { t: 'error', code: 'forbidden', message: 'المضيف وحده يستطيع طرد المضيف الشريك.' });
        }
        safeSend(target, { t: 'kicked', reason: `تم طردك بواسطة ${peer.name}`, by: peer.name });
        try {
          target.close(4001, 'kicked');
        } catch {
          /* ignore */
        }
        return this.broadcastPresence();
      }

      default:
        return safeSend(ws, { t: 'error', code: 'unknown_type', message: 'نوع الرسالة غير معروف.' });
    }
  }

  /** إنهاء الغرفة: نبلّغ الكل، نقفل الاتصالات، و نسجّل الإغلاق في قاعدة البيانات. */
  async endRoom(reason = 'انتهت هذه الغرفة') {
    const code = this.roomCode();
    this.broadcast({ t: 'room-ended', reason });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(4004, 'room_ended');
      } catch {
        /* ignore */
      }
    }
    if (code && this.env?.DB) {
      await this.env.DB.prepare('UPDATE rooms SET closed_at = COALESCE(closed_at, ?) WHERE code = ?')
        .bind(Date.now(), code)
        .run()
        .catch(() => {});
    }
    try {
      await this.ctx.storage.deleteAll();
    } catch {
      /* ignore */
    }
  }

  roomCode() {
    const rows = this.sql.exec("SELECT value FROM room_meta WHERE key = 'code'").toArray();
    return rows.length ? String(rows[0].value) : '';
  }

  /** غرفة فاضية: لو ما رجعش حد خلال المهلة، تنتهي. */
  async scheduleEmptyTimeout() {
    if (this.members().length > 0) {
      try {
        await this.ctx.storage.setAlarm(Date.now() + SWEEP_INTERVAL_MS);
      } catch {
        /* ignore */
      }
      return;
    }
    try {
      await this.ctx.storage.put('empty_since', Date.now());
      await this.ctx.storage.setAlarm(Date.now() + EMPTY_ROOM_TTL_MS);
    } catch {
      /* ignore */
    }
  }

  async alarm() {
    // 1) نشيل الأشباح (سوكيت مفتوح من غير نبضة).
    await this.sweepStale();
    if (this.members().length > 0) {
      // لسه فيه ناس: نكمل مسح دوري.
      try {
        await this.ctx.storage.delete('empty_since');
        await this.ctx.storage.setAlarm(Date.now() + SWEEP_INTERVAL_MS);
      } catch {
        /* ignore */
      }
      return;
    }
    // 2) الغرفة فاضية: مهلة الإنهاء.
    let since = 0;
    try {
      since = Number(await this.ctx.storage.get('empty_since')) || 0;
    } catch {
      since = 0;
    }
    if (!since) {
      try {
        await this.ctx.storage.put('empty_since', Date.now());
        await this.ctx.storage.setAlarm(Date.now() + EMPTY_ROOM_TTL_MS);
      } catch {
        /* ignore */
      }
      return;
    }
    if (Date.now() - since < EMPTY_ROOM_TTL_MS) {
      try {
        await this.ctx.storage.setAlarm(since + EMPTY_ROOM_TTL_MS);
      } catch {
        /* ignore */
      }
      return;
    }
    await this.endRoom('انتهت الغرفة لعدم وجود أحد فيها');
  }

  async webSocketClose(ws) {
    const peer = ws.deserializeAttachment();
    if (!peer) return;
    this.broadcast({ t: 'peer-leave', peerId: peer.peerId }, peer.peerId);
    this.broadcast({ t: 'sfu-leave', peerId: peer.peerId }, peer.peerId);
    // جلسة اتبدلت بجلسة أحدث (نفس التاب/الجهاز) أو اتعملها مسح: مش خروج حقيقي،
    // فمش بنسلّم المضيف و لا بنوقف التسجيل.
    if (!peer.replaced && peer.role === ROLE_HOST) {
      const rec = this.recordingState();
      if (rec.on) {
        const off = { on: false, id: rec.id, startedAt: 0, by: rec.by, endedByLeave: true };
        this.sql.exec(
          "INSERT INTO room_meta (key, value) VALUES ('recording', ?) ON CONFLICT(key) DO UPDATE SET value = ?",
          JSON.stringify(off),
          JSON.stringify(off)
        );
        this.broadcast({ t: 'recording', ...off });
      }
      this.transferHost(peer.peerId);
    }
    this.broadcastPresence();
    // مفيش حد جوه؟ تبدأ مهلة الإنهاء
    this.scheduleEmptyTimeout();
  }

  async webSocketError(ws) {
    return this.webSocketClose(ws);
  }

  speakerCap() {
    const rows = this.sql.exec("SELECT value FROM room_meta WHERE key = 'speaker_cap'").toArray();
    const value = rows.length ? Number(rows[0].value) : MAX_SPEAKERS;
    if (!Number.isFinite(value)) return MAX_SPEAKERS;
    return Math.max(1, Math.min(MAX_SPEAKERS_CEILING, value));
  }

  /* ---------------- مساعدات ---------------- */

  members() {
    const open = this.ctx
      .getWebSockets()
      .filter((ws) => {
        try {
          return ws.readyState === 1;
        } catch {
          return true;
        }
      })
      .map((ws) => {
        try {
          return ws.deserializeAttachment();
        } catch {
          return null;
        }
      })
      .filter((peer) => peer && !peer.replaced)
      .sort((a, b) => a.joinedAt - b.joinedAt);
    // قيد واحد لكل جلسة: لو اتسجلت جلسة مرتين، نمسك الأحدث.
    const seen = new Map();
    for (const peer of open) {
      const key = peer.sessionId || peer.peerId;
      const prev = seen.get(key);
      if (!prev || peer.joinedAt >= prev.joinedAt) seen.set(key, peer);
    }
    return [...seen.values()].sort((a, b) => a.joinedAt - b.joinedAt);
  }

  /** نبضة الحياة: أي رسالة من العضو بترفّع وقت آخر ظهور. */
  touch(ws, peer) {
    peer.lastSeen = Date.now();
    try {
      ws.serializeAttachment(peer);
    } catch {
      /* ignore */
    }
    return peer;
  }

  /** الأعضاء اللي سكتوا أكتر من المهلة: نقفلهم و نشيلهم. */
  async sweepStale() {
    const now = Date.now();
    let dropped = false;
    for (const ws of this.ctx.getWebSockets()) {
      let peer = null;
      try {
        peer = ws.deserializeAttachment();
      } catch {
        peer = null;
      }
      if (!peer) continue;
      const last = peer.lastSeen || peer.joinedAt || 0;
      if (now - last < STALE_PEER_MS) continue;
      peer.replaced = true;
      try {
        ws.serializeAttachment(peer);
      } catch {
        /* ignore */
      }
      safeSend(ws, { t: 'error', code: 'stale', message: 'انقطع الاتصال. أعد الدخول للغرفة.' });
      try {
        ws.close(4005, 'stale');
      } catch {
        /* ignore */
      }
      dropped = true;
    }
    if (dropped) this.broadcastPresence();
    return dropped;
  }

  findSocket(peerId) {
    if (!peerId) return null;
    for (const ws of this.ctx.getWebSockets()) {
      const peer = ws.deserializeAttachment();
      if (peer?.peerId === peerId) return ws;
    }
    return null;
  }

  recordingState() {
    try {
      const row = this.sql.exec("SELECT value FROM room_meta WHERE key = 'recording'").toArray()[0];
      if (!row) return { on: false };
      const state = JSON.parse(row.value);
      return { on: !!state.on, id: state.id || '', startedAt: state.startedAt || 0, by: state.by || '' };
    } catch {
      return { on: false };
    }
  }

  roomTitle() {
    try {
      return this.sql.exec('SELECT value FROM room_meta WHERE key = ?', 'title').toArray()[0]?.value || '';
    } catch {
      return '';
    }
  }

  broadcast(payload, exceptPeerId = null) {
    for (const ws of this.ctx.getWebSockets()) {
      const peer = ws.deserializeAttachment();
      if (!peer || peer.peerId === exceptPeerId) continue;
      safeSend(ws, payload);
    }
  }

  broadcastPresence() {
    const members = this.members();
    this.broadcast({ t: 'presence', members });
  }

  changeRole(ws, peer, targetPeerId, role) {
    if (peer.role !== ROLE_HOST) {
      return safeSend(ws, { t: 'error', code: 'forbidden', message: 'المضيف وحده يغيّر الأدوار.' });
    }
    const target = this.findSocket(targetPeerId);
    if (!target) return;
    const targetPeer = target.deserializeAttachment();
    if (targetPeer.role === ROLE_HOST) {
      return safeSend(ws, { t: 'error', code: 'forbidden', message: 'لا يمكنك تغيير دور المضيف.' });
    }
    targetPeer.role = role;
    target.serializeAttachment(targetPeer);
    safeSend(target, { t: 'role', role });
    return this.broadcastPresence();
  }

  transferHost(leavingPeerId) {
    const members = this.members().filter((m) => m.peerId !== leavingPeerId);
    if (!members.length) return;
    const next = members.find((m) => m.role === ROLE_COHOST) || members[0];
    const socket = this.findSocket(next.peerId);
    if (!socket) return;
    const peer = socket.deserializeAttachment();
    peer.role = ROLE_HOST;
    socket.serializeAttachment(peer);
    safeSend(socket, { t: 'role', role: ROLE_HOST, reason: 'host_left' });
    this.broadcast({ t: 'notice', text: `${peer.name} أصبح مضيف الغرفة.` });
  }

  save({ kind, from, toId, text }) {
    const record = {
      id: crypto.randomUUID(),
      kind,
      from: { peerId: from.peerId, id: from.userId, name: from.name, avatar: from.avatar || '' },
      to: toId,
      text,
      created_at: Date.now(),
    };
    this.sql.exec(
      'INSERT INTO messages (id, kind, from_id, from_name, from_avatar, to_id, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      record.id,
      kind,
      from.userId,
      from.name,
      from.avatar || '',
      toId,
      text,
      record.created_at
    );
    return record;
  }

  history() {
    try {
      return this.sql
        .exec(
          `SELECT id, kind, from_id, from_name, from_avatar, to_id, text, created_at
           FROM messages WHERE kind = 'public' ORDER BY created_at DESC LIMIT ?`,
          HISTORY
        )
        .toArray()
        .reverse()
        .map((row) => ({
          id: row.id,
          kind: row.kind,
          from: { id: row.from_id, name: row.from_name, avatar: row.from_avatar || '' },
          to: row.to_id,
          text: row.text,
          created_at: row.created_at,
        }));
    } catch {
      return [];
    }
  }
}
