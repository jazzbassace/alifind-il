// Netlify Function: GET /api/v2/search?q=...&page=1&sort=&debug=1|2
//                   GET /api/v2/search?ids=100500...,100500...   (lookup by product id)
// Hybrid engine (netlify/lib/engine.mjs): several queries in parallel, merged, scored and ranked by us.
// sort: "" = best match, "SALE_PRICE_ASC" = cheapest among results that passed the relevance threshold.
import { runSearch, lookup, RELEVANCE_THRESHOLD } from "../lib/engine.mjs";

const PAGE = 24;
const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...headers } });

const out = (x) => ({
  id: x.id, title: x.title, image: x.image, price: x.price, originalPrice: x.originalPrice, currency: x.currency,
  discount: x.discount, rating: x.rating, sold: x.sold, shop: x.shop, link: x.link, source: x.source,
  confidence: x.confidence, priceFlag: x.priceFlag || null, priceIsFrom: x.priceIsFrom, shippingKnown: x.shippingKnown,
});
const dbg = (x) => ({ id: x.id, price: x.price, conf: x.confidence, role: x.role, why: x.why, flag: x.priceFlag, cat: x.categoryName, title: x.title });

export default async (req) => {
  const url = new URL(req.url);

  const ids = (url.searchParams.get("ids") || "").split(",").map((s) => s.trim()).filter((s) => /^\d{6,20}$/.test(s)).slice(0, 100);
  if (ids.length) {
    try {
      const found = await lookup(ids);
      const have = new Set(found.map((x) => x.id));
      return json(200, { requested: ids.length, found: found.length, missing: ids.filter((i) => !have.has(i)), products: found.map(out) });
    } catch (e) {
      return json(502, { error: e.message || "Lookup failed" });
    }
  }

  const q = (url.searchParams.get("q") || "").trim().slice(0, 100);
  if (!q) return json(400, { error: "Missing q" });
  const page = Math.min(Math.max(parseInt(url.searchParams.get("page"), 10) || 1, 1), 20);
  const mode = url.searchParams.get("sort") === "SALE_PRICE_ASC" ? "price" : "popular";
  const debug = url.searchParams.get("debug");

  try {
    const r = await runSearch(q, mode);
    const slice = r.ranked.slice((page - 1) * PAGE, page * PAGE);
    const body = { total: r.ranked.length, page, products: slice.map(out), hasMore: page * PAGE < r.ranked.length, threshold: RELEVANCE_THRESHOLD };
    if (debug) {
      body.debug = { pooled: r.pooled, calls: r.calls, errors: r.errors, ms: r.ms, refPrice: r.refPrice, addonWords: r.addonWords, query: r.query, shown: slice.map(dbg) };
      body.debug.rejected = r.all.filter((x) => x.confidence < RELEVANCE_THRESHOLD).slice(0, debug === "2" ? 500 : 40).map(dbg);
      if (debug === "2") body.debug.all = r.all.map(dbg);
    }
    return json(200, body, debug ? { "Cache-Control": "no-store" } : { "Netlify-CDN-Cache-Control": "public, s-maxage=600, stale-while-revalidate=3600" });
  } catch (e) {
    return json(502, { error: e.message || "Search failed" });
  }
};

export const config = { path: "/api/v2/search" };
