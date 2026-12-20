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

// The gateway bans bursts for ~1s ("Api access frequency exceeds the limit"), so retry with backoff.
async function call(method, extra, attempt = 0) {
  try {
    return await callOnce(method, extra);
  } catch (e) {
    if (attempt < 3 && /frequency exceeds/i.test(e.message)) {
      await new Promise((r) => setTimeout(r, 400 * 2 ** attempt + Math.random() * 300));
      return call(method, extra, attempt + 1);
    }
    throw e;
  }
}

async function callOnce(method, extra) {
  const { key, secret, tracking } = env();
  const params = { app_key: key, method, sign_method: "sha256", timestamp: String(Date.now()), tracking_id: tracking, target_currency: "ILS", target_language: "EN", ...extra };
  params.sign = sign(params, secret);
  const r = await fetch(GATEWAY + "?" + new URLSearchParams(params).toString());
  const data = await r.json();
  if (data.error_response) throw new Error(data.error_response.msg || "AliExpress error");
  const result = data?.[method.replace(/\./g, "_") + "_response"]?.resp_result;
  if (!result || String(result.resp_code) !== "200") throw new Error(result?.resp_msg || "Unexpected AliExpress response");
  return result.result?.products?.product || [];
}

export async function search({ keywords, sort = "LAST_VOLUME_DESC", page = 1 }) {
  const list = await call("aliexpress.affiliate.product.query", { keywords, ship_to_country: "IL", page_no: String(page), page_size: "50", sort });
  return list.map(toItem);
}

// Products outside the affiliate program are simply absent from the answer.
export async function getByIds(ids) {
  const out = [];
  for (let i = 0; i < ids.length; i += 20) {
    const chunk = ids.slice(i, i + 20).join(",");
    try {
      out.push(...(await call("aliexpress.affiliate.productdetail.get", { product_ids: chunk, country: "IL" })).map(toItem));
    } catch (e) {
      if (!/empty/i.test(e.message)) throw e; // none of this chunk is in the affiliate program
    }
  }
  return out;
}

function toItem(p) {
  return {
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
    // What this source can and cannot tell us about the price (shown to the user, never hidden).
    priceIsFrom: true, // one price per listing = the cheapest variant; the exact variant may cost more
    shippingKnown: false, // the affiliate API returns no shipping cost
  };
}
