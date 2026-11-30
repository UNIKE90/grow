const { Redis } = require("@upstash/redis");

const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN,
});

// 한국 시간 기준 오늘 날짜
const today = () =>
  new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date());

// 구글 ID 토큰 검증 → 사용자 고유 ID(sub) 반환
async function getUser(req) {
  const t = (req.headers.authorization || "").replace(/^Bearer /, "");
  if (!t) return null;
  const r = await fetch(
    "https://oauth2.googleapis.com/tokeninfo?id_token=" + encodeURIComponent(t)
  );
  if (!r.ok) return null;
  const p = await r.json();
  if (!process.env.GOOGLE_CLIENT_ID || p.aud !== process.env.GOOGLE_CLIENT_ID) return null;
  return p.sub;
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const sub = await getUser(req);
    if (!sub) return res.status(401).json({ error: "login" });

    const key = "grow:" + sub;
    let d = await redis.get(key);
    if (typeof d === "string") d = JSON.parse(d);
    d = d || { days: {} };
    const t = today();

    if (req.method === "POST") {
      const b = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
      if (b.action === "add") {
        const text = String(b.text || "").trim().slice(0, 100);
        if (!text) return res.status(400).json({ error: "empty" });
        const list = d.days[t] || (d.days[t] = []);
        if (list.length >= 30) return res.status(429).json({ error: "full" });
        list.push({
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
          text,
          ts: Date.now(),
        });
      } else if (b.action === "del") {
        d.days[t] = (d.days[t] || []).filter((x) => x.id !== b.id);
        if (!d.days[t].length) delete d.days[t];
      } else {
        return res.status(400).json({ error: "bad request" });
      }
      // 최근 5일(기록이 있는 날)만 보관
      const keys = Object.keys(d.days).sort();
      while (keys.length > 5) delete d.days[keys.shift()];
      await redis.set(key, JSON.stringify(d));
    } else if (req.method !== "GET") {
      return res.status(405).json({ error: "method not allowed" });
    }

    return res.status(200).json({ today: t, days: d.days });
  } catch (e) {
    return res.status(500).json({ error: "server error" });
  }
};
