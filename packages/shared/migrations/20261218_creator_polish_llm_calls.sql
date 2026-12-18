-- domain: ops + analytics
-- 角色卡润色（开场白 / 背景）的模型调用记进 ops.llm_calls（新 lane），给润色成本看板和背景首发分桶实验（grok / argon）用。
-- 每次润色的每一路调用（首发、兜底、出字后重写；成功、失败、落败被取消）一行；成本由现有 call-costs 任务事后补
-- （OpenRouter 按 generation id）。润色不属于任何聊天轮次：chat_history_id 为空，同一次润色的各路调用用
-- task_run_id 串起来（软引用，无对应表），所以经营核心、每轮成本视图、面板视图都不会收进润色行。
--
-- 只扩展：
--   1. 新列 ops.llm_calls.task_run_id uuid（可空，元数据级操作）；
--   2. llm_calls_lane_check 加 polish_opening / polish_background（NOT VALID，提交后 VALIDATE）；
--   3. llm_calls_panel_shape_check 换成 llm_calls_lane_shape_check（NOT VALID，提交后 VALIDATE）：
--      面板 lane：没有 chat_history_id、panel_trigger 必填、没有 task_run_id；
--      润色 lane：没有 chat_history_id、没有 panel_trigger、task_run_id 必填；
--      其余（聊天）：chat_history_id 必填、没有 panel_trigger、没有 task_run_id；
--   4. 新视图 analytics.creator_polish_run_costs（每次润色一行），只授 service_role 与 first_token_metrics_reader；
--   5. 润色行的部分索引（CONCURRENTLY，事务外）。
-- 2026-12-18 生产只读核对：lane 约束与 panel_shape 约束原文见下方守卫，均已 VALID；llm_calls 依赖视图
-- 为 free_zone_turn_facts / llm_call_costs / panel_call_costs，都按 lane 过滤，不受新 lane 影响。
--
-- 发布：TEST 单文件 → 生产单文件 → 发布写润色行的后端。旧后端不写润色行，先执行无影响；
-- 后端若先于迁移上线，写入被约束拒绝，只发观测事件，不影响润色。
-- 重跑：每一步已完成即跳过。
-- 回滚（forward-fix 优先）：停止记账 = 回滚后端。确需清理：
--   DROP VIEW analytics.creator_polish_run_costs;
--   DROP INDEX CONCURRENTLY ops.llm_calls_polish_dispatched_idx;
--   DELETE FROM ops.llm_calls WHERE lane IN ('polish_opening','polish_background');
--   然后把 lane_shape 约束换回原 panel_shape 定义、lane 约束恢复为四值、DROP COLUMN task_run_id。

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1–3. ops.llm_calls 形状
DO $shape$
DECLARE
  v_lane TEXT;
  v_panel TEXT;
  v_lane_old CONSTANT TEXT :=
    'CHECK ((lane = ANY (ARRAY[''chat''::text, ''free_zone''::text, ''status_bar''::text, ''memory_bar''::text])))';
  v_panel_old CONSTANT TEXT :=
    'CHECK ( CASE WHEN (lane = ANY (ARRAY[''status_bar''::text, ''memory_bar''::text])) THEN ((chat_history_id IS NULL) AND (panel_trigger IS NOT NULL) AND (panel_trigger = ANY (ARRAY[''auto''::text, ''manual''::text]))) ELSE ((chat_history_id IS NOT NULL) AND (panel_trigger IS NULL)) END)';
