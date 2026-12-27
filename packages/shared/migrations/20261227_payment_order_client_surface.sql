-- domain: billing, analytics
-- M: billing.payment_orders 新增下单实际来源端 client_surface（telegram / web / android 等），
--    区别于 app_core.users.origin_surface（注册来源端）；历史订单保持 NULL，不做伪回填。
-- D: analytics.payment_order_ops 末尾追加 o.client_surface 供 Grafana 分端统计。
--
-- Pre-req: 20261227_payment_order_retry_superseded.sql 已执行（保证视图末尾列序一致）。
-- Release: TEST 单文件执行 -> 生产单文件执行 -> 后端发布 -> 同步线上 Grafana 看板。
-- Recovery: 保留新增可空列与视图追加列（零破坏性）；回滚应用部署即可，旧代码自动忽略该列。

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $preflight$
BEGIN
  IF to_regclass('billing.payment_orders') IS NULL
     OR to_regclass('analytics.payment_order_ops') IS NULL THEN
    RAISE EXCEPTION '20261227 payment_order_client_surface: missing prerequisite relations';
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'billing'
      AND table_name = 'payment_orders'
      AND column_name = 'superseded_by_order_id'
  ) THEN
    RAISE EXCEPTION '20261227 payment_order_client_surface: apply 20261227_payment_order_retry_superseded.sql first';
  END IF;
END
$preflight$;

ALTER TABLE billing.payment_orders
  ADD COLUMN IF NOT EXISTS client_surface text;

COMMENT ON COLUMN billing.payment_orders.client_surface IS
  '下单时的实际客户端来源端（telegram / web / android 等，区别于用户注册来源端 origin_surface）；历史行为 NULL。';

ALTER TABLE billing.payment_orders
  DROP CONSTRAINT IF EXISTS payment_orders_client_surface_format;

ALTER TABLE billing.payment_orders
  ADD CONSTRAINT payment_orders_client_surface_format
  CHECK (client_surface IS NULL OR client_surface ~ '^[a-z][a-z0-9_]{1,31}$');

CREATE INDEX IF NOT EXISTS idx_payment_orders_client_surface_created
  ON billing.payment_orders (client_surface, created_at DESC)
  WHERE client_surface IS NOT NULL;

CREATE OR REPLACE VIEW analytics.payment_order_ops AS
SELECT
  o.id AS order_id,
  o.user_id,
  o.status,
  o.payment_type,
  o.product_type,
  o.product_id,
  o.amount_cents,
  round(o.amount_cents::numeric / 100, 2) AS amount_yuan,
  o.created_at,
  o.paid_at,
  o.expires_at,
  (o.created_at AT TIME ZONE 'Asia/Shanghai')::date AS day_cn,
  o.merchant_pid,
  u.origin_surface,
  u.tg_id::text AS tg_id,
  u.display_name,
  au.email,
  g.duration_ms AS gateway_create_ms,
  g.outcome AS gateway_create_outcome,
  g.error_class AS gateway_create_error_class,
  g.occurred_at AS gateway_create_at,
  CASE
    WHEN o.paid_at IS NOT NULL THEN
      greatest(0, (extract(epoch FROM (o.paid_at - o.created_at)) * 1000)::integer)
    ELSE NULL
  END AS pay_latency_ms,
  o.superseded_by_order_id,
  o.superseded_at,
  (o.status = 'superseded') AS is_superseded,
  o.client_surface
FROM billing.payment_orders o
LEFT JOIN app_core.users u ON u.id = o.user_id
LEFT JOIN LATERAL (
  SELECT ei.subject
  FROM app_core.email_identities ei
  WHERE ei.user_id = o.user_id
  ORDER BY ei.created_at ASC
  LIMIT 1
) idn ON true
LEFT JOIN auth.users au ON au.id = idn.subject
LEFT JOIN LATERAL (
  SELECT e.duration_ms, e.outcome, e.error_class, e.occurred_at
  FROM ops.payment_events e
  WHERE e.order_id = o.id
    AND e.event_kind = 'gateway_create'
  ORDER BY e.occurred_at DESC
  LIMIT 1
) g ON true;

COMMENT ON VIEW analytics.payment_order_ops IS
  'Grafana 支付运维：每笔订单一行。含注册来源端 origin_surface、下单来源端 client_surface、tg_id、邮箱、建单网关耗时 gateway_create_ms、支付完成耗时 pay_latency_ms 及续付替代字段 superseded_by_order_id/superseded_at/is_superseded。day_cn 为建单北京日。';

NOTIFY pgrst, 'reload schema';
COMMIT;
