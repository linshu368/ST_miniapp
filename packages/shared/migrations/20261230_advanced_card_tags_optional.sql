-- Domain: app_core（大世界卡：公开条件）
--
-- 做什么：app_core.mutate_creator_character 发布时不再要求大世界卡有标签；纯文本卡照旧要求。
-- 为什么：买来的卡有些作者没写标签，不该因此不能公开。
-- 前置：20261228_advanced_cards.sql、20261229_creator_hourly_limit.sql。
-- 执行：TEST → 生产；先执行再发代码，否则没标签的卡公开时会报「请先补齐角色必填内容」。函数原文对不上就整份中止，可重跑。
-- 回滚：同样的写法换回原文。
-- 验证：bash scripts/test-advanced-card-migration.sh
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $$
DECLARE
  v_from constant text := $a$ OR jsonb_array_length(r.draft->'tags')=0$a$;
  v_to constant text := $b$ OR (r.card_format='simple' AND jsonb_array_length(r.draft->'tags')=0)$b$;
  v_def text := replace(pg_get_functiondef('app_core.mutate_creator_character(uuid,uuid,text,integer,jsonb)'::regprocedure), E'\r', '');
  v_hits integer;
BEGIN
  IF position(v_to IN v_def) > 0 THEN
    RETURN;  -- 已改（重跑）
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_from, ''))) / length(v_from);
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'advanced card tags optional: expected exactly one match, found %; refusing to rewrite', v_hits;
  END IF;
  EXECUTE replace(v_def, v_from, v_to);
END
$$;

COMMIT;
