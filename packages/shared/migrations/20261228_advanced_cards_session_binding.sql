-- Domain: experience（会话绑定卡片版本）
-- 设计：.trellis/tasks/12-28-advanced-card/design.md §2.4。
--
-- 做什么：experience.bind_creator_character_version 原地加一个分支。高级卡的会话在第一条消息时绑定
--   app_core.ensure_advanced_card_version 给出的版本：作者用当前草稿，其他玩家用发布时已写好的版本。
--   现有卡的绑定逻辑不变。
-- 前置：20261228_advanced_cards.sql。
-- 执行：TEST → 生产；先库后码。没有高级卡时行为与之前完全一致。
-- 回滚：把新加的 IF cr.card_format='advanced' 分支删掉即可；已有高级卡对话时不要回滚，否则新对话会绑到空内容。
-- 验证：bash scripts/test-advanced-card-migration.sh
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $bind$
DECLARE
  v_def text;
  v_old text := $p$ runtime:=jsonb_build_object('id',c.id,$p$;
  v_new text := $n$ -- 高级卡的正文不在 characters / draft_runtime 里，版本由 app_core 统一生成。
 IF cr.card_format='advanced' THEN
   version_id:=app_core.ensure_advanced_card_version(s.character_id,CASE WHEN cr.owner_user_id=s.user_id THEN 'owner' ELSE 'published' END);
   UPDATE experience.chat_sessions SET character_version_id=version_id WHERE id=s.id;
   RETURN NEW;
 END IF;
 runtime:=jsonb_build_object('id',c.id,$n$;
  v_hits integer;
BEGIN
  IF to_regprocedure('app_core.ensure_advanced_card_version(uuid,text)') IS NULL
     OR to_regprocedure('experience.bind_creator_character_version()') IS NULL THEN
    RAISE EXCEPTION 'advanced card binding: prerequisite objects missing';
  END IF;
  v_def := replace(pg_get_functiondef('experience.bind_creator_character_version()'::regprocedure), E'\r', '');
  IF position('ensure_advanced_card_version' IN v_def) > 0 THEN
    RETURN;  -- 已改（重跑）
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'bind_creator_character_version: expected exactly one match, found %; refusing to rewrite', v_hits;
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$bind$;

COMMIT;
