-- domain: analytics
-- 为每轮聊天成本汇总表 analytics.chat_turn_costs 增加 vip_active（这一轮发生时用户是不是有效会员），
-- 并原地更新 analytics.refresh_chat_costs(timestamptz)，供看板 st-chat-cost 把畅聊调用次数与成本按会员 / 非会员拆开。
-- 会员状态按时间点还原：billing.vip_purchase_grants 每次履约的 [new_valid_from, new_valid_until) 并上
-- billing.vip_memberships 当前投影（会员时长只由购买履约写入，见 20260923_vip_strategy_config.sql）。
--
-- 前置：20261207_chat_turn_costs_client_surface.sql（refresh_chat_costs 含 client_surface）。
--
-- 双事务拆分（复用 20261207_chat_turn_costs_client_surface.sql 范式）：
--   - 事务 1：加可空列（元数据操作）+ 原地替换 refresh_chat_costs + 权限锁定，立刻提交不挡读；
--   - 事务 2：回填最近 30 天（不早于北京 11-20，同 20261127_chat_cost_rollups.sql 的历史起点）+ postflight 断言。
-- 刷新函数每轮多两次主键 / 索引查找（chat_history 主键、vip_purchase_grants (user_id, granted_at) 索引、
-- vip_memberships 主键）；15 分钟任务约 1 万轮，在 10 秒语句上限内。
--
-- 发布：TEST 单文件 → 生产单文件 → 看板导入 docs/grafana/st-chat-cost.json。可幂等重跑。
-- 回滚（看板先去掉 vip_active 引用）：
--   1. 重新执行 20261207_chat_turn_costs_client_surface.sql 中的 analytics.refresh_chat_costs(timestamptz) 函数定义与 REVOKE；
--   2. ALTER TABLE analytics.chat_turn_costs DROP COLUMN IF EXISTS vip_active;

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $guard$
BEGIN
  IF to_regprocedure('analytics.refresh_chat_costs(timestamptz)') IS NULL
     OR to_regclass('analytics.chat_turn_costs') IS NULL
     OR to_regclass('billing.vip_purchase_grants') IS NULL
     OR to_regclass('billing.vip_memberships') IS NULL
     OR to_regclass('experience.chat_history') IS NULL THEN
    RAISE EXCEPTION 'chat_turn_costs_vip_active: missing prerequisite objects';
  END IF;
  IF (SELECT data_type FROM information_schema.columns
       WHERE table_schema = 'analytics' AND table_name = 'chat_turn_costs' AND column_name = 'client_surface')
     IS DISTINCT FROM 'text' THEN
    RAISE EXCEPTION 'chat_turn_costs_vip_active: apply 20261207_chat_turn_costs_client_surface.sql first';
  END IF;
END
$guard$;

ALTER TABLE analytics.chat_turn_costs ADD COLUMN IF NOT EXISTS vip_active BOOLEAN;

COMMENT ON COLUMN analytics.chat_turn_costs.vip_active IS
  '这一轮发生时（turn_at）用户是不是有效会员：按 billing.vip_purchase_grants 履约区间并上 billing.vip_memberships 当前投影还原；找不到 chat_history 为 NULL。';

CREATE OR REPLACE FUNCTION analytics.refresh_chat_costs(p_since TIMESTAMPTZ)
RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $fn$
DECLARE
  -- 整点对齐（与 20261127_chat_cost_rollups.sql 同口径，刷新窗口取整点）
  v_since TIMESTAMPTZ := date_trunc('hour', p_since);
  v_now TIMESTAMPTZ := clock_timestamp();
