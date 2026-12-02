-- domain: analytics
-- 每次上游调用的成本视图 analytics.llm_call_costs 末尾加输出列 provider_name（实际上游供应商，取 ops.llm_calls.provider_name），
-- 给看板「聊天｜02 兜底成功率与失败原因」按供应商拆兜底 / 重写的出字、超时、报错（Grafana 只读账号读不了 ops）。
--
-- 背景：12-01 晚付费兜底大量超时，排查不出卡住的是哪家。provider_name 以前只有交付那一路有值；
-- 后端同批改动让补成本任务（call-costs.ts）顺带把查到的供应商填进其余调用（落败、超时、重写），只填空值。
--
-- 只扩展：在现行定义的选择列表末尾（l.completion_tokens 之后）追加 l.provider_name，其余原样。
-- 依赖视图 analytics.llm_turn_costs、analytics.free_zone_call_costs 按列名引用，不受影响；
-- CREATE OR REPLACE VIEW 保留原有授权（service_role、first_token_metrics_reader），末尾核对。
-- 2026-12-02 生产只读结构核对：视图属主 postgres、无 reloptions，17 列，末两列 prompt_tokens / completion_tokens。
--
-- 守卫：已有 provider_name 列就跳过（重跑无变化）；现有输出列不是那 17 列（顺序一致）或末尾找不到唯一的
-- 选择列表末尾 `l.completion_tokens FROM` 就整体拒绝；ops.llm_calls.provider_name 不是 text 也拒绝。
--
-- 发布：TEST 单文件 → 生产单文件。与后端发布互不依赖（列先有、值后到都可以）。
-- 验证：执行后 `SELECT provider_name FROM analytics.llm_call_costs LIMIT 0;` 以 first_token_metrics_reader 能读；
--       依赖视图可查。
-- 回滚：多一列不影响现有读者，一般不需要。真要去掉只能
--   DROP VIEW analytics.llm_call_costs CASCADE，再按现行定义（去掉末列）重建它和 llm_turn_costs、free_zone_call_costs 并补授权。

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $provider_name$
DECLARE
  v_cols TEXT[];
  v_expected CONSTANT TEXT[] := ARRAY[
    'id', 'chat_history_id', 'lane', 'model_id', 'role', 'slot', 'provider', 'provider_model',
    'dispatched_at', 'end_reason', 'won', 'cost_source', 'cost_pending', 'cost_estimated',
    'cost_usd', 'prompt_tokens', 'completion_tokens'];
  v_def TEXT;
  v_pattern CONSTANT TEXT := 'l\.completion_tokens(\s+FROM\s)';
  v_matches INTEGER;
BEGIN
  IF to_regclass('analytics.llm_call_costs') IS NULL THEN
    RAISE EXCEPTION 'llm_call_costs_provider_name: analytics.llm_call_costs missing';
  END IF;
  IF (SELECT data_type FROM information_schema.columns
       WHERE table_schema = 'ops' AND table_name = 'llm_calls' AND column_name = 'provider_name')
     IS DISTINCT FROM 'text' THEN
    RAISE EXCEPTION 'llm_call_costs_provider_name: ops.llm_calls.provider_name missing or not text';
  END IF;

  SELECT array_agg(attname::text ORDER BY attnum) INTO v_cols
    FROM pg_attribute
   WHERE attrelid = 'analytics.llm_call_costs'::regclass AND attnum > 0 AND NOT attisdropped;
  IF v_cols = v_expected || ARRAY['provider_name'] THEN
    RAISE NOTICE 'llm_call_costs_provider_name: already applied, skipped';
    RETURN;
  END IF;
  IF v_cols IS DISTINCT FROM v_expected THEN
    RAISE EXCEPTION 'llm_call_costs_provider_name: unexpected columns %', v_cols;
  END IF;

  v_def := pg_get_viewdef('analytics.llm_call_costs'::regclass);
  SELECT count(*) INTO v_matches FROM regexp_matches(v_def, v_pattern, 'g');
  IF v_matches <> 1 THEN
    RAISE EXCEPTION 'llm_call_costs_provider_name: select list end found % times', v_matches;
  END IF;
  EXECUTE 'CREATE OR REPLACE VIEW analytics.llm_call_costs AS '
    || regexp_replace(v_def, v_pattern, 'l.completion_tokens, l.provider_name\1');
END;
$provider_name$;

COMMENT ON COLUMN analytics.llm_call_costs.provider_name IS
  '实际上游供应商（OpenRouter 生成记录 / Surplus 请求记录里的 provider_name）；交付那一路实时补齐，其余调用由补成本任务约 20 分钟后补（Surplus 未交付首发约 2 小时），查不到为空';

-- 核对授权仍在（CREATE OR REPLACE 不应改动 ACL）
DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'first_token_metrics_reader')
     AND NOT has_table_privilege('first_token_metrics_reader', 'analytics.llm_call_costs', 'SELECT') THEN
    RAISE EXCEPTION 'llm_call_costs_provider_name: first_token_metrics_reader lost SELECT';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role')
     AND NOT has_table_privilege('service_role', 'analytics.llm_call_costs', 'SELECT') THEN
    RAISE EXCEPTION 'llm_call_costs_provider_name: service_role lost SELECT';
  END IF;
END;
$grants$;

COMMIT;
