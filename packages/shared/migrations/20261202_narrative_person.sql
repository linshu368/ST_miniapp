-- domain: app_core（user_preferences 两个偏好列）+ admin（narrative_person_config 托管 key）
-- 叙述人称与故事名字：回复偏好里可选「第一人称 / 第三人称」（可都不选），另填一个全局的故事名字。
--
-- 1. app_core.user_preferences 加两列（S，与已有偏好列同写入模块、同时机、同生命周期）：
--      pref_narrative_person  NULL = 没选，不注入人称规则；否则是 narrative_person_config 里的 id。
--      pref_story_name        NULL = 没填，故事里用 TG 名；全局生效，所有角色卡通用。
-- 2. 回填：此前故事里的 {{user}} 用的是「我的」页公开昵称（users.display_name）。从此故事只认
--    故事名字 > TG 名，所以把「昵称与 TG 名不同」的用户的昵称写进 pref_story_name，他们被叫的名字不变。
--    2026-12-02 生产实测 68 行，全部已有偏好行，昵称 trim 后都不超过 16 字。
-- 3. 托管 key narrative_person_config：登记 + validate_managed_config_value 原地加一个分支（只校验形状，
--    细则在 shared NarrativePersonConfigSchema）。迁移不写值；没有配置时后端不注入、前端不显示。
--
-- 发布：TEST 单文件 → 核对 → 生产单文件 → 部署后端/前端/运营台 → 运营发布配置。旧后端不读新列、新 key，先执行无影响。
-- 重跑：列与约束 IF NOT EXISTS；回填只写 pref_story_name 仍为 NULL 的行；分支已存在则跳过。
-- 验证：bash scripts/test-narrative-person-migration.sh
-- 回滚（forward-fix 优先）：停用人称 = 运营平台把两项都设为停用，或回滚 narrative_person_config。
--   确需移除（先回退后端）：
--   ALTER TABLE app_core.user_preferences DROP COLUMN pref_narrative_person, DROP COLUMN pref_story_name;
--   UPDATE admin.managed_config_keys SET retired_at = now() WHERE config_key = 'narrative_person_config';
--   校验分支留着无害（key 退役后不会再被调用）。

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. 两个偏好列（可空、无默认值：PG 只改目录，不重写表）
ALTER TABLE app_core.user_preferences
  ADD COLUMN IF NOT EXISTS pref_narrative_person text,
  ADD COLUMN IF NOT EXISTS pref_story_name text;

DO $constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'app_core.user_preferences'::regclass
      AND conname = 'user_preferences_pref_narrative_person_check'
  ) THEN
    ALTER TABLE app_core.user_preferences
      ADD CONSTRAINT user_preferences_pref_narrative_person_check
      CHECK (pref_narrative_person IS NULL OR pref_narrative_person ~ '^[a-z][a-z0-9-]{0,31}$');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'app_core.user_preferences'::regclass
      AND conname = 'user_preferences_pref_story_name_check'
  ) THEN
    ALTER TABLE app_core.user_preferences
      ADD CONSTRAINT user_preferences_pref_story_name_check
      CHECK (pref_story_name IS NULL OR (
        pref_story_name = btrim(pref_story_name) AND char_length(pref_story_name) BETWEEN 1 AND 16
      ));
  END IF;
END
$constraints$;

COMMENT ON COLUMN app_core.user_preferences.pref_narrative_person IS
  '叙述人称 id（narrative_person_config.options[].id）；NULL = 没选，不注入人称规则。停用或删除的 id 读取时视为没选';
COMMENT ON COLUMN app_core.user_preferences.pref_story_name IS
  '故事里称呼玩家的名字（全局，所有角色卡）；NULL = 用 TG first_name > username。与公开昵称 users.display_name 无关';

-- 2. 回填：只补「公开昵称与 TG 名不同」且还没填故事名字的行，保持他们故事里的称呼不变
UPDATE app_core.user_preferences AS p
SET pref_story_name = left(btrim(u.display_name), 16)
FROM app_core.users AS u
WHERE u.id = p.user_id
  AND p.pref_story_name IS NULL
  AND nullif(btrim(u.display_name), '') IS NOT NULL
  AND btrim(u.display_name) IS DISTINCT FROM coalesce(
        nullif(btrim(u.tg_first_name), ''), nullif(btrim(u.tg_username), ''), '你');

