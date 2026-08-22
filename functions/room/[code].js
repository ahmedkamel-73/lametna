export async function onRequest(context) {
  const db = context.env.LAMTNA_DB;
  const code = context.params.code?.toUpperCase();
  
  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  };

  if (context.request.method === "OPTIONS") {
    return new Response(null, { headers });
  }

  if (!code) {
    return new Response(JSON.stringify({error:"no code"}), {status:400, headers});
  }

  if (!db) {
    return new Response(JSON.stringify({error:"DB not bound"}), {status:500, headers});
  }

  // GET = هات رسائل الغرفة
  if (context.request.method === "GET") {
    try {
      const { results } = await db.prepare(
        "SELECT data FROM wall WHERE id LIKE ? ORDER BY created_at DESC LIMIT 100"
      ).bind(`room:${code}:%`).all();
      
      const msgs = results.map(r => {
        try { return JSON.parse(r.data); } catch { return null; }
      }).filter(Boolean);
      
      return new Response(JSON.stringify(msgs.reverse()), { headers });
    } catch (e) {
      return new Response(JSON.stringify([]), { headers });
    }
  }

  // POST = ابعت رسالة او ريأكشن
  if (context.request.method === "POST") {
    try {
      const body = await context.request.json();
      
      // ممكن يكون {type:"msg", msg:{...}} او {type:"reaction", reaction:{...}} او msg مباشرة
      let dataToSave = body.msg || body.reaction || body;
      if (body.type) {
        dataToSave = body;
      }

      const id = dataToSave.id || `${Date.now()}:${Math.random().toString(36).slice(2,8)}`;
      const fullId = `room:${code}:${id}`;
      
      await db.prepare(
        "INSERT OR IGNORE INTO wall (id, data, created_at) VALUES (?,?,?)"
      ).bind(fullId, JSON.stringify(dataToSave), Date.now()).run();

      return new Response(JSON.stringify({success:true}), { headers });
    } catch (e) {
      return new Response(JSON.stringify({error:e.message}), {status:500, headers});
    }
  }

  return new Response("Method not allowed", {status:405, headers});
}
