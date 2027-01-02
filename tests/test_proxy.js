// node tests/test_proxy.js — Supabase coinalyze 함수(proxy/supabase-coinalyze{,.min}.ts): 경로 화이트리스트·호출 제한 (모의 Deno·fetch, 네트워크 없음)
const assert = require('assert');
const fs = require('fs');
const path = require('path');
async function load(file) {
  let src = fs.readFileSync(path.join(__dirname, '..', 'proxy', file), 'utf8');
  src = src.replace(/new Map<[^>]*>\(\)/g, 'new Map()').replace(/\(ip: string, now: number\): number/, '(ip, now)');
  let handler = null; const calls = [];
  const Deno = { serve: (h) => { handler = h; }, env: { get: () => undefined } };
  const fetch = async (url) => { calls.push(url); return new Response('{"ok":1}', { status: 200, headers: { 'content-type': 'application/json' } }); };
  new Function('Deno', 'fetch', src)(Deno, fetch);
  return { handler, calls };
}
const req = (p, ip = '1.1.1.1', m = 'GET') => new Request('https://x.supabase.co/functions/v1/coinalyze' + p, { method: m, headers: { 'x-forwarded-for': ip } });
(async () => {
  let pass = 0;
  for (const f of ['supabase-coinalyze.ts', 'supabase-coinalyze.min.ts']) {
    const { handler, calls } = await load(f);
    for (const p of ['/exchanges', '/future-markets', '/spot-markets', '/ohlcv-history?symbols=BTC&interval=15min', '/liquidation-history?symbols=a,b&convert_to_usd=true']) {
      const r = await handler(req(p, '9.9.9.' + p.length)); assert.strictEqual(r.status, 200, f + p); pass++;
    }
    assert.strictEqual(calls.length, 5); assert.ok(calls.every((u) => u.startsWith('https://api.coinalyze.net/v1/'))); pass++;
    for (const p of ['/open-interest-history', '/', '/exchanges/../x', '/EXCHANGES', '/ohlcv-history?' + 'a'.repeat(2100)]) {
      const r = await handler(req(p)); assert.strictEqual(r.status, 404, f + ' deny ' + p.slice(0, 30)); pass++;
    }
    assert.strictEqual((await handler(req('/exchanges', '1.1.1.1', 'POST'))).status, 405); pass++;
    assert.strictEqual((await handler(req('/exchanges', '1.1.1.1', 'OPTIONS'))).status, 204); pass++;
    let ok = 0, lim = null;
    for (let i = 0; i < 61; i++) { const r = await handler(req('/exchanges', '2.2.2.2')); if (r.status === 200) ok++; else lim = r; }
    assert.strictEqual(ok, 60); assert.strictEqual(lim.status, 429); assert.ok(+lim.headers.get('Retry-After') > 0); pass++;
    assert.strictEqual((await handler(req('/exchanges', '3.3.3.3'))).status, 200, 'other ip ok'); pass++;
    let tot = 0; for (let i = 0; i < 250; i++) { const r = await handler(req('/exchanges', '5.5.' + i)); if (r.status === 429) tot++; }
    assert.ok(tot > 0, 'global cap'); pass++;
    assert.strictEqual(lim.headers.get('Access-Control-Allow-Origin'), 'https://stopfirst.github.io'); pass++;
  }
  console.log('proxy tests passed:', pass);
})().catch((e) => { console.error(e); process.exit(1); });
