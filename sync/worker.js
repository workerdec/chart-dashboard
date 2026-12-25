import { DAY, TFMS, CMC, bucketOf, cleanPoints, valuesOf, candles, regroup, supplyAt, pack, unpack } from './dom.mjs';
import { news } from './news.mjs';
import { volume } from './vol.mjs';

// Stores one JSON document (watchlist, indicators, drawings) per sync key.
// The key is a long random string made by the page; whoever has it can read and write that document.
const ALLOWED = ['https://workerdec.github.io', 'http://127.0.0.1:8799'];
const MAX_BYTES = 2_000_000;

// ---------- /bars?s=USDT.D|BTC.D|TOTAL|TOTAL3|NDX|SPX|DXY|BRENT|GOLD|SILVER|NVDA...&tf=5m..1M&before=ms ----------
// Returns {rows:[{timestamp,open,high,low,close,volume}] oldest first, more}. One page per call.
const UA = { 'user-agent': 'Mozilla/5.0 chart-dashboard', accept: 'application/json' };
const YAHOO = { NDX: '^NDX', IXIC: '^IXIC', SPX: '^GSPC', GOLD: 'GC=F', SILVER: 'SI=F', DXY: 'DX-Y.NYB', BRENT: 'BZ=F', WTI: 'CL=F', NVDA: 'NVDA', ANT: 'ANT', QQQ: 'QQQ' };
const STOCKS = new Set(['NVDA', 'ANT', 'QQQ']);
const getj = async (url) => { const r = await fetch(url, { headers: UA }); if (!r.ok) throw new Error(r.status + ' ' + url.split('?')[0]); return r.json(); };

