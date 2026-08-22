export async function onRequest(context) {
  const db = context.env.LAMTNA_DB;
  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  };

  if (context.request.method === "OPTIONS") {
    return new Response(null, { headers });
  }

  if (!db) {
    return new Response(JSON.stringify({error: "LAMTNA_DB not bound"}), {status:500, headers});
  }

  if (context.request.method === "GET") {
    try {
      const { results } = await db.prepare(
        "SELECT data FROM wall ORDER BY created_at DESC LIMIT 200"
      ).all();
      const posts = results.map(r => {
        try { return JSON.parse(r.data); } catch { return null; }
      }).filter(Boolean);
      return new Response(JSON.stringify(posts), { headers });
    } catch (e) {
      return new Response(JSON.stringify([]), { headers });
    }
  }

  if (context.request.method === "POST") {
    try {
      const body = await context.request.json();
      if (!body.text || !body.text.trim()) {
        return new Response(JSON.stringify({error:"empty"}), {status:400, headers});
      }
      // الموقع بيبعت id و name و avatar و text
      const post = {
        id: body.id || Date.now().toString(36)+Math.random().toString(36).slice(2,6),
        name: body.name || body.fromName || "مستخدم",
        username: body.username || "user",
        avatar: body.avatar || "😎",
        text: body.text.slice(0,280),
        ts: body.ts || Date.now(),
        likes: body.likes || 0,
        likedBy: body.likedBy || [],
        replies: body.replies || [],
        retweets: 0,
        views: 1
      };
      const fullId = `global:${post.id}`;
      await db.prepare(
        "INSERT OR IGNORE INTO wall (id, data, created_at) VALUES (?,?,?)"
      ).bind(fullId, JSON.stringify(post), post.ts).run();
      
      return new Response(JSON.stringify(post), { headers });
    } catch (e) {
      return new Response(JSON.stringify({error:e.message}), {status:500, headers});
    }
  }

  return new Response("Method not allowed", {status:405, headers});
}
