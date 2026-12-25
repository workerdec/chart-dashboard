// Token score: equal votes from daily candles, the news and the token's group. No DOM, tested in node.
// Every vote is -1, 0 or 1 and says what HAS happened. None of it is a forecast.
(function (root) {
  const CM = root.CM || (typeof require !== 'undefined' ? require('./maths.js') : null);
  const sg = (x, dead) => x == null || !isFinite(x) ? null : x > dead ? 1 : x < -dead ? -1 : 0;
  // L = daily candles, oldest first. at(time) = Bitcoin's close of the same day (null for Bitcoin itself). i = the candle to score (default: last)
  function prep(L, at) {
    const c = L.map(d => d.close), ex = f => L.map(f);
    return {L, c, at, s50:CM.sma(c, 50), s200:CM.sma(c, 200), r:CM.rsi(c, 14), hh:CM.highest(c, 20), ll:CM.lowest(c, 20), hy:CM.highest(c, 365), rv:CM.relVol(L, 20), v:ex(d => d.volume || 0)};
  }
  // the candle n calendar days before i (stocks have no weekend candles)
  function back(L, i, n) { const t = L[i].timestamp - n * 864e5; let k = Math.max(0, i - n); while (k < i && L[k].timestamp < t) k++; return k; }
  function votes(P, i) {
    const {L, c, s50, s200, at} = P, out = [], add = (k, v, x) => { if (v != null) out.push({k, v, x}); };
    if (s200[i] != null) { const x = (c[i] / s200[i] - 1) * 100; add('long', sg(x, 1), x); }
    if (s50[i] != null) { const x = (c[i] / s50[i] - 1) * 100; add('mid', sg(x, 1), x); }
    if (s50[i] != null && s50[i - 10] != null) { const x = (s50[i] / s50[i - 10] - 1) * 100; add('slope', sg(x, 1), x); }
    const m3 = back(L, i, 90), m1 = back(L, i, 30); if (L[i].timestamp - L[0].timestamp >= 90 * 864e5) { const x = (c[i] / c[m3] - 1) * 100; add('mom', sg(x, 5), x); }
    if (i >= 19) { const hi = P.hh[i], lo = P.ll[i], x = hi > lo ? (c[i] - lo) / (hi - lo) * 100 : 50; add('range', x >= 70 ? 1 : x <= 30 ? -1 : 0, x); }
    if (at && i >= 30) { const a = at(L[i].timestamp), b = at(L[m1].timestamp); if (a > 0 && b > 0) { const x = (c[i] / c[m1] / (a / b) - 1) * 100; add('btc', sg(x, 3), x); } }
    let up = 0, dn = 0; for (let j = Math.max(1, i - 13); j <= i; j++) if (c[j] > c[j - 1]) up += P.v[j]; else if (c[j] < c[j - 1]) dn += P.v[j];
    if (i >= 14 && up + dn > 0) { const x = (up - dn) / (up + dn) * 100; add('flow', sg(x, 15), x); }
    return out;
  }
  const total = v => v.length ? Math.round(v.reduce((s, x) => s + x.v, 0) / v.length * 100) : null;
  const word = n => n == null ? 'Not enough data' : n >= 60 ? 'Strong bullish' : n >= 20 ? 'Bullish' : n > -20 ? 'Mixed' : n > -60 ? 'Bearish' : 'Strong bearish';
  // a day that traded at least twice the usual amount. i = a CLOSED day
  function volJump(P, i) { const x = P.rv[i]; return x >= 2 ? {x, up:P.c[i] >= P.L[i].open} : null; }
  // price crossed its 50-day average after a month on the other side, held it two closes, and left the 20-day range
  function turn(P, i) {
    if (i < 80) return null; const {c, s50} = P;
    for (let k = i; k > i - 7; k--) { const up = c[k] > s50[k] && c[k - 1] > s50[k - 1], dn = c[k] < s50[k] && c[k - 1] < s50[k - 1]; if (!up && !dn) continue;
      let other = 0; for (let j = k - 31; j < k - 1; j++) if (up ? c[j] < s50[j] : c[j] > s50[j]) other++;
      if (other >= 26 && (up ? c[k] >= P.hh[k] : c[k] <= P.ll[k]) && (up ? c[i] > s50[i] : c[i] < s50[i])) return {up, ago:i - k}; }
    return null;
  }
  // possible bottom: far below the high, sold off hard, and at least one sign that buyers came back
  function bottom(P, i) {
    if (i < 120) return null; const {c, r, L} = P, fall = (c[i] / P.hy[i] - 1) * 100; if (P.hy[i] == null ? true : fall > -40) return null;
    let m = i; for (let j = i - 20; j <= i; j++) if (c[j] < c[m]) m = j; const seen = [], back = [];
    let lowR = 100; for (let j = i - 20; j <= i; j++) if (r[j] < lowR) lowR = r[j];
    if (lowR < 30) seen.push('sold'); let p = -1; for (let j = m - 60; j <= m - 10; j++) if (j >= 0 && (p < 0 || c[j] < c[p])) p = j;
    if (p >= 0 && c[m] < c[p] * 1.02 && r[m] > r[p] + 3) seen.push('div');
    let big = false; for (let j = m - 3; j <= m + 3 && j <= i; j++) if (j >= 0 && P.rv[j] >= 2) big = true; if (big) seen.push('vol');
    if (i - m >= 3 && c[i] > c[m] * 1.08) back.push('off'); const h10 = Math.max(...c.slice(i - 10, i)); if (c[i] > h10) back.push('high'); if (P.s50[i] != null && c[i] > P.s50[i]) back.push('avg');
    return seen.length >= 2 && back.length >= 1 && i - m <= 20 ? {early:!back.includes('avg'), fall, seen, back, ago:i - m, low:Math.min(L[m].low, c[m])} : null;
  }
  // ---- headlines: which way the news itself points. 0 = neutral or unclear
  const GOOD = [/\bpartner(s|ed|ship)?\b/, /\bintegrat(es|ed|ion)\b/, /\badopts?\b|\badoption\b/, /\bapprov(es|ed|al)\b/, /\binflows?\b/, /\b(buys?|buying|bought|accumulat\w+|scoops?|acquires?)\b/, /\bbuybacks?\b|\bburns?\b/, /\b(launch(es|ed)?|introduces?|unveils?|rolls? out|goes live|debuts?|expands?|adds?|deploys?|ships|reopens?|demonstrates?)\b/, /\b(undervalued|triples?|doubles?|flips|earns?)\b/, /\bteams? up\b/, /\b(upgrade[ds]?|activat(es|ed))\b/, /\b(wins?|won|victory|dismiss(es|ed))\b/, /\b(raises|raised|secures?|invest(s|ed|ment)?)\b/, /\b(record|milestone|all-time high|tops|surpass(es|ed)|best day)\b/, /\b(lists|listing|listed)\b/, /\b(taps?|selects?|chooses?|powers?|backs|joins?|brings?|enables?)\b/, /\bbullish\b/, /\bconfirms? (its )?recovery\b/];
  const BAD = [/\b(hack(ed|er|ers)?|exploit(ed)?|breach|drain(s|ed)?|stolen|theft|phishing|scam|fraud)\b/, /\bdelist\w*/, /\b(lawsuit|sues?|sued|charges|charged|probe|investigat\w+|fined|ban(s|ned)?|crackdown)\b/, /\boutflows?\b/, /\b(sells?|sold|selling|sell-?off|dumps?|dumped|offloads?|slash(es|ed)|liquidat\w+|unloads?)\b/, /\bunlocks?\b/, /\b(leaves|abandons?|pauses?|paused|halts?|halted|suspends?|suspended|outage|delays?|delayed|shuts?|bankrupt\w*|unravels|cuts?)\b/, /\b(warns?|warning|fears?|risks?|worst|losses|concerns?|threat|trouble|struggl\w+|pressure|weak\w*|slowdown)\b/, /\bbearish\b|\bbear market\b/, /\b(replaces|replacing|moves? to replace)\b/];
  const UPW = /\b(ris(es|ing)|rose|rall(y|ies|ied)|jump(s|ed)?|surg(es|ed|ing)|gain(s|ed)?|climb(s|ed)?|soar(s|ed)?|spik(es|ed)|rebound(s|ed)?|reclaims?|outperform(s|ed)?|outpac\w+|advances?|up \d|bounces?|recovers?|buoyant|higher)\b/, DNW = /\b(falls?|fell|falling|drop(s|ped)?|slid(es?|ing)?|slips?|slipped|declin(es|ed|ing)|plung\w+|plummet\w*|tumbl\w+|crash(es|ed)?|sinks?|sank|retreats?|dips?|down \d|lower|los(es|t)|fizzles|rejects?|rejected|falters|erase)\b/;
  const UNSURE = /\?|^(what|why|how|can|could|will|is|are|does|should|which|when|where|who|3|5|top)\b|\bvs\.?( |$)|\bversus\b|\bexplained\b|\bif\b|\bwould need\b|\bprice targets?\b|\banalysis\b|\bcould\b|\bmay\b|\bwaiting\b/;
  // {v: -1, 0 or 1, price: true when it only reports a price move}. name = the token the row is about
  function headline(h, name) {
    const t = String(h).toLowerCase().replace(/[\u2019\u2018]/g, "'").replace(/\s+/g, ' ').trim(), n = String(name || '').toLowerCase();
    if (UNSURE.test(t)) return {v:0, price:false};
    // "X replaces LayerZero with Chainlink": bad for the one that is left, good for the one that is picked
    const sw = n && t.match(/\b(?:replac(?:es|ed|ing|e)|leav(?:es|ing)|ditch(?:es|ed)|switch(?:es|ed)? from) (.{2,60}?)(?: (?:with|for|to) (.{2,60}))?$/);
    if (sw) { if (sw[1].includes(n)) return {v:-1, price:false}; if (sw[2] && sw[2].includes(n)) return {v:1, price:false}; }
    if (n && t.includes(n + ' rival')) return {v:/\b(backs|teams?|invest\w*|raises|wins?)\b/.test(t) ? -1 : 0, price:false};
    if (/\b(eases?|easing|calms?|tempers?|despite)\b.*\b(fears?|concerns?|jitters|risks?|losses|threat)\b/.test(t)) return {v:UPW.test(t) ? 1 : 0, price:UPW.test(t)};
    const g = GOOD.filter(r => r.test(t)).length, b = BAD.filter(r => r.test(t)).length, u = UPW.test(t), d = DNW.test(t), move = u && !d ? 1 : d && !u ? -1 : 0;
    if (!g && !b) return {v:move, price:u || d};
    return {v:g > b ? 1 : b > g ? -1 : move, price:false};
  }
  // all headlines of a token from the last week. Price-move reports count half: the chart already says it
  function newsVote(list, now) { let s = 0, w = 0, good = 0, bad = 0; for (const x of list) { if (now - x.t > 7 * 864e5 || !x.v) continue; const k = x.price ? .5 : 1; s += x.v * k; w += k; if (x.v > 0) good++; else bad++; }
    return {good, bad, v:good + bad < 2 ? null : s / w >= .34 ? 1 : s / w <= -.34 ? -1 : 0}; }
  const api = {prep, votes, total, word, volJump, turn, bottom, headline, newsVote};
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SC = api;
})(typeof window !== 'undefined' ? window : globalThis);