// USDT market cap from CMC too (same source as the total, so the ratio matches CMC's own dominance).
// range=ALL is weekly back to 2015; range=1M adds denser recent points.
let supplyMem = null;
async function usdtSupply() {
  if (supplyMem && Date.now() - supplyMem.t < 30 * 6e4) return supplyMem.S;
  const pick = (j) => Object.entries(j.data?.points || {}).map(([t, p]) => [t * 1000, p.v?.[2]]);
  const [all, m1] = await Promise.all(['ALL', '1M'].map((r) => getj(`https://api.coinmarketcap.com/data-api/v3/cryptocurrency/detail/chart?id=825&range=${r}`).then(pick).catch(() => [])));
  const from = m1.length ? m1[0][0] : Infinity;
  const S = [...all.filter((x) => x[0] < from), ...m1].filter((x) => x[1] > 0).sort((a, b) => a[0] - b[0]);
  if (!S.length) throw new Error('no USDT supply');
  supplyMem = { t: Date.now(), S };
  return S;
}
async function cmc(interval, startMs, endMs) {
  const j = await getj(`https://api.coinmarketcap.com/data-api/v3/global-metrics/quotes/historical?format=chart&interval=${interval}&timeStart=${Math.floor(startMs / 1000)}&timeEnd=${Math.floor(endMs / 1000)}`);
  return (j.data?.quotes || []).map((q) => [Date.parse(q.timestamp), q.quote[0].totalMarketCap, q.btcDominance, q.ethDominance]);
}
const PAGE = 1950;   // points per call (CMC stops at about 2000)
async function cmcRange(iv, step, from, to) {   // every point in [from, to), any length, at most 12 calls
  const reqs = [];
  for (let a = from; a < to && reqs.length < 12; a += PAGE * step) reqs.push(cmc(iv, a, Math.min(to, a + PAGE * step) - 1));
  return cleanPoints((await Promise.all(reqs)).flat().sort((x, y) => x[0] - y[0]));
}
// Daily and up: real daily candles made from 5-minute points. Finished days are kept in KV (dom1d:SYMBOL), the days after
// them are built from fresh points and added to KV once they are over.
async function cmcDaily(sym, env, ctx) {
  const stored = await env.KV.get('dom1d:' + sym, 'json') || [], now = Date.now();
  const lastDay = stored.length ? stored[stored.length - 1][0] * DAY : 0;
  const from = Math.max(lastDay + DAY, bucketOf(now, '1D') - 60 * DAY), prev = stored.length ? stored[stored.length - 1][4] : null;
  let fresh = [], seen = new Map();   // seen = the hours of each day that have points
  try {
    const [S, pts] = await Promise.all([sym === 'USDT.D' ? usdtSupply() : null, cmcRange('5m', 3e5, from - 72e5, now)]);
    for (const p of pts) { const d = Math.floor(p[0] / DAY) * DAY; if (!seen.has(d)) seen.set(d, new Set()); seen.get(d).add(Math.floor((p[0] - d) / 36e5)); }
    fresh = candles(valuesOf(sym, pts.filter((p) => p[0] >= from), S && ((t) => supplyAt(S, t))), '1D', lastDay + DAY === from ? prev : null);
  } catch (e) { if (!stored.length) throw e; }
  const done = fresh.filter((r) => r.timestamp + DAY < now - 72e5);
  // a missing or half-filled day holds the archive back for 3 days in case the source fills it in; after that the hole stays and the archive goes on
  const add = [];
  for (const r of done) { const last = add.length ? add[add.length - 1].timestamp : lastDay; if ((r.timestamp !== last + DAY || !(seen.get(r.timestamp)?.size === 24)) && r.timestamp > now - 4 * DAY) break; add.push(r); }
  if (lastDay && add.length) ctx.waitUntil(env.KV.put('dom1d:' + sym, JSON.stringify(stored.concat(pack(add)))));
  return unpack(stored).concat(fresh);
}
async function cmcSeries(sym, tf, before, env, ctx) {
  if (tf === '1D' || tf === '1W' || tf === '1M') {
    const rows = await cmcDaily(sym, env, ctx);
    return { rows: (tf === '1D' ? rows : regroup(rows, tf)).filter((r) => r.timestamp < before), more: false };
  }
  if (tf === '1m') tf = '5m';   // CMC has nothing finer than 5 minutes
  const [iv, step, pages] = { '5m': ['5m', 3e5, 1], '15m': ['5m', 3e5, 2], '1h': ['5m', 3e5, 3], '4h': ['15m', 9e5, 4] }[tf];
  // start on a candle boundary, plus 2 hours before it for the first open and the bad-tick filter
  const from = bucketOf(before - pages * PAGE * step + 144e5, tf);
  const [S, pts] = await Promise.all([sym === 'USDT.D' ? usdtSupply() : null, cmcRange(iv, step, from - 72e5, before)]);
  const vals = valuesOf(sym, pts, S && ((t) => supplyAt(S, t)));
  return { rows: candles(vals, tf).filter((r) => r.timestamp >= from), more: vals.length > 0 && from > (sym === 'ETH.D' || sym === 'TOTAL3' ? Date.UTC(2020, 9, 14) : Date.UTC(2014, 0, 1)) };
}

// Yahoo's daily silver follows a contract almost nobody trades (many days are one single price). Its hourly feed follows the
// active one, so the last ~700 daily candles are built from hours. The metals day starts at 18:00 New York time.
const nyHour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', hourCycle: 'h23' });
async function metalDaily(sym, before) {
  const [days, hours] = await Promise.all([yahoo(sym, '1D', before), yahoo(sym, '1h', before, 700)]);
  const out = []; let offDay = null, off = 0;
  for (const r of hours.rows) {
    const d = Math.floor(r.timestamp / 216e5);   // the New York offset only changes with the clocks: look it up 4 times a day
    if (d !== offDay) { offDay = d; off = ((+nyHour.format(r.timestamp) - new Date(r.timestamp).getUTCHours() + 36) % 24 - 12) * 36e5; }
    const b = Math.floor((r.timestamp + off + 216e5) / DAY) * DAY, l = out[out.length - 1];
    if (l && l.timestamp === b) { l.high = Math.max(l.high, r.high); l.low = Math.min(l.low, r.low); l.close = r.close; l.volume += r.volume; }
    else out.push({ ...r, timestamp: b });
  }
  out.shift();   // first day is cut
  if (!out.length) return days;
  return { rows: days.rows.filter((r) => r.timestamp < out[0].timestamp).concat(out), more: days.more };
}
async function silver(tf, before) {
  // older pages have no hourly data; week and month are grouped from the days
  if (tf === '1D') return before > Date.now() - 6e4 ? metalDaily(YAHOO.SILVER, before) : yahoo(YAHOO.SILVER, tf, before);
  if (tf !== '1W' && tf !== '1M') return yahoo(YAHOO.SILVER, tf, before);
  const [d, w] = await Promise.all([metalDaily(YAHOO.SILVER, before), yahoo(YAHOO.SILVER, tf, before)]);
  const g = regroup(d.rows, tf).slice(1); if (!g.length) return w;
  return { rows: w.rows.filter((r) => r.timestamp < g[0].timestamp).concat(g), more: w.more };
}

