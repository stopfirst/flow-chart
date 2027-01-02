// Supabase Edge Function: coinalyze (CORS 프록시)
// 보안: 앱이 쓰는 경로만 허용 + 간단한 호출 제한(같은 인스턴스 안, IP당·전체 분당).
// 배포: Supabase 대시보드 → Edge Functions → coinalyze 에 이 파일(또는 .min.ts)을 붙여넣고 Deploy (JWT 검사 끔 유지).
const ORIGIN = "https://stopfirst.github.io";
const cors = {
  "Access-Control-Allow-Origin": ORIGIN,
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "*",
  "Access-Control-Expose-Headers": "Retry-After",
};
// flow-chart 앱(js/data.js·js/ca.js)이 부르는 경로만
const ALLOW = new Set(["/exchanges", "/future-markets", "/spot-markets", "/ohlcv-history", "/liquidation-history"]);
const PER_IP = 60, TOTAL = 240, WIN = 60_000; // 앱은 기기당 분당 30회로 스스로 제한
const hits = new Map<string, number[]>();
function limited(ip: string, now: number): number {
  const all = hits.get("*") || [];
  const mine = hits.get(ip) || [];
  const a = all.filter((t) => now - t < WIN), m = mine.filter((t) => now - t < WIN);
  if (m.length >= PER_IP) { hits.set(ip, m); return Math.ceil((WIN - (now - m[0])) / 1000); }
  if (a.length >= TOTAL) { hits.set("*", a); return Math.ceil((WIN - (now - a[0])) / 1000); }
  m.push(now); a.push(now); hits.set(ip, m); hits.set("*", a);
  if (hits.size > 5000) for (const [k, v] of hits) if (k !== "*" && (!v.length || now - v[v.length - 1] >= WIN)) hits.delete(k);
  return 0;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "GET") return new Response("method", { status: 405, headers: cors });

  const u = new URL(req.url);
  // /coinalyze/exchanges  또는  /functions/v1/coinalyze/exchanges  → /exchanges
  const i = u.pathname.indexOf("/coinalyze");
  const path = i >= 0 ? u.pathname.slice(i + "/coinalyze".length) : u.pathname;
  if (!ALLOW.has(path) || u.search.length > 2000) return new Response("path", { status: 404, headers: cors });

  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "?";
  const wait = limited(ip, Date.now());
  if (wait) return new Response("rate", { status: 429, headers: { ...cors, "Retry-After": String(wait) } });

  const key = Deno.env.get("COINALYZE_KEY");
  if (key) u.searchParams.set("api_key", key);

  try {
    const r = await fetch("https://api.coinalyze.net/v1" + path + u.search);
    const h = new Headers(cors);
    h.set("Content-Type", r.headers.get("content-type") || "application/json");
    const ra = r.headers.get("retry-after");
    if (ra) h.set("Retry-After", ra);
    return new Response(await r.arrayBuffer(), { status: r.status, headers: h });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e) }), { status: 502, headers: cors });
  }
});
