// Netlify Function: GET /api/v2/search?q=...&page=1&sort=&debug=1
// Hybrid engine: several queries in parallel, merged, classified and ranked by us (netlify/lib/engine.mjs).
// sort: "" = most popular relevant, "SALE_PRICE_ASC" = cheapest relevant.
import { runSearch } from "../lib/engine.mjs";

const PAGE = 24;
const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...headers } });

const out = (x) => ({
  id: x.id, title: x.title, image: x.image, price: x.price, originalPrice: x.originalPrice, currency: x.currency,
  discount: x.discount, rating: x.rating, sold: x.sold, shop: x.shop, link: x.link, source: x.source,
});

export default async (req) => {
  const url = new URL(req.url);
  const q = (url.searchParams.get("q") || "").trim().slice(0, 100);
  if (!q) return json(400, { error: "Missing q" });
  const page = Math.min(Math.max(parseInt(url.searchParams.get("page"), 10) || 1, 1), 20);
  const mode = url.searchParams.get("sort") === "SALE_PRICE_ASC" ? "price" : "popular";
  const debug = url.searchParams.get("debug") === "1";

  try {
    const r = await runSearch(q, mode);
    const slice = r.ranked.slice((page - 1) * PAGE, page * PAGE);
    const body = { total: r.ranked.length, page, products: slice.map(out), hasMore: page * PAGE < r.ranked.length };
    if (debug) {
      body.debug = {
        pooled: r.pooled, calls: r.calls, errors: r.errors, ms: r.ms, mainCat: r.mainCat, refPrice: r.refPrice,
        rejected: r.all.filter((x) => !r.ranked.includes(x)).slice(0, 60).map((x) => ({ id: x.id, price: x.price, cat: x.categoryName, why: x.reasons, title: x.title.slice(0, 90) })),
        shown: slice.map((x) => ({ id: x.id, price: x.price, cat: x.categoryName, why: x.reasons, title: x.title.slice(0, 90) })),
      };
    }
    return json(200, body, debug ? { "Cache-Control": "no-store" } : { "Netlify-CDN-Cache-Control": "public, s-maxage=600, stale-while-revalidate=3600" });
  } catch (e) {
    return json(502, { error: e.message || "Search failed" });
  }
};

export const config = { path: "/api/v2/search" };
