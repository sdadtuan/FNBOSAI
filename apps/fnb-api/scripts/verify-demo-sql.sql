-- Run: psql ... -f verify-demo-sql.sql -v ON_ERROR_STOP=1
\set ON_ERROR_STOP on

WITH tenant AS (
  SELECT id AS tenant_id FROM tenants WHERE code = 'DEMO_FNB'
),
paid_orders AS (
  SELECT o.*
  FROM orders o, tenant t
  WHERE o.tenant_id = t.tenant_id
    AND o.status IN ('PAID', 'REFUNDED')
    AND (o.split_share_amount IS NULL OR o.parent_order_id IS NULL)
),
order_revenue AS (
  SELECT
    COALESCE(SUM(grand_total::numeric - refunded_total::numeric), 0) AS net_grand,
    COALESCE(SUM(subtotal::numeric), 0) AS subtotal,
    COUNT(*)::int AS cnt
  FROM paid_orders
  WHERE paid_at IS NOT NULL
),
pnl_net AS (
  SELECT
    COALESCE(SUM(subtotal::numeric), 0)
      - COALESCE(SUM(discount_total::numeric), 0)
      - COALESCE((
          SELECT SUM(r.amount::numeric * (o2.subtotal::numeric - o2.discount_total::numeric)
                    / NULLIF(o2.grand_total::numeric, 0))
          FROM order_voids_refunds r
          JOIN orders o2 ON o2.id = r.order_id
          JOIN tenant t ON o2.tenant_id = t.tenant_id
          WHERE r.type = 'REFUND'
        ), 0) AS pnl_net_revenue
  FROM paid_orders po
  WHERE po.paid_at IS NOT NULL
)
SELECT 'order_net_grand' AS metric, net_grand::text AS value FROM order_revenue
UNION ALL SELECT 'order_count', cnt::text FROM order_revenue
UNION ALL SELECT 'pnl_net_revenue', pnl_net_revenue::text FROM pnl_net
UNION ALL SELECT 'revenue_match', CASE WHEN (SELECT net_grand FROM order_revenue) = (SELECT pnl_net_revenue FROM pnl_net) THEN 'YES' ELSE 'NO' END;

SELECT 'open_shifts' AS metric, COUNT(*)::text AS value
FROM shifts s
WHERE s.tenant_id = (SELECT id FROM tenants WHERE code = 'DEMO_FNB')
  AND s.status = 'OPEN';

SELECT 'kds_tickets_active' AS metric, COUNT(*)::text AS value
FROM kitchen_tickets kt
WHERE kt.tenant_id = (SELECT id FROM tenants WHERE code = 'DEMO_FNB')
  AND kt.status IN ('OPEN', 'IN_PROGRESS');

-- Stock: balance vs (sum ledger) for 3 sample ingredients
WITH tenant AS (SELECT id AS tenant_id FROM tenants WHERE code = 'DEMO_FNB'),
sample AS (
  SELECT i.id, i.sku, i.name
  FROM ingredients i, tenant t
  WHERE i.tenant_id = t.tenant_id AND i.sku IN ('DEMO-NVL-01', 'DEMO-NVL-02', 'DEMO-NVL-30')
)
SELECT s.sku,
  ROUND(SUM(sb.qty_base::numeric), 3) AS balance_qty,
  ROUND(COALESCE((
    SELECT SUM(sl.qty_change::numeric)
    FROM stock_ledger sl, tenant t
    WHERE sl.tenant_id = t.tenant_id AND sl.ingredient_id = s.id
  ), 0), 3) AS ledger_sum,
  ROUND(COALESCE((
    SELECT SUM(sdl.qty_base::numeric)
    FROM stock_doc_lines sdl
    JOIN stock_docs sd ON sd.id = sdl.stock_doc_id
    JOIN tenant t ON sd.tenant_id = t.tenant_id
    WHERE sdl.ingredient_id = s.id AND sd.doc_type = 'RECEIPT'
  ), 0), 3) AS received_qty,
  ROUND(COALESCE((
    SELECT -SUM(sl.qty_change::numeric)
    FROM stock_ledger sl
    JOIN stock_docs sd ON sd.id = sl.stock_doc_id
    JOIN tenant t ON sl.tenant_id = t.tenant_id
    WHERE sl.ingredient_id = s.id AND sd.doc_type = 'SALE_BOM' AND sl.qty_change < 0
  ), 0), 3) AS bom_consumed_qty
FROM sample s
JOIN stock_balances sb ON sb.ingredient_id = s.id
JOIN warehouses w ON w.id = sb.warehouse_id AND w.tenant_id = (SELECT tenant_id FROM tenant)
GROUP BY s.sku, s.id
ORDER BY s.sku;