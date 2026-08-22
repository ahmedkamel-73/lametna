const rooms = globalThis.__lamtna_rooms || (globalThis.__lamtna_rooms = new Map());

function getRoom(code) {
  if (!rooms.has(code)) rooms.set(code, new Set());
  return rooms.get(code);
}
function broadcast(roomCode, data, except) {
  const clients = rooms.get(roomCode);
  if (!clients) return;
  const msg = JSON.stringify(data);
  for (const ws of clients) {
    if (ws !== except) {
      try { ws.send(msg); } catch {}
    }
  }
}
export async function onRequest({ request, params }) {
  const code = (params.code || '').toUpperCase();
  if (!code) return new Response('need code', { status: 400 });
  if (request.headers.get('Upgrade') !== 'websocket') {
    return new Response('Expected websocket', { status: 426 });
  }
  const pair = new WebSocketPair();
  const [client, server] = Object.values(pair);
  server.accept();
  const room = getRoom(code);
  room.add(server);
  broadcast(code, { type: 'user-joined', count: room.size }, server);
  server.addEventListener('message', e => {
    try {
      const data = JSON.parse(e.data);
      broadcast(code, data, server);
    } catch {
      broadcast(code, { type: 'raw', data: e.data }, server);
    }
  });
  const close = () => {
    room.delete(server);
    broadcast(code, { type: 'user-left', count: room.size });
    if (room.size === 0) rooms.delete(code);
  };
  server.addEventListener('close', close);
  server.addEventListener('error', close);
  return new Response(null, { status: 101, webSocket: client });
}
