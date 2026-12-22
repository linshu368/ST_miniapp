-- TEST postflight for 20261222_continuations_app_core.sql.
-- Never creates users or touches wallets: borrows one existing TEST user for the prose-preset round trip and
-- rolls everything back. Structure and privilege checks always run.
BEGIN;
DO $verify$
DECLARE
  v_user uuid;
  p1 app_core.user_prose_presets;
  p2 app_core.user_prose_presets;
BEGIN
  IF to_regclass('app_core.character_continuations') IS NULL OR to_regclass('app_core.user_prose_presets') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'app_core.user_personas'::regclass
                    AND attname = 'scoped_character_id' AND NOT attisdropped) THEN
    RAISE EXCEPTION 'continuations_app_core: objects missing';
  END IF;
  IF has_table_privilege('service_role', 'app_core.character_continuations', 'SELECT')
     OR has_table_privilege('service_role', 'app_core.user_prose_presets', 'SELECT')
     OR has_function_privilege('service_role', 'app_core.continuation_cover_url(uuid,uuid,uuid)', 'EXECUTE')
     OR has_function_privilege('anon', 'app_core.save_prose_preset(uuid,uuid,text,text,boolean,uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'app_core.save_prose_preset(uuid,uuid,text,text,boolean,uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'app_core.set_continuation_status(uuid,text,uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'app_core.promote_user_persona(uuid,uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'app_core.can_use_character(uuid,uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'continuations_app_core: unexpected privileges';
  END IF;
  -- 回填：有文风偏好的人都有一套生效的「我的」，且文风偏好与之一致（去掉首尾空白后）。
  IF EXISTS (
    SELECT 1 FROM app_core.user_preferences AS p
    WHERE NULLIF(btrim(p.pref_custom_instructions), '') IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM app_core.user_prose_presets AS s WHERE s.user_id = p.user_id)) THEN
    RAISE EXCEPTION 'continuations_app_core: prose preset backfill incomplete';
  END IF;

  SELECT u.id INTO v_user FROM app_core.users AS u
  WHERE NOT EXISTS (SELECT 1 FROM app_core.user_prose_presets AS s WHERE s.user_id = u.id)
  LIMIT 1;
  IF v_user IS NULL THEN
    RAISE NOTICE 'continuations_app_core: no user without presets on TEST, behaviour checks skipped';
    RETURN;
  END IF;
  p1 := app_core.save_prose_preset(v_user, NULL, '自检一', '自检文风一');
  p2 := app_core.save_prose_preset(v_user, NULL, '自检二', '自检文风二', true);
  IF NOT p2.is_active OR (SELECT pref_custom_instructions FROM app_core.user_preferences WHERE user_id = v_user) <> '自检文风二'
     OR (SELECT count(*) FROM app_core.user_prose_presets WHERE user_id = v_user AND is_active) <> 1 THEN
    RAISE EXCEPTION 'continuations_app_core: activate did not sync';
  END IF;
  PERFORM app_core.activate_prose_preset(v_user, NULL);
  IF (SELECT pref_custom_instructions FROM app_core.user_preferences WHERE user_id = v_user) IS NOT NULL THEN
    RAISE EXCEPTION 'continuations_app_core: deactivate did not clear';
  END IF;
END;
$verify$;
ROLLBACK;
