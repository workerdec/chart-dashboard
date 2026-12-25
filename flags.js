// Two readings with a record behind them: Binance's own notices about a coin, and the in or out trend rule.
// Pure functions, shared by the page and the tests.
(function (root) {
  const DAY = 864e5, MON = 'Monitoring';
  const syms = s => [...new Set(s.split(/,|&|\band\b/).map(x => x.replace(/\(.*?\)/g, '').trim().replace(/(USDT|USDC|FDUSD)$/, '')).filter(x => /^[A-Z0-9]{1,15}$/.test(x)))];
  // {kind, syms, on: day it takes effect} for a notice title, or null when it says nothing about a coin being added or removed.
  // Margin, Alpha and single trading pairs are left out: they do not mean the coin itself leaves
  function notice(title) {
    const t = String(title).replace(/\s+/g, ' ').trim(), d = [...t.matchAll(/20\d\d-\d\d-\d\d/g)].pop(), on = d ? Date.parse(d[0] + 'T00:00:00Z') : null; let m;
    if ((m = t.match(/Monitoring Tag to Include (.+?)(?: on 20\d\d-|,? (?:(?:and|&) )?(?:to )?Remove\b| \(20|$)/i))) { const s = syms(m[1]); return s.length ? {kind:'watch', syms:s, on} : null; }
    if ((m = t.match(/^Binance Will Delist (.+?)(?: on 20\d\d-| \(20|$)/))) { const s = syms(m[1]); return s.length ? {kind:'out', syms:s, on} : null; }
    if ((m = t.match(/^Binance Futures Will Delist (.+?) USD/))) { const s = syms(m[1]); return s.length ? {kind:'perpOut', syms:s, on} : null; }
    if (/^Binance Will List /.test(t)) { const s = [...t.matchAll(/\(([A-Z0-9]{1,15})\)/g)].map(x => x[1]); return s.length ? {kind:'in', syms:s, on} : null; }
    return null;
  }
  // every standing notice as {s: coin, kind, t: when told, u: link, on: day}. tagged = coins that carry the Monitoring tag
  // right now, perps = {coin: time its perpetual ends}, both from Binance itself; null when they could not be read
  function list(notices, tagged, now, perps) {
    const F = [], put = (s, f) => F.push({s, ...f}), told = {};
    const tag = tagged && new Set(tagged);
    for (const s of tag || []) put(s, {kind:'watch', t:null, u:null, on:null});
    for (const n of notices) { const p = notice(n.h); if (!p) continue; const age = now - n.t;
      if (p.kind === 'perpOut' && perps) { for (const s of p.syms) told[s] = n; continue; }
      if (age > (p.kind === 'in' ? 14 : p.kind === 'watch' ? 9999 : 45) * DAY) continue;
      for (const s of p.syms) { if (p.kind === 'watch' && tag && !tag.has(s) && age > DAY) continue;   // the tag was taken off again
        put(s, {kind:p.kind, t:n.t, u:n.u, on:p.on}); } }
    for (const s in perps || {}) if (perps[s] > now - 7 * DAY) put(s, {kind:'perpOut', t:told[s] ? told[s].t : null, u:told[s] ? told[s].u : null, on:perps[s]});
    return F;
  }
  // coin -> its most serious one
  function flags(notices, tagged, now, perps) { const F = {}, rank = {out:3, watch:2, perpOut:1, in:0};
    for (const f of list(notices, tagged, now, perps)) { const o = F[f.s]; if (!o || rank[f.kind] > rank[o.kind] || rank[f.kind] === rank[o.kind] && (f.t || 0) > (o.t || 0)) F[f.s] = f; }
    return F; }
  const LB = [10, 20, 30, 60, 90, 150];
  // The rule, on daily closes. Each of six lookbacks goes in when the close is above every close of the last N days, and
  // out when it closes under its exit: the middle between the highest and lowest close of N days, which only ever moves up.
  // -> per candle {n: how many are in, on: which, stop: their exits, hi: the closes to beat}
  function trend(c) {
    const out = c.map((_, i) => ({n:0, of:LB.filter(N => i >= N).length, on:LB.map(() => false), stop:LB.map(() => null), hi:LB.map(() => null)}));
    LB.forEach((N, k) => { let on = false, st = 0;
      for (let i = N; i < c.length; i++) { let h = -Infinity, l = Infinity; for (let j = i - N; j < i; j++) { if (c[j] > h) h = c[j]; if (c[j] < l) l = c[j]; }
        const m = (h + l) / 2; if (!on) { if (c[i] > h) { on = true; st = m; } } else { st = Math.max(st, m); if (c[i] < st) on = false; }
        const o = out[i]; o.on[k] = on; if (on) { o.n++; o.stop[k] = st; } o.hi[k] = Math.max(h, c[i]) === c[i] ? c[i] : h; } });
    return out;
  }
  // the state after the last close, for the page
  function now(c) {
    if (c.length < 31) return null; const T = trend(c), i = c.length - 1, z = T[i], have = LB.filter(N => c.length > N).length; let s = i; while (s > 0 && T[s - 1].n === z.n) s--;
    // tomorrow's levels: windows end on the last close
    const hi = [], st = []; LB.forEach((N, k) => { if (c.length < N) return; const w = c.slice(-N), h = Math.max(...w), l = Math.min(...w); if (z.on[k]) st.push(Math.max(z.stop[k], (h + l) / 2)); else hi.push(h); });
    let v = 0; for (let j = i - 29; j <= i; j++) v += Math.log(c[j] / c[j - 1]) ** 2; const yr = Math.sqrt(v / 30 * 365);
    return {n:z.n, of:have, on:z.on.slice(0, have), was:s > 0 ? T[s - 1].n : null, ago:i - s, add:hi.length ? Math.min(...hi) : null, cut:st.length ? Math.max(...st) : null, out:st.length ? Math.min(...st) : null, swing:yr, size:Math.min(1, .4 / yr)};
  }
  const api = {notice, list, flags, trend, now, LB, MON};
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.NFLAG = api;
})(typeof window !== 'undefined' ? window : globalThis);
