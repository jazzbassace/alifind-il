// TEMPORARY research endpoint: GET /api/probe?method=<short>&<params...>
// Read-only methods only. Returns the raw gateway JSON. Remove after research.
import crypto from "node:crypto";

const GATEWAY = "https://api-sg.aliexpress.com/sync";
const METHODS = {
  query: "aliexpress.affiliate.product.query",
  detail: "aliexpress.affiliate.productdetail.get",
  sku: "aliexpress.affiliate.product.sku.detail.get",
  category: "aliexpress.affiliate.category.get",
  hot: "aliexpress.affiliate.hotproduct.query",
  smart: "aliexpress.affiliate.product.smartmatch",
  link: "aliexpress.affiliate.link.generate",
};
const RESERVED = new Set(["method", "app_key", "sign", "sign_method", "timestamp", "session", "access_token"]);

export default async (req) => {
  const key = (process.env.AE_APP_KEY || "").trim();
  const secret = (process.env.AE_APP_SECRET || "").trim();
  const tracking = (process.env.AE_TRACKING_ID || "").trim();
  const url = new URL(req.url);
  const method = METHODS[url.searchParams.get("method")];
  if (!method) return new Response(JSON.stringify({ error: "method must be one of " + Object.keys(METHODS) }), { status: 400 });

  const params = { app_key: key, method, sign_method: "sha256", timestamp: String(Date.now()) };
  for (const [k, v] of url.searchParams) if (!RESERVED.has(k)) params[k] = v.slice(0, 2000);
  if (params.tracking_id === "1") params.tracking_id = tracking;
  const base = Object.keys(params).sort().map((k) => k + params[k]).join("");
  params.sign = crypto.createHmac("sha256", secret).update(base, "utf8").digest("hex").toUpperCase();

  const t0 = Date.now();
  const r = await fetch(GATEWAY + "?" + new URLSearchParams(params).toString());
  const text = await r.text();
  return new Response(text, {
    status: 200,
    headers: { "Content-Type": "application/json; charset=utf-8", "X-Upstream-Ms": String(Date.now() - t0), "Cache-Control": "no-store" },
  });
};

export const config = { path: "/api/probe" };
