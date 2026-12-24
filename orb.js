// Opening range breakout on 5-minute US stock candles. One engine for the live panel and for the backtest.
// Only finished candles make decisions; the candle still forming is never used for a signal.
(function (root) {
  const M5 = 3e5;
  const DEF = {orBars:3, volX:1.5, maxOr:0.03, retestBars:12, touchAtr:0.1, stopAtr:0.25, tp1R:2, maxTrades:3, maxLosses:2, chop:4, chopBars:12, volMode:'slot', orMode:'own', orX:1.5,
    windows:[[15, 120], [270, 360]], slip:0.0002};   // windows = minutes after the 9:30 open (9:45-11:30, 14:00-15:30); slip = cost per side
  // full-day closes and 13:00 closes, New York dates
  const CLOSED = new Set(['2026-12-25', '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24']);
  const HALF = new Set(['2026-11-27', '2026-12-24', '2027-11-26']);
  const fmt = new Intl.DateTimeFormat('en-CA', {timeZone:'America/New_York', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', weekday:'short', hourCycle:'h23'});
  const memo = new Map();
  function ny(ts) {   // New York date, weekday and minutes after 9:30
    const k = Math.floor(ts / 6e4); let v = memo.get(k); if (v) return v;
    const p = {}; for (const x of fmt.formatToParts(ts)) p[x.type] = x.value;
    v = {day:p.year + '-' + p.month + '-' + p.day, wd:p.weekday, min:+p.hour * 60 + +p.minute - 570};
    if (memo.size > 20000) memo.clear(); memo.set(k, v); return v;
  }
  const lenOf = day => HALF.has(day) ? 210 : 390;
  const openDay = t => !CLOSED.has(t.day) && t.wd !== 'Sat' && t.wd !== 'Sun';
  const inWindow = (min, len, o) => o.windows.some(w => min >= w[0] && min <= Math.min(w[1], len - 30));

  // candles -> sessions with VWAP, EMA 9, ATR 14 and average earlier volume on every candle
  function prepare(rows) {
    const days = []; let d = null, ema = null, atr = null, n = 0;
    for (const r of rows) {
      const t = ny(r.timestamp); if (!openDay(t) || t.min < 0 || t.min >= lenOf(t.day)) continue;
      if (!d || d.day !== t.day) { d = {day:t.day, len:lenOf(t.day), bars:[], pv:0, vv:0}; days.push(d); }
      const prev = d.bars[d.bars.length - 1];
      const tr = prev ? Math.max(r.high - r.low, Math.abs(r.high - prev.close), Math.abs(r.low - prev.close)) : r.high - r.low;
      n++; atr = atr == null ? tr : (atr * (Math.min(n, 14) - 1) + tr) / Math.min(n, 14);
      ema = ema == null ? r.close : ema + (r.close - ema) * 0.2;
      const volAvg = d.bars.length ? d.vv / d.bars.length : 0;
      d.pv += (r.high + r.low + r.close) / 3 * r.volume; d.vv += r.volume;
      d.bars.push({ts:r.timestamp, min:t.min, open:r.open, high:r.high, low:r.low, close:r.close, volume:r.volume, vwap:d.vv ? d.pv / d.vv : r.close, ema, atr, volAvg});
    }
    // what is normal for this stock: volume at the same time of day and opening range, from up to 10 earlier sessions
    days.forEach((d, k) => {
      const past = days.slice(Math.max(0, k - 10), k), med = a => { a = a.filter(x => x > 0).sort((x, y) => x - y); return a.length >= 3 ? a[a.length >> 1] : 0; };
      const slot = new Map(); for (const p of past) for (const b of p.bars) (slot.get(b.min) || slot.set(b.min, []).get(b.min)).push(b.volume);
      for (const b of d.bars) b.volSlot = med(slot.get(b.min) || []);
      d.orUsual = med(past.map(p => { const f = p.bars.filter(b => b.min < 15); if (f.length !== 3) return 0; const h = Math.max(...f.map(b => b.high)), l = Math.min(...f.map(b => b.low)); return (h - l) / ((h + l) / 2); }));
    });
    return days;
  }
  // QQQ above (+1) or under (-1) its own VWAP at each 5-minute mark
  function marketSide(rows) { const m = new Map(); for (const d of prepare(rows || [])) for (const b of d.bars) m.set(b.ts, Math.sign(b.close - b.vwap)); return m; }
  const crosses = (bars, i, n) => { let c = 0; for (let j = Math.max(1, i - n + 2); j <= i; j++) if ((bars[j].close > bars[j].vwap) !== (bars[j - 1].close > bars[j - 1].vwap)) c++; return c; };

  function range(d, o) {
    const f = d.bars.filter(b => b.min < o.orBars * 5); if (f.length !== o.orBars) return null;   // a missing opening candle means no opening range
    const hi = Math.max(...f.map(b => b.high)), lo = Math.min(...f.map(b => b.low));
    return {hi, lo, from:f[0].ts, width:(hi - lo) / ((hi + lo) / 2)};
  }
  function checks(d, i, dir, or, mkt, o) {
    const b = d.bars[i], q = mkt && mkt.get(b.ts), base = o.volMode === 'slot' ? b.volSlot : b.volAvg;
    return {break:dir > 0 ? b.close > or.hi : b.close < or.lo, vwap:(b.close - b.vwap) * dir > 0, vol:base ? b.volume / base : 0, volOk:base > 0 && b.volume >= base * o.volX,
      mkt:q == null ? null : q === dir, crosses:crosses(d.bars, i, o.chopBars)};
  }
  // play one session candle by candle; `now` decides which candles are finished
  function session(d, mkt, opt, now) {
    const o = {...DEF, ...opt}, B = d.bars, S = {day:d.day, len:d.len, trades:[], setup:null, open:null, state:'building', or:range(d, o), maxOr:o.orMode === 'own' ? d.orUsual * o.orX : o.maxOr};
    if (!S.or) { S.state = 'nodata'; return S; }
    if (!S.maxOr) { S.state = 'nohist'; S.i = B.length - 1; return S; }   // fewer than 3 earlier sessions: normal is unknown
    const cost = (px, part) => o.slip * px * part;   // every fill pays on its own price
    const close = (t, px, why, ts) => { const part = t.tp1Hit ? 0.5 : 1; t.r += (part * (px - t.entry) * t.dir - cost(px, part)) / t.risk; t.exit = px; t.exitTs = ts; t.why = why; S.open = null; };
    const half = (t, px) => { t.tp1Hit = true; t.half = px; t.r += (0.5 * (px - t.entry) * t.dir - cost(px, 0.5)) / t.risk; t.cur = t.entry; };
    const done = b => now == null || b.ts + M5 <= now;
    for (let i = 0; i < B.length; i++) {
      const b = B[i]; if (!done(b)) break;
      S.i = i; if (b.min < o.orBars * 5) continue;
      if (S.state === 'building') S.state = 'watch';
      const wide = S.or.width > S.maxOr;
      let t = S.open;
      if (t) {
        const g = t.dir, exit = (px, why) => close(t, px, why, b.ts);
        if (!t.tp1Hit && (b.open - t.tp1) * g >= 0) half(t, b.open);   // opened past the target: that came first
        // stop first when one candle touches both: the candle does not say which came first
        if ((b.low - t.cur) * g <= 0 && g > 0 || g < 0 && b.high >= t.cur) exit(g > 0 ? Math.min(b.open, t.cur) : Math.max(b.open, t.cur), t.tp1Hit ? 'stop at entry' : 'stop');
        else {
          if (!t.tp1Hit && (g > 0 ? b.high >= t.tp1 : b.low <= t.tp1)) half(t, t.tp1);
          if (b.min + 5 >= d.len) exit(b.close, 'close of day');
          else if (t.tp1Hit && (b.close - b.ema) * g < 0) exit(b.close, 'closed past EMA 9');
        }
        S.state = S.open ? 'open' : 'watch'; continue;
      }
      if (S.trades.length >= o.maxTrades || S.trades.filter(x => x.r < 0).length >= o.maxLosses) { S.state = 'done'; S.setup = null; continue; }
      if (wide) { S.state = 'wide'; continue; }
      const s = S.setup;
      if (s) {   // broken level: wait for the retest
        const g = s.dir, lvl = s.level, touched = g > 0 ? b.low <= lvl + b.atr * o.touchAtr : b.high >= lvl - b.atr * o.touchAtr;
        if (touched) s.ext = s.ext == null ? (g > 0 ? b.low : b.high) : g > 0 ? Math.min(s.ext, b.low) : Math.max(s.ext, b.high);
        const mid = (S.or.hi + S.or.lo) / 2;
        if ((b.close - mid) * g < 0 || b.ts - s.ts > o.retestBars * M5) { S.setup = null; S.state = 'watch'; }
        else if (s.ext != null && (b.close - lvl) * g > 0 && (b.close - b.open) * g > 0 && (b.close - b.vwap) * g > 0 && inWindow(b.min + 5, d.len, o)) {
          const entry = b.close, stop = s.ext - g * b.atr * o.stopAtr, risk = Math.abs(entry - stop);
          t = {day:d.day, dir:g, ts:b.ts, entry, stop, cur:stop, risk, tp1:entry + g * risk * o.tp1R, r:-cost(entry, 1) / risk, tp1Hit:false, level:lvl};
          S.trades.push(t); S.open = t; S.setup = null; S.state = 'open'; continue;
        }
      }
      if (!S.setup && inWindow(b.min + 5, d.len, o)) for (const g of [1, -1]) {
        const c = checks(d, i, g, S.or, mkt, o), prev = B[i - 1], fresh = g > 0 ? prev.close <= S.or.hi : prev.close >= S.or.lo;
        if (c.break && fresh && c.vwap && c.volOk && (c.mkt === true || !mkt && o.noMkt) && c.crosses < o.chop) { S.setup = {dir:g, level:g > 0 ? S.or.hi : S.or.lo, i, ts:b.ts, ext:null}; S.state = 'retest'; }
      }
    }
    const L = B[B.length - 1];   // the closing candle never came: close at the last price we have
    if (S.open && (now == null || now >= B[0].ts - B[0].min * 6e4 + d.len * 6e4)) { close(S.open, L.close, 'last candle of the day', L.ts); S.state = 'watch'; }
    return S;
  }
  function stats(tr) {
    const n = tr.length, w = tr.filter(t => t.r > 0), sum = tr.reduce((a, t) => a + t.r, 0), gl = -tr.filter(t => t.r <= 0).reduce((a, t) => a + t.r, 0);
    let eq = 0, top = 0, dd = 0; for (const t of tr) { eq += t.r; top = Math.max(top, eq); dd = Math.max(dd, top - eq); }
    return {n, win:n ? w.length / n : 0, avg:n ? sum / n : 0, sum, pf:gl ? w.reduce((a, t) => a + t.r, 0) / gl : null, dd};
  }
  function run(rows, mktRows, opt, now) {
    const days = prepare(rows), mkt = mktRows && mktRows.length ? marketSide(mktRows) : null, S = days.map(d => session(d, mkt, opt, now));
    const trades = S.flatMap(s => s.trades.filter(t => t.exit != null));
    return {days, mkt, sessions:S, trades, stats:stats(trades)};
  }
  // whole shares for a fixed money risk, never more than the account can buy
  function size(account, riskPct, entry, stop) {
    const cash = account * riskPct / 100, per = Math.abs(entry - stop); if (!(cash > 0 && per > 0 && entry > 0)) return {shares:0, cost:0, risk:0, capped:false};
    const want = Math.floor(cash / per + 1e-9), can = Math.floor(account / entry), shares = Math.min(want, can);
    return {shares, cost:shares * entry, risk:shares * per, capped:can < want};
  }
  const api = {DEF, HALF, CLOSED, ny, lenOf, openDay, inWindow, prepare, marketSide, range, checks, session, stats, run, size};
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ORB = api;
})(typeof window !== 'undefined' ? window : globalThis);
