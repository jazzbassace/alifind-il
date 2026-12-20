// Search engine layer on top of any number of sources.
// plan -> fetch from all sources in parallel -> merge/dedupe -> classify -> rank.
// Ranking is our own; the order a source returns is never trusted.
import * as aliexpress from "./sources/aliexpress.mjs";

// To add or remove a data source, edit this list. Each must export name + search().
export const SOURCES = [aliexpress];

// ---------- text normalization ----------
export function norm(s) {
  return (" " + String(s || "").toLowerCase() + " ")
    .replace(/\b(type|usb)[\s-]?c\b/g, "usbc")
    .replace(/[^a-z0-9\u0590-\u05ff]+/g, " ")
    .replace(/([a-z])(\d)/g, "$1 $2") // buds6 -> buds 6
    .replace(/(\d)([a-z])/g, "$1 $2") // 20000mah -> 20000 mah
    .replace(/\s+/g, " ");
}
const STOP = new Set(["for", "the", "and", "with", "of", "a", "an", "new", "original", "best"]);
const tokens = (q) => [...new Set(norm(q).trim().split(" ").filter((w) => w && !STOP.has(w)))];
const has = (normTitle, tok) => normTitle.includes(" " + tok + " ");

// Words that mark an add-on / spare part rather than the product itself.
// A word is ignored when the user searched for it (e.g. "iphone case").
// Only strong signals: words like "cable" or "battery" appear in real product titles too.
const ACCESSORY_WORDS = [
  "case", "cases", "funda", "capa", "cover", "covers", "silicone", "protective", "protector", "shell", "skin", "sleeve",
  "tips", "eartips", "hooks", "hook", "earhook", "pads", "cushion", "cushions",
  "replacement", "spare", "parts", "repair", "holder", "mount", "bracket", "clip", "clips",
  "strap", "straps", "sticker", "stickers", "decal", "decals", "film", "pouch", "reflector", "valve", "lever",
];
const ACCESSORY_LEAD = /^ (for|suitable|compatible|fit|fits|fitting) /;

// "Silicone Case for Anker Power Bank" -> accessory word before the product words.
// "Bike Light Mount Bracket" / "... 20000mAh Silicone Case" -> accessory word right after them.
function isAccessory(t, qset, accSet) {
  if (ACCESSORY_LEAD.test(t)) return true;
  const w = t.trim().split(" ");
  const qIdx = [], aIdx = [];
  w.forEach((x, i) => { if (qset.has(x)) qIdx.push(i); if (accSet.has(x)) aIdx.push(i); });
  if (!aIdx.length) return false;
  if (!qIdx.length) return true;
  const firstQ = qIdx[0], lastQ = qIdx[qIdx.length - 1];
  return aIdx.some((a) => a < firstQ || (a > lastQ && a - lastQ <= 2));
}

// ---------- planner ----------
// Several phrasings and sort orders, so one commercial ranking can't hide the real product.
export function plan(q, mode) {
  const calls = [
    { keywords: q, sort: "LAST_VOLUME_DESC", page: 1 },
    { keywords: q, sort: "LAST_VOLUME_DESC", page: 2 },
    { keywords: q, sort: "SALE_PRICE_ASC", page: 1 },
  ];
  if (mode === "price") calls.push({ keywords: q, sort: "SALE_PRICE_ASC", page: 2 });
  const alt = q.match(/\b(usb[\s-]?c|type[\s-]?c)\b/i)
    ? q.replace(/\b(usb[\s-]?c)\b/i, "type c").replace(/\btype[\s-]?c\b(?!.*type c)/i, "usb c")
    : null;
  if (alt && alt.toLowerCase() !== q.toLowerCase()) calls.push({ keywords: alt, sort: "LAST_VOLUME_DESC", page: 1 });
  return calls;
}

