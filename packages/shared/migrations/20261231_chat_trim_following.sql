-- Domain: experience（编辑一条消息时，同时删掉它后面的全部对话）
-- 设计：.trellis/tasks/12-28-advanced-card/design.md §2.5。
--
-- 做什么：
--   1. 新函数 experience.edit_chat_message_and_trim：改这一条，并把更后面的各轮标成已删除。
--      删除沿用 chat_message_overrides 的标记，生成原文和扣费事实不动。
--   2. experience.start_chat_history_regeneration 找「最后一轮」时跳过两边都删掉的轮次，
--      删到哪里就能从哪里重写。最后一轮没删的对话，走的路和原来一样。
-- 前置：20261102_chat_message_overrides.sql、20261228_advanced_chat_continue_story.sql。
-- 执行：TEST → 生产；先库后码。函数原文对不上就整份中止，不会改到一半。
-- 回滚：DROP FUNCTION experience.edit_chat_message_and_trim(uuid,uuid,uuid,text,integer,text);
--   重新生成函数把新的 SELECT 换回按 chat_history 取 max(turn_index)、并与 branch_inherited_turns 取大的那段。
--   已经标成删除的轮次不用处理。
-- 验证：bash scripts/test-conversation-branches-migration.sh
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE OR REPLACE FUNCTION experience.edit_chat_message_and_trim(
  p_user_id uuid, p_session_id uuid, p_message_id uuid, p_role text, p_expected_version integer, p_content text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
SET lock_timeout = '3s'
SET statement_timeout = '5s'
AS $fn$
DECLARE
  v_turn integer;
BEGIN
  PERFORM 1 FROM experience.chat_sessions
   WHERE id = p_session_id AND user_id = p_user_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'chat session not found' USING ERRCODE = 'P0002';
  END IF;
  SELECT turn_index INTO v_turn FROM experience.session_chat_history
   WHERE session_id = p_session_id AND id = p_message_id;
  INSERT INTO experience.chat_message_overrides (session_id, message_id, role, content, deleted, version)
  SELECT p_session_id, m.id, m.role, NULL, true, m.version + 1
    FROM (
      SELECT h.id, h.turn_index, side.role, side.deleted, side.version
        FROM experience.session_chat_history h
       CROSS JOIN LATERAL (VALUES ('user', h.user_deleted, h.user_edit_version),
                                  ('assistant', h.assistant_deleted, h.assistant_edit_version)
                          ) AS side(role, deleted, version)
       WHERE h.session_id = p_session_id
    ) m
   WHERE m.turn_index > v_turn AND NOT m.deleted
  ON CONFLICT (session_id, message_id, role) DO UPDATE
     SET content = NULL, deleted = true, version = excluded.version, updated_at = now();
  -- 归属、正在生成、最近十轮、版本冲突都由它把关，也由它重算会话的条数和预览；不让改就连上面删的一起撤回
  RETURN experience.change_chat_message(
    p_user_id, p_session_id, p_message_id, p_role, 'edit', p_expected_version, p_content);
END
$fn$;
COMMENT ON FUNCTION experience.edit_chat_message_and_trim(uuid, uuid, uuid, text, integer, text) IS
  '改一条消息并删掉它后面的各轮（同一轮的回复不动）。规则和返回值同 change_chat_message 的 edit。';
ALTER FUNCTION experience.edit_chat_message_and_trim(uuid, uuid, uuid, text, integer, text) OWNER TO postgres;
REVOKE ALL ON FUNCTION experience.edit_chat_message_and_trim(uuid, uuid, uuid, text, integer, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION experience.edit_chat_message_and_trim(uuid, uuid, uuid, text, integer, text)
  TO service_role, postgres;

DO $patch$
DECLARE
  v_name constant text := 'experience.start_chat_history_regeneration(uuid,integer,text,integer,integer,integer)';
  v_old constant text := $a$  SELECT GREATEST(COALESCE(max(turn_index), 0), v_session.branch_inherited_turns) INTO v_last_turn
  FROM experience.chat_history
  WHERE session_id = p_session_id AND turn_index IS NOT NULL;
$a$;
  v_new constant text := $b$  -- 玩家删掉的轮次不算，删到哪里就从哪里重写
  SELECT COALESCE(max(turn_index), 0) INTO v_last_turn
  FROM experience.session_chat_history
  WHERE session_id = p_session_id AND NOT (user_deleted AND assistant_deleted);
$b$;
  v_def text := replace(pg_get_functiondef(v_name::regprocedure), E'\r', '');
BEGIN
  IF position(v_new IN v_def) > 0 THEN
    RETURN;  -- 已改（重跑）
  END IF;
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION '%: expected exactly one match; refusing to rewrite', v_name;
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$patch$;

COMMIT;
