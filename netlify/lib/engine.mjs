// Search engine layer on top of any number of sources.
// plan -> fetch from all sources in parallel -> merge/dedupe -> understand query -> score each item -> rank.
// No product-specific word lists: relevance comes from the structure of titles and statistics of the result pool.
import * as aliexpress from "./sources/aliexpress.mjs";

// To add or remove a data source, edit this list. Each must export name + search(); getByIds() is optional.
export const SOURCES = [aliexpress];

export const RELEVANCE_THRESHOLD = 0.7;

// ---------- text ----------
export function norm(s) {
  return (" " + String(s || "").toLowerCase() + " ")
    .replace(/\b(type|usb)[\s-]?c\b/g, "usbc")
    .replace(/[^a-z0-9\u0590-\u05ff]+/g, " ")
    .replace(/([a-z])(\d)/g, "$1 $2") // buds6 -> buds 6
    .replace(/(\d)([a-z])/g, "$1 $2") // 20000mah -> 20000 mah
    .replace(/\s+/g, " ");
}
// Function words only (English grammar, not product vocabulary).
const STOP = new Set(["for", "the", "and", "with", "of", "a", "an", "to", "in", "on", "by"]);
const words = (s) => norm(s).trim().split(" ").filter(Boolean);

// "X for Y" / "X compatible with Y": X is what the listing sells, Y is what it fits.
// These are the grammatical connectors sellers use; they say nothing about any product category.
const COMPAT = / (for|compatible with|compatible for|compatible|suitable for|suitable|fit for|fits|fit|designed for|replacement for|works with|applicable to|applicable for) /;
function splitRoles(t) {
  const m = t.match(COMPAT);
  if (!m) return { subject: t, object: " " };
  return { subject: t.slice(0, m.index + 1), object: t.slice(m.index + m[0].length - 1) };
}

// A query word is present if it's a title word, or two adjacent title words glued ("powerbank" ~ "power bank").
function presence(text, w) {
  if (text.includes(" " + w + " ")) return true;
  const ws = text.trim().split(" ");
  for (let i = 0; i < ws.length - 1; i++) if (ws[i] + ws[i + 1] === w) return true;
  return false;
}

// ---------- query understanding ----------
export function parseQuery(q) {
  const qt = [...new Set(words(q).filter((w) => !STOP.has(w)))];
  const numbers = qt.filter((w) => /\d/.test(w)); // model / size / capacity: must match exactly
  // The leading word of a 3+ word query is usually a brand or qualifier ("xiaomi redmi buds 6", "philips sonicare ...").
  // Listings often omit it, so it may be missing without failing the match.
  const optional = qt.length >= 3 && !/\d/.test(qt[0]) ? qt[0] : null;
  // If the query itself is "X for Y" style, the user wants the add-on.
  const { subject, object } = splitRoles(norm(q));
  return { q, tokens: qt, numbers, optional, explicitCompat: object.trim().length > 0, querySubject: words(subject), queryObject: words(object) };
}

// ---------- planner ----------
// Sampling the catalog from three directions: best sellers, cheapest, most expensive.
// Cheap and best-selling ends are dominated by add-ons; the real product (a console, a drone, an e-reader)
// is often only reachable from the expensive end. Found in blind test 1: Steam Deck and Kindle devices were in the
// catalog (looked up by id) but never retrieved by volume/price-ascending queries.
export function plan(q, mode) {
  const calls = [
    { keywords: q, sort: "LAST_VOLUME_DESC", page: 1 },
    { keywords: q, sort: "LAST_VOLUME_DESC", page: 2 },
    { keywords: q, sort: "SALE_PRICE_ASC", page: 1 },
    { keywords: q, sort: "SALE_PRICE_DESC", page: 1 },
  ];
  if (mode === "price") calls.push({ keywords: q, sort: "SALE_PRICE_ASC", page: 2 });
  return calls;
}

// ---------- fetch + merge ----------
export async function gather(q, mode) {
  const calls = plan(q, mode);
  const jobs = [];
  let n = 0;
  const stagger = () => new Promise((r) => setTimeout(r, 120 * n++)); // the gateway bans bursts
  for (const src of SOURCES) for (const c of calls) jobs.push(stagger().then(() => src.search(c)).catch((e) => ({ error: e.message })));
  const results = await Promise.all(jobs);
  // "The result is empty" just means a deep page had nothing left; not a failure.
  const errors = results.filter((r) => r && r.error && !/result is empty/i.test(r.error)).map((r) => r.error);
  const byKey = new Map();
  for (const r of results) {
    if (!Array.isArray(r)) continue;
    for (const it of r) {
      const k = it.source + ":" + it.id;
      if (!byKey.has(k)) byKey.set(k, it);
    }
  }
  if (!byKey.size && errors.length) throw new Error(errors[0]);
  return { items: [...byKey.values()], calls: jobs.length, errors };
}

export async function lookup(ids) {
  const out = [];
  for (const src of SOURCES) if (src.getByIds) out.push(...(await src.getByIds(ids)));
  return out;
}

