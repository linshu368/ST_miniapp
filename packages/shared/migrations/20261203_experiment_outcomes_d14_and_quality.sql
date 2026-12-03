-- ============================================================================
-- A/B 看板视图扩展（仅视图，零表锁、零业务写入变更）：
-- 1. analytics.experiment_user_outcomes 末尾追加：
--    - paid_14d / revenue_14d_cents（支撑北极星 D7 / D14 ARPU）
--    - selected_model_id（支撑「主动换模型率」分析）
-- 2. 新增 analytics.experiment_free_zone_quality：
--    - 按实验分组汇总畅聊真实交付质量（首字 P50/P90、降级率、超时/拒答/中断率、推理成本 USD）
--    - 授予 Grafana 只读角色 first_token_metrics_reader 查询权限
-- ============================================================================

CREATE OR REPLACE VIEW analytics.experiment_user_outcomes AS
SELECT
  ea.experiment_key,
  ea.variant,
  ea.assigned_at,
  (ea.assigned_at AT TIME ZONE 'Asia/Shanghai')::date AS assigned_day_cn,
  ea.user_id,
  u.created_at AS reg_at,
  (u.created_at AT TIME ZONE 'Asia/Shanghai')::date AS reg_day_cn,
  COALESCE(ua.source_id, '(organic)') AS source_id,
  COALESCE(NULLIF(btrim(b.source_name), ''), '(自然/未配置)') AS source_name,
  COALESCE(s.total_round, 0)::bigint AS total_round,
  COALESCE(ch.active_chat_days, 0)::integer AS active_chat_days,
  (COALESCE(s.total_round, 0) >= 1) AS chatted,
  (COALESCE(s.total_round, 0) >= 20 AND COALESCE(ch.active_chat_days, 0) >= 2) AS immersed,
  COALESCE(ch.d1_retained, false) AS d1_retained,
  COALESCE(ch.d3_retained, false) AS d3_retained,
  COALESCE(ch.d7_retained, false) AS d7_retained,
  COALESCE(w.total_credits, 0)::numeric AS wallet_total_credits,
  (COALESCE(w.total_credits, 0) <= 30) AS low_balance,
  COALESCE(po.created_order, false) AS created_order,
  COALESCE(po.paid, false) AS paid,
  COALESCE(po.paid_72h, false) AS paid_72h,
  COALESCE(po.paid_7d, false) AS paid_7d,
  COALESCE(po.bought_vip, false) AS bought_vip,
  COALESCE(po.revenue_cents, 0)::bigint AS revenue_cents,
  COALESCE(po.revenue_72h_cents, 0)::bigint AS revenue_72h_cents,
  COALESCE(po.revenue_7d_cents, 0)::bigint AS revenue_7d_cents,
  COALESCE(po.paid_14d, false) AS paid_14d,
  COALESCE(po.revenue_14d_cents, 0)::bigint AS revenue_14d_cents,
  up.selected_model_id
FROM analytics.experiment_assignments ea
JOIN app_core.users u ON u.id = ea.user_id
LEFT JOIN traffic.user_attributions ua ON ua.user_id = ea.user_id
LEFT JOIN traffic.botlinks b ON b.source_id = ua.source_id
LEFT JOIN experience.user_chat_stats s ON s.user_id = ea.user_id
LEFT JOIN billing.user_wallets w ON w.user_id = ea.user_id
LEFT JOIN app_core.user_preferences up ON up.user_id = ea.user_id
LEFT JOIN LATERAL (
  SELECT
    count(DISTINCT (h.created_at AT TIME ZONE 'Asia/Shanghai')::date) AS active_chat_days,
    bool_or((h.created_at AT TIME ZONE 'Asia/Shanghai')::date = (u.created_at AT TIME ZONE 'Asia/Shanghai')::date + 1) AS d1_retained,
    bool_or((h.created_at AT TIME ZONE 'Asia/Shanghai')::date = (u.created_at AT TIME ZONE 'Asia/Shanghai')::date + 3) AS d3_retained,
    bool_or((h.created_at AT TIME ZONE 'Asia/Shanghai')::date = (u.created_at AT TIME ZONE 'Asia/Shanghai')::date + 7) AS d7_retained
  FROM experience.chat_history h
  WHERE h.user_id = ea.user_id
) ch ON true
LEFT JOIN LATERAL (
  SELECT
    count(*) > 0 AS created_order,
    bool_or(o.status = 'completed') AS paid,
    bool_or(o.status = 'completed' AND o.paid_at <= u.created_at + interval '72 hours') AS paid_72h,
    bool_or(o.status = 'completed' AND o.paid_at <= u.created_at + interval '7 days') AS paid_7d,
    bool_or(o.status = 'completed' AND o.paid_at <= u.created_at + interval '14 days') AS paid_14d,
    bool_or(o.status = 'completed' AND o.product_type = 'vip') AS bought_vip,
    COALESCE(sum(o.amount_cents) FILTER (WHERE o.status = 'completed'), 0) AS revenue_cents,
    COALESCE(sum(o.amount_cents) FILTER (WHERE o.status = 'completed' AND o.paid_at <= u.created_at + interval '72 hours'), 0) AS revenue_72h_cents,
    COALESCE(sum(o.amount_cents) FILTER (WHERE o.status = 'completed' AND o.paid_at <= u.created_at + interval '7 days'), 0) AS revenue_7d_cents,
    COALESCE(sum(o.amount_cents) FILTER (WHERE o.status = 'completed' AND o.paid_at <= u.created_at + interval '14 days'), 0) AS revenue_14d_cents
  FROM billing.payment_orders o
  WHERE o.user_id = ea.user_id
) po ON true;

