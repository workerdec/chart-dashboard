// Headlines for a coin, stock or market, from Bing News search and the feeds of crypto news sites. The page cannot read those itself (no CORS).
// Google News answers 503 to Cloudflare, so it is not used.
const TAIL = { coin: 'crypto', stock: 'stock', macro: '' };
const SITES = [['CoinDesk', 'https://www.coindesk.com/arc/outboundfeeds/rss/'], ['Cointelegraph', 'https://cointelegraph.com/rss'], ['Decrypt', 'https://decrypt.co/feed'], ['The Block', 'https://www.theblock.co/rss.xml'], ['CryptoSlate', 'https://cryptoslate.com/feed/']];
const ent = (s) => s.replace(/<!\[CDATA\[|\]\]>/g, '').replace(/&#(x?)([0-9a-f]+);/gi, (m, x, n) => { const c = parseInt(n, x ? 16 : 10); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ''; }).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').trim();
const pick = (x, tag) => { const m = x.match(new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)</' + tag + '>')); return m ? ent(m[1]) : ''; };
export const GUESS = /price (prediction|forecast|analysis|today|outlook)|\b(coin|stock|token) price,? (chart|live)|live price|price chart|how to buy|where to buy|could (hit|reach)|will .{3,40} (hit|reach|crash|surge|explode)|next (100x|bitcoin)|best (crypto|altcoin|coin|meme)s?\b|\bpresale\b|^prediction\b|prediction market$|\bprice at [a-z]{3,9} \d|screaming buy|no-brainer|worth in 20\d\d|\bturn(ed)? \$|millionaire|better buy|should you buy|[A-Z0-9]{2,10}\/(USDT|USD|FDUSD|BTC)\b/i;
// Bing links go through a redirect that carries the real address
// price tables and pages in other languages are not headlines
const PAGE = /\/(price|prices|quote|coins|digital-assets\/assets|markets\/(crypto|indices|stocks|commodities))\/|\/(it|es|de|fr|pt|tr|ru|id|vi|pl|nl|ja|ko)\//;
const real = (u) => { try { const x = new URL(u); return /(^|\.)bing\.com$/.test(x.hostname) ? x.searchParams.get('url') || '' : u; } catch { return ''; } };
export function parse(xml, names, site = '', since = 0) {
  const word = names.map((n) => new RegExp('(^|[^\\p{L}\\p{N}])' + n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^\\p{L}\\p{N}])', 'iu'));
  const items = []; let guesses = 0;
  for (const x of xml.match(/<item>[\s\S]*?<\/item>/g) || []) {
    const src = site || pick(x, 'News:Source') || pick(x, 'source'), t = Date.parse(pick(x, 'pubDate')), u = real(pick(x, 'link')); let h = pick(x, 'title');
    if (src && h.endsWith(' - ' + src)) h = h.slice(0, -src.length - 3);
    if (!h || !(t > 0) || t < since || t > Date.now() + 36e5 || !/^https:\/\//.test(u) || PAGE.test(u)) continue;
    const who = names.filter((_, i) => word[i].test(h)); if (!who.length) continue;
    if (GUESS.test(h)) { guesses++; continue; }
    items.push({ t, h: h.slice(0, 220), s: src.slice(0, 60), u, n: who });
  }
  return { items, guesses };
}
// all feeds as one list, newest first, every address once
export function merge(lists, names) {
  const seen = new Set(), items = lists.flatMap((l) => l.items).sort((a, b) => b.t - a.t).filter((x) => { const k = x.h.toLowerCase(); return !seen.has(x.u) && !seen.has(k) && seen.add(x.u) && seen.add(k); }), guesses = lists.reduce((s, l) => s + l.guesses, 0);
  const per = {};   // several names in one search: a loud one must not push the others out
  return { items: (names.length > 1 ? items.filter((x) => (per[x.n[0]] = (per[x.n[0]] || 0) + 1) <= 12) : items).slice(0, 60), guesses };
}
export async function news(req, cors, ctx) {
  const u = new URL(req.url), head = { ...cors, 'Access-Control-Allow-Origin': '*', 'content-type': 'application/json' };
  const k = u.searchParams.get('k') || 'coin', names = [...new Set((u.searchParams.get('n') || '').split('|').map((x) => x.trim()).filter(Boolean))].sort();
  if (!(k in TAIL) || !names.length || names.length > 12 || names.some((n) => !/^[\p{L}\p{N}][\p{L}\p{N} .&'-]{1,39}$/u.test(n))) return new Response('{"error":"bad request"}', { status: 400, headers: head });
  const send = (b) => new Response(b, { headers: { ...head, 'cache-control': 'public, max-age=300' } });
  const cache = caches.default, key = `https://news.cache/v2/${k}/${encodeURIComponent(names.join('|'))}`, hit = await cache.match(key + '/new');
  if (hit) return send(await hit.text());
  try {
    const since = Date.now() - (names.length > 1 ? 7 : 21) * 864e5;
    const get = async (url, n, site) => { const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; rss-reader)' }, signal: AbortSignal.timeout(8000), cf: { cacheTtl: 300, cacheEverything: true } }); if (!r.ok) throw new Error('news ' + r.status); const x = await r.text(); if (!/<(rss|feed)[\s>]/.test(x)) throw new Error('news: not a feed'); return parse(x, n, site, since); };
    const bing = (n, sort, first) => 'https://www.bing.com/news/search?format=rss&setlang=en-us&cc=us&mkt=en-us' + (sort ? '&qft=' + encodeURIComponent('sortbydate="1"') : '') + (first ? '&first=' + first : '') + '&q=' + encodeURIComponent(`"${n}" ${TAIL[k]}`.trim());
    const jobs = await Promise.allSettled([...names.map((n) => get(bing(n, true), names)), ...(names.length > 1 ? [] : [get(bing(names[0]), names), get(bing(names[0], true, 11), names), get(bing(names[0], false, 11), names)]), ...(k === 'coin' ? SITES.map(([site, url]) => get(url, names, site)) : [])]), good = jobs.filter((x) => x.status === 'fulfilled').map((x) => x.value);
    // without the search there are only a few general headlines: say it failed instead of showing half a list as whole
    if (!jobs.slice(0, names.length).some((x) => x.status === 'fulfilled')) throw jobs[0].reason;
    const body = JSON.stringify({ ...merge(good, names), at: Date.now() });
    const put = (kk, age) => cache.put(kk, new Response(body, { headers: { 'cache-control': `public, max-age=${age}` } }));
    ctx.waitUntil(Promise.all([put(key + '/new', 600), put(key + '/old', 86400)]));
    return send(body);
  } catch (e) {
    const old = await cache.match(key + '/old');   // the last good list beats an empty tab; `at` says how old it is
    if (old) return send(await old.text());
    return new Response(JSON.stringify({ error: String(e.message || e) }), { status: 502, headers: head });
  }
}
