# Blind test set – frozen 2026-12-21, BEFORE the generic classifier was written or run on these queries
None of these queries was used while developing or tuning the engine. Do not tune on them; if tuning is needed, freeze a NEW blind set.

## Product intent (user wants the product itself)
B1 sony wh-1000xm5
B2 kindle paperwhite
B3 dji mini 4 pro
B4 xiaomi robot vacuum s10
B5 raspberry pi 5
B6 steam deck
B7 tp-link archer ax55
B8 philips sonicare toothbrush
B9 cast iron skillet
B10 yoga mat
B11 led strip lights
B12 electric kettle
B13 camping hammock
B14 soldering iron
B15 car phone holder

## Accessory intent (user wants the add-on for a product)
B16 mouse feet logitech mx master 3s
B17 airpods pro 2 ear tips
B18 kindle paperwhite case
B19 steam deck screen protector
B20 philips sonicare replacement heads
B21 raspberry pi 5 case
B22 dji mini 4 pro propellers

## Measure
- P@10 = share of the top 10 that is the requested thing (right product type; brand/model match when the query names one;
  "pro"/"lite" sibling variants count as wrong only when the query names a variant).
- Measured in both modes: popular (sort="") and price (sort=SALE_PRICE_ASC). Fewer than 10 results: denominator = results shown.
- Zero results for a query = P@10 of 0.
- Engines compared: v1 /api/search (current site) vs v2 /api/v2/search.
- Pass bar for v2: mean P@10 >= 0.8 in each mode, no single query below 0.5.
