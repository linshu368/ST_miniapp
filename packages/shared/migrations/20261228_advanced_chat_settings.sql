-- Domain: experience（高级卡对话的设置）
-- 设计：.trellis/tasks/12-28-advanced-card/design.md §2.5。
--
-- 做什么：新表 experience.advanced_chat_settings，一段高级卡对话最多一行，现在只有「基础记忆轮数」；
--   没有行就用卡里的默认值。唯一写入口 experience.save_advanced_chat_settings。
-- 前置：20261228_advanced_cards.sql。
-- 执行：TEST → 生产；先库后码。只加不改，对现有对话没有影响。
-- 回滚：DROP FUNCTION experience.save_advanced_chat_settings(uuid,uuid,integer); DROP TABLE experience.advanced_chat_settings;
-- 验证：bash scripts/test-advanced-card-migration.sh
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE experience.advanced_chat_settings (
  session_id uuid NOT NULL,
  history_rounds integer,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT advanced_chat_settings_pkey PRIMARY KEY (session_id),
  CONSTRAINT advanced_chat_settings_session_fkey FOREIGN KEY (session_id)
    REFERENCES experience.chat_sessions(id) ON DELETE CASCADE,
  CONSTRAINT advanced_chat_settings_rounds_check CHECK (history_rounds BETWEEN 0 AND 50)
);
COMMENT ON TABLE experience.advanced_chat_settings IS
  '高级卡对话里玩家自己调的设置，一段对话最多一行；没有行就是卡里的默认值。只由 experience.save_advanced_chat_settings 写。';
COMMENT ON COLUMN experience.advanced_chat_settings.history_rounds IS
  '基础记忆轮数：每轮带几轮原话给模型（0–50）。NULL = 用卡里的默认值。';
ALTER TABLE experience.advanced_chat_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON experience.advanced_chat_settings FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON experience.advanced_chat_settings TO service_role;

CREATE FUNCTION experience.save_advanced_chat_settings(p_user_id uuid, p_session_id uuid, p_history_rounds integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
BEGIN
  IF p_history_rounds NOT BETWEEN 0 AND 50 THEN
    RAISE EXCEPTION 'invalid history rounds' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM experience.chat_sessions s
    JOIN app_core.character_creations cr ON cr.character_id = s.character_id AND cr.card_format = 'advanced'
   WHERE s.id = p_session_id AND s.user_id = p_user_id AND s.deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'chat session not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO experience.advanced_chat_settings AS t (session_id, history_rounds)
  VALUES (p_session_id, p_history_rounds)
  ON CONFLICT (session_id) DO UPDATE SET history_rounds = excluded.history_rounds, updated_at = now();
  RETURN jsonb_build_object('history_rounds', p_history_rounds);
END
$fn$;
COMMENT ON FUNCTION experience.save_advanced_chat_settings(uuid, uuid, integer) IS
  '写高级卡对话的设置；history_rounds 传 NULL 恢复成卡里的默认值。只认自己的、没删除的高级卡对话。';
REVOKE ALL ON FUNCTION experience.save_advanced_chat_settings(uuid, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION experience.save_advanced_chat_settings(uuid, uuid, integer) TO service_role;

COMMIT;
