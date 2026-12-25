// 24h volume of one coin, spot and perpetuals apart, from CoinMarketCap.
// Its perpetuals list holds many exchanges that report made-up volume (hundreds of times their open positions), so only
// established exchanges are added up. Its own 'excluded' flag is not used: it also drops real ones, such as PEPE on OKX. Outliers are left out.
const API = 'https://api.coinmarketcap.com/data-api/v3/cryptocurrency/';
export const KNOWN = new Set(['Binance', 'OKX', 'Bybit', 'Bitget', 'Gate', 'KuCoin', 'MEXC', 'HTX', 'BingX', 'Hyperliquid', 'Deribit', 'Kraken', 'Coinbase International Exchange', 'Coinbase Exchange', 'Crypto.com Exchange', 'BitMEX', 'Bitfinex', 'WhiteBIT', 'Aster', 'Lighter', 'edgeX', 'dYdX', 'dYdX (v4)', 'Phemex']);
export function addUp(pairs) {
  const ex = {}; let skip = 0, skipV = 0;
  for (const p of pairs) { const v = +p.volumeUsd || 0; if (!(v > 0)) continue;
    if (!KNOWN.has(p.exchangeName) || p.outlierDetected) { skip++; skipV += v; continue; }
    ex[p.exchangeName] = (ex[p.exchangeName] || 0) + v; }
  return { ex, skip, skipV };
}
const get = async (path, ttl) => { const r = await fetch(API + path, { headers: { 'user-agent': 'Mozilla/5.0', accept: 'application/json' }, signal: AbortSignal.timeout(9000), cf: { cacheTtl: ttl, cacheEverything: true } }); if (!r.ok) throw new Error('volume ' + r.status); const j = await r.json(); if (!j.data) throw new Error('volume: no data'); return j.data; };
let list = null, listAt = 0;
async function coins() {   // symbol -> biggest coin with that symbol
  if (list && Date.now() - listAt < 36e5) return list; const m = new Map(), parts = await Promise.all([1, 501, 1001].map((s) => get(`listing?start=${s}&limit=500&sortBy=market_cap&sortType=desc&convert=USD`, 3600)));
  for (const p of parts) for (const c of p.cryptoCurrencyList || []) { const k = String(c.symbol).toUpperCase(); if (!m.has(k)) m.set(k, c.slug); } if (m.size < 300) throw new Error('volume: short list'); list = m; listAt = Date.now(); return m;
}
export async function volume(req, cors, ctx) {
  const head = { ...cors, 'Access-Control-Allow-Origin': '*', 'content-type': 'application/json' }, s = (new URL(req.url).searchParams.get('s') || '').toUpperCase();
  if (!/^[A-Z0-9]{1,12}$/.test(s)) return new Response('{"error":"bad request"}', { status: 400, headers: head });
  const cache = caches.default, key = 'https://vol.cache/v1/' + s, send = (b) => new Response(b, { headers: { ...head, 'cache-control': 'public, max-age=120' } }), hit = await cache.match(key); if (hit) return send(await hit.text());
  try {
    const slug = (await coins()).get(s); if (!slug) return new Response('{"error":"unknown coin"}', { status: 404, headers: head });
    const [d, p] = await Promise.all([get('detail/lite?slug=' + slug, 240), get(`market-pairs/latest?slug=${slug}&start=1&limit=200&category=perpetual&centerType=all&sort=volume_24h_strict&direction=desc`, 240)]);
    const body = JSON.stringify({ s, slug, price: +(d.statistics || {}).price || 0, spot: +d.volume || 0, ...addUp(p.marketPairs || []), at: Date.now() });
    ctx.waitUntil(cache.put(key, new Response(body, { headers: { 'cache-control': 'public, max-age=300' } }))); return send(body);
  } catch (e) { return new Response(JSON.stringify({ error: String(e.message || e) }), { status: 502, headers: head }); }
}
