let wall = globalThis.__lamtna_wall || (globalThis.__lamtna_wall = []);
export async function onRequestGet() {
  return new Response(JSON.stringify(wall.slice(-100).reverse()), {
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }
  });
}
export async function onRequestPost({ request }) {
  const body = await request.json();
  if (!body.text?.trim()) return new Response('empty', { status: 400 });
  const post = {
    id: 'w_' + Date.now(),
    fromName: (body.fromName || 'مستخدم').slice(0,30),
    text: body.text.slice(0,280),
    ts: Date.now()
  };
  wall.push(post);
  if (wall.length > 200) wall.shift();
  globalThis.__lamtna_wall = wall;
  return new Response(JSON.stringify(post), {
    headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' }
  });
}
export async function onRequestOptions() {
  return new Response(null, {
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    }
  });
}
