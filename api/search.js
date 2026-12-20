// Vercel serverless function: GET /api/search?q=...&page=1&sort=...
// Secrets come from Vercel environment variables, never from this file:
//   AE_APP_KEY, AE_APP_SECRET, AE_TRACKING_ID
const crypto = require("crypto");

const GATEWAY = "https://api-sg.aliexpress.com/sync";
const SORTS = new Set(["SALE_PRICE_ASC", "SALE_PRICE_DESC", "LAST_VOLUME_ASC", "LAST_VOLUME_DESC"]);

function sign(params, secret) {
  const base = Object.keys(params).sort().map((k) => k + params[k]).join("");
  return crypto.createHmac("sha256", secret).update(base, "utf8").digest("hex").toUpperCase();
}

module.exports = async (req, res) => {
  const { AE_APP_KEY, AE_APP_SECRET, AE_TRACKING_ID } = process.env;
  if (!AE_APP_KEY || !AE_APP_SECRET || !AE_TRACKING_ID) {
    return res.status(500).json({ error: "Server is missing AE_APP_KEY / AE_APP_SECRET / AE_TRACKING_ID" });
  }

  const q = String(req.query.q || "").trim().slice(0, 100);
  if (!q) return res.status(400).json({ error: "Missing q" });
  const page = Math.min(Math.max(parseInt(req.query.page, 10) || 1, 1), 50);
  const sort = SORTS.has(req.query.sort) ? req.query.sort : undefined;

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
    const r = await fetch(GATEWAY, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=utf-8" },
      body: new URLSearchParams(params).toString(),
    });
    const data = await r.json();

    if (data.error_response) {
      return res.status(502).json({ error: data.error_response.msg || "AliExpress error", code: data.error_response.code });
    }
    const result = data?.aliexpress_affiliate_product_query_response?.resp_result;
    if (!result || String(result.resp_code) !== "200") {
      return res.status(502).json({ error: result?.resp_msg || "Unexpected response", raw: data });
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

    res.setHeader("Cache-Control", "s-maxage=600, stale-while-revalidate=3600");
    return res.status(200).json({ total: result.result?.total_record_count || 0, page, products });
  } catch (e) {
    return res.status(502).json({ error: "Request to AliExpress failed" });
  }
};
