-- domain: ops
-- 大世界卡「说一句就改」（引导页 / 平台美化）的模型调用记进 ops.llm_calls：新 lane card_guide / card_look。
-- 走状态栏那条通道（首发 Surplus，兜底 OpenRouter 侧），每一路调用一行，成本由现有 call-costs /
-- surplus-orphan-costs 任务事后补。形状和润色一样：没有 chat_history_id、没有 panel_trigger，
-- 同一次请求的首发与兜底用 task_run_id 串起来。
--
-- 只扩展：两条 CHECK 各放进这两个 lane（NOT VALID，提交后 VALIDATE），加这两个 lane 的部分索引（事务外）。
-- 2026-12-29 生产只读核对：两条约束原文见下方守卫，均已 VALID；读 llm_calls 的视图（free_zone_turn_facts /
-- llm_call_costs / panel_call_costs / creator_polish_run_costs）和 analytics.refresh_chat_costs 都按 lane 或
-- chat_history_id 过滤，不会收进新 lane。
--
-- 发布：TEST 单文件 → 生产单文件 → 发布写这两个 lane 的后端。旧后端不写，先执行无影响；
-- 后端若先上线，写入被约束拒绝，只发观测事件，不影响作者。
-- 重跑：每一步已完成即跳过。
-- 回滚（forward-fix 优先）：停止记账 = 回滚后端。确需清理：
--   DROP INDEX CONCURRENTLY ops.llm_calls_card_dispatched_idx;
--   DELETE FROM ops.llm_calls WHERE lane IN ('card_guide', 'card_look');
--   然后把两条约束换回下方守卫里的原文。

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $shape$
DECLARE
  v_lane TEXT;
  v_shape TEXT;
  v_lane_old CONSTANT TEXT :=
    'CHECK ((lane = ANY (ARRAY[''chat''::text, ''free_zone''::text, ''status_bar''::text, ''memory_bar''::text, ''polish_opening''::text, ''polish_background''::text])))';
  v_shape_old CONSTANT TEXT :=
    'CHECK ( CASE WHEN (lane = ANY (ARRAY[''status_bar''::text, ''memory_bar''::text])) THEN ((chat_history_id IS NULL) AND (panel_trigger IS NOT NULL) AND (panel_trigger = ANY (ARRAY[''auto''::text, ''manual''::text])) AND (task_run_id IS NULL)) WHEN (lane = ANY (ARRAY[''polish_opening''::text, ''polish_background''::text])) THEN ((chat_history_id IS NULL) AND (panel_trigger IS NULL) AND (task_run_id IS NOT NULL)) ELSE ((chat_history_id IS NOT NULL) AND (panel_trigger IS NULL) AND (task_run_id IS NULL)) END)';
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_lane FROM pg_constraint
    WHERE conrelid = 'ops.llm_calls'::regclass AND conname = 'llm_calls_lane_check' AND contype = 'c';
  SELECT pg_get_constraintdef(oid) INTO v_shape FROM pg_constraint
    WHERE conrelid = 'ops.llm_calls'::regclass AND conname = 'llm_calls_lane_shape_check' AND contype = 'c';
  IF v_lane IS NULL OR v_shape IS NULL THEN
    RAISE EXCEPTION 'card_assist_llm_calls: lane constraints missing';
  END IF;
  -- NOT VALID 的约束 deparse 会带后缀，空白也压成一个再比
  v_lane := btrim(regexp_replace(replace(v_lane, ' NOT VALID', ''), '\s+', ' ', 'g'));
  v_shape := btrim(regexp_replace(replace(v_shape, ' NOT VALID', ''), '\s+', ' ', 'g'));

  IF strpos(v_lane, '''card_look''::text') = 0 THEN
    IF v_lane <> v_lane_old THEN
      RAISE EXCEPTION 'card_assist_llm_calls: lane constraint differs: %', v_lane;
    END IF;
    ALTER TABLE ops.llm_calls DROP CONSTRAINT llm_calls_lane_check;
    ALTER TABLE ops.llm_calls ADD CONSTRAINT llm_calls_lane_check
      CHECK (lane IN ('chat', 'free_zone', 'status_bar', 'memory_bar', 'polish_opening', 'polish_background',
                      'card_guide', 'card_look')) NOT VALID;
  END IF;

  IF strpos(v_shape, '''card_look''::text') = 0 THEN
    IF v_shape <> v_shape_old THEN
      RAISE EXCEPTION 'card_assist_llm_calls: lane shape constraint differs: %', v_shape;
    END IF;
    ALTER TABLE ops.llm_calls DROP CONSTRAINT llm_calls_lane_shape_check;
    ALTER TABLE ops.llm_calls ADD CONSTRAINT llm_calls_lane_shape_check CHECK (
      CASE
        -- CHECK 遇到 NULL 会放行，所以必填项都写成显式 IS NOT NULL
        WHEN lane IN ('status_bar', 'memory_bar')
          THEN chat_history_id IS NULL AND panel_trigger IS NOT NULL AND panel_trigger IN ('auto', 'manual')
            AND task_run_id IS NULL
        WHEN lane IN ('polish_opening', 'polish_background', 'card_guide', 'card_look')
          THEN chat_history_id IS NULL AND panel_trigger IS NULL AND task_run_id IS NOT NULL
        ELSE chat_history_id IS NOT NULL AND panel_trigger IS NULL AND task_run_id IS NULL
      END) NOT VALID;
  END IF;
END;
$shape$;

COMMENT ON COLUMN ops.llm_calls.task_run_id IS
  '非聊天任务一次请求内各路调用共用的 id（软引用，无对应表）：润色 lane 与大世界卡改引导页 / 美化 lane 必填，其余 lane 为空';

COMMIT;

-- 校验约束（SHARE UPDATE EXCLUSIVE，不挡读写）
SET lock_timeout = '5s';
SET statement_timeout = '300s';
ALTER TABLE ops.llm_calls VALIDATE CONSTRAINT llm_calls_lane_check;
ALTER TABLE ops.llm_calls VALIDATE CONSTRAINT llm_calls_lane_shape_check;

-- 对账任务按 lane 分支各走自己的部分索引
CREATE INDEX CONCURRENTLY IF NOT EXISTS llm_calls_card_dispatched_idx
  ON ops.llm_calls (dispatched_at) WHERE lane IN ('card_guide', 'card_look');

-- 尾检
DO $postflight$
BEGIN
  IF (SELECT count(*) FROM pg_constraint WHERE conrelid = 'ops.llm_calls'::regclass
      AND conname IN ('llm_calls_lane_check', 'llm_calls_lane_shape_check') AND convalidated
      AND strpos(pg_get_constraintdef(oid), '''card_guide''::text') > 0
      AND strpos(pg_get_constraintdef(oid), '''card_look''::text') > 0
      AND strpos(pg_get_constraintdef(oid), '''polish_background''::text') > 0
      AND strpos(pg_get_constraintdef(oid), '''memory_bar''::text') > 0) <> 2 THEN
    RAISE EXCEPTION 'postflight: lane constraints not widened / validated';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_index WHERE indexrelid = to_regclass('ops.llm_calls_card_dispatched_idx')
                 AND indisvalid AND indisready) THEN
    RAISE EXCEPTION 'postflight: card index not valid';
  END IF;
END;
$postflight$;