BEGIN
  IF p_since IS NULL OR p_since < v_now - interval '31 days' OR p_since > v_now THEN
    RAISE EXCEPTION 'refresh_chat_costs: p_since must be within the last 31 days' USING ERRCODE = '22023';
  END IF;
  IF NOT pg_try_advisory_xact_lock(20261127, 30) THEN
    RETURN false;
  END IF;

  -- 一轮的调用都在 110 秒执行上限内：多取 5 分钟，再只留首个调用不早于 v_since 的轮，这些轮是完整的；
  -- 跨在 v_since 前后的轮由更早的刷新算过（每 15 分钟刷 26 小时，窗口互相重叠）。
  -- no_charge：上游在出字前就回 4xx 拒绝（如 Surplus 404 minimum_discount_not_met），不产生费用，
  -- 补成本任务记 unavailable、按 0；这里算成本已知（0），不算「补不到」。状态码只在台账里，按主键取。
  CREATE TEMP TABLE chat_cost_calls ON COMMIT DROP AS
  SELECT c.chat_history_id, c.lane, c.model_id, COALESCE(c.role, 'primary') AS role, c.provider,
         COALESCE(NULLIF(c.provider_model, ''), 'unknown') AS provider_model, c.dispatched_at,
         c.won IS TRUE AS won, c.cost_source, c.cost_pending IS TRUE AS cost_pending,
         c.cost_estimated IS TRUE AS cost_estimated, c.cost_usd,
         COALESCE(c.prompt_tokens, 0) AS prompt_tokens, COALESCE(c.completion_tokens, 0) AS completion_tokens,
         c.client_surface,
         (c.cost_source = 'unavailable' AND c.end_reason = 'upstream_error'
           AND l.http_status BETWEEN 400 AND 499) IS TRUE AS no_charge
    FROM analytics.llm_call_costs c
    LEFT JOIN ops.llm_calls l ON l.id = c.id
   WHERE c.dispatched_at >= v_since - interval '5 minutes';

  -- vip_active：这一轮发生时（turn_at）用户是不是有效会员。会员时长只由购买履约写入，每次履约在
  -- billing.vip_purchase_grants 留一段 [new_valid_from, new_valid_until)，并上当前投影 billing.vip_memberships
  -- （接住履约表之前的存量会员），就是任意时刻的会员状态；和后端判定（valid_until > 当时）一致。
  -- 找不到这一轮的 chat_history（已删）记 NULL。
  INSERT INTO analytics.chat_turn_costs AS t (
    chat_history_id, turn_at, lane, model_id, platform, client_surface,
    calls, primary_calls, fallback_calls, rewrite_calls,
    total_cost_usd, primary_won_cost_usd, primary_lost_cost_usd, fallback_cost_usd, rewrite_cost_usd,
    estimated_cost_usd, known_calls, pending_calls, unavailable_calls, prompt_tokens, completion_tokens,
    refreshed_at, vip_active)
  SELECT a.*,
         CASE WHEN h.user_id IS NULL THEN NULL ELSE (
           EXISTS (SELECT 1 FROM billing.vip_purchase_grants g
                    WHERE g.user_id = h.user_id
                      AND g.new_valid_from <= a.turn_at AND a.turn_at < g.new_valid_until)
           OR EXISTS (SELECT 1 FROM billing.vip_memberships m
                       WHERE m.user_id = h.user_id
                         AND m.valid_from <= a.turn_at AND a.turn_at < m.valid_until)
         ) END
    FROM (
  SELECT chat_history_id, min(dispatched_at) AS turn_at, min(lane),
         COALESCE(NULLIF(min(model_id) FILTER (WHERE role = 'primary'), ''), NULLIF(min(model_id), ''), 'unknown'),
         -- 平台取首发那一路（同一轮首发各路平台相同；兜底可能是别的平台，不算）
         COALESCE(NULLIF(min(provider) FILTER (WHERE role = 'primary'), ''), NULLIF(min(provider), ''), 'unknown'),
         -- 来源端优先取首发调用，兜底取该轮任意非空值；历史未采集行保持 NULL
         COALESCE(min(client_surface) FILTER (WHERE role = 'primary'), min(client_surface)),
         count(*), count(*) FILTER (WHERE role = 'primary'), count(*) FILTER (WHERE role = 'fallback'),
         count(*) FILTER (WHERE role = 'rewrite'),
         COALESCE(sum(cost_usd), 0),
         COALESCE(sum(cost_usd) FILTER (WHERE role = 'primary' AND won), 0),
         COALESCE(sum(cost_usd) FILTER (WHERE role = 'primary' AND NOT won), 0),
         COALESCE(sum(cost_usd) FILTER (WHERE role = 'fallback'), 0),
         COALESCE(sum(cost_usd) FILTER (WHERE role = 'rewrite'), 0),
         COALESCE(sum(cost_usd) FILTER (WHERE cost_estimated), 0),
         count(*) FILTER (WHERE NOT cost_pending AND (cost_source IS DISTINCT FROM 'unavailable' OR no_charge)),
         count(*) FILTER (WHERE cost_pending),
         count(*) FILTER (WHERE NOT cost_pending AND cost_source = 'unavailable' AND NOT no_charge),
         sum(prompt_tokens), sum(completion_tokens), v_now
    FROM pg_temp.chat_cost_calls
   WHERE role IN ('primary', 'fallback', 'rewrite')
   GROUP BY chat_history_id
  HAVING min(dispatched_at) >= v_since
    ) a
    LEFT JOIN experience.chat_history h ON h.id = a.chat_history_id
  ON CONFLICT (chat_history_id) DO UPDATE SET
    turn_at = EXCLUDED.turn_at, lane = EXCLUDED.lane, model_id = EXCLUDED.model_id,
    platform = EXCLUDED.platform, client_surface = EXCLUDED.client_surface,
    calls = EXCLUDED.calls, primary_calls = EXCLUDED.primary_calls,
    fallback_calls = EXCLUDED.fallback_calls, rewrite_calls = EXCLUDED.rewrite_calls,
    total_cost_usd = EXCLUDED.total_cost_usd, primary_won_cost_usd = EXCLUDED.primary_won_cost_usd,
    primary_lost_cost_usd = EXCLUDED.primary_lost_cost_usd, fallback_cost_usd = EXCLUDED.fallback_cost_usd,
    rewrite_cost_usd = EXCLUDED.rewrite_cost_usd, estimated_cost_usd = EXCLUDED.estimated_cost_usd,
    known_calls = EXCLUDED.known_calls, pending_calls = EXCLUDED.pending_calls,
    unavailable_calls = EXCLUDED.unavailable_calls, prompt_tokens = EXCLUDED.prompt_tokens,
    completion_tokens = EXCLUDED.completion_tokens, refreshed_at = EXCLUDED.refreshed_at,
    vip_active = EXCLUDED.vip_active;

  DELETE FROM analytics.chat_turn_costs WHERE turn_at < v_now - interval '180 days';
  DROP TABLE pg_temp.chat_cost_calls;
  RETURN true;
