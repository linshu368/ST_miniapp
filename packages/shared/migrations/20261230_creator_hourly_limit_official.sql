-- Domain: app_core（创作：每小时新建 / 导入上限不管官方发布）
-- 设计：.trellis/tasks/12-28-advanced-card/design.md §2.1。
--
-- 做什么：app_core.mutate_creator_character 里每人每小时最多新建 50 张的限制，不再管官方发布用的系统用户。
--   玩家照旧 50 张，其余行为不变。
-- 为什么：买来的卡一批上百张，都归系统用户，会被这个限制拦成好几个小时。系统用户登录不了，只有运营命令能用它建卡。
-- 前置：20261229_creator_hourly_limit.sql、20261230_advanced_card_purchase_batch.sql。
-- 执行：TEST → 生产；与代码发布先后无关。函数原文对不上就整份中止，可重跑。
-- 回滚：同样的写法把 v_to 换回 v_from。
-- 验证：bash scripts/test-advanced-card-migration.sh
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $$
DECLARE
  v_from constant text := $a$IF (SELECT count(*) FROM app_core.character_creations WHERE owner_user_id=p_user_id AND created_at>now()-interval '1 hour')>=50 THEN$a$;
  -- 后端 features/creator/official.ts 用同一个 id
  v_to constant text := $b$IF p_user_id<>'c0f1c1a1-1230-4000-8000-000000000000'::uuid AND (SELECT count(*) FROM app_core.character_creations WHERE owner_user_id=p_user_id AND created_at>now()-interval '1 hour')>=50 THEN$b$;
  v_def text;
  v_hits integer;
BEGIN
  IF to_regprocedure('app_core.mutate_creator_character(uuid,uuid,text,integer,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'creator hourly limit (official): mutate_creator_character missing';
  END IF;
  v_def := replace(pg_get_functiondef('app_core.mutate_creator_character(uuid,uuid,text,integer,jsonb)'::regprocedure), E'\r', '');
  IF position(v_to IN v_def) > 0 THEN
    RETURN;  -- 已改（重跑）
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from);
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'creator hourly limit (official): expected exactly one match, found %; refusing to rewrite', v_hits;
  END IF;
  EXECUTE replace(v_def, v_from, v_to);
END
$$;

COMMIT;
