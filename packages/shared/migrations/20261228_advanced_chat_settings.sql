-- Domain: experience、app_core（高级卡对话里玩家自己的设置）
-- 设计：.trellis/tasks/12-28-advanced-card/design.md §2.5。
--
-- 做什么：
--   1. 新表 experience.advanced_chat_settings：一段高级卡对话最多一行，记忆轮数、本对话的设定、本对话的模型参数。
--   2. 新表 app_core.user_advanced_chat_preferences：每个玩家最多一行，对所有高级卡对话生效的模型参数。
--   没有行、或某一项为 NULL / 空串，就用卡里的设定。各自只有一个写入函数。
--   3. 开分支时把设置一起带过去（与春水一致）。
-- 前置：20261228_advanced_cards.sql。
-- 执行：TEST → 生产；先库后码。只加不改；会话表上多一个只对分支触发的触发器，普通新对话不受影响。
-- 回滚：
--   DROP TRIGGER inherit_advanced_chat_settings ON experience.chat_sessions;
--   DROP FUNCTION experience.inherit_advanced_chat_settings();
--   DROP FUNCTION experience.save_advanced_chat_settings(uuid,uuid,jsonb);
--   DROP FUNCTION app_core.save_user_advanced_chat_preferences(uuid,jsonb);
--   DROP TABLE experience.advanced_chat_settings; DROP TABLE app_core.user_advanced_chat_preferences;
-- 验证：bash scripts/test-advanced-card-migration.sh
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE experience.advanced_chat_settings (
  session_id uuid NOT NULL,
  history_rounds integer,
  system_prompt text NOT NULL DEFAULT '',
  pre_prompt text NOT NULL DEFAULT '',
  post_prompt text NOT NULL DEFAULT '',
  temperature numeric(3,2),
  top_p numeric(3,2),
  frequency_penalty numeric(3,2),
  presence_penalty numeric(3,2),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT advanced_chat_settings_pkey PRIMARY KEY (session_id),
  CONSTRAINT advanced_chat_settings_session_fkey FOREIGN KEY (session_id)
    REFERENCES experience.chat_sessions(id) ON DELETE CASCADE,
  CONSTRAINT advanced_chat_settings_rounds_check CHECK (history_rounds BETWEEN 0 AND 50),
  CONSTRAINT advanced_chat_settings_prompts_check CHECK (
    char_length(system_prompt) <= 20000 AND char_length(pre_prompt) <= 20000 AND char_length(post_prompt) <= 20000),
  CONSTRAINT advanced_chat_settings_sampling_check CHECK (
    temperature BETWEEN 0 AND 2 AND top_p BETWEEN 0 AND 1
    AND frequency_penalty BETWEEN -2 AND 2 AND presence_penalty BETWEEN -2 AND 2)
);
COMMENT ON TABLE experience.advanced_chat_settings IS
  '高级卡对话里玩家给这段对话做的设置，最多一行；没有行就全用卡里的。只由 experience.save_advanced_chat_settings 写，开分支时一起复制。';
COMMENT ON COLUMN experience.advanced_chat_settings.history_rounds IS
  '基础记忆轮数：每轮带几轮原话给模型（0–50）。NULL = 用卡里的默认值。';
COMMENT ON COLUMN experience.advanced_chat_settings.system_prompt IS
  '本对话的系统提示词，接在卡的输出格式后面。空串 = 没有。pre_prompt、post_prompt 分别接在卡的前置词、后置词后面。';
COMMENT ON COLUMN experience.advanced_chat_settings.temperature IS
  '本对话的模型参数，top_p 等三项同理。NULL = 没调过，依次看玩家的全局设置、作者的设置，都没有就不传。';
ALTER TABLE experience.advanced_chat_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON experience.advanced_chat_settings FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON experience.advanced_chat_settings TO service_role;

CREATE TABLE app_core.user_advanced_chat_preferences (
  user_id uuid NOT NULL,
  temperature numeric(3,2),
  top_p numeric(3,2),
  frequency_penalty numeric(3,2),
  presence_penalty numeric(3,2),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_advanced_chat_preferences_pkey PRIMARY KEY (user_id),
  CONSTRAINT user_advanced_chat_preferences_user_fkey FOREIGN KEY (user_id)
    REFERENCES app_core.users(id) ON DELETE CASCADE,
  CONSTRAINT user_advanced_chat_preferences_sampling_check CHECK (
    temperature BETWEEN 0 AND 2 AND top_p BETWEEN 0 AND 1
    AND frequency_penalty BETWEEN -2 AND 2 AND presence_penalty BETWEEN -2 AND 2)
);
COMMENT ON TABLE app_core.user_advanced_chat_preferences IS
  '玩家对所有高级卡对话生效的模型参数，每人最多一行，NULL = 没调过。只由 app_core.save_user_advanced_chat_preferences 写。';
ALTER TABLE app_core.user_advanced_chat_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_core.user_advanced_chat_preferences FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON app_core.user_advanced_chat_preferences TO service_role;