// ---------- fetch + merge ----------
export async function gather(q, mode) {
  const calls = plan(q, mode);
  const jobs = [];
  for (const src of SOURCES) for (const c of calls) jobs.push(src.search(c).catch((e) => ({ error: e.message })));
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

// ---------- classify ----------
const median = (a) => {
  if (!a.length) return 0;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export function classify(items, q) {
  const qt = tokens(q);
  const qset = new Set(qt);
  const accSet = new Set(ACCESSORY_WORDS.filter((w) => !qset.has(w)));
  const queryIsAccessory = ACCESSORY_WORDS.some((w) => qset.has(w));

  const out = items.map((it) => {
    const t = norm(it.title);
    const hit = qt.filter((w) => has(t, w)).length;
    const match = qt.length ? hit / qt.length : 1;
    const missingNumber = qt.some((w) => /\d/.test(w) && !has(t, w)); // model/size numbers must match exactly
    const accessory = !queryIsAccessory && isAccessory(t, qset, accSet);
    return { ...it, _t: t, match, missingNumber, accessory, reasons: [] };
  });

  // The product's own category = the dominant category among clean, full matches.
  const core = out.filter((x) => x.match === 1 && !x.missingNumber && !x.accessory);
  const votes = new Map();
  for (const x of core) if (x.categoryId) votes.set(x.categoryId, (votes.get(x.categoryId) || 0) + 1 + Math.log10(1 + x.sold));
  let mainCat = null, best = 0, totalVotes = 0;
  for (const [c, v] of votes) { totalVotes += v; if (v > best) { best = v; mainCat = c; } }
  if (best < totalVotes * 0.35) mainCat = null; // no clear winner: don't filter by category
  // Sellers file the same product under sibling categories, so only a different top-level category counts.
  const mainTop = mainCat ? (core.find((x) => x.categoryId === mainCat) || {}).topCategoryId : null;

  // Suspiciously cheap = likely a part, accessory or a teaser variant.
  const refPrice = median(core.filter((x) => !mainTop || x.topCategoryId === mainTop).map((x) => x.price).filter((p) => p > 0));

  // Long queries: one missing plain word (often the brand, e.g. "xiaomi" in "Redmi Buds 6") is fine.
  const minMatch = qt.length >= 3 ? (qt.length - 1) / qt.length : 1;
  for (const x of out) {
    if (x.match < minMatch) x.reasons.push("partial-match");
    if (x.missingNumber) x.reasons.push("model-number-mismatch");
    if (x.accessory) x.reasons.push("accessory");
    if (mainTop && x.topCategoryId && x.topCategoryId !== mainTop) x.reasons.push("other-category");
    if (refPrice && x.price && x.price < refPrice * 0.25) x.reasons.push("price-outlier");
    x.relevant = x.reasons.length === 0;
  }
  return { items: out, mainCat, refPrice };
}

// ---------- rank ----------
export function rank(classified, mode) {
  const { items } = classified;
  const byPopular = (a, b) => b.sold - a.sold || (a.price ?? 1e9) - (b.price ?? 1e9);
  const byPrice = (a, b) => (a.price ?? 1e9) - (b.price ?? 1e9) || b.sold - a.sold;
  const cmp = mode === "price" ? byPrice : byPopular;

  let list = items.filter((x) => x.relevant).sort(cmp);
  if (list.length < 6) {
    // Too strict for this query: allow partial matches but still never accessories or wrong model numbers.
    const extra = items
      .filter((x) => !x.relevant && !x.accessory && !x.missingNumber && x.match >= 0.6)
      .sort((a, b) => b.match - a.match || cmp(a, b));
    list = list.concat(extra);
  }
  return list;
}

// ---------- public API with a small warm-instance cache ----------
const cache = new Map();
const TTL = 10 * 60 * 1000;

export async function runSearch(q, mode) {
  const key = mode + "|" + q.toLowerCase();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL) return hit.v;
  const t0 = Date.now();
  const { items, calls, errors } = await gather(q, mode);
  const classified = classify(items, q);
  const ranked = rank(classified, mode);
  const v = { ranked, all: classified.items, pooled: items.length, calls, errors, mainCat: classified.mainCat, refPrice: classified.refPrice, ms: Date.now() - t0 };
  cache.set(key, { t: Date.now(), v });
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return v;
}
