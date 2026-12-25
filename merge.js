// Joins the charts of two devices record by record: the newest change to each setting, symbol, indicator, alert and drawing
// wins, and deletions are remembered, so a PC and a phone can both change things without overwriting each other.
(function (root) {
  const LISTS = {watch:it => it.k === 'tv' ? 'tv:' + it.s : 'dex:' + it.c + ':' + it.p, ind:x => x.id, alerts:x => x.id};
  const OWN = new Set(['t', 'ft', 'rt', 'rx', 'orbLog', 'orbDel', ...Object.keys(LISTS)]);
  const J = x => JSON.stringify(x), copy = x => x === undefined ? undefined : JSON.parse(J(x));
  const cap = (o, n) => { const e = Object.entries(o); return e.length <= n ? o : Object.fromEntries(e.sort((a, b) => b[1] - a[1]).slice(0, n)); };
  const top = m => Math.max(0, ...Object.values(m.ft || {}), ...Object.values(m.rt || {}).flatMap(o => Object.values(o)), ...Object.values(m.rx || {}).flatMap(o => Object.values(o)));

  // give every setting and record a time. Data written by the older page (or never stamped) gets the time of the whole document.
  function normMeta(m) {
    const old = !m.ft || (m.t || 0) > top(m) + 1, t = m.t || 0;
    if (!m.ft) { m.ft = {}; m.rt = {}; m.rx = {}; }
    m.rt = m.rt || {}; m.rx = m.rx || {};
    for (const k of Object.keys(m)) if (!OWN.has(k) && (old || m.ft[k] == null)) m.ft[k] = old ? t : 0;
    for (const [L, id] of Object.entries(LISTS)) { const rt = m.rt[L] = m.rt[L] || {}, rx = m.rx[L] = m.rx[L] || {}, have = new Set();
      for (const x of m[L] || []) { const i = id(x); have.add(i); if (old || rt[i] == null) rt[i] = old ? t : 0; delete rx[i]; }
      for (const i of Object.keys(rt)) if (!have.has(i)) { rx[i] = Math.max(rx[i] || 0, old ? t : rt[i]); delete rt[i]; }
      if (old || m.ft[L] == null) m.ft[L] = old ? t : 0; }
    return m;
  }
  // what changed since the last look gets the time `now`; snap = the result of snapMeta before the change
  const snapMeta = m => { const s = {f:{}, r:{}}; for (const k of Object.keys(m)) if (!OWN.has(k)) s.f[k] = J(m[k]);
    for (const [L, id] of Object.entries(LISTS)) { s.r[L] = Object.fromEntries((m[L] || []).map(x => [id(x), J(x)])); s.f[L] = Object.keys(s.r[L]).join('\n'); } return s; };
  function stampMeta(m, snap, now) {
    const s = snapMeta(m); let any = false;
    for (const k of new Set([...Object.keys(s.f), ...Object.keys(snap.f)])) if (s.f[k] !== snap.f[k]) { m.ft[k] = now; any = true; }
    for (const L of Object.keys(LISTS)) { const a = snap.r[L] || {}, b = s.r[L], rt = m.rt[L] = m.rt[L] || {}, rx = m.rx[L] = m.rx[L] || {};
      for (const i of Object.keys(b)) if (a[i] !== b[i]) { rt[i] = Math.max(now, (rx[i] || 0) + 1); delete rx[i]; any = true; }
      for (const i of Object.keys(a)) if (!(i in b)) { rx[i] = Math.max(now, (rt[i] || 0) + 1); delete rt[i]; any = true; }
      m.rx[L] = cap(rx, 400); }
    if (any) m.t = Math.max(now, top(m)); return s;
  }
  // same two inputs in either order give the same records and the same order, so devices never play ping-pong
  function mergeRecs(a, b, ta, tb, xa, xb, id, lead) {
    const A = new Map(a.map(x => [id(x), x])), B = new Map(b.map(x => [id(x), x])), rt = {}, rx = {}, out = new Map();
    for (const i of new Set([...A.keys(), ...B.keys(), ...Object.keys(xa), ...Object.keys(xb)])) {
      const u = A.has(i) ? ta[i] || 0 : -1, v = B.has(i) ? tb[i] || 0 : -1, x = Math.max(xa[i] ?? -1, xb[i] ?? -1), n = Math.max(u, v);
      if (x >= n) { rx[i] = x; continue; }
      rt[i] = n; out.set(i, u > v || (u === v && (J(A.get(i)) || '') >= (J(B.get(i)) || '')) ? A.get(i) : B.get(i)); }
    const [P, Q] = lead ? [a, b] : [b, a], order = P.map(id).filter(i => out.has(i)), seen = new Set(order);
    Q.map(id).forEach((i, k, q) => { if (!out.has(i) || seen.has(i)) return; let at = order.length;   // next to the neighbour it had on the other device
      for (let j = k - 1; j >= 0; j--) { const p = order.indexOf(q[j]); if (p >= 0) { at = p + 1; break; } } order.splice(at, 0, i); seen.add(i); });
    return {list:order.map(i => out.get(i)), rt, rx};
  }
  function mergeMeta(a, b) {
    a = normMeta(copy(a)); b = normMeta(copy(b)); const m = {ft:{}, rt:{}, rx:{}};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { if (OWN.has(k)) continue; const u = k in a ? a.ft[k] || 0 : -1, v = k in b ? b.ft[k] || 0 : -1;
      m[k] = u > v || (u === v && (J(a[k]) || '') >= (J(b[k]) || '')) ? a[k] : b[k]; m.ft[k] = Math.max(u, v, 0); }
    for (const [L, id] of Object.entries(LISTS)) { const u = a.ft[L] || 0, v = b.ft[L] || 0, ka = J((a[L] || []).map(id)), kb = J((b[L] || []).map(id));
      const r = mergeRecs(a[L] || [], b[L] || [], a.rt[L], b.rt[L], a.rx[L], b.rx[L], id, u > v || (u === v && ka >= kb));
      m[L] = r.list; m.rt[L] = r.rt; m.rx[L] = cap(r.rx, 400); m.ft[L] = Math.max(u, v); }
    if (a.sets || b.sets) { const X = {}, best = new Map();   // saved sets: one by one, by name
      for (const o of [a.setsX, b.setsX]) for (const [n, t] of Object.entries(o || {})) X[n] = Math.max(X[n] || 0, t);
      for (const q of [...(a.sets || []), ...(b.sets || [])]) { const p = best.get(q.n), d = p ? (q.u || 0) - (p.u || 0) : 1; if (d > 0 || (d === 0 && J(q) > J(p))) best.set(q.n, q); }
      m.sets = [...best.values()].filter(q => !(X[q.n] >= (q.u || 0))).sort((p, q) => (p.u || 0) - (q.u || 0) || (p.n < q.n ? -1 : 1)).slice(-20); for (const q of m.sets) delete X[q.n]; m.setsX = cap(X, 100); }
    const del = [...new Set([...(b.orbDel || []), ...(a.orbDel || [])])].sort().slice(-300);
    m.orbDel = del; m.orbLog = [...new Map([...(b.orbLog || []), ...(a.orbLog || [])].map(x => [x.id, x])).values()].filter(x => !del.includes(x.id)).sort((x, y) => x.t - y.t || (x.id < y.id ? -1 : 1)).slice(-300);
    m.t = Math.max(a.t || 0, b.t || 0); return m;
  }

  // drawings of one symbol: {t, v:2, o:[{id, u, ...}], x:{id:deletedAt}}
  const hash = s => { let a = 5381, b = 52711; for (let i = 0; i < s.length; i++) { a = (a * 33 ^ s.charCodeAt(i)) >>> 0; b = (b * 31 + s.charCodeAt(i)) >>> 0; } return a.toString(36) + b.toString(36); };
  const body = o => { const {id, u, ...r} = o; return J(r); };
  function normDraws(d) {
    if (!d || !Array.isArray(d.o)) return {t:0, v:2, o:[], x:{}};
    const seen = new Set(), o = [];
    for (const r of d.o) { if (!r || typeof r.name !== 'string' || !Array.isArray(r.points)) continue; const q = {...r};
      if (typeof q.id !== 'string' || !q.id) { const base = 'h' + hash(body(q)); let n = base, k = 1; while (seen.has(n)) n = base + '_' + k++; q.id = n; }   // the same old drawing gets the same id on both devices
      if (seen.has(q.id)) continue; seen.add(q.id); if (!(q.u >= 0)) q.u = d.t || 0; o.push(q); }
    return {t:d.t || 0, v:2, o, x:d.x && typeof d.x === 'object' ? {...d.x} : {}};
  }
  // list = the drawings as they are now (with ids); returns the next stored state
  function nextDraws(prev, list, now) {
    prev = normDraws(prev); const was = new Map(prev.o.map(r => [r.id, r])), x = {...prev.x}, ids = new Set(list.map(r => r.id));
    const o = list.map(r => { const p = was.get(r.id); if (p && body(p) === body(r)) return p; const u = Math.max(now, (x[r.id] || 0) + 1, p ? p.u + 1 : 0); delete x[r.id]; return {...r, u}; });
    for (const p of prev.o) if (!ids.has(p.id)) x[p.id] = Math.max(now, p.u + 1);
    return {t:now, v:2, o, x:cap(x, 300)};
  }
  function mergeDraws(a, b) {
    const la = a && a.v !== 2, lb = b && b.v !== 2;
    if (!a) return normDraws(b); if (!b) return normDraws(a);
    if ((la || lb) && (la ? a : b).t !== (la ? b : a).t) {   // one side comes from the older page, which kept no deletions: the newer list wins, like before
      const [N, O] = (a.t || 0) > (b.t || 0) ? [a, b] : [b, a];
      if (N.v !== 2 || O.v !== 2) { const n = normDraws(N), o = normDraws(O), keep = new Set(n.o.map(r => r.id)), x = {...o.x, ...n.x}; for (const r of o.o) if (!keep.has(r.id)) x[r.id] = Math.max(n.t, r.u); for (const i of keep) delete x[i]; return {...n, x:cap(x, 300)}; } }
    a = normDraws(a); b = normDraws(b); const T = d => Object.fromEntries(d.o.map(r => [r.id, r.u]));
    const r = mergeRecs(a.o, b.o, T(a), T(b), a.x, b.x, q => q.id, a.t > b.t || (a.t === b.t && J(a.o) >= J(b.o)));
    return {t:Math.max(a.t, b.t), v:2, o:r.list, x:cap(r.rx, 300)};
  }
  const flat = o => o && typeof o === 'object' && !Array.isArray(o) ? '{' + Object.keys(o).filter(k => o[k] !== undefined).sort().map(k => k + ':' + flat(o[k])).join() + '}' : Array.isArray(o) ? '[' + o.map(flat).join() + ']' : J(o) + '';
  const same = (a, b) => flat(a) === flat(b);
  // A device can still have the page from before this version open. That page uploads its whole copy: no ids, no times, no deletions, and
  // without the tools it does not know. `base` is what was in the store when this device last looked; the difference is what the old page really changed.
  const SEEN = 6e5;   // an open old page reads the store about every minute: only what is clearly older can have been deleted there on purpose (when in doubt a drawing is kept)
  const NEWER = new Set(['regression', 'pitchfork', 'vprofile', 'STOCH', 'MFI', 'DRAWDOWN', 'RELSTR', 'FUNDING', 'NETBUY', 'PERPVOL', 'RVOL', 'VOLRANK', 'PREVLVL']);
  const place = o => flat([o.name, (o.points || []).map(p => [p.timestamp, p.value]), o.extendData]);
  function foldDraws(b, dead, d, mine) {
    const T = d.t || 0, have = new Map(), o = [], x = {...(b ? b.x : {})}, left = new Set(b ? b.o.map(r => r.id) : []);
    for (const r of [...(b ? b.o : []), ...(mine ? normDraws(mine).o : [])]) { const k = place(r), a = have.get(k) || []; if (!a.some(q => q.id === r.id)) a.push(r); have.set(k, a); }
    for (const r of d.o) { if (!r || typeof r.name !== 'string' || !Array.isArray(r.points)) continue; const k = place(r), a = have.get(k) || [], i = Math.max(0, a.findIndex(q => left.has(q.id))), q = a.splice(i, 1)[0];
      if (q) { left.delete(q.id); o.push(flat([q.styles, !!q.lock]) === flat([r.styles, !!r.lock]) ? q : {...q, styles:r.styles, lock:r.lock, u:T}); }
      else if (!(dead && T < dead[k] + SEEN)) o.push({...r, id:undefined, u:undefined}); }
    if (b) for (const r of b.o) if (left.has(r.id)) { if (!NEWER.has(r.name) && r.u < T - SEEN) x[r.id] = T; else o.push(r); }
    return normDraws({t:T, o:o.map(r => { const q = {...r}; if (q.id === undefined) delete q.id; if (q.u === undefined) delete q.u; return q; }), x});
  }
  function foldMeta(b, m) {
    m = copy(m); const T = m.t || 0; m.ft = {}; m.rt = {}; m.rx = {};
    for (const k of Object.keys(m)) if (!OWN.has(k)) m.ft[k] = k in b && same(b[k], m[k]) ? b.ft[k] || 0 : T;
    for (const [L, id] of Object.entries(LISTS)) { const was = new Map((b[L] || []).map(x => [id(x), x])), bt = b.rt[L] || {}, rt = m.rt[L] = {}, rx = m.rx[L] = {...b.rx[L]}, out = [];
      for (const x of m[L] || []) { const i = id(x); if (rx[i] != null) { if (T < rx[i] + SEEN) continue; delete rx[i]; } rt[i] = was.has(i) && same(was.get(i), x) ? bt[i] || 0 : T; out.push(x); }
      const ids = new Set(out.map(id)); for (const [i, x] of was) if (!ids.has(i)) { if (!NEWER.has(x.n) && (bt[i] || 0) < T - SEEN) rx[i] = T; else { rt[i] = bt[i] || 0; out.push(x); } }
      m.ft[L] = J(out.map(id)) === J([...was.keys()]) ? b.ft[L] || 0 : T; m[L] = out; }
    return m;
  }
  const oldMeta = m => !m.ft || (m.t || 0) > top(m) + 1;
  // what is in the store now, plus where recently deleted drawings were
  function nextBase(prev, st, now) {
    const dead = {}, gone = (prev && prev.dead) || {}, draws = copy(st.draws);
    for (const k of new Set([...Object.keys(gone), ...Object.keys((prev && prev.draws) || {})])) { const g = Object.fromEntries(Object.entries(gone[k] || {}).filter(e => e[1] > now - 6048e5)), d = draws[k];
      for (const r of (prev.draws && prev.draws[k] || {o:[]}).o) if (d && d.x[r.id] != null) g[place(r)] = d.x[r.id];
      if (Object.keys(g).length) dead[k] = cap(g, 100); }
    return {meta:copy(st.meta), draws, dead};
  }
  function mergeState(l, r, base) {   // {meta, draws} + which side is behind
    let was = 0;   // the joined copy is dated just after the old page's one, so that page reads it instead of writing over it again
    if (base && base.meta && base.draws) { r = {...r};
      if (r.meta && oldMeta(r.meta)) { was = r.meta.t || 0; r.meta = foldMeta(base.meta, r.meta); }
      if (r.draws && typeof r.draws === 'object') { r.draws = {...r.draws}; for (const [k, d] of Object.entries(r.draws)) if (d && d.v !== 2 && Array.isArray(d.o)) r.draws[k] = {...foldDraws(base.draws[k], base.dead && base.dead[k], d, l.draws && l.draws[k]), was:1}; } }
    const meta = r.meta ? mergeMeta(l.meta, r.meta) : normMeta(copy(l.meta)), draws = {}, moved = []; if (was) meta.t = Math.max(meta.t, was + 1);
    const ld = l.draws || {}, rd = r.draws && typeof r.draws === 'object' ? r.draws : {}; let push = !r.meta || !same(meta, r.meta);
    for (const k of new Set([...Object.keys(ld), ...Object.keys(rd)])) { draws[k] = mergeDraws(ld[k], rd[k]); if (rd[k] && rd[k].was) draws[k].t = Math.max(draws[k].t, rd[k].t + 1); if (!same(draws[k].o, normDraws(ld[k]).o)) moved.push(k); if (!rd[k] || !same(draws[k], rd[k])) push = true; }   // a copy from the old page (`was`) is always written back in the new form
    const seen = m => ({...m, tf:0, ft:{...m.ft, tf:0}});   // each device keeps its own timeframe on screen
    return {meta, draws, moved, metaMoved:!same(seen(meta), seen(normMeta(copy(l.meta)))), push};
  }
  // The page before this one drops indicators it does not know and would then delete them everywhere. In the stored copy they travel in
  // a field of their own (`indX`), which that page passes on untouched.
  const LATE = new Set(['DRAWDOWN', 'RELSTR', 'FUNDING', 'NETBUY', 'PERPVOL', 'RVOL', 'VOLRANK', 'PREVLVL']);
  function pack(m) { m = copy(m); const rt = (m.rt && m.rt.ind) || {}, l = []; m.ind = (m.ind || []).filter((x, i) => { if (!LATE.has(x.n)) return true; l.push({i, u:rt[x.id] || 0, x}); delete rt[x.id]; return false; });
    m.indX = l; if (m.ft) m.ft.indX = m.t || 0; return m; }
  function unpack(m) { if (!m || !Array.isArray(m.indX)) return m; m = copy(m); const l = m.indX; delete m.indX; if (m.ft) delete m.ft.indX; m.ind = m.ind || [];
    for (const e of l) if (e && e.x && !m.ind.some(x => x.id === e.x.id)) { m.ind.splice(Math.min(e.i, m.ind.length), 0, e.x); if (m.rt) (m.rt.ind = m.rt.ind || {})[e.x.id] = e.u; } return m; }
  const api = {pack, unpack, normMeta, snapMeta, stampMeta, mergeMeta, normDraws, nextDraws, mergeDraws, mergeState, nextBase, same};
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.CS = api;
})(typeof window !== 'undefined' ? window : globalThis);
