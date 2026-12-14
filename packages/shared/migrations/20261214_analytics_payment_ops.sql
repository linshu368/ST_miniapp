-- domain: analytics
-- Grafana 支付运维看板（失败 / pending + 建单与支付耗时）：
--   analytics.payment_order_ops     每笔订单一行，带注册来源端、tg_id、邮箱与建单/支付耗时
--   analytics.payment_event_latency 带 duration_ms 的支付事件（建单网关 / 查单 / 对账）
-- 只授 service_role 与 first_token_metrics_reader；产品请求路径不读。
-- 邮箱经 app_core.email_identities → auth.users 投影，仅本视图可读，不扩 Grafana 对 auth/业务表的直读权限。
--
-- 口径：
--   - day_cn = 建单时刻的北京自然日（created_at）
--   - gateway_create_* 取该单最近一次 event_kind=gateway_create 事件
--   - pay_latency_ms = paid_at - created_at（仅 completed 有值）
--   - pending 滞留时长由看板用 now() - created_at 计算，不进视图（避免 now() 污染缓存语义）
--
-- 发布：TEST 单文件 → 生产单文件 → 导入 docs/grafana/st-payment-ops.json。
-- 回滚：DROP VIEW IF EXISTS analytics.payment_order_ops, analytics.payment_event_latency;

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $guard$
BEGIN
  IF to_regclass('billing.payment_orders') IS NULL
     OR to_regclass('ops.payment_events') IS NULL
     OR to_regclass('app_core.users') IS NULL THEN
    RAISE EXCEPTION 'analytics_payment_ops: missing prerequisite tables';
  END IF;
END
$guard$;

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
  END AS pay_latency_ms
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
  'Grafana 支付运维：每笔订单一行。含注册来源端 origin_surface、tg_id、邮箱、建单网关耗时 gateway_create_ms、支付完成耗时 pay_latency_ms（paid_at−created_at）。day_cn 为建单北京日。';

CREATE OR REPLACE VIEW analytics.payment_event_latency AS
SELECT
  e.id AS event_id,
  e.order_id,
  e.user_id,
  e.event_kind,
  e.stage,
  e.outcome,
  e.source,
  e.trigger,
  e.error_class,
  e.duration_ms,
  e.occurred_at,
  (e.occurred_at AT TIME ZONE 'Asia/Shanghai')::date AS day_cn,
  o.status AS order_status,
  o.payment_type,
  o.product_type,
  u.origin_surface,
  u.tg_id::text AS tg_id
FROM ops.payment_events e
LEFT JOIN billing.payment_orders o ON o.id = e.order_id
LEFT JOIN app_core.users u ON u.id = coalesce(e.user_id, o.user_id)
WHERE e.duration_ms IS NOT NULL;

COMMENT ON VIEW analytics.payment_event_latency IS
  'Grafana 支付运维：仅含 duration_ms 的支付事件（gateway_create / payment_query / fast_reconcile / expiry_reconcile 等），用于建单与查单耗时走势。';

REVOKE ALL ON analytics.payment_order_ops, analytics.payment_event_latency
  FROM PUBLIC, anon, authenticated;
GRANT SELECT ON analytics.payment_order_ops, analytics.payment_event_latency TO service_role;

DO $reader$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'first_token_metrics_reader') THEN
    EXECUTE 'GRANT SELECT ON analytics.payment_order_ops, analytics.payment_event_latency TO first_token_metrics_reader';
  END IF;
END
$reader$;

COMMIT;
