-- Domain: analytics（实验看数视图，只读派生；不动任何表）
--
-- 做什么：analytics.experiment_user_outcomes 末尾追加一组「从进组时间算起」的列，原有列的含义和顺序不变。
--   post_*  进组后 72 小时 / 7 天聊的轮数、进组后第 1/3/7 天留存、进组后 7/14 天付费与收入
--   pre_revenue_14d_cents  进组前 14 天的消费，用来看两组原本是否差不多
-- 为什么：原来的留存、付费都从注册那天算，只适合新用户实验；老用户进组时早已过了那几天，看不出变化。
--
-- 前置：20261203_experiment_outcomes_d14_and_quality.sql。
-- 执行：TEST → 生产；和应用发布先后无关，后端不读这个视图。
-- 回滚：视图不能直接减列，另写迁移 DROP VIEW 后按 20261203 的原文重建并重新授权。
-- 验证：执行后按 experiment_key 查一次行数，应与 analytics.experiment_assignments 一致。

BEGIN;
SET LOCAL lock_timeout = '5s';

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
  up.selected_model_id,
  COALESCE(ch.post_rounds_72h, 0)::integer AS post_rounds_72h,
  COALESCE(ch.post_rounds_7d, 0)::integer AS post_rounds_7d,
  COALESCE(ch.post_d1_retained, false) AS post_d1_retained,
  COALESCE(ch.post_d3_retained, false) AS post_d3_retained,
  COALESCE(ch.post_d7_retained, false) AS post_d7_retained,
  COALESCE(po.post_paid_7d, false) AS post_paid_7d,
  COALESCE(po.post_paid_14d, false) AS post_paid_14d,
  COALESCE(po.post_revenue_7d_cents, 0)::bigint AS post_revenue_7d_cents,
  COALESCE(po.post_revenue_14d_cents, 0)::bigint AS post_revenue_14d_cents,
  COALESCE(po.pre_revenue_14d_cents, 0)::bigint AS pre_revenue_14d_cents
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
    bool_or((h.created_at AT TIME ZONE 'Asia/Shanghai')::date = (u.created_at AT TIME ZONE 'Asia/Shanghai')::date + 7) AS d7_retained,
    -- 只数自己聊出来的成功轮次：作者试聊、接手续章带进来的不算
    count(*) FILTER (
      WHERE h.status = 'success'
        AND h.created_at >= ea.assigned_at AND h.created_at < ea.assigned_at + interval '72 hours'
        AND NOT EXISTS (SELECT 1 FROM experience.chat_sessions ts WHERE ts.id = h.session_id AND ts.creator_test)
        AND NOT EXISTS (SELECT 1 FROM experience.continuation_seed_sessions seed WHERE seed.session_id = h.session_id)
    ) AS post_rounds_72h,
    count(*) FILTER (
      WHERE h.status = 'success'
        AND h.created_at >= ea.assigned_at AND h.created_at < ea.assigned_at + interval '7 days'
        AND NOT EXISTS (SELECT 1 FROM experience.chat_sessions ts WHERE ts.id = h.session_id AND ts.creator_test)
        AND NOT EXISTS (SELECT 1 FROM experience.continuation_seed_sessions seed WHERE seed.session_id = h.session_id)
    ) AS post_rounds_7d,
    bool_or((h.created_at AT TIME ZONE 'Asia/Shanghai')::date = (ea.assigned_at AT TIME ZONE 'Asia/Shanghai')::date + 1) AS post_d1_retained,
    bool_or((h.created_at AT TIME ZONE 'Asia/Shanghai')::date = (ea.assigned_at AT TIME ZONE 'Asia/Shanghai')::date + 3) AS post_d3_retained,
    bool_or((h.created_at AT TIME ZONE 'Asia/Shanghai')::date = (ea.assigned_at AT TIME ZONE 'Asia/Shanghai')::date + 7) AS post_d7_retained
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
    COALESCE(sum(o.amount_cents) FILTER (WHERE o.status = 'completed' AND o.paid_at <= u.created_at + interval '14 days'), 0) AS revenue_14d_cents,
    bool_or(o.status = 'completed' AND o.paid_at >= ea.assigned_at AND o.paid_at < ea.assigned_at + interval '7 days') AS post_paid_7d,
    bool_or(o.status = 'completed' AND o.paid_at >= ea.assigned_at AND o.paid_at < ea.assigned_at + interval '14 days') AS post_paid_14d,
    COALESCE(sum(o.amount_cents) FILTER (WHERE o.status = 'completed' AND o.paid_at >= ea.assigned_at AND o.paid_at < ea.assigned_at + interval '7 days'), 0) AS post_revenue_7d_cents,
    COALESCE(sum(o.amount_cents) FILTER (WHERE o.status = 'completed' AND o.paid_at >= ea.assigned_at AND o.paid_at < ea.assigned_at + interval '14 days'), 0) AS post_revenue_14d_cents,
    COALESCE(sum(o.amount_cents) FILTER (WHERE o.status = 'completed' AND o.paid_at < ea.assigned_at AND o.paid_at >= ea.assigned_at - interval '14 days'), 0) AS pre_revenue_14d_cents
  FROM billing.payment_orders o
  WHERE o.user_id = ea.user_id
) po ON true;

COMMENT ON VIEW analytics.experiment_user_outcomes IS
  'Grafana 通用 A/B 实验看板读视图（每入组用户一行）。不带前缀的留存、付费、营收从注册时间算起，适合新用户实验；post_ 开头的从进组时间算起，新老用户都能用；pre_ 开头的是进组之前。';

-- CREATE OR REPLACE 会保留权限，这里重申一遍，避免环境之间不一致
REVOKE ALL ON analytics.experiment_user_outcomes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON analytics.experiment_user_outcomes TO service_role;
DO $acl$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'first_token_metrics_reader') THEN
    EXECUTE 'GRANT SELECT ON analytics.experiment_user_outcomes TO first_token_metrics_reader';
  END IF;
END
$acl$;

COMMIT;
