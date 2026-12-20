// Netlify Function: GET /api/search?q=...&page=1&sort=...
// Secrets come from Netlify environment variables, never from this file:
//   AE_APP_KEY, AE_APP_SECRET, AE_TRACKING_ID
import crypto from "node:crypto";

const GATEWAY = "https://api-sg.aliexpress.com/sync";
const SORTS = new Set(["SALE_PRICE_ASC", "SALE_PRICE_DESC", "LAST_VOLUME_ASC", "LAST_VOLUME_DESC"]);

const json = (status, body, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json; charset=utf-8", ...headers } });

function sign(params, secret) {
  const base = Object.keys(params).sort().map((k) => k + params[k]).join("");
  return crypto.createHmac("sha256", secret).update(base, "utf8").digest("hex").toUpperCase();
}

export default async (req) => {
  const AE_APP_KEY = (process.env.AE_APP_KEY || "").trim();
  const AE_APP_SECRET = (process.env.AE_APP_SECRET || "").trim();
  const AE_TRACKING_ID = (process.env.AE_TRACKING_ID || "").trim();
  if (!AE_APP_KEY || !AE_APP_SECRET || !AE_TRACKING_ID) {
    return json(500, { error: "Server is missing AE_APP_KEY / AE_APP_SECRET / AE_TRACKING_ID" });
  }

  const url = new URL(req.url);
  const q = (url.searchParams.get("q") || "").trim().slice(0, 100);
  if (!q) return json(400, { error: "Missing q" });
  const page = Math.min(Math.max(parseInt(url.searchParams.get("page"), 10) || 1, 1), 50);
  const sortIn = url.searchParams.get("sort");
  const sort = SORTS.has(sortIn) ? sortIn : undefined;

  const params = {
    app_key: AE_APP_KEY,
    method: "aliexpress.affiliate.product.query",
    sign_method: "sha256",
    timestamp: String(Date.now()),
    keywords: q,
    tracking_id: AE_TRACKING_ID,
    target_currency: "ILS",
    target_language: "EN",
    ship_to_country: "IL",
    page_no: String(page),
    page_size: "20",
  };
  if (sort) params.sort = sort;
  params.sign = sign(params, AE_APP_SECRET);

  try {
    const r = await fetch(GATEWAY + "?" + new URLSearchParams(params).toString());
    const data = await r.json();

    if (data.error_response) {
      return json(502, { error: data.error_response.msg || "AliExpress error", code: data.error_response.code });
    }
    const result = data?.aliexpress_affiliate_product_query_response?.resp_result;
    if (!result || String(result.resp_code) !== "200") {
      return json(502, { error: result?.resp_msg || "Unexpected response", raw: data });
    }

    const list = result.result?.products?.product || [];
    const products = list.map((p) => ({
      id: p.product_id,
      title: p.product_title,
      image: p.product_main_image_url,
      price: p.target_sale_price,
      originalPrice: p.target_original_price,
      currency: p.target_sale_price_currency || "ILS",
      discount: p.discount,
      rating: p.evaluate_rate,
      sold: p.lastest_volume,
      shop: p.shop_name,
      link: p.promotion_link || p.product_detail_url,
    }));

    return json(
      200,
      { total: result.result?.total_record_count || 0, page, products },
      { "Netlify-CDN-Cache-Control": "public, s-maxage=600, stale-while-revalidate=3600" }
    );
  } catch (e) {
    return json(502, { error: "Request to AliExpress failed" });
  }
};

export const config = { path: "/api/search" };