// ---------- scoring ----------
const median = (a) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function score(items, pq) {
  const { tokens: qt, numbers, optional } = pq;
  const qset = new Set(qt);

  // Pass 1: keyword coverage and title roles.
  const scored = items.map((it) => {
    const t = norm(it.title);
    const { subject, object } = splitRoles(t);
    const inT = qt.filter((w) => presence(t, w));
    const inS = qt.filter((w) => presence(subject, w));
    const required = qt.filter((w) => w !== optional);
    const coverage = required.length ? required.filter((w) => inT.includes(w)).length / required.length : 1;
    // Word order / proximity: "dji mini 4 pro" should read as one phrase, not "Mini Bag for DJI Osmo Action 6 5 Pro 3 4".
    const tw = t.trim().split(" ");
    const pos = (w) => tw.reduce((a, x, i) => (x === w ? (a.push(i), a) : a), []);
    const near = (a, b, win) => pos(a).some((i) => pos(b).some((j) => j > i && j - i <= win));
    const pairs = [];
    for (let i = 0; i < qt.length - 1; i++) pairs.push([qt[i], qt[i + 1]]);
    const proximity = pairs.length ? pairs.filter(([a, b]) => near(a, b, 4)).length / pairs.length : 1;
    // A model number only counts when it sits next to a neighbour word from the query ("mini 4", "pi 5").
    const looseNumber = numbers.some((w) => {
      const i = qt.indexOf(w);
      const nb = [qt[i - 1], qt[i + 1]].filter(Boolean);
      return nb.length && !nb.some((b) => (qt.indexOf(b) < i ? near(b, w, 2) : near(w, b, 2)));
    });
    const missingNumber = numbers.some((w) => !presence(t, w)) || looseNumber;
    // role: does the listing sell the thing the query names, or something that fits it?
    // "Ear Tips for Redmi Buds 6" vs query "redmi buds 6": every query word the subject shares is repeated in the
    // "for ..." part, so the subject adds nothing of the query of its own => it sells something else, for the query thing.
    // "Mouse Feet for MX Master 3S" vs query "mouse feet mx master 3s": "mouse feet" is only in the subject => it IS the thing.
    const inO = qt.filter((w) => presence(object, w));
    const own = inS.filter((w) => !inO.includes(w));
    const role = inO.length && own.length === 0 ? "compatible" : "self";
    return { ...it, _t: t, _subject: subject, coverage, proximity, missingNumber, role, inS };
  });

  // Pass 2: learn, from this pool only, which words mark add-ons.
  // Listings already identified as "compatible" (X for <query>) show what the add-ons are called for this query.
  // A word common in their subjects and rare in "self" listings is an add-on marker, for this query only.
  const comp = scored.filter((x) => x.role === "compatible" && x.coverage >= 0.5);
  const self = scored.filter((x) => x.role === "self" && x.coverage === 1);
  const addonWords = new Set();
  if (comp.length >= 5 && self.length >= 3) {
    const df = (arr) => {
      const m = new Map();
      for (const x of arr) for (const w of new Set(words(x._subject))) m.set(w, (m.get(w) || 0) + 1);
      return m;
    };
    const dc = df(comp), ds = df(self);
    for (const [w, c] of dc) {
      if (qset.has(w) || STOP.has(w) || /\d/.test(w) || w.length < 3) continue;
      const pc = c / comp.length, ps = (ds.get(w) || 0) / self.length;
      if (pc >= 0.15 && pc > 3 * ps) addonWords.add(w);
    }
  }

  // Pass 3: confidence.
  for (const x of scored) {
    const why = [];
    let c = x.coverage * (0.6 + 0.4 * x.proximity);
    if (x.coverage < 1) why.push("partial-match");
    if (x.proximity < 1) why.push("words-scattered:" + Math.round(x.proximity * 100) + "%");
    if (x.missingNumber) { c *= 0.1; why.push("model-number-mismatch"); }
    if (x.role === "compatible") { c *= 0.2; why.push("fits-not-is"); }
    const addonHits = [...new Set(words(x._subject))].filter((w) => addonWords.has(w));
    if (x.role === "self" && addonHits.length) { c *= addonHits.length > 1 ? 0.25 : 0.5; why.push("addon-words:" + addonHits.join("/")); }
    x.confidence = Math.round(c * 100) / 100;
    x.why = why;
  }

  // Price sanity: flag (never hide) prices far below the typical relevant price.
  const strong = scored.filter((x) => x.confidence >= RELEVANCE_THRESHOLD && x.price > 0);
  const refPrice = median(strong.map((x) => x.price));
  for (const x of scored) {
    x.priceFlag = refPrice && x.price > 0 && x.price < refPrice * 0.35 ? "suspiciously-low" : null;
  }
  return { items: scored, refPrice, addonWords: [...addonWords] };
}

// ---------- rank ----------
// Relevance gate first; price only orders what passed the gate.
export function rank(items, mode) {
  const pass = items.filter((x) => x.confidence >= RELEVANCE_THRESHOLD);
  if (mode === "price") return pass.sort((a, b) => (a.price ?? 1e9) - (b.price ?? 1e9) || b.confidence - a.confidence);
  return pass.sort((a, b) => b.confidence - a.confidence || b.sold - a.sold);
}

// ---------- public API with a small warm-instance cache ----------
const cache = new Map();
const TTL = 10 * 60 * 1000;

export async function runSearch(q, mode) {
  const key = mode + "|" + q.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL) return hit.v;
  const t0 = Date.now();
  const pq = parseQuery(q);
  const { items, calls, errors } = await gather(q, mode);
  const s = score(items, pq);
  const ranked = rank(s.items, mode);
  const v = { ranked, all: s.items, pooled: items.length, calls, errors, refPrice: s.refPrice, addonWords: s.addonWords, query: pq, ms: Date.now() - t0 };
  cache.set(key, { t: Date.now(), v });
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return v;
}
