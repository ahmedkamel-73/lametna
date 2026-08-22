export async function onRequest(context) {
  const db = context.env.LAMTNA_DB;
  const code = context.params.code;
  
  if (!db) {
    return new Response(JSON.stringify({ error: "Database not bound" }), { status: 500 });
  }

  const url = new URL(context.request.url);

  // جلب المنشورات
  if (context.request.method === "GET") {
    try {
      const { results } = await db.prepare(
        "SELECT data FROM wall WHERE id LIKE ? ORDER BY created_at DESC"
      ).bind(`${code}:%`).all();
      
      const posts = results.map(r => {
        try { return JSON.parse(r.data); } catch { return null; }
      }).filter(Boolean);

      return new Response(JSON.stringify(posts), {
        headers: { "Content-Type": "application/json" }
      });
    } catch (e) {
      return new Response(JSON.stringify([]), {
        headers: { "Content-Type": "application/json" }
      });
    }
  }

  // نشر منشور جديد
  if (context.request.method === "POST") {
    try {
      const body = await context.request.json();
      const id = `${code}:${Date.now()}:${Math.random().toString(36).slice(2,8)}`;
      const data = JSON.stringify(body);
      
      await db.prepare(
        "INSERT INTO wall (id, data, created_at) VALUES (?, ?, ?)"
      ).bind(id, data, Date.now()).run();

      return new Response(JSON.stringify({ success: true }), {
        headers: { "Content-Type": "application/json" }
      });
    } catch (e) {
      return new Response(JSON.stringify({ error: e.message }), { status: 500 });
    }
  }

  return new Response("Method not allowed", { status: 405 });
}
