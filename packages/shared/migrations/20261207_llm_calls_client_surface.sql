-- domain: ops + analytics
-- 为 ops.llm_calls 增加逐次调用来源端列 client_surface，并在 analytics.llm_call_costs 视图末尾追加 l.client_surface。
-- 历史未采集行直接透出 NULL（不做 COALESCE），避免与实时链路无法识别的 'unknown' 混淆。
-- 采用小写标识符正则格式约束（^[a-z][a-z0-9_]{1,31}$），未来新增端（android / ios 等）免改表 DDL。
--
-- 前置：20261202_llm_call_costs_provider_name.sql（analytics.llm_call_costs 为 18 列，末列 provider_name）。
-- 只扩展：
--   - ops.llm_calls 加可空列（PG17 元数据级操作，无表重写），CHECK 走 NOT VALID + VALIDATE；
--   - analytics.llm_call_costs 在选择列表末尾追加 l.client_surface，不改变既有列顺序与类型；
--   - 依赖视图 analytics.llm_turn_costs、analytics.free_zone_call_costs 按列名引用，不受影响；
--   - CREATE OR REPLACE VIEW 保留原有授权（service_role、first_token_metrics_reader），末尾核对。
--
-- 发布：TEST 单文件 → 生产单文件 → 20261207_chat_turn_costs_client_surface.sql → 后端发布。可幂等重跑。
-- 验证：bash scripts/test-surface-attribution-migrations.sh
-- 回滚（多一列不影响现有读者，一般不需要；仅在后端停止写 client_surface 且下游未引用时执行）：
--   1. 若已执行 20261207_chat_turn_costs_client_surface.sql，先回滚该迁移；
--   2. DROP VIEW analytics.llm_call_costs CASCADE，按 20261202_llm_call_costs_provider_name.sql 后的 18 列定义
--      重建 analytics.llm_call_costs 及其依赖视图（llm_turn_costs、free_zone_call_costs）并补授权；
--   3. ALTER TABLE ops.llm_calls DROP COLUMN IF EXISTS client_surface;

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. 前置检查 + ops.llm_calls 加列与格式约束
DO $guard$
BEGIN
  IF to_regclass('ops.llm_calls') IS NULL THEN
    RAISE EXCEPTION 'llm_calls_client_surface: ops.llm_calls missing';
  END IF;
  IF to_regclass('analytics.llm_call_costs') IS NULL THEN
    RAISE EXCEPTION 'llm_calls_client_surface: analytics.llm_call_costs missing';
  END IF;
END
$guard$;

ALTER TABLE ops.llm_calls ADD COLUMN IF NOT EXISTS client_surface TEXT;

COMMENT ON COLUMN ops.llm_calls.client_surface IS
  '当次请求的客户端来源端（如 telegram / web / android / ios / unknown）；历史未采集行为 NULL；采用格式约束，未来新端免改表 DDL。';

DO $chk$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'ops.llm_calls'::regclass
       AND conname = 'llm_calls_client_surface_format_check'
  ) THEN
    ALTER TABLE ops.llm_calls
      ADD CONSTRAINT llm_calls_client_surface_format_check
      CHECK (client_surface IS NULL OR client_surface ~ '^[a-z][a-z0-9_]{1,31}$') NOT VALID;
  END IF;
END
$chk$;

ALTER TABLE ops.llm_calls VALIDATE CONSTRAINT llm_calls_client_surface_format_check;

-- 2. analytics.llm_call_costs 末尾追加 l.client_surface（直接透出 NULL，不做 COALESCE）
DO $view_expand$
DECLARE
  v_cols TEXT[];
  v_expected CONSTANT TEXT[] := ARRAY[
    'id', 'chat_history_id', 'lane', 'model_id', 'role', 'slot', 'provider', 'provider_model',
    'dispatched_at', 'end_reason', 'won', 'cost_source', 'cost_pending', 'cost_estimated',
    'cost_usd', 'prompt_tokens', 'completion_tokens', 'provider_name'];
  v_def TEXT;
  v_pattern CONSTANT TEXT := 'l\.provider_name(\s+FROM\s)';
  v_matches INTEGER;
BEGIN
  SELECT array_agg(attname::text ORDER BY attnum) INTO v_cols
    FROM pg_attribute
   WHERE attrelid = 'analytics.llm_call_costs'::regclass AND attnum > 0 AND NOT attisdropped;

  IF v_cols = v_expected || ARRAY['client_surface'] THEN
    RAISE NOTICE 'llm_calls_client_surface: analytics.llm_call_costs already has client_surface, skipped';
    RETURN;
  END IF;
  IF v_cols IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION 'llm_calls_client_surface: unexpected analytics.llm_call_costs columns % (apply 20261202_llm_call_costs_provider_name.sql first)', v_cols;
  END IF;

  v_def := pg_get_viewdef('analytics.llm_call_costs'::regclass);
  SELECT count(*) INTO v_matches FROM regexp_matches(v_def, v_pattern, 'g');
  IF v_matches <> 1 THEN
    RAISE EXCEPTION 'llm_calls_client_surface: select list end (l.provider_name FROM) found % times', v_matches;
  END IF;
  EXECUTE 'CREATE OR REPLACE VIEW analytics.llm_call_costs AS '
    || regexp_replace(v_def, v_pattern, 'l.provider_name, l.client_surface\1');
END;
$view_expand$;

COMMENT ON COLUMN analytics.llm_call_costs.client_surface IS
  '当次模型调用的客户端来源端（直接透出 ops.llm_calls.client_surface）；历史未采集行返回 NULL，不做 COALESCE。';

-- 3. Postflight 断言（列、约束有效、视图列与既有授权）
DO $postflight$
BEGIN
  IF (SELECT data_type FROM information_schema.columns
       WHERE table_schema = 'ops' AND table_name = 'llm_calls' AND column_name = 'client_surface')
     IS DISTINCT FROM 'text' THEN
    RAISE EXCEPTION 'postflight: ops.llm_calls.client_surface missing or not text';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'ops.llm_calls'::regclass
       AND conname = 'llm_calls_client_surface_format_check'
       AND convalidated = true
  ) THEN
    RAISE EXCEPTION 'postflight: llm_calls_client_surface_format_check missing or not validated';
  END IF;
  IF (SELECT data_type FROM information_schema.columns
       WHERE table_schema = 'analytics' AND table_name = 'llm_call_costs' AND column_name = 'client_surface')
     IS DISTINCT FROM 'text' THEN
    RAISE EXCEPTION 'postflight: analytics.llm_call_costs.client_surface missing or not text';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'first_token_metrics_reader')
     AND NOT has_table_privilege('first_token_metrics_reader', 'analytics.llm_call_costs', 'SELECT') THEN
    RAISE EXCEPTION 'postflight: first_token_metrics_reader lost SELECT on analytics.llm_call_costs';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role')
     AND NOT has_table_privilege('service_role', 'analytics.llm_call_costs', 'SELECT') THEN
    RAISE EXCEPTION 'postflight: service_role lost SELECT on analytics.llm_call_costs';
  END IF;
END;
$postflight$;

COMMIT;
