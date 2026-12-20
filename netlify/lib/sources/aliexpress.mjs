// Source adapter: AliExpress Affiliate API (official).
// Every source exposes: name, search({ keywords, sort, page }) -> Promise<Item[]>
// Item: { source, id, title, image, price, originalPrice, currency, discount, rating, sold, shop, link, categoryId, categoryName, topCategoryId }
import crypto from "node:crypto";

const GATEWAY = "https://api-sg.aliexpress.com/sync";
export const name = "aliexpress";

function env() {
  const key = (process.env.AE_APP_KEY || "").trim();
  const secret = (process.env.AE_APP_SECRET || "").trim();
  const tracking = (process.env.AE_TRACKING_ID || "").trim();
  if (!key || !secret || !tracking) throw new Error("Server is missing AE_APP_KEY / AE_APP_SECRET / AE_TRACKING_ID");
  return { key, secret, tracking };
}

function sign(params, secret) {
  const base = Object.keys(params).sort().map((k) => k + params[k]).join("");
  return crypto.createHmac("sha256", secret).update(base, "utf8").digest("hex").toUpperCase();
}

const num = (v) => {
  const n = parseFloat(String(v ?? "").replace(/[^0-9.]/g, ""));
  return Number.isFinite(n) ? n : null;
};

export async function search({ keywords, sort = "LAST_VOLUME_DESC", page = 1 }) {
  const { key, secret, tracking } = env();
  const params = {
    app_key: key,
    method: "aliexpress.affiliate.product.query",
    sign_method: "sha256",
    timestamp: String(Date.now()),
    keywords,
    tracking_id: tracking,
    target_currency: "ILS",
    target_language: "EN",
    ship_to_country: "IL",
    page_no: String(page),
    page_size: "50",
    sort,
  };
  params.sign = sign(params, secret);

  const r = await fetch(GATEWAY + "?" + new URLSearchParams(params).toString());
  const data = await r.json();
  if (data.error_response) throw new Error(data.error_response.msg || "AliExpress error");
  const result = data?.aliexpress_affiliate_product_query_response?.resp_result;
  if (!result || String(result.resp_code) !== "200") throw new Error(result?.resp_msg || "Unexpected AliExpress response");

  return (result.result?.products?.product || []).map((p) => ({
    source: name,
    id: String(p.product_id),
    title: p.product_title || "",
    image: p.product_main_image_url,
    price: num(p.target_sale_price),
    originalPrice: num(p.target_original_price),
    currency: p.target_sale_price_currency || "ILS",
    discount: p.discount,
    rating: p.evaluate_rate,
    sold: num(p.lastest_volume) || 0,
    shop: p.shop_name,
    link: p.promotion_link || p.product_detail_url,
    categoryId: p.second_level_category_id ? String(p.second_level_category_id) : null,
    categoryName: p.second_level_category_name || null,
    topCategoryId: p.first_level_category_id ? String(p.first_level_category_id) : null,
  }));
}
