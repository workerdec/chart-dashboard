// Candle building for the CoinMarketCap charts (dominance / totals). Used by worker.js and by the history backfill.
// A point is [ms, total cap, btc dominance %, eth dominance %].
export const DAY = 864e5;
export const TFMS = { '1m': 6e4, '5m': 3e5, '15m': 9e5, '1h': 36e5, '4h': 144e5, '1D': 864e5, '1W': 6048e5, '1M': 0 };
export const CMC = {
  'USDT.D': (t, b, e, u) => u ? u / t * 100 : null,
  'BTC.D': (t, b) => b, 'ETH.D': (t, b, e) => e,
  TOTAL: (t) => t, TOTAL2: (t, b) => t * (1 - b / 100), TOTAL3: (t, b, e) => t * (1 - (b + e) / 100),
};
export function bucketOf(ts, tf) {
  if (tf === '1M') { const d = new Date(ts); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); }
  if (tf === '1W') { const d = new Date(ts), day = (d.getUTCDay() + 6) % 7; return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - day * DAY; }
  return Math.floor(ts / TFMS[tf]) * TFMS[tf];
}
const median = (a) => { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; };
// CMC sometimes publishes a broken point (BTC.D 0.0006%, total cap down 5% for ten minutes). A point is dropped when it is
// far from the points before AND after it while those two sides agree with each other. A real crash moves the "after" side,
// so real wicks stay. The newest points have no "after" yet: only impossible values are dropped there.
export function cleanPoints(pts, W = 12) {
  const ok = pts.filter((p) => p[1] > 0 && p[2] > 0 && p[3] >= 0 && p[2] + p[3] < 100);
  const LIM = [[1, 0.02, true], [2, 0.5, false], [3, 0.4, false]];   // [field, limit, relative]
  return ok.filter((p, i) => {
    if (i < 3) return true;
    for (const [k, lim, rel] of LIM) {
      const prev = ok[i - 1][k], next = ok[i + 1] ? ok[i + 1][k] : prev, unit = rel ? p[k] : 1;
      if (Math.abs(p[k] - prev) < lim * unit / 2 && Math.abs(p[k] - next) < lim * unit / 2 && Math.abs(p[k] - ok[i - 3][k]) < lim * unit / 2) continue;   // quiet: skip the medians
      const A = median(ok.slice(Math.max(0, i - W), i).map((x) => x[k])), s = rel ? A : 1, after = ok.slice(i + 1, i + 1 + W).map((x) => x[k]);
      if (after.length < 6) { if (Math.abs(p[k] - A) > lim * s * 5) return false; continue; }
      const B = median(after);
      if (Math.abs(p[k] - A) > lim * s && Math.abs(p[k] - B) > lim * s && Math.abs(A - B) < lim * s / 2) return false;
    }
    return true;
  });
}
// points -> [[ms, value]] for one symbol; supply(ms) is only needed for USDT.D
export function valuesOf(sym, pts, supply) {
  const f = CMC[sym], out = [];
  for (const [t, total, btc, eth] of pts) {
    const v = f(total, btc, eth, supply ? supply(t) : 0);
    if (v != null && isFinite(v)) out.push([t, v > 1e6 ? Math.round(v) : +v.toFixed(4)]);
  }
  return out;
}
// values -> candles; each candle opens at the previous close so the chart is continuous
export function candles(vals, tf, prev = null) {
  const out = [];
  for (const [t, v] of vals) {
    const b = bucketOf(t, tf), last = out[out.length - 1];
    if (last && last.timestamp === b) { last.high = Math.max(last.high, v); last.low = Math.min(last.low, v); last.close = v; }
    else { const o = prev ?? v; out.push({ timestamp: b, open: o, high: Math.max(o, v), low: Math.min(o, v), close: v, volume: 0 }); }
    prev = v;
  }
  return out;
}
// finer candles -> coarser ones
export function regroup(rows, tf) {
  const out = [];
  for (const r of rows) { const b = bucketOf(r.timestamp, tf), l = out[out.length - 1];
    if (l && l.timestamp === b) { l.high = Math.max(l.high, r.high); l.low = Math.min(l.low, r.low); l.close = r.close; l.volume += r.volume; }
    else out.push({ ...r, timestamp: b }); }
  return out;
}
export function supplyAt(S, t) {   // linear between known points, flat after the last one
  if (!S.length || t < S[0][0]) return null;
  let lo = 0, hi = S.length - 1;
  if (t >= S[hi][0]) return S[hi][1];
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (S[m][0] <= t) lo = m; else hi = m; }
  const [t0, v0] = S[lo], [t1, v1] = S[hi]; return v0 + (v1 - v0) * (t - t0) / (t1 - t0);
}
// stored daily history: [[day number, open, high, low, close], ...]
export const pack = (rows) => rows.map((r) => [r.timestamp / DAY, r.open, r.high, r.low, r.close]);
export const unpack = (a) => a.map((x) => ({ timestamp: x[0] * DAY, open: x[1], high: x[2], low: x[3], close: x[4], volume: 0 }));