CREATE FUNCTION experience.save_advanced_chat_settings(p_user_id uuid, p_session_id uuid, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
  v_row experience.advanced_chat_settings;
BEGIN
  IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object' OR p_patch - ARRAY['history_rounds','system_prompt','pre_prompt',
      'post_prompt','temperature','top_p','frequency_penalty','presence_penalty'] <> '{}'::jsonb THEN
    RAISE EXCEPTION 'invalid advanced chat settings' USING ERRCODE = '22023';
  END IF;
  -- 锁会话行：同一段对话的两次保存排队，后一次在前一次的结果上改
  PERFORM 1 FROM experience.chat_sessions s
    JOIN app_core.character_creations cr ON cr.character_id = s.character_id AND cr.card_format = 'advanced'
   WHERE s.id = p_session_id AND s.user_id = p_user_id AND s.deleted_at IS NULL
     FOR UPDATE OF s;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'chat session not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO experience.advanced_chat_settings (session_id) VALUES (p_session_id) ON CONFLICT (session_id) DO NOTHING;
  SELECT * INTO v_row FROM experience.advanced_chat_settings WHERE session_id = p_session_id;
  -- 补丁里没带的项保持原样；带了 null 就是恢复默认，文字恢复成空串
  v_row := jsonb_populate_record(v_row, p_patch);
  UPDATE experience.advanced_chat_settings
     SET history_rounds = v_row.history_rounds,
         system_prompt = coalesce(v_row.system_prompt, ''), pre_prompt = coalesce(v_row.pre_prompt, ''),
         post_prompt = coalesce(v_row.post_prompt, ''),
         temperature = v_row.temperature, top_p = v_row.top_p,
         frequency_penalty = v_row.frequency_penalty, presence_penalty = v_row.presence_penalty, updated_at = now()
   WHERE session_id = p_session_id
  RETURNING * INTO v_row;
  RETURN to_jsonb(v_row) - ARRAY['session_id','updated_at'];
END
$fn$;
COMMENT ON FUNCTION experience.save_advanced_chat_settings(uuid, uuid, jsonb) IS
  '按补丁改高级卡对话的设置：没带的项不动，null 恢复默认。只认自己的、没删除的高级卡对话。';
REVOKE ALL ON FUNCTION experience.save_advanced_chat_settings(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION experience.save_advanced_chat_settings(uuid, uuid, jsonb) TO service_role;

CREATE FUNCTION app_core.save_user_advanced_chat_preferences(p_user_id uuid, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
  v_row app_core.user_advanced_chat_preferences;
BEGIN
  IF jsonb_typeof(p_patch) IS DISTINCT FROM 'object'
     OR p_patch - ARRAY['temperature','top_p','frequency_penalty','presence_penalty'] <> '{}'::jsonb THEN
    RAISE EXCEPTION 'invalid advanced chat preferences' USING ERRCODE = '22023';
  END IF;
  INSERT INTO app_core.user_advanced_chat_preferences (user_id) VALUES (p_user_id) ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO v_row FROM app_core.user_advanced_chat_preferences WHERE user_id = p_user_id FOR UPDATE;
  v_row := jsonb_populate_record(v_row, p_patch);
  UPDATE app_core.user_advanced_chat_preferences
     SET temperature = v_row.temperature, top_p = v_row.top_p,
         frequency_penalty = v_row.frequency_penalty, presence_penalty = v_row.presence_penalty, updated_at = now()
   WHERE user_id = p_user_id;
  RETURN to_jsonb(v_row) - ARRAY['user_id','updated_at'];
END
$fn$;
COMMENT ON FUNCTION app_core.save_user_advanced_chat_preferences(uuid, jsonb) IS
  '按补丁改玩家对所有高级卡对话生效的模型参数：没带的项不动，null 恢复默认。';
REVOKE ALL ON FUNCTION app_core.save_user_advanced_chat_preferences(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_core.save_user_advanced_chat_preferences(uuid, jsonb) TO service_role;

CREATE FUNCTION experience.inherit_advanced_chat_settings()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
  v_row experience.advanced_chat_settings;
BEGIN
  SELECT t.* INTO v_row FROM experience.advanced_chat_settings t
    JOIN experience.chat_sessions source ON source.id = t.session_id AND source.user_id = NEW.user_id
   WHERE t.session_id = NEW.branch_source_session_id;
  IF FOUND THEN
    v_row.session_id := NEW.id;
    v_row.updated_at := now();
    INSERT INTO experience.advanced_chat_settings VALUES (v_row.*) ON CONFLICT (session_id) DO NOTHING;
  END IF;
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION experience.inherit_advanced_chat_settings() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER inherit_advanced_chat_settings AFTER INSERT ON experience.chat_sessions
  FOR EACH ROW WHEN (NEW.branch_source_session_id IS NOT NULL)
  EXECUTE FUNCTION experience.inherit_advanced_chat_settings();

COMMIT;
