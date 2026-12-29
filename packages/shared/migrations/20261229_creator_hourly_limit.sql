-- Domain: app_core（创作：每小时新建 / 导入上限）
-- 设计：.trellis/tasks/12-28-advanced-card/design.md §2.1。
--
-- 做什么：app_core.mutate_creator_character 里每人每小时最多新建 30 张改成 50 张，方便作者把现成的卡搬过来。
--   简洁模式和高级创作共用这一个计数，其余行为不变。
-- 前置：20261228_advanced_cards.sql。
-- 执行：TEST → 生产；与代码发布先后无关。函数原文对不上就整份中止，可重跑。
-- 回滚：同样的写法把 >=50 换回 >=30。
-- 验证：bash scripts/test-advanced-card-migration.sh
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $$
DECLARE
  v_from constant text := $a$created_at>now()-interval '1 hour')>=30 THEN$a$;
  v_to constant text := $b$created_at>now()-interval '1 hour')>=50 THEN$b$;
  v_def text;
  v_hits integer;
BEGIN
  IF to_regprocedure('app_core.mutate_creator_character(uuid,uuid,text,integer,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'creator hourly limit: mutate_creator_character missing';
  END IF;
  v_def := replace(pg_get_functiondef('app_core.mutate_creator_character(uuid,uuid,text,integer,jsonb)'::regprocedure), E'\r', '');
  IF position(v_to IN v_def) > 0 THEN
    RETURN;  -- 已改（重跑）
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from);
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'creator hourly limit: expected exactly one match, found %; refusing to rewrite', v_hits;
  END IF;
  EXECUTE replace(v_def, v_from, v_to);
END
$$;

COMMIT;
