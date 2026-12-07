-- domain: analytics
-- 为每轮聊天成本汇总表 analytics.chat_turn_costs 增加 client_surface 维度，并原地更新 analytics.refresh_chat_costs(timestamptz)。
-- 聚合规则：优先取首发调用（role = 'primary'）的 client_surface，无则取该轮任意非空值；历史未采集行保留 NULL。
--
-- 前置：
--   - 20261127_chat_cost_platform.sql（analytics.chat_turn_costs 含 platform 列）
--   - 20261207_llm_calls_client_surface.sql（ops.llm_calls 与 analytics.llm_call_costs 含 client_surface 列）
--
-- 双事务拆分（复用 20261127_chat_cost_platform.sql 范式）：
--   - 事务 1：加可空列（元数据操作）+ NOT VALID / VALIDATE 约束 + 原地替换 refresh_chat_costs + 权限锁定，立刻提交不挡读；
--   - 事务 2：对最近 24h 轻刷验证函数可运行且幂等（历史行 client_surface 本身为 NULL，无需全量重刷 30 天）+ postflight 断言。
--
-- 发布：TEST 单文件 → 生产单文件（在 20261207_llm_calls_client_surface.sql 之后）→ 后端发布。可幂等重跑。
-- 验证：bash scripts/test-surface-attribution-migrations.sh
-- 回滚（看板先去掉 client_surface 引用）：
--   1. 重新执行 20261127_chat_cost_platform.sql 中的 analytics.refresh_chat_costs(timestamptz) 函数定义与 REVOKE；
--   2. ALTER TABLE analytics.chat_turn_costs DROP COLUMN IF EXISTS client_surface;

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $guard$
BEGIN
  IF to_regprocedure('analytics.refresh_chat_costs(timestamptz)') IS NULL
     OR to_regclass('analytics.chat_turn_costs') IS NULL THEN
    RAISE EXCEPTION 'chat_turn_costs_client_surface: run 20261127_chat_cost_rollups.sql and 20261127_chat_cost_platform.sql first';
  END IF;
  IF (SELECT data_type FROM information_schema.columns
       WHERE table_schema = 'analytics' AND table_name = 'chat_turn_costs' AND column_name = 'platform')
     IS DISTINCT FROM 'text' THEN
    RAISE EXCEPTION 'chat_turn_costs_client_surface: analytics.chat_turn_costs.platform missing (apply 20261127_chat_cost_platform.sql first)';
  END IF;
  IF (SELECT data_type FROM information_schema.columns
       WHERE table_schema = 'ops' AND table_name = 'llm_calls' AND column_name = 'client_surface')
     IS DISTINCT FROM 'text'
     OR (SELECT data_type FROM information_schema.columns
          WHERE table_schema = 'analytics' AND table_name = 'llm_call_costs' AND column_name = 'client_surface')
     IS DISTINCT FROM 'text' THEN
    RAISE EXCEPTION 'chat_turn_costs_client_surface: apply 20261207_llm_calls_client_surface.sql first';
  END IF;
END
$guard$;

ALTER TABLE analytics.chat_turn_costs ADD COLUMN IF NOT EXISTS client_surface TEXT;

COMMENT ON COLUMN analytics.chat_turn_costs.client_surface IS
  '这一轮对话的客户端来源端（优先取 role = ''primary'' 的 client_surface，无则取该轮任意非空值）；历史未采集行为 NULL。';

DO $chk$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'analytics.chat_turn_costs'::regclass
       AND conname = 'chat_turn_costs_client_surface_format_check'
  ) THEN
    ALTER TABLE analytics.chat_turn_costs
      ADD CONSTRAINT chat_turn_costs_client_surface_format_check
      CHECK (client_surface IS NULL OR client_surface ~ '^[a-z][a-z0-9_]{1,31}$') NOT VALID;
  END IF;
END
$chk$;

ALTER TABLE analytics.chat_turn_costs VALIDATE CONSTRAINT chat_turn_costs_client_surface_format_check;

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

  INSERT INTO analytics.chat_turn_costs AS t (
    chat_history_id, turn_at, lane, model_id, platform, client_surface,
    calls, primary_calls, fallback_calls, rewrite_calls,
    total_cost_usd, primary_won_cost_usd, primary_lost_cost_usd, fallback_cost_usd, rewrite_cost_usd,
    estimated_cost_usd, known_calls, pending_calls, unavailable_calls, prompt_tokens, completion_tokens,
    refreshed_at)
  SELECT chat_history_id, min(dispatched_at), min(lane),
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
    completion_tokens = EXCLUDED.completion_tokens, refreshed_at = EXCLUDED.refreshed_at;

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
  '重算 p_since（按整点对齐）之后的每轮成本（含首发平台与来源端 client_surface）；只收最近 31 天；拿不到建议锁返回 false。pg_cron chat_costs_recent_15m / chat_costs_week_daily 调用。';

COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

-- 轻刷最近 24h 验证新函数可运行且幂等（历史行 client_surface 本身为 NULL，无需全量重刷 30 天）
DO $backfill$
BEGIN
  IF NOT analytics.refresh_chat_costs(clock_timestamp() - interval '24 hours') THEN
    RAISE EXCEPTION 'chat_turn_costs_client_surface: refresh is running (advisory lock busy), rerun this migration';
  END IF;
END
$backfill$;

DO $postflight$
BEGIN
  IF (SELECT data_type FROM information_schema.columns
       WHERE table_schema = 'analytics' AND table_name = 'chat_turn_costs' AND column_name = 'client_surface')
     IS DISTINCT FROM 'text' THEN
    RAISE EXCEPTION 'postflight: analytics.chat_turn_costs.client_surface missing or not text';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'analytics.chat_turn_costs'::regclass
       AND conname = 'chat_turn_costs_client_surface_format_check'
       AND convalidated = true
  ) THEN
    RAISE EXCEPTION 'postflight: chat_turn_costs_client_surface_format_check missing or not validated';
  END IF;
  IF strpos(pg_get_functiondef('analytics.refresh_chat_costs(timestamptz)'::regprocedure), 'client_surface = EXCLUDED.client_surface') = 0 THEN
    RAISE EXCEPTION 'postflight: refresh_chat_costs does not write client_surface';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'first_token_metrics_reader') THEN
    IF has_function_privilege('first_token_metrics_reader', 'analytics.refresh_chat_costs(timestamptz)', 'EXECUTE') THEN
      RAISE EXCEPTION 'postflight: reader can execute refresh_chat_costs';
    END IF;
    IF NOT has_column_privilege('first_token_metrics_reader', 'analytics.chat_turn_costs', 'client_surface', 'SELECT') THEN
      RAISE EXCEPTION 'postflight: reader cannot read analytics.chat_turn_costs.client_surface';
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