BEGIN
  IF to_regclass('ops.llm_calls') IS NULL THEN
    RAISE EXCEPTION 'creator_polish_llm_calls: ops.llm_calls missing';
  END IF;

  ALTER TABLE ops.llm_calls ADD COLUMN IF NOT EXISTS task_run_id UUID;

  SELECT pg_get_constraintdef(oid) INTO v_lane FROM pg_constraint
    WHERE conrelid = 'ops.llm_calls'::regclass AND conname = 'llm_calls_lane_check' AND contype = 'c';
  IF v_lane IS NULL THEN
    RAISE EXCEPTION 'creator_polish_llm_calls: lane constraint missing';
  ELSIF strpos(v_lane, '''polish_background''::text') = 0 THEN
    IF v_lane <> v_lane_old THEN
      RAISE EXCEPTION 'creator_polish_llm_calls: lane constraint differs: %', v_lane;
    END IF;
    ALTER TABLE ops.llm_calls DROP CONSTRAINT llm_calls_lane_check;
    ALTER TABLE ops.llm_calls ADD CONSTRAINT llm_calls_lane_check
      CHECK (lane IN ('chat', 'free_zone', 'status_bar', 'memory_bar', 'polish_opening', 'polish_background')) NOT VALID;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'ops.llm_calls'::regclass AND conname = 'llm_calls_lane_shape_check') THEN
    SELECT pg_get_constraintdef(oid) INTO v_panel FROM pg_constraint
      WHERE conrelid = 'ops.llm_calls'::regclass AND conname = 'llm_calls_panel_shape_check' AND contype = 'c';
    IF v_panel IS NULL THEN
      RAISE EXCEPTION 'creator_polish_llm_calls: panel shape constraint missing';
    END IF;
    -- deparse 会换行缩进，空白压成一个再比
    IF btrim(regexp_replace(v_panel, '\s+', ' ', 'g')) <> v_panel_old THEN
      RAISE EXCEPTION 'creator_polish_llm_calls: panel shape constraint differs: %', v_panel;
    END IF;
    ALTER TABLE ops.llm_calls ADD CONSTRAINT llm_calls_lane_shape_check CHECK (
      CASE
        -- CHECK 遇到 NULL 会放行，所以必填项都写成显式 IS NOT NULL
        WHEN lane IN ('status_bar', 'memory_bar')
          THEN chat_history_id IS NULL AND panel_trigger IS NOT NULL AND panel_trigger IN ('auto', 'manual')
            AND task_run_id IS NULL
        WHEN lane IN ('polish_opening', 'polish_background')
          THEN chat_history_id IS NULL AND panel_trigger IS NULL AND task_run_id IS NOT NULL
        ELSE chat_history_id IS NOT NULL AND panel_trigger IS NULL AND task_run_id IS NULL
      END) NOT VALID;
    ALTER TABLE ops.llm_calls DROP CONSTRAINT llm_calls_panel_shape_check;
  END IF;
END;
$shape$;

COMMENT ON COLUMN ops.llm_calls.task_run_id IS
  '非聊天任务一次请求内各路调用共用的 id（软引用，无对应表）：润色 lane 必填（同一次润色的首发 / 兜底 / 重写），其余 lane 为空';

-- 4. 每次润色一行（北京日界；成本待补 / 查不到的调用单独计数，金额只加已知和估算的）
CREATE OR REPLACE VIEW analytics.creator_polish_run_costs AS
SELECT
  l.task_run_id,
  (min(l.dispatched_at) AT TIME ZONE 'Asia/Shanghai')::date AS day_cn,
  min(l.dispatched_at) AS started_at,
  CASE min(l.lane) WHEN 'polish_background' THEN 'background' ELSE 'opening' END AS target,
  max(l.model) FILTER (WHERE l.role = 'primary') AS primary_model,
  max(l.client_surface) AS client_surface,
  count(*)::int AS calls,
  count(*) FILTER (WHERE l.role IS DISTINCT FROM 'primary')::int AS fallback_calls,
  count(*) FILTER (WHERE l.cost_source IS NULL)::int AS cost_pending_calls,
  count(*) FILTER (WHERE l.cost_source = 'unavailable')::int AS cost_missing_calls,
  count(*) FILTER (WHERE l.cost_source = 'estimated')::int AS cost_estimated_calls,
  COALESCE(sum(l.cost_usd) FILTER (
    WHERE l.cost_source IS NOT NULL AND l.cost_source <> 'unavailable'), 0) AS total_cost_usd,
  COALESCE(sum(l.cost_usd) FILTER (
    WHERE l.role = 'primary' AND l.cost_source IS NOT NULL AND l.cost_source <> 'unavailable'), 0) AS primary_cost_usd,
  COALESCE(sum(l.cost_usd) FILTER (
    WHERE l.role IS DISTINCT FROM 'primary' AND l.cost_source IS NOT NULL AND l.cost_source <> 'unavailable'), 0)
    AS fallback_cost_usd
FROM ops.llm_calls l
WHERE l.lane IN ('polish_opening', 'polish_background') AND l.dispatched_at IS NOT NULL
GROUP BY l.task_run_id;

COMMENT ON VIEW analytics.creator_polish_run_costs IS
  '角色卡润色每次一行：primary_model 是首发（背景润色 12-18 起按它分 grok / argon 两桶）；fallback_* 含出字后重写和起了但没用上的兜底；成本只加已知和估算的调用，cost_pending_calls > 0 表示还没补完';

DO $grants$
DECLARE
  v_view CONSTANT TEXT := 'analytics.creator_polish_run_costs';
BEGIN
  EXECUTE format('REVOKE ALL ON %s FROM PUBLIC', v_view);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE format('REVOKE ALL ON %s FROM anon', v_view);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE format('REVOKE ALL ON %s FROM authenticated', v_view);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    EXECUTE format('GRANT SELECT ON %s TO service_role', v_view);
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'first_token_metrics_reader') THEN
    EXECUTE format('GRANT SELECT ON %s TO first_token_metrics_reader', v_view);
  END IF;
END;
$grants$;

COMMIT;

-- 2–3b. 校验约束（SHARE UPDATE EXCLUSIVE，不挡读写）
SET lock_timeout = '5s';
SET statement_timeout = '300s';
ALTER TABLE ops.llm_calls VALIDATE CONSTRAINT llm_calls_lane_check;
ALTER TABLE ops.llm_calls VALIDATE CONSTRAINT llm_calls_lane_shape_check;

-- 5. 视图与看板按润色行扫
CREATE INDEX CONCURRENTLY IF NOT EXISTS llm_calls_polish_dispatched_idx
  ON ops.llm_calls (dispatched_at) WHERE lane IN ('polish_opening', 'polish_background');

-- 尾检
DO $postflight$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'ops.llm_calls'::regclass
                 AND attname = 'task_run_id' AND NOT attisdropped AND atttypid = 'uuid'::regtype) THEN
    RAISE EXCEPTION 'postflight: task_run_id missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'ops.llm_calls'::regclass
                 AND conname = 'llm_calls_lane_check' AND convalidated
                 AND strpos(pg_get_constraintdef(oid), '''polish_background''::text') > 0
                 AND strpos(pg_get_constraintdef(oid), '''memory_bar''::text') > 0) THEN
    RAISE EXCEPTION 'postflight: lane constraint not widened / validated';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'ops.llm_calls'::regclass
                 AND conname = 'llm_calls_lane_shape_check' AND convalidated) THEN
    RAISE EXCEPTION 'postflight: lane shape constraint missing / not validated';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'ops.llm_calls'::regclass
             AND conname = 'llm_calls_panel_shape_check') THEN
    RAISE EXCEPTION 'postflight: old panel shape constraint still present';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_index WHERE indexrelid = to_regclass('ops.llm_calls_polish_dispatched_idx')
                 AND indisvalid AND indisready) THEN
    RAISE EXCEPTION 'postflight: polish index not valid';
  END IF;
  IF has_table_privilege('anon', 'analytics.creator_polish_run_costs', 'SELECT')
     OR has_table_privilege('authenticated', 'analytics.creator_polish_run_costs', 'SELECT') THEN
    RAISE EXCEPTION 'postflight: polish cost view exposed to API roles';
  END IF;
END;
$postflight$;

NOTIFY pgrst, 'reload schema';