END
$fn$;

REVOKE ALL ON FUNCTION analytics.refresh_chat_costs(TIMESTAMPTZ) FROM PUBLIC;
DO $fn_acl$
DECLARE
  v_role text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role', 'first_token_metrics_reader'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION analytics.refresh_chat_costs(TIMESTAMPTZ) FROM %I', v_role);
    END IF;
  END LOOP;
END
$fn_acl$;

COMMENT ON FUNCTION analytics.refresh_chat_costs(TIMESTAMPTZ) IS
  '重算 p_since（按整点对齐）之后的每轮成本（含首发平台、来源端 client_surface、发生时是否会员 vip_active）；只收最近 31 天；拿不到建议锁返回 false。pg_cron chat_costs_recent_15m / chat_costs_week_daily 调用。';

COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

-- 回填最近 30 天（函数只收 31 天内；历史起点北京 11-20）
DO $backfill$
BEGIN
  IF NOT analytics.refresh_chat_costs(
    GREATEST(timestamptz '2026-11-19 16:00:00+00', clock_timestamp() - interval '30 days')) THEN
    RAISE EXCEPTION 'chat_turn_costs_vip_active: refresh is running (advisory lock busy), rerun this migration';
  END IF;
END
$backfill$;

DO $postflight$
BEGIN
  IF (SELECT data_type FROM information_schema.columns
       WHERE table_schema = 'analytics' AND table_name = 'chat_turn_costs' AND column_name = 'vip_active')
     IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'postflight: analytics.chat_turn_costs.vip_active missing or not boolean';
  END IF;
  IF strpos(pg_get_functiondef('analytics.refresh_chat_costs(timestamptz)'::regprocedure), 'vip_active = EXCLUDED.vip_active') = 0 THEN
    RAISE EXCEPTION 'postflight: refresh_chat_costs does not write vip_active';
  END IF;
  IF EXISTS (SELECT 1 FROM analytics.chat_turn_costs
              WHERE turn_at >= clock_timestamp() - interval '24 hours' AND vip_active IS NULL
              HAVING count(*) > 0.01 * (SELECT count(*) FROM analytics.chat_turn_costs
                                         WHERE turn_at >= clock_timestamp() - interval '24 hours')) THEN
    RAISE EXCEPTION 'postflight: more than 1%% of last-24h turns have NULL vip_active';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'first_token_metrics_reader') THEN
    IF has_function_privilege('first_token_metrics_reader', 'analytics.refresh_chat_costs(timestamptz)', 'EXECUTE') THEN
      RAISE EXCEPTION 'postflight: reader can execute refresh_chat_costs';
    END IF;
    IF NOT has_column_privilege('first_token_metrics_reader', 'analytics.chat_turn_costs', 'vip_active', 'SELECT') THEN
      RAISE EXCEPTION 'postflight: reader cannot read analytics.chat_turn_costs.vip_active';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     AND has_function_privilege('anon', 'analytics.refresh_chat_costs(timestamptz)', 'EXECUTE') THEN
    RAISE EXCEPTION 'postflight: anon can execute refresh_chat_costs';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role')
     AND has_function_privilege('service_role', 'analytics.refresh_chat_costs(timestamptz)', 'EXECUTE') THEN
    RAISE EXCEPTION 'postflight: service_role can execute refresh_chat_costs';
  END IF;
END
$postflight$;

COMMIT;