COMMENT ON VIEW analytics.experiment_user_outcomes IS
  'Grafana 通用 A/B 实验看板读视图（每入组用户一行）：含渠道、开聊、核心沉浸、D1/D3/D7 留存、钱包余粮、建单、72h/D7/D14/累计付费和营收、以及当前模型选择 selected_model_id。';

REVOKE ALL ON analytics.experiment_user_outcomes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON analytics.experiment_user_outcomes TO service_role;

CREATE OR REPLACE VIEW analytics.experiment_free_zone_quality AS
SELECT
  ea.experiment_key,
  ea.variant,
  f.model_id,
  count(DISTINCT ea.user_id) AS active_users,
  count(*) AS free_turns,
  round(percentile_cont(0.5) WITHIN GROUP (ORDER BY f.primary_ttft_ms)::numeric, 0) AS ttft_p50_ms,
  round(percentile_cont(0.9) WITHIN GROUP (ORDER BY f.primary_ttft_ms)::numeric, 0) AS ttft_p90_ms,
  round(100.0 * count(*) FILTER (WHERE f.primary_delivered) / NULLIF(count(*), 0), 1) AS primary_delivered_pct,
  round(100.0 * count(*) FILTER (WHERE f.fallback_delivered) / NULLIF(count(*), 0), 1) AS fallback_pct,
  round(100.0 * count(*) FILTER (WHERE f.timed_out) / NULLIF(count(*), 0), 1) AS timeout_pct,
  round(100.0 * count(*) FILTER (WHERE f.refused) / NULLIF(count(*), 0), 1) AS refused_pct,
  round(100.0 * count(*) FILTER (WHERE f.interrupted) / NULLIF(count(*), 0), 1) AS interrupted_pct,
  round(COALESCE(sum(f.buyer_cost_usd), 0)::numeric, 4) AS total_cost_usd,
  round((COALESCE(sum(f.buyer_cost_usd), 0) / NULLIF(count(DISTINCT ea.user_id), 0))::numeric, 5) AS cost_per_user_usd
FROM analytics.experiment_assignments ea
JOIN experience.chat_history h ON h.user_id = ea.user_id
JOIN analytics.free_zone_turn_facts f ON f.chat_history_id = h.id
GROUP BY ea.experiment_key, ea.variant, f.model_id;

COMMENT ON VIEW analytics.experiment_free_zone_quality IS
  'Grafana A/B 实验畅聊模型交付质量与算力成本读视图：按 experiment_key × variant × model_id 统计主模型送达率、降级率、首字 P50/P90、超时拒答率与单用户推理成本。';

REVOKE ALL ON analytics.experiment_free_zone_quality FROM PUBLIC, anon, authenticated;
GRANT SELECT ON analytics.experiment_free_zone_quality TO service_role;

DO $acl_views_20261203$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'first_token_metrics_reader') THEN
    EXECUTE 'GRANT SELECT ON analytics.experiment_user_outcomes TO first_token_metrics_reader';
    EXECUTE 'GRANT SELECT ON analytics.experiment_free_zone_quality TO first_token_metrics_reader';
  END IF;
END
$acl_views_20261203$;
