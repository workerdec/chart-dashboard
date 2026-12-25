// Pure chart maths: indicators in TradingView's (Pine) form, future candle times, volume profile, regression.
// No DOM, no chart library, so every formula is tested in node against values exported from TradingView.
(function (root) {
  const DAY = 864e5;
  const nn = v => v != null && !Number.isNaN(v);
  function sma(a, n) { const out = new Array(a.length).fill(null); let s = 0, c = 0; for (let i = 0; i < a.length; i++) { if (!nn(a[i])) { s = 0; c = 0; continue; } s += a[i]; c++; if (c > n) { s -= a[i - n]; c = n; } if (c === n) out[i] = s / n; } return out; }
  function smooth(a, n, k) { const out = new Array(a.length).fill(null); let v = null, s = 0, c = 0; for (let i = 0; i < a.length; i++) { if (!nn(a[i])) continue; if (v == null) { s += a[i]; if (++c === n) v = s / n; } else v += k * (a[i] - v); if (v != null) out[i] = v; } return out; }
  const ema = (a, n) => smooth(a, n, 2 / (n + 1)), rma = (a, n) => smooth(a, n, 1 / n);
  const trueRange = L => L.map((d, i) => i ? Math.max(d.high - d.low, Math.abs(d.high - L[i - 1].close), Math.abs(d.low - L[i - 1].close)) : d.high - d.low);
  const atr = (L, n) => rma(trueRange(L), n);
  function rsi(a, n) { const up = a.map((v, i) => i ? Math.max(v - a[i - 1], 0) : null), dn = a.map((v, i) => i ? Math.max(a[i - 1] - v, 0) : null), u = rma(up, n), d = rma(dn, n);
    return u.map((v, i) => v == null ? null : d[i] === 0 ? 100 : v === 0 ? 0 : 100 - 100 / (1 + v / d[i])); }
  function macd(a, f, s, g) { const x = ema(a, f), y = ema(a, s), m = x.map((v, i) => v == null || y[i] == null ? null : v - y[i]), sig = ema(m, g); return m.map((v, i) => ({dif:v, dea:sig[i], macd:sig[i] == null ? null : v - sig[i]})); }
  // rolling highest / lowest in O(n)
  function extreme(a, n, sign) { const out = new Array(a.length).fill(null), q = []; for (let i = 0; i < a.length; i++) { while (q.length && (a[q[q.length - 1]] - a[i]) * sign <= 0) q.pop(); q.push(i); if (q[0] <= i - n) q.shift(); if (i >= n - 1) out[i] = a[q[0]]; } return out; }
  const highest = (a, n) => extreme(a, n, 1), lowest = (a, n) => extreme(a, n, -1);
  function stoch(L, n) { const h = highest(L.map(d => d.high), n), l = lowest(L.map(d => d.low), n); return L.map((d, i) => h[i] == null ? null : h[i] === l[i] ? null : (d.close - l[i]) / (h[i] - l[i]) * 100); }
  function stochRsi(a, rl, sl, ks, ds) { const r = rsi(a, rl), s = r.findIndex(nn); if (s < 0) return a.map(() => ({k:null, d:null})); const v = r.slice(s), h = highest(v, sl), l = lowest(v, sl);
    const st = r.map((x, i) => { const j = i - s; return j < 0 || h[j] == null ? null : h[j] === l[j] ? 0 : (x - l[j]) / (h[j] - l[j]) * 100; }), k = sma(st, ks), d = sma(k, ds); return k.map((x, i) => ({k:x, d:d[i]})); }
  function supertrend(L, n, m) { const A = atr(L, n); let up = null, lo = null, dir = 1;
    return L.map((d, i) => { if (A[i] == null) return {}; const mid = (d.high + d.low) / 2, pc = i ? L[i - 1].close : d.close, first = up == null; let u = mid + m * A[i], l = mid - m * A[i];
      if (!first) { if (!(l > lo || pc < lo)) l = lo; if (!(u < up || pc > up)) u = up; }
      dir = first ? 1 : dir > 0 ? (d.close > u ? -1 : 1) : (d.close < l ? 1 : -1);   // compared with the band of this candle, like Pine
      up = u; lo = l; return dir < 0 ? {up:l} : {dn:u}; }); }
  function sar(L, start, inc, max) { let r = null, ep = null, af = start, below = false;
    return L.map((d, i) => { if (!i) return null; const p = L[i - 1]; let first = false;
      if (i === 1) { below = d.close > p.close; ep = below ? d.high : d.low; r = below ? p.low : p.high; first = true; af = start; }
      r += af * (ep - r);
      if (below) { if (r > d.low) { first = true; below = false; r = Math.max(d.high, ep); ep = d.low; af = start; } }
      else if (r < d.high) { first = true; below = true; r = Math.min(d.low, ep); ep = d.high; af = start; }
      if (!first) { if (below ? d.high > ep : d.low < ep) { ep = below ? d.high : d.low; af = Math.min(af + inc, max); } }
      if (below) { r = Math.min(r, p.low); if (i > 1) r = Math.min(r, L[i - 2].low); } else { r = Math.max(r, p.high); if (i > 1) r = Math.max(r, L[i - 2].high); }
      return r; }); }
  function dmi(L, n, s) { const pdm = [null], mdm = [null], tr = [null]; const T = trueRange(L);
    for (let i = 1; i < L.length; i++) { const u = L[i].high - L[i - 1].high, d = L[i - 1].low - L[i].low; pdm.push(u > d && u > 0 ? u : 0); mdm.push(d > u && d > 0 ? d : 0); tr.push(T[i]); }
    const R = rma(tr, n), P = rma(pdm, n), M = rma(mdm, n), pdi = P.map((v, i) => v == null ? null : R[i] ? 100 * v / R[i] : 0), mdi = M.map((v, i) => v == null ? null : R[i] ? 100 * v / R[i] : 0);
    const adx = rma(pdi.map((v, i) => v == null ? null : 100 * Math.abs(v - mdi[i]) / (v + mdi[i] || 1)), s); return pdi.map((v, i) => ({pdi:v, mdi:mdi[i], adx:adx[i]})); }
  function cci(a, n) { const m = sma(a, n); return a.map((v, i) => { if (m[i] == null) return null; let s = 0; for (let j = i - n + 1; j <= i; j++) s += Math.abs(a[j] - m[i]); return s ? (v - m[i]) / (0.015 * s / n) : 0; }); }
  function obv(L) { let s = 0; return L.map((d, i) => i ? (s += Math.sign(d.close - L[i - 1].close) * (d.volume || 0)) : null); }
  function mfi(L, n) { const t = L.map(d => (d.high + d.low + d.close) / 3); return L.map((_, i) => { if (i < n) return null; let u = 0, w = 0; for (let j = i - n + 1; j <= i; j++) { const f = t[j] * (L[j].volume || 0); if (t[j] > t[j - 1]) u += f; else if (t[j] < t[j - 1]) w += f; } return w ? 100 - 100 / (1 + u / w) : u ? 100 : null; }); }
  // spans are plotted displacement-1 candles ahead, the lagging line displacement-1 back; `ahead` = the part of the cloud past the last candle
  function ichimoku(L, a, b, c) { const mid = n => { const h = highest(L.map(d => d.high), n), l = lowest(L.map(d => d.low), n); return h.map((v, i) => v == null ? null : (v + l[i]) / 2); };
    const T = mid(a), K = mid(b), B = mid(c), off = b - 1, A = T.map((v, i) => v == null || K[i] == null ? null : (v + K[i]) / 2);
    const rows = L.map((_, i) => ({tenkan:T[i], kijun:K[i], a:i >= off ? A[i - off] : null, b:i >= off ? B[i - off] : null, chikou:i + off < L.length ? L[i + off].close : null}));
    rows.ahead = []; for (let j = Math.max(0, L.length - off); j < L.length; j++) rows.ahead.push({a:A[j], b:B[j]}); return rows; }
  // keyOf(candle) names the session; bands = population stdev around the VWAP
  function vwap(L, keyOf, mult, src) { let key = null, pv = 0, vv = 0, p2 = 0; return L.map(d => { const k = keyOf(d); if (k !== key) { key = k; pv = vv = p2 = 0; } const x = src ? src(d) : (d.high + d.low + d.close) / 3, v = d.volume || 0; pv += x * v; vv += v; p2 += x * x * v;
    if (!vv) return {}; const w = pv / vv, s = Math.sqrt(Math.max(0, p2 / vv - w * w)); return mult ? {vwap:w, up:w + mult * s, dn:w - mult * s} : {vwap:w}; }); }

  // ---- candle times past the last candle. The library counts nights and weekends as candles, so drawings that reach into
  // the future move on stock charts. cal: null = trades nonstop, else {open(dayUtc) -> bool, session(dayUtc) -> [startMs, endMs] or null}
  function futureTimes(last, type, span, count, cal) { const out = []; let t = last;
    const unit = {minute:6e4, hour:36e5, day:DAY, week:7 * DAY}[type], step = unit * span;
    for (let guard = 0; out.length < count && guard < count * 12 + 400; guard++) {
      if (type === 'month') { const d = new Date(t); t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + span, 1); out.push(t); continue; }
      t += step;
      if (cal && type === 'day') { if (!cal.open(Math.floor(t / DAY) * DAY)) continue; }
      else if (cal && cal.session && (type === 'minute' || type === 'hour')) { let day = Math.floor(t / DAY) * DAY, s = cal.open(day) && cal.session(day);
        if (s && t < s[0]) t = s[0]; else if (!s || t >= s[1]) { do { day += DAY; } while (!cal.open(day)); t = cal.session(day)[0]; }
        if (cal.shut && cal.shut(t)) continue; }
      out.push(t); }
    return out; }

  // ---- volume by price. Each candle's volume is spread evenly over its range; `rows` counts between lo and hi.
  function profile(L, rows, va) { L = L.filter(d => d.volume > 0); if (!L.length) return null; let lo = Infinity, hi = -Infinity, total = 0; for (const d of L) { lo = Math.min(lo, d.low); hi = Math.max(hi, d.high); }
    if (!(hi > lo)) return null; const h = (hi - lo) / rows, R = Array.from({length:rows}, (_, i) => ({lo:lo + h * i, hi:lo + h * (i + 1), up:0, dn:0}));
    for (const d of L) { const k = d.close >= d.open ? 'up' : 'dn', w = d.high - d.low; total += d.volume; const a = Math.min(rows - 1, Math.floor((d.low - lo) / h)), b = Math.min(rows - 1, Math.floor((d.high - lo) / h));
      if (!(w > 0)) { R[a][k] += d.volume; continue; } for (let i = a; i <= b; i++) { const o = Math.min(d.high, R[i].hi) - Math.max(d.low, R[i].lo); if (o > 0) R[i][k] += d.volume * o / w; } }
    let p = 0; R.forEach((r, i) => { r.v = r.up + r.dn; if (r.v > R[p].v) p = i; });
    let i = p, j = p, s = R[p].v; while (s < total * (va || 0.7) && (i > 0 || j < rows - 1)) { const dn = i > 0 ? R[i - 1].v : -1, up = j < rows - 1 ? R[j + 1].v : -1; if (up >= dn) s += R[++j].v; else s += R[--i].v; }
    return {rows:R, lo, hi, total, poc:(R[p].lo + R[p].hi) / 2, pocRow:p, val:R[i].lo, vah:R[j].hi, vaLo:i, vaHi:j, max:R[p].v}; }

  // least-squares line through closes; sd = population stdev of the distances, r = Pearson
  function regression(a) { const n = a.length; if (n < 2) return null; let sx = 0, sy = 0, xx = 0, xy = 0, yy = 0; for (let i = 0; i < n; i++) { sx += i; sy += a[i]; xx += i * i; xy += i * a[i]; } const my = sy / n, mx = sx / n; const sxx = xx - n * mx * mx, sxy = xy - n * mx * my, b = sxy / sxx, c = my - b * mx; let e = 0; for (let i = 0; i < n; i++) { e += (a[i] - c - b * i) ** 2; yy += (a[i] - my) ** 2; }
    return {start:c, slope:b, end:c + b * (n - 1), sd:Math.sqrt(e / n), r:yy > 0 ? sxy / Math.sqrt(sxx * yy) : 0}; }

  // ---- readings: they say what happened, none of them is a forecast
  // % under the highest close of the last n candles; whole = the history starts at the first candle, so a shorter window is still right
  const drawdown = (L, n, whole) => { const c = L.map(d => d.close), h = highest(c, n); let top = -Infinity; return c.map((v, i) => { if (i < n) top = Math.max(top, v); const m = h[i] != null ? h[i] : whole ? top : null; return m > 0 ? (v / m - 1) * 100 : null; }); };
  // how much more (or less) it made than the benchmark over n candles; at(time) = the benchmark's close of the same candle
  const relReturn = (L, at, n) => L.map((d, i) => { if (i < n) return null; const p = L[i - n], a = at(d.timestamp), b = at(p.timestamp); return a > 0 && b > 0 && p.close > 0 ? ((d.close / p.close) / (a / b) - 1) * 100 : null; });
  // typical move per candle over n candles, and how it ranks (0-100) among the last m readings
  function volRank(L, n, m) { const r = L.map((d, i) => i && d.close > 0 && L[i - 1].close > 0 ? Math.log(d.close / L[i - 1].close) ** 2 : null), v = sma(r, n).map(x => x == null ? null : 100 * Math.sqrt(Math.max(0, x)));
    return v.map((x, i) => { if (x == null) return {}; let k = 0, c = 0; for (let j = Math.max(0, i - m + 1); j <= i; j++) if (v[j] != null) { c++; if (v[j] <= x) k++; } return {vol:x, rank:c >= 60 ? 100 * k / c : null}; }); }
  const median = a => { const b = [...a].sort((x, y) => x - y), k = b.length >> 1; return b.length % 2 ? b[k] : (b[k - 1] + b[k]) / 2; };
  // volume against the median of the n candles before it; slotOf(candle) = compare only with the same time of day (at least 5 earlier days)
  function relVol(L, n, slotOf) { const past = new Map(); return L.map(d => { const k = slotOf ? slotOf(d) : 0, q = past.get(k) || []; past.set(k, q); const m = q.length >= (slotOf ? Math.min(5, n) : n) ? median(q) : 0, v = d.volume;
    if (v >= 0) { q.push(v); if (q.length > n) q.shift(); } return m > 0 && v >= 0 ? v / m : null; }); }
  // funding paid per day (%): over the last 24 hours of each candle, or over the whole candle when it is longer than a day (the open one: up to now, at least 24 hours).
  // F = [{t, r}] oldest first; endOf(time) = when that candle closes. A payment covers the hours before it, so one made right at the close belongs to the candle that closed.
  function funding(L, ms, F, now, endOf) { if (!F.length) return L.map(() => null); let a = 0, b = 0, s = 0; const at = k => F[k].t - 6e4;
    return L.map(d => { const end = Math.min(endOf ? endOf(d.timestamp) : d.timestamp + ms, now), from = ms > DAY ? Math.min(d.timestamp, end - DAY) : end - DAY; while (b < F.length && at(b) < end) s += F[b++].r; while (a < b && at(a) < from) s -= F[a++].r; return from < F[0].t - 9 * 36e5 || a === b ? null : s * 100 / ((end - from) / DAY); }); }
  // market buys minus market sells as % of the volume of n candles (tb = volume bought at market)
  function netBuy(L, n) { let s = 0, v = 0, ok = 0; const g = d => d.tb >= 0 && d.volume >= 0; return L.map((d, i) => { if (g(d)) { s += 2 * d.tb - d.volume; v += d.volume; ok++; } const o = L[i - n]; if (o && g(o)) { s -= 2 * o.tb - o.volume; v -= o.volume; ok--; } return ok === n && v > 0 ? 100 * s / v : null; }); }
  // high and low of the day and week before each candle, from daily candles D. key = 'YYYY-MM-DD' of the trading day a candle belongs to
  const monday = k => { const t = Date.parse(k + 'T00:00:00Z'); return new Date(t - (new Date(t).getUTCDay() + 6) % 7 * DAY).toISOString().slice(0, 10); };
  function prevLevels(L, D, keyOf, dayKey) { const days = D.map(d => ({k:dayKey(d), h:d.high, l:d.low})), weeks = []; for (const d of days) { const w = monday(d.k), z = weeks[weeks.length - 1]; if (z && z.k === w) { z.h = Math.max(z.h, d.h); z.l = Math.min(z.l, d.l); } else weeks.push({k:w, h:d.h, l:d.l}); }
    let i = 0, j = 0, last = '', out = {}; return L.map(d => { const k = keyOf(d); if (k !== last) { last = k; const w = monday(k); while (i < days.length && days[i].k < k) i++; while (j < weeks.length && weeks[j].k < w) j++; const y = days[i - 1], x = j > 1 ? weeks[j - 1] : null; out = {...(y ? {dh:y.h, dl:y.l} : {}), ...(x ? {wh:x.h, wl:x.l} : {})}; } return out; }); }

  const api = {drawdown, relReturn, volRank, relVol, funding, netBuy, prevLevels, median, sma, ema, rma, trueRange, atr, rsi, macd, highest, lowest, stoch, stochRsi, supertrend, sar, dmi, cci, obv, mfi, ichimoku, vwap, futureTimes, profile, regression};
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CM = api;
})(typeof window !== 'undefined' ? window : globalThis);