async function yahoo(sym, tf, before, maxDays) {
  const plan = { '1m': ['1m', 7], '5m': ['5m', 14], '15m': ['15m', 40], '1h': ['60m', 200], '4h': ['60m', 700], '1D': ['1d', 4000], '1W': ['1wk', 20000], '1M': ['1mo', 20000] }[tf];
  const [iv, d0] = plan, days = maxDays || d0, p2 = Math.floor(before / 1000), p1 = Math.max(0, p2 - days * 86400);
  const j = await getj(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=${iv}&period1=${p1}&period2=${p2}&includePrePost=false`);
  const r = j.chart?.result?.[0]; if (!r || !r.timestamp) return { rows: [], more: false };
  const q = r.indicators.quote[0];
  let rows = r.timestamp.map((t, i) => ({ timestamp: t * 1000, open: q.open[i], high: q.high[i], low: q.low[i], close: q.close[i], volume: q.volume[i] || 0 }))
    .filter((x) => x.open != null && x.close != null && x.high != null && x.low != null && x.timestamp < before)
    .map((x) => ({ ...x, high: Math.max(x.open, x.high, x.low, x.close), low: Math.min(x.open, x.high, x.low, x.close) }));   // some old yahoo weeks have a high under the open
  // the newest point is a live quote stamped with the current second: fold it into the candle it belongs to
  const step = { '1m': 6e4, '5m': 3e5, '15m': 9e5, '1h': 36e5 }[tf], z = rows[rows.length - 1], y = rows[rows.length - 2];
  if (step && y && z.timestamp - y.timestamp < 864e5) {
    const k = Math.floor((z.timestamp - y.timestamp) / step);
    if (!k) { y.high = Math.max(y.high, z.high); y.low = Math.min(y.low, z.low); y.close = z.close; rows.pop(); }   // a quote's volume is not this candle's volume
    else z.timestamp = y.timestamp + k * step;
  }
  if (tf === '4h') rows = regroup(rows, '4h');
  if (tf === '1D' || tf === '1W' || tf === '1M') rows = regroup(rows, tf);   // yahoo dates bars by session open; snap to midnight / Monday / 1st
  const limitDays = { '1m': 29, '5m': 59, '15m': 59, '1h': 729, '4h': 729 }[tf];
  const more = rows.length > 0 && (!limitDays || p1 * 1000 > Date.now() - limitDays * 864e5) && !(tf === '1W' || tf === '1M');
  return { rows, more, asOf: (r.meta?.regularMarketTime || 0) * 1000 };   // time of the last trade: tells the page which candles are finished
}

async function bars(req, cors, ctx, env) {
  const u = new URL(req.url), s = u.searchParams.get('s') || '', tf = u.searchParams.get('tf') || '1D';
  const head = { ...cors, 'Access-Control-Allow-Origin': '*', 'content-type': 'application/json' };
  if (!(tf in TFMS) || !(CMC[s] || YAHOO[s])) return new Response('{"error":"bad symbol or tf"}', { status: 400, headers: head });
  const now = Date.now(), b = +u.searchParams.get('before') || 0, before = b && b < now ? b : now;
  const intraday = TFMS[tf] && TFMS[tf] < 864e5, ttl = b ? 3600 : intraday ? (STOCKS.has(s) && TFMS[tf] <= 3e5 ? 15 : 45) : 120, n = Math.max(0, +u.searchParams.get('n') || 0);   // n = only the last n candles (live polling, watchlist prices)
  // cache key: live calls rounded to the ttl so everyone shares one upstream fetch
  const keyUrl = `https://bars.cache/v3/${s}/${tf}/${b ? before : Math.floor(now / (ttl * 1000))}`;
  const cache = caches.default, hit = await cache.match(keyUrl);
  const send = (body) => new Response(body, { headers: { ...head, 'cache-control': `public, max-age=${Math.min(ttl, 60)}` } });
  const cut = async (body) => {   // the short answer is cached too, so polling never parses the whole history again
    if (!n) return send(body);
    const j = JSON.parse(body), short = JSON.stringify({ rows: j.rows.slice(-n), more: j.more, asOf: j.asOf });
    ctx.waitUntil(cache.put(keyUrl + '/n' + n, new Response(short, { headers: { 'cache-control': `public, max-age=${ttl}` } })));
    return send(short);
  };
  const quick = n && await cache.match(keyUrl + '/n' + n);
  if (quick) return send(await quick.text());
  if (hit) return cut(await hit.text());
  try {
    const out = CMC[s] ? await cmcSeries(s, tf, before, env, ctx) : s === 'SILVER' ? await silver(tf, before) : await yahoo(YAHOO[s], tf, before);
    const body = JSON.stringify(out);
    ctx.waitUntil(cache.put(keyUrl, new Response(body, { headers: { 'cache-control': `public, max-age=${ttl}` } })));
    return cut(body);
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e.message || e) }), { status: 502, headers: head });
  }
}