-- 3. 托管 key
INSERT INTO admin.managed_config_keys (config_key, managed_via, note)
VALUES ('narrative_person_config', 'operations_config',
        '叙述人称：第一/第三人称的按钮名、注入 {{PERSON_RULES}} 的规则、注入 {{PERSON_REMINDER}} 的末尾提醒、启停与顺序')
ON CONFLICT (config_key) DO NOTHING;

DO $branch$
DECLARE
  v_proc constant regprocedure := 'admin.validate_managed_config_value(text,jsonb,text)'::regprocedure;
  v_anchor constant text := E'\n    WHEN ''drive_mode_options'' THEN';
  v_branch constant text := E'\n    WHEN ''narrative_person_config'' THEN'
    || E'\n      IF p_text_value IS NOT NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> ''object'''
    || E'\n         OR jsonb_typeof(p_value -> ''options'') IS DISTINCT FROM ''array'''
    || E'\n         OR jsonb_array_length(p_value -> ''options'') NOT BETWEEN 1 AND 4'
    || E'\n         OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_value -> ''options'') AS o(item)'
    || E'\n                    WHERE jsonb_typeof(item) <> ''object'''
    || E'\n                       OR jsonb_typeof(item -> ''id'') IS DISTINCT FROM ''string'''
    || E'\n                       OR jsonb_typeof(item -> ''rules'') IS DISTINCT FROM ''string'''
    || E'\n                       OR jsonb_typeof(item -> ''enabled'') IS DISTINCT FROM ''boolean'') THEN'
    || E'\n        RAISE EXCEPTION ''narrative_person_config requires options: 1-4 objects with id, ui_label, rules, reminder, enabled, sort_order'''
    || E'\n          USING ERRCODE = ''22023'';'
    || E'\n      END IF;'
    || E'\n';
  v_def text;
  v_hits integer;
BEGIN
  v_def := replace(pg_get_functiondef(v_proc), E'\r', '');
  IF position('''narrative_person_config''' IN v_def) > 0 THEN
    RETURN;  -- 已加过（重跑）
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor);
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'narrative_person_config: expected exactly one drive_mode_options branch, found %; refusing to rewrite', v_hits;
  END IF;
  EXECUTE replace(v_def, v_anchor, v_branch || substr(v_anchor, 2));
END
$branch$;

-- 核对：合法值通过；文本、缺字段、类型不对、空数组、超过 4 项都拒绝（22023）；旁边的分支仍可用
DO $verify$
DECLARE
  v_option constant jsonb :=
    '{"id":"first","ui_label":"第一人称","rules":"规则","reminder":"提醒","enabled":true,"sort_order":0}';
  v_bad jsonb[];
  v_item jsonb;
BEGIN
  PERFORM admin.validate_managed_config_value('narrative_person_config',
    jsonb_build_object('options', jsonb_build_array(v_option)), NULL);
  v_bad := ARRAY[
    '{}'::jsonb,
    '[]'::jsonb,
    '{"options":[]}'::jsonb,
    '{"options":{}}'::jsonb,
    jsonb_build_object('options', jsonb_build_array(v_option - 'id')),
    jsonb_build_object('options', jsonb_build_array(v_option - 'rules')),
    jsonb_build_object('options', jsonb_build_array(jsonb_set(v_option, '{enabled}', '"true"'))),
    jsonb_build_object('options', jsonb_build_array(v_option, v_option, v_option, v_option, v_option)),
    jsonb_build_object('options', jsonb_build_array('"first"'::jsonb))
  ];
  BEGIN
    PERFORM admin.validate_managed_config_value('narrative_person_config', NULL, 'text');
    RAISE EXCEPTION 'narrative_person_config: text value accepted';
  EXCEPTION WHEN sqlstate '22023' THEN NULL;
  END;
  FOREACH v_item IN ARRAY v_bad LOOP
    BEGIN
      PERFORM admin.validate_managed_config_value('narrative_person_config', v_item, NULL);
      RAISE EXCEPTION 'narrative_person_config: invalid value accepted: %', v_item;
    EXCEPTION WHEN sqlstate '22023' THEN NULL;
    END;
  END LOOP;
  PERFORM admin.validate_managed_config_value('drive_mode_options',
    '{"modes":[],"default_mode_id":"follow"}', NULL);
  -- 约束：非法 id、空白名字、超长名字都拒绝
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'app_core.user_preferences'::regclass
                   AND conname IN ('user_preferences_pref_narrative_person_check',
                                   'user_preferences_pref_story_name_check')
                 HAVING count(*) = 2) THEN
    RAISE EXCEPTION 'narrative person constraints missing';
  END IF;
END
$verify$;

COMMIT;
