-- Domain: experience（高级卡的「继续剧情」）
-- 设计：.trellis/tasks/12-28-advanced-card/design.md §2.5。
--
-- 做什么：原地放宽两处「玩家的话不能为空」，都只对高级卡：
--   1. experience.start_chat_history_turn 可以带空串开新一轮（玩家没说话，让对方接着往下写），
--      chat_history.user_input 存空串；
--   2. experience.start_chat_history_regeneration 可以重新生成这样的一轮；玩家自己删掉那句话的仍然不行。
--   简洁卡、以及玩家的话不为空时，走的路和原来完全一样，不多查任何表。
-- 前置：20261228_advanced_cards.sql。
-- 执行：TEST → 生产；先库后码。函数原文对不上就整份中止，不会改到一半。
-- 回滚：开轮函数删掉新加的 IF 段，并把第一处判断改回 btrim(COALESCE(p_user_content, '')) = ''；
--   重新生成函数把判断改回 IF NOT FOUND OR btrim(COALESCE(v_user_content, '')) = '' THEN。已存的空串不用处理。
-- 验证：bash scripts/test-advanced-card-migration.sh
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE FUNCTION pg_temp.patch_function(p_name text, p_done text, p_pairs text[]) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
  v_def text;
  v_hits integer;
BEGIN
  IF to_regprocedure(p_name) IS NULL OR to_regclass('app_core.advanced_card_versions') IS NULL THEN
    RAISE EXCEPTION 'continue story: prerequisite objects missing';
  END IF;
  v_def := replace(pg_get_functiondef(p_name::regprocedure), E'\r', '');
  IF position(p_done IN v_def) > 0 THEN
    RETURN;  -- 已改（重跑）
  END IF;
  FOR i IN 1..array_length(p_pairs, 1) LOOP
    v_hits := (length(v_def) - length(replace(v_def, p_pairs[i][1], ''))) / length(p_pairs[i][1]);
    IF v_hits <> 1 THEN
      RAISE EXCEPTION '%: expected exactly one match, found %; refusing to rewrite', p_name, v_hits;
    END IF;
    v_def := replace(v_def, p_pairs[i][1], p_pairs[i][2]);
  END LOOP;
  EXECUTE v_def;
END
$$;

SELECT pg_temp.patch_function(
  'experience.start_chat_history_turn(uuid,text,text,integer,integer,integer)',
  'p_user_content IS NULL',
  ARRAY[
    [$a$     OR btrim(COALESCE(p_user_content, '')) = ''
$a$, $b$     OR p_user_content IS NULL
$b$],
    [$a$  PERFORM experience.guard_chat_session_idle(p_session_id, p_stale_after_seconds);
$a$, $b$  -- 玩家没说话、让对方接着写：只有高级卡有
  IF btrim(p_user_content) = '' AND NOT EXISTS (
    SELECT 1 FROM app_core.character_creations cr
    WHERE cr.character_id = v_session.character_id AND cr.card_format = 'advanced'
  ) THEN
    RAISE EXCEPTION 'invalid start_chat_history_turn input' USING ERRCODE = '22023';
  END IF;

  PERFORM experience.guard_chat_session_idle(p_session_id, p_stale_after_seconds);
$b$]]);

SELECT pg_temp.patch_function(
  'experience.start_chat_history_regeneration(uuid,integer,text,integer,integer,integer)',
  'cr.card_format',
  ARRAY[
    [$a$  IF NOT FOUND OR btrim(COALESCE(v_user_content, '')) = '' THEN
$a$, $b$  -- 高级卡的「继续剧情」那一轮玩家本来就没说话；话被玩家删掉的照旧不能重新生成
  IF NOT FOUND OR (btrim(COALESCE(v_user_content, '')) = '' AND NOT EXISTS (
    SELECT 1 FROM experience.session_chat_history t
    JOIN app_core.character_creations cr
      ON cr.character_id = v_session.character_id AND cr.card_format = 'advanced'
    WHERE t.session_id = p_session_id AND t.turn_index = v_last_turn AND NOT t.user_deleted
  )) THEN
$b$]]);

COMMIT;