export default {
  async fetch(req, env, ctx) {
    const origin = req.headers.get('Origin') || '';
    const cors = {
      'Access-Control-Allow-Origin': ALLOWED.includes(origin) ? origin : ALLOWED[0],
      'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
      'Access-Control-Allow-Headers': 'content-type',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });

    // Market Radar snapshot: the VPS writes it every 15 min (needs RADAR_SECRET), anyone can read it.
    if (new URL(req.url).pathname === '/radar') {
      if (req.method === 'GET') {
        const v = await env.KV.get('radar');
        return new Response(v || '{}', { headers: { ...cors, 'Access-Control-Allow-Origin': '*', 'content-type': 'application/json', 'cache-control': 'no-store' } });
      }
      if (req.method === 'PUT') {
        if (!env.RADAR_SECRET || req.headers.get('authorization') !== 'Bearer ' + env.RADAR_SECRET) return new Response('forbidden', { status: 403, headers: cors });
        const body = await req.text();
        if (body.length > 5_000_000) return new Response('too large', { status: 413, headers: cors });
        try { JSON.parse(body); } catch { return new Response('bad json', { status: 400, headers: cors }); }
        await env.KV.put('radar', body);
        return new Response('ok', { headers: cors });
      }
      return new Response('method not allowed', { status: 405, headers: cors });
    }

    if (new URL(req.url).pathname === '/news' && req.method === 'GET') return news(req, cors, ctx);
    if (new URL(req.url).pathname === '/vol' && req.method === 'GET') return volume(req, cors, ctx);

    // Candles for symbols the browser can't fetch itself (no CORS): USDT dominance, Nasdaq, gold, silver.
    if (new URL(req.url).pathname === '/bars' && req.method === 'GET') return bars(req, cors, ctx, env);

    const m =new URL(req.url).pathname.match(/^\/v1\/([A-Za-z0-9_-]{20,64})$/);
    if (!m) return new Response('not found', { status: 404, headers: cors });
    const key = 'u:' + m[1];

    if (req.method === 'GET') {
      const v = await env.KV.get(key);
      return new Response(v || '{}', { headers: { ...cors, 'content-type': 'application/json', 'cache-control': 'no-store' } });
    }
    if (req.method === 'PUT') {
      const body = await req.text();
      if (body.length > MAX_BYTES) return new Response('too large', { status: 413, headers: cors });
      try {
        const j = JSON.parse(body);
        if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error();
      } catch {
        return new Response('bad json', { status: 400, headers: cors });
      }
      await env.KV.put(key, body);
      return new Response('ok', { headers: cors });
    }
    return new Response('method not allowed', { status: 405, headers: cors });
  },
};
