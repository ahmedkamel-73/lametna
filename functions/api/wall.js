export async function onRequest(context) {
  const db = context.env.LAMTNA_DB;
  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  };
  if (context.request.method === "OPTIONS") return new Response(null, { headers });
  if (!db) return new Response(JSON.stringify({error:"LAMTNA_DB not bound"}), {status:500, headers});
  
  if (context.request.method === "GET") {
    const { results } = await db.prepare("SELECT data FROM wall ORDER BY created_at DESC LIMIT 200").all();
    const posts = results.map(r => { try { return JSON.parse(r.data); } catch { return null; } }).filter(Boolean);
    return new Response(JSON.stringify(posts), { headers });
  }
  
  if (context.request.method === "POST") {
    try {
      const body = await context.request.json();
      if (!body.text && !body.msg && !body.emoji) return new Response(JSON.stringify({error:"empty"}), {status:400, headers});
      const id = body.id || Date.now().toString(36)+Math.random().toString(36).slice(2,6);
      await db.prepare("INSERT OR IGNORE INTO wall (id, data, created_at) VALUES (?,?,?)").bind(`global:${id}`, JSON.stringify(body), body.ts||Date.now()).run();
      return new Response(JSON.stringify({success:true}), { headers });
    } catch (e) {
      return new Response(JSON.stringify({error:e.message}), {status:500, headers});
    }
  }
  return new Response("Method not allowed", {status:405, headers});
}
