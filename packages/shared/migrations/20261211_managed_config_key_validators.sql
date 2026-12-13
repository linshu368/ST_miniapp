-- Domain: admin（运营托管配置 key 登记与按行校验分发）
--
-- 把「新增一个运营配置 key 要在数据库改写 21KB 共享校验函数」简化为「在 admin.managed_config_keys 插一行（必要时带独立校验函数）」：
--   1. admin.managed_config_keys 新增 value_kind（'json' | 'text'）、max_text_chars（仅 text 可填，按 ECMAScript 空白裁剪后的 UTF-16 字符上限）、
--      validator（admin.validate_* 函数签名，可为空）三列与命名约束，并为全部 43 个在用 key 补齐配置。
--   2. 原 admin.validate_managed_config_value 中的内联分支拆为独立 admin.validate_* 函数；
--      lobby_ranking_params 的 rotation 校验并入 admin.validate_lobby_ranking_params；
--      config_drafts 上的三个校验触发器（llm_model_catalog PRD、miniapp_payment_plans 唯一套餐 ID、已退役 miniapp_recharge_page_config）
--      并入对应 key 的校验函数后删除触发器与触发器函数。
--   3. admin.validate_managed_config_value(text, jsonb, text) 改为不含任何 key 名的通用分发函数，对外签名、属主、ACL、search_path 不变，
--      save_config_draft / upsert_config_draft / publish_config_draft / rollback_config_release 无需改动。
--   4. 提交前在事务内用新校验函数逐行复验现网全部在用已发布配置（app_core.runtime_config）与未发布草稿（admin.config_drafts），任一不过即整笔回滚。
--
-- 前置：20261117_db_reorg_managed_config_keys.sql 及截至 2026-12-11 已上线的 admin 校验函数（执行前由 $guard$ 核对现网原文 md5）。
-- 执行：TEST → 生产。不改任何配置数据；与应用代码发布顺序无关。
-- 回滚：从 fixtures/managed_config_key_validators_baseline.sql 取旧函数与触发器另写迁移恢复，并删新增约束/列；不改本文件。
-- 验证：bash scripts/test-managed-config-key-validators-migration.sh

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $guard$
DECLARE
  v_dispatcher text := md5(replace(pg_get_functiondef('admin.validate_managed_config_value(text,jsonb,text)'::regprocedure), chr(13), ''));
  v_payment    text := md5(replace(pg_get_functiondef('admin.validate_payment_plans_config(jsonb,text)'::regprocedure), chr(13), ''));
  v_lobby      text := md5(replace(pg_get_functiondef('admin.validate_lobby_ranking_params(jsonb)'::regprocedure), chr(13), ''));
  v_android    text := md5(replace(pg_get_functiondef('admin.validate_android_client_update_config(jsonb)'::regprocedure), chr(13), ''));
  v_trg_cat    regprocedure := to_regprocedure('admin.validate_model_catalog_draft_trigger()');
  v_trg_ops    regprocedure := to_regprocedure('admin.validate_operations_config_draft_trigger()');
  v_trg_pay    regprocedure := to_regprocedure('admin.validate_payment_plans_draft_trigger()');
  v_recharge   regprocedure := to_regprocedure('admin.validate_recharge_page_config(jsonb)');
BEGIN
  IF v_dispatcher NOT IN ('9089330e417c6757649197f4c718ca0a', '43e09670be327efb16eb86cd6253a204') THEN
    RAISE EXCEPTION 'admin.validate_managed_config_value differs from reviewed production text (md5 %)', v_dispatcher;
  END IF;
  IF v_payment NOT IN ('0084bfbd40eccc9be82e4114ed69af45', '0e7696904c3cd4bf4fc135cd2726477e') THEN
    RAISE EXCEPTION 'admin.validate_payment_plans_config differs from reviewed production text (md5 %)', v_payment;
  END IF;
  IF v_lobby NOT IN ('d0a6f2b6e7daad1db6d4ddcb40b8d952', 'f736a2fd9d70da6c2d0f0ca95714a484') THEN
    RAISE EXCEPTION 'admin.validate_lobby_ranking_params differs from reviewed production text (md5 %)', v_lobby;
  END IF;
  IF v_android NOT IN ('f0cad1507ce0b879dd15068d8668b51a', '73c3488baa62a2df02b7776ef821f061') THEN
    RAISE EXCEPTION 'admin.validate_android_client_update_config differs from reviewed production text (md5 %)', v_android;
  END IF;

  IF v_trg_cat IS NOT NULL AND md5(replace(pg_get_functiondef(v_trg_cat), chr(13), '')) <> '0da84ca93f2cd3bd27d38635f3688282' THEN
    RAISE EXCEPTION 'admin.validate_model_catalog_draft_trigger differs from reviewed production text';
  END IF;
  IF v_trg_ops IS NOT NULL AND md5(replace(pg_get_functiondef(v_trg_ops), chr(13), '')) <> '4c480d276138e391064ad176b95c6764' THEN
    RAISE EXCEPTION 'admin.validate_operations_config_draft_trigger differs from reviewed production text';
  END IF;
  IF v_trg_pay IS NOT NULL AND md5(replace(pg_get_functiondef(v_trg_pay), chr(13), '')) <> '7d894b05259681617434e1214b1b112d' THEN
    RAISE EXCEPTION 'admin.validate_payment_plans_draft_trigger differs from reviewed production text';
  END IF;
  IF v_recharge IS NOT NULL AND md5(replace(pg_get_functiondef(v_recharge), chr(13), '')) <> '2ba205ce8962aebd506e8f9d53592462' THEN
    RAISE EXCEPTION 'admin.validate_recharge_page_config differs from reviewed production text';
  END IF;
END
$guard$;

-- 0. 记录迁移前现网已发布配置与未发布草稿的校验通过基线（TEST 库存在历史改版前遗留的旧格式行，迁移前后通过/拒绝结果必须逐行一致）
DO $pre_snapshot$
DECLARE
  r record;
  v_ok boolean;
  v_rc_snap jsonb := '{}'::jsonb;
  v_draft_snap jsonb := '{}'::jsonb;
BEGIN
  FOR r IN
    SELECT rc.key, rc.value, rc.text_value
    FROM app_core.runtime_config AS rc
    JOIN admin.managed_config_keys AS m ON m.config_key = rc.key
    WHERE m.retired_at IS NULL AND m.managed_via = 'operations_config'
    ORDER BY rc.key
  LOOP
    BEGIN
      PERFORM admin.validate_managed_config_value(r.key, r.value, r.text_value);
      IF r.key = 'miniapp_payment_plans' THEN
        PERFORM admin.validate_payment_plan_ids(
          CASE WHEN jsonb_typeof(r.value) = 'object' THEN r.value -> 'plans' ELSE r.value END
        );
      END IF;
      v_ok := true;
    EXCEPTION WHEN OTHERS THEN
      v_ok := false;
    END;
    v_rc_snap := v_rc_snap || jsonb_build_object(r.key, v_ok);
  END LOOP;

  FOR r IN
    SELECT d.id, d.config_key, d.value, d.text_value
    FROM admin.config_drafts AS d
    JOIN admin.managed_config_keys AS m ON m.config_key = d.config_key
    WHERE d.status = 'draft' AND m.retired_at IS NULL AND m.managed_via = 'operations_config'
    ORDER BY d.id
  LOOP
    BEGIN
      PERFORM admin.validate_managed_config_value(r.config_key, r.value, r.text_value);
      IF r.config_key = 'miniapp_payment_plans' THEN
        PERFORM admin.validate_payment_plan_ids(
          CASE WHEN jsonb_typeof(r.value) = 'object' THEN r.value -> 'plans' ELSE r.value END
        );
      END IF;
      IF r.config_key = 'llm_model_catalog' THEN
        PERFORM admin.validate_model_catalog_prd(r.value);
      END IF;
      v_ok := true;
    EXCEPTION WHEN OTHERS THEN
      v_ok := false;
    END;
    v_draft_snap := v_draft_snap || jsonb_build_object(r.id::text, v_ok);
  END LOOP;

  PERFORM set_config('admin.migration_rc_snapshot', v_rc_snap::text, true);
  PERFORM set_config('admin.migration_draft_snapshot', v_draft_snap::text, true);
END
$pre_snapshot$;

-- 1. 登记表扩展三列
ALTER TABLE admin.managed_config_keys
  ADD COLUMN IF NOT EXISTS value_kind text,
  ADD COLUMN IF NOT EXISTS max_text_chars integer,
  ADD COLUMN IF NOT EXISTS validator text;

COMMENT ON COLUMN admin.managed_config_keys.value_kind IS
  '值存储形态：json 存 value（text_value 必须为空），text 存 text_value（value 必须为空）；在用 key 必填';
COMMENT ON COLUMN admin.managed_config_keys.max_text_chars IS
  '仅 value_kind=text 可填：按 ECMAScript 空白裁剪后的 UTF-16 字符上限（1..max_text_chars）';
COMMENT ON COLUMN admin.managed_config_keys.validator IS
  'admin 域校验函数签名（admin.validate_<name>(jsonb,text) 或 json key 的 (jsonb)），为空则只做通用形状与长度校验';

-- 2. 独立校验函数（拆自原 validate_managed_config_value 内联分支，及并入草稿触发器逻辑）

CREATE OR REPLACE FUNCTION admin.validate_json_object_config(p_value jsonb, p_text_value text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_text_value IS NOT NULL OR p_value IS NULL OR jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'managed config requires a JSON object' USING ERRCODE = '22023';
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION admin.validate_json_object_config(jsonb, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_json_boolean_config(p_value jsonb, p_text_value text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_text_value IS NOT NULL OR p_value IS NULL OR jsonb_typeof(p_value) IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'managed config must be a JSON boolean' USING ERRCODE = '22023';
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION admin.validate_json_boolean_config(jsonb, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_nonnegative_number_config(p_value jsonb, p_text_value text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_text_value IS NOT NULL
     OR p_value IS NULL
     OR jsonb_typeof(p_value) IS DISTINCT FROM 'number'
     OR (p_value #>> '{}')::numeric < 0 THEN
    RAISE EXCEPTION 'managed config must be a nonnegative JSON number' USING ERRCODE = '22023';
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION admin.validate_nonnegative_number_config(jsonb, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_checkin_tier_credits(p_value jsonb, p_text_value text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_text_value IS NOT NULL
     OR p_value IS NULL
     OR jsonb_typeof(p_value) IS DISTINCT FROM 'number'
     OR (p_value #>> '{}') !~ '^[0-9]+$'
     OR (p_value #>> '{}')::numeric > 1000000 THEN
    RAISE EXCEPTION 'checkin credits config must be a nonnegative integer JSON number <= 1000000'
      USING ERRCODE = '22023';
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION admin.validate_checkin_tier_credits(jsonb, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_system_instructions(p_value jsonb, p_text_value text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_field text;
BEGIN
  IF p_value IS NOT NULL
     OR p_text_value IS NULL
     OR char_length(btrim(p_text_value)) = 0 THEN
    RAISE EXCEPTION 'system_instructions must store nonempty markdown in text_value only'
      USING ERRCODE = '22023';
  END IF;
  FOREACH v_field IN ARRAY ARRAY[
    '{{CHOICE_RULES}}', '{{WORD_COUNT}}', '{{USER_CUSTOM_INSTRUCTIONS}}'
  ] LOOP
    IF position(v_field IN p_text_value) = 0 THEN
      RAISE EXCEPTION 'system_instructions is missing required placeholder %', v_field
        USING ERRCODE = '22023';
    END IF;
  END LOOP;
END;
$function$;
REVOKE ALL ON FUNCTION admin.validate_system_instructions(jsonb, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_narrative_person_config(p_value jsonb, p_text_value text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_text_value IS NOT NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
     OR jsonb_typeof(p_value -> 'options') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_value -> 'options') NOT BETWEEN 1 AND 4
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_value -> 'options') AS o(item)
                WHERE jsonb_typeof(item) <> 'object'
                   OR jsonb_typeof(item -> 'id') IS DISTINCT FROM 'string'
                   OR jsonb_typeof(item -> 'rules') IS DISTINCT FROM 'string'
                   OR jsonb_typeof(item -> 'enabled') IS DISTINCT FROM 'boolean') THEN
    RAISE EXCEPTION 'narrative_person_config requires options: 1-4 objects with id, ui_label, rules, reminder, enabled, sort_order'
      USING ERRCODE = '22023';
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION admin.validate_narrative_person_config(jsonb, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_drive_mode_options(p_value jsonb, p_text_value text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_text_value IS NOT NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
     OR jsonb_typeof(p_value -> 'modes') IS DISTINCT FROM 'array'
     OR jsonb_typeof(p_value -> 'default_mode_id') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'drive mode options require a JSON object with modes and default_mode_id'
      USING ERRCODE = '22023';
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION admin.validate_drive_mode_options(jsonb, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_choice_rules(p_value jsonb, p_text_value text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_field text;
BEGIN
  IF p_text_value IS NOT NULL
     OR jsonb_typeof(p_value) IS DISTINCT FROM 'object'
     OR (SELECT count(*) FROM jsonb_object_keys(p_value)) <> 3
     OR EXISTS (
       SELECT 1 FROM jsonb_object_keys(p_value) AS key
       WHERE key NOT IN ('on_first_two_turns', 'on_later_turns', 'off')
     ) THEN
    RAISE EXCEPTION 'choice_rules must be a three-field JSONB instruction-slot value'
      USING ERRCODE = '22023';
  END IF;
  FOREACH v_field IN ARRAY ARRAY['on_first_two_turns', 'on_later_turns', 'off'] LOOP
    IF jsonb_typeof(p_value -> v_field) IS DISTINCT FROM 'string'
       OR char_length(btrim(p_value ->> v_field)) = 0 THEN
      RAISE EXCEPTION 'choice_rules field % must be a nonempty string', v_field
        USING ERRCODE = '22023';
    END IF;
  END LOOP;
END;
$function$;
REVOKE ALL ON FUNCTION admin.validate_choice_rules(jsonb, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_chat_recovery_config(p_value jsonb, p_text_value text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_text_value IS NOT NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
     OR jsonb_typeof(p_value -> 'interruption') IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_value -> 'refusal') IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'chat_recovery_config requires fallback_first_token_ms, interruption{enabled, stall_ms}, refusal{enabled, check_chars, keywords}'
      USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_value)) <> 3
     OR (SELECT count(*) FROM jsonb_object_keys(p_value -> 'interruption')) <> 2
     OR (SELECT count(*) FROM jsonb_object_keys(p_value -> 'refusal')) <> 3
     OR jsonb_typeof(p_value -> 'fallback_first_token_ms') IS DISTINCT FROM 'number'
     OR jsonb_typeof(p_value #> '{interruption,enabled}') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_value #> '{interruption,stall_ms}') IS DISTINCT FROM 'number'
     OR jsonb_typeof(p_value #> '{refusal,enabled}') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_value #> '{refusal,check_chars}') IS DISTINCT FROM 'number'
     OR jsonb_typeof(p_value #> '{refusal,keywords}') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'chat_recovery_config requires fallback_first_token_ms, interruption{enabled, stall_ms}, refusal{enabled, check_chars, keywords}'
      USING ERRCODE = '22023';
  END IF;
  IF (p_value ->> 'fallback_first_token_ms')::numeric NOT BETWEEN 1000 AND 20000
     OR (p_value #>> '{interruption,stall_ms}')::numeric NOT BETWEEN 1000 AND 60000
     OR (p_value #>> '{refusal,check_chars}')::numeric NOT BETWEEN 5 AND 200
     OR jsonb_array_length(p_value #> '{refusal,keywords}') > 500
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_value #> '{refusal,keywords}') AS k(item)
                WHERE jsonb_typeof(item) <> 'string' OR length(btrim(item #>> '{}')) NOT BETWEEN 1 AND 40) THEN
    RAISE EXCEPTION 'chat_recovery_config requires fallback_first_token_ms, interruption{enabled, stall_ms}, refusal{enabled, check_chars, keywords}'
      USING ERRCODE = '22023';
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION admin.validate_chat_recovery_config(jsonb, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_growth_experiments(p_value jsonb, p_text_value text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_text_value IS NOT NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    RAISE EXCEPTION 'growth_experiments must be an object of experiment rules with enabled, eligible_since, split_bps(0-10000), salt, overrides, params{control, treatment}'
      USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_value)) > 50 THEN
    RAISE EXCEPTION 'growth_experiments must be an object of experiment rules with enabled, eligible_since, split_bps(0-10000), salt, overrides, params{control, treatment}'
      USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_each(p_value) AS e(k, rule)
    WHERE e.k !~ '^[a-z0-9][a-z0-9_-]{1,63}$'
       OR jsonb_typeof(e.rule) <> 'object'
       OR (SELECT count(*) FROM jsonb_object_keys(e.rule)) <> 6
       OR jsonb_typeof(e.rule -> 'enabled') IS DISTINCT FROM 'boolean'
       OR jsonb_typeof(e.rule -> 'eligible_since') NOT IN ('null', 'string')
       OR jsonb_typeof(e.rule -> 'split_bps') IS DISTINCT FROM 'number'
       OR jsonb_typeof(e.rule -> 'salt') IS DISTINCT FROM 'string'
       OR jsonb_typeof(e.rule -> 'overrides') IS DISTINCT FROM 'object'
       OR jsonb_typeof(e.rule -> 'params') IS DISTINCT FROM 'object'
       OR (SELECT count(*) FROM jsonb_object_keys(e.rule -> 'params')) <> 2
       OR jsonb_typeof(e.rule #> '{params,control}') IS DISTINCT FROM 'object'
       OR jsonb_typeof(e.rule #> '{params,treatment}') IS DISTINCT FROM 'object'
  ) THEN
    RAISE EXCEPTION 'growth_experiments must be an object of experiment rules with enabled, eligible_since, split_bps(0-10000), salt, overrides, params{control, treatment}'
      USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_each(p_value) AS e(k, rule)
    WHERE (e.rule ->> 'split_bps')::numeric < 0
       OR (e.rule ->> 'split_bps')::numeric > 10000
       OR (e.rule ->> 'split_bps')::numeric <> floor((e.rule ->> 'split_bps')::numeric)
       OR length(btrim(e.rule ->> 'salt')) NOT BETWEEN 1 AND 32
       OR (SELECT count(*) FROM jsonb_object_keys(e.rule -> 'overrides')) > 100
       OR EXISTS (
         SELECT 1 FROM jsonb_each(e.rule -> 'overrides') AS ov(uid, val)
         WHERE jsonb_typeof(ov.val) <> 'string'
            OR (ov.val #>> '{}') NOT IN ('control', 'treatment')
       )
  ) THEN
    RAISE EXCEPTION 'growth_experiments must be an object of experiment rules with enabled, eligible_since, split_bps(0-10000), salt, overrides, params{control, treatment}'
      USING ERRCODE = '22023';
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION admin.validate_growth_experiments(jsonb, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_novel_paywall_config(p_value jsonb, p_text_value text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_text_value IS NOT NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
     OR (SELECT count(*) FROM jsonb_object_keys(p_value)) <> 4
     OR jsonb_typeof(p_value -> 'enabled') IS DISTINCT FROM 'boolean'
     OR EXISTS (SELECT 1 FROM unnest(ARRAY['min_likes','trial_chars','unlock_credits']) AS k(name)
                WHERE jsonb_typeof(p_value -> name) IS DISTINCT FROM 'number'
                   OR (p_value ->> name)::numeric <> trunc((p_value ->> name)::numeric)) THEN
    RAISE EXCEPTION 'novel_paywall_config requires enabled (boolean), min_likes 1-1000000, trial_chars 100-10000, unlock_credits 1-100000 (integers)'
      USING ERRCODE = '22023';
  END IF;
  IF (p_value ->> 'min_likes')::numeric NOT BETWEEN 1 AND 1000000
     OR (p_value ->> 'trial_chars')::numeric NOT BETWEEN 100 AND 10000
     OR (p_value ->> 'unlock_credits')::numeric NOT BETWEEN 1 AND 100000 THEN
    RAISE EXCEPTION 'novel_paywall_config requires enabled (boolean), min_likes 1-1000000, trial_chars 100-10000, unlock_credits 1-100000 (integers)'
      USING ERRCODE = '22023';
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION admin.validate_novel_paywall_config(jsonb, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_novel_feed_config(p_value jsonb, p_text_value text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_text_value IS NOT NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
     OR (SELECT count(*) FROM jsonb_object_keys(p_value)) <> 7
     OR EXISTS (SELECT 1 FROM unnest(ARRAY['alpha','platform_like_weight','base_weight','seen_factor','hot_min_stars','hot_size','hot_rotation_days']) AS k(name)
                WHERE jsonb_typeof(p_value -> name) IS DISTINCT FROM 'number') THEN
    RAISE EXCEPTION 'novel_feed_config requires alpha, platform_like_weight, base_weight, seen_factor, hot_min_stars, hot_size, hot_rotation_days'
      USING ERRCODE = '22023';
  END IF;
  IF (p_value ->> 'alpha')::numeric NOT BETWEEN 0 AND 10
     OR (p_value ->> 'platform_like_weight')::numeric NOT BETWEEN 0 AND 1000
     OR (p_value ->> 'base_weight')::numeric NOT BETWEEN 1 AND 100000
     OR (p_value ->> 'seen_factor')::numeric NOT BETWEEN 0 AND 1
     OR (p_value ->> 'hot_min_stars')::numeric NOT BETWEEN 0 AND 100000
     OR (p_value ->> 'hot_size')::numeric NOT BETWEEN 1 AND 100
     OR (p_value ->> 'hot_rotation_days')::numeric NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'novel_feed_config requires alpha, platform_like_weight, base_weight, seen_factor, hot_min_stars, hot_size, hot_rotation_days'
      USING ERRCODE = '22023';
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION admin.validate_novel_feed_config(jsonb, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_status_memory_model_config(p_value jsonb, p_text_value text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_text_value IS NOT NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_value) AS k(key)
                WHERE k.key NOT IN ('primary_model', 'memory_primary_model', 'fallback_model', 'fallback_provider'))
     OR jsonb_typeof(p_value -> 'primary_model') IS DISTINCT FROM 'string'
     OR jsonb_typeof(p_value -> 'fallback_model') IS DISTINCT FROM 'string'
     OR length(btrim(p_value ->> 'primary_model')) NOT BETWEEN 1 AND 200
     OR length(btrim(p_value ->> 'fallback_model')) NOT BETWEEN 1 AND 200
     OR (p_value ? 'memory_primary_model' AND (
          jsonb_typeof(p_value -> 'memory_primary_model') IS DISTINCT FROM 'string'
          OR length(btrim(p_value ->> 'memory_primary_model')) NOT BETWEEN 1 AND 200))
     OR (p_value ? 'fallback_provider' AND (
          jsonb_typeof(p_value -> 'fallback_provider') IS DISTINCT FROM 'string'
          OR (p_value ->> 'fallback_provider') NOT IN ('openrouter', 'surplus'))) THEN
    RAISE EXCEPTION 'status memory model config requires primary_model and fallback_model (memory_primary_model optional), 1-200 characters each; fallback_provider optional: openrouter or surplus'
      USING ERRCODE = '22023';
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION admin.validate_status_memory_model_config(jsonb, text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_llm_model_catalog(p_value jsonb, p_text_value text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_text_value IS NOT NULL THEN
    RAISE EXCEPTION 'llm_model_catalog must not use text_value' USING ERRCODE = '22023';
  END IF;
  PERFORM admin.validate_model_catalog_core(p_value);
  PERFORM admin.validate_model_catalog_prd(p_value);
END;
$function$;
REVOKE ALL ON FUNCTION admin.validate_llm_model_catalog(jsonb, text) FROM PUBLIC;

-- 补齐 search_path / IMMUTABLE / REVOKE PUBLIC（函数体与生产一致）
CREATE OR REPLACE FUNCTION admin.validate_android_client_update_config(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_ota jsonb;
  v_shell jsonb;
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
     OR jsonb_typeof(p_value -> 'enabled') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'android_client_update_config requires object with boolean enabled'
      USING ERRCODE = '22023';
  END IF;

  v_ota := p_value -> 'ota';
  IF v_ota IS NOT NULL AND jsonb_typeof(v_ota) <> 'null' THEN
    IF jsonb_typeof(v_ota) <> 'object'
       OR jsonb_typeof(v_ota -> 'bundle_version') IS DISTINCT FROM 'string'
       OR jsonb_typeof(v_ota -> 'min_shell_version') IS DISTINCT FROM 'string'
       OR jsonb_typeof(v_ota -> 'sha256') IS DISTINCT FROM 'string'
       OR (v_ota ->> 'sha256') !~ '^[a-f0-9]{64}$'
       OR jsonb_typeof(v_ota -> 'size_bytes') IS DISTINCT FROM 'number'
       OR (v_ota ->> 'size_bytes')::bigint <= 0
       OR (v_ota ->> 'size_bytes')::bigint > 52428800
       OR jsonb_typeof(v_ota -> 'urls') IS DISTINCT FROM 'array'
       OR jsonb_array_length(v_ota -> 'urls') NOT BETWEEN 1 AND 4
       OR EXISTS (
         SELECT 1 FROM jsonb_array_elements_text(v_ota -> 'urls') AS u(url)
         WHERE url !~ '^https://[^/\s@]+/.+'
       ) THEN
      RAISE EXCEPTION 'android_client_update_config.ota has invalid release shape'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  v_shell := p_value -> 'shell';
  IF v_shell IS NOT NULL AND jsonb_typeof(v_shell) <> 'null' THEN
    IF jsonb_typeof(v_shell) <> 'object'
       OR jsonb_typeof(v_shell -> 'latest_version') IS DISTINCT FROM 'string'
       OR jsonb_typeof(v_shell -> 'min_supported_version') IS DISTINCT FROM 'string'
       OR jsonb_typeof(v_shell -> 'sha256') IS DISTINCT FROM 'string'
       OR (v_shell ->> 'sha256') !~ '^[a-f0-9]{64}$'
       OR jsonb_typeof(v_shell -> 'size_bytes') IS DISTINCT FROM 'number'
       OR (v_shell ->> 'size_bytes')::bigint <= 0
       OR (v_shell ->> 'size_bytes')::bigint > 157286400
       OR jsonb_typeof(v_shell -> 'urls') IS DISTINCT FROM 'array'
       OR jsonb_array_length(v_shell -> 'urls') NOT BETWEEN 1 AND 4
       OR EXISTS (
         SELECT 1 FROM jsonb_array_elements_text(v_shell -> 'urls') AS u(url)
         WHERE url !~ '^https://[^/\s@]+/.+'
       ) THEN
      RAISE EXCEPTION 'android_client_update_config.shell has invalid release shape'
        USING ERRCODE = '22023';
    END IF;
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION admin.validate_android_client_update_config(jsonb) FROM PUBLIC;

-- 并入原 config_drafts_validate_payment_plan_ids 触发器的套餐 ID 唯一性校验
CREATE OR REPLACE FUNCTION admin.validate_payment_plans_config(p_value jsonb, p_text_value text)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_default TEXT;
  v_alipay_enabled BOOLEAN;
  v_wxpay_enabled BOOLEAN;
BEGIN
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN
    PERFORM admin.validate_payment_plan_list(p_value);
    PERFORM admin.validate_payment_plan_ids(p_value);
    RETURN;
  END IF;

  IF p_text_value IS NOT NULL THEN
    RAISE EXCEPTION 'miniapp_payment_plans must not use text_value' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_value) AS key
    WHERE key NOT IN ('plans', 'payment_channels')
  ) OR (SELECT count(*) FROM jsonb_object_keys(p_value)) <> 2 THEN
    RAISE EXCEPTION 'miniapp_payment_plans only accepts plans and payment_channels'
      USING ERRCODE = '22023';
  END IF;

  PERFORM admin.validate_payment_plan_list(p_value -> 'plans');
  PERFORM admin.validate_payment_plan_ids(p_value -> 'plans');

  IF jsonb_typeof(p_value -> 'payment_channels') IS DISTINCT FROM 'object'
     OR (SELECT count(*) FROM jsonb_object_keys(p_value -> 'payment_channels')) <> 3
     OR EXISTS (
       SELECT 1 FROM jsonb_object_keys(p_value -> 'payment_channels') AS key
       WHERE key NOT IN ('alipay_enabled', 'wxpay_enabled', 'default_payment_type')
     ) THEN
    RAISE EXCEPTION 'payment_channels must contain exactly alipay_enabled, wxpay_enabled and default_payment_type'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_value -> 'payment_channels' -> 'alipay_enabled') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_value -> 'payment_channels' -> 'wxpay_enabled') IS DISTINCT FROM 'boolean'
     OR (p_value -> 'payment_channels' ->> 'default_payment_type') NOT IN ('alipay', 'wxpay') THEN
    RAISE EXCEPTION 'payment_channels has invalid field types' USING ERRCODE = '22023';
  END IF;
  v_alipay_enabled := (p_value -> 'payment_channels' ->> 'alipay_enabled')::boolean;
  v_wxpay_enabled := (p_value -> 'payment_channels' ->> 'wxpay_enabled')::boolean;
  v_default := p_value -> 'payment_channels' ->> 'default_payment_type';
  IF (v_alipay_enabled OR v_wxpay_enabled)
     AND (
       (v_default = 'alipay' AND NOT v_alipay_enabled)
       OR (v_default = 'wxpay' AND NOT v_wxpay_enabled)
     ) THEN
    RAISE EXCEPTION 'default payment channel must be enabled' USING ERRCODE = '22023';
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION admin.validate_payment_plans_config(jsonb, text) FROM PUBLIC;

-- 并入原 validate_managed_config_value 分支末尾的 rotation 校验
CREATE OR REPLACE FUNCTION admin.validate_lobby_ranking_params(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_specs JSONB := jsonb_build_array(
    jsonb_build_array('window_days', 1, 365, 1),
    jsonb_build_array('turn_cap', 1, 1000, 1),
    jsonb_build_array('session_gap_minutes', 1, 1440, 1),
    jsonb_build_array('return_window_hours', 1, 720, 1),
    jsonb_build_array('d30_weight', 0, 1, 0),
    jsonb_build_array('r48_weight', 0, 1, 0),
    jsonb_build_array('d30_prior_weight', 0, 100000, 0),
    jsonb_build_array('min_users', 1, 1000000, 1),
    jsonb_build_array('r48_full_trust_sample', 1, 1000000, 1),
    jsonb_build_array('neutral_norm', 0, 1, 0),
    jsonb_build_array('norm_percentile_low', 0, 1, 0),
    jsonb_build_array('norm_percentile_high', 0, 1, 0)
  );
  v_v2_specs JSONB := jsonb_build_array(
    jsonb_build_array('window_days', 14, 365, 1),
    jsonb_build_array('half_life_days', 7, 365, 0),
    jsonb_build_array('prior_version_weight', 0.1, 1, 0),
    jsonb_build_array('log_turn_cap', 20, 1000, 1),
    jsonb_build_array('return_observation_days', 2, 30, 1),
    jsonb_build_array('stardust_min_charged_turns', 1, 50, 1),
    jsonb_build_array('min_effective_users', 1, 10000, 0),
    jsonb_build_array('attraction_weight', 0, 1, 0),
    jsonb_build_array('depth_weight', 0, 1, 0),
    jsonb_build_array('value_weight', 0, 1, 0),
    jsonb_build_array('elimination_min_n_eff', 1, 10000, 0),
    jsonb_build_array('elimination_median_score', 1, 99, 0),
    jsonb_build_array('elimination_min_below_prob', 0.5, 0.999, 0),
    jsonb_build_array('niche_protect_depth_score', 0, 100, 0),
    jsonb_build_array('unattended_min_exposure_n_eff', 10, 100000, 0),
    jsonb_build_array('unattended_max_open_rate_upper90', 0.0001, 0.5, 0)
  );
  v_anchor_keys TEXT[] := ARRAY[
    'exposure_open', 'room_open', 'survive_5', 'deep_20',
    'log_depth', 'return_7d', 'favorite', 'stardust'
  ];
  v_spec JSONB;
  v_name TEXT;
  v_num NUMERIC;
  v_lookback NUMERIC;
  v_qv2 JSONB;
  v_anchors JSONB;
  v_anchor JSONB;
  v_akey TEXT;
  v_rotation JSONB;
  v_field TEXT;
  v_lower INTEGER;
  v_upper INTEGER;
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'lobby_ranking_params must be a JSON object'
      USING ERRCODE = '22023';
  END IF;

  FOR v_spec IN SELECT value FROM jsonb_array_elements(v_specs)
  LOOP
    v_name := v_spec ->> 0;
    IF jsonb_typeof(p_value -> v_name) IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'lobby_ranking_params.% must be a number', v_name
        USING ERRCODE = '22023';
    END IF;
    v_num := (p_value ->> v_name)::NUMERIC;
    IF v_num < (v_spec ->> 1)::NUMERIC OR v_num > (v_spec ->> 2)::NUMERIC THEN
      RAISE EXCEPTION 'lobby_ranking_params.% must be between % and %',
        v_name, v_spec ->> 1, v_spec ->> 2
        USING ERRCODE = '22023';
    END IF;
    IF (v_spec ->> 3)::INT = 1 AND v_num <> trunc(v_num) THEN
      RAISE EXCEPTION 'lobby_ranking_params.% must be an integer', v_name
        USING ERRCODE = '22023';
    END IF;
  END LOOP;

  IF NOT p_value ? 'first_touch_lookback_days' THEN
    RAISE EXCEPTION 'lobby_ranking_params.first_touch_lookback_days is required (use null for unlimited)'
      USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_value -> 'first_touch_lookback_days') NOT IN ('number', 'null') THEN
    RAISE EXCEPTION 'lobby_ranking_params.first_touch_lookback_days must be a number or null'
      USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_value -> 'first_touch_lookback_days') = 'number' THEN
    v_lookback := (p_value ->> 'first_touch_lookback_days')::NUMERIC;
    IF v_lookback < 1 OR v_lookback > 3650 OR v_lookback <> trunc(v_lookback) THEN
      RAISE EXCEPTION 'lobby_ranking_params.first_touch_lookback_days must be an integer between 1 and 3650'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF abs((p_value ->> 'd30_weight')::NUMERIC + (p_value ->> 'r48_weight')::NUMERIC - 1) > 0.000001 THEN
    RAISE EXCEPTION 'lobby_ranking_params d30_weight + r48_weight must equal 1'
      USING ERRCODE = '22023';
  END IF;

  IF (p_value ->> 'norm_percentile_low')::NUMERIC >= (p_value ->> 'norm_percentile_high')::NUMERIC THEN
    RAISE EXCEPTION 'lobby_ranking_params norm_percentile_low must be less than norm_percentile_high'
      USING ERRCODE = '22023';
  END IF;

  IF p_value ? 'quality_v2' AND jsonb_typeof(p_value -> 'quality_v2') IS DISTINCT FROM 'null' THEN
    v_qv2 := p_value -> 'quality_v2';
    IF jsonb_typeof(v_qv2) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'lobby_ranking_params.quality_v2 must be an object'
        USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(v_qv2 -> 'anchor_version') IS DISTINCT FROM 'string'
       OR length(btrim(v_qv2 ->> 'anchor_version')) NOT BETWEEN 1 AND 64 THEN
      RAISE EXCEPTION 'lobby_ranking_params.quality_v2.anchor_version must be a non-empty string'
        USING ERRCODE = '22023';
    END IF;
    FOR v_spec IN SELECT value FROM jsonb_array_elements(v_v2_specs)
    LOOP
      v_name := v_spec ->> 0;
      IF jsonb_typeof(v_qv2 -> v_name) IS DISTINCT FROM 'number' THEN
        RAISE EXCEPTION 'lobby_ranking_params.quality_v2.% must be a number', v_name
          USING ERRCODE = '22023';
      END IF;
      v_num := (v_qv2 ->> v_name)::NUMERIC;
      IF v_num < (v_spec ->> 1)::NUMERIC OR v_num > (v_spec ->> 2)::NUMERIC THEN
        RAISE EXCEPTION 'lobby_ranking_params.quality_v2.% out of range', v_name
          USING ERRCODE = '22023';
      END IF;
      IF (v_spec ->> 3)::INT = 1 AND v_num <> trunc(v_num) THEN
        RAISE EXCEPTION 'lobby_ranking_params.quality_v2.% must be an integer', v_name
          USING ERRCODE = '22023';
      END IF;
    END LOOP;
    IF abs(
      (v_qv2 ->> 'attraction_weight')::NUMERIC +
      (v_qv2 ->> 'depth_weight')::NUMERIC +
      (v_qv2 ->> 'value_weight')::NUMERIC - 1
    ) > 0.000001 THEN
      RAISE EXCEPTION 'lobby_ranking_params.quality_v2 stage weights must sum to 1'
        USING ERRCODE = '22023';
    END IF;
    v_anchors := v_qv2 -> 'anchors';
    IF jsonb_typeof(v_anchors) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'lobby_ranking_params.quality_v2.anchors must be an object'
        USING ERRCODE = '22023';
    END IF;
    FOREACH v_akey IN ARRAY v_anchor_keys
    LOOP
      v_anchor := v_anchors -> v_akey;
      IF jsonb_typeof(v_anchor) IS DISTINCT FROM 'object'
         OR jsonb_typeof(v_anchor -> 'low') IS DISTINCT FROM 'number'
         OR jsonb_typeof(v_anchor -> 'high') IS DISTINCT FROM 'number'
         OR jsonb_typeof(v_anchor -> 'prior_strength') IS DISTINCT FROM 'number' THEN
        RAISE EXCEPTION 'Invalid anchor % in lobby_ranking_params.quality_v2', v_akey
          USING ERRCODE = '22023';
      END IF;
      IF (v_anchor ->> 'low')::NUMERIC < 0
         OR (v_anchor ->> 'high')::NUMERIC > 1
         OR (v_anchor ->> 'low')::NUMERIC >= (v_anchor ->> 'high')::NUMERIC
         OR (v_anchor ->> 'prior_strength')::NUMERIC < 0.1
         OR (v_anchor ->> 'prior_strength')::NUMERIC > 100000 THEN
        RAISE EXCEPTION 'Anchor bounds invalid for % in lobby_ranking_params.quality_v2', v_akey
          USING ERRCODE = '22023';
      END IF;
    END LOOP;
  END IF;

  IF p_value ? 'rotation' THEN
    v_rotation := p_value -> 'rotation';
    IF jsonb_typeof(v_rotation) IS DISTINCT FROM 'object'
       OR jsonb_typeof(v_rotation -> 'enabled') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'Invalid lobby rotation configuration' USING ERRCODE = '22023';
    END IF;
    FOR v_field, v_lower, v_upper IN SELECT * FROM (VALUES
      ('interval_hours', 1, 168), ('max_repeat', 0, 12),
      ('exploration_count', 0, 2), ('rollout_percent', 0, 100)
    ) AS bounds(field, lower_bound, upper_bound)
    LOOP
      IF jsonb_typeof(v_rotation -> v_field) IS DISTINCT FROM 'number' THEN
        RAISE EXCEPTION 'Invalid lobby rotation field %', v_field USING ERRCODE = '22023';
      END IF;
      v_num := (v_rotation ->> v_field)::numeric;
      IF v_num <> trunc(v_num) OR v_num < v_lower OR v_num > v_upper THEN
        RAISE EXCEPTION 'Invalid lobby rotation range %', v_field USING ERRCODE = '22023';
      END IF;
    END LOOP;
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION admin.validate_lobby_ranking_params(jsonb) FROM PUBLIC;

-- 3. 补齐 43 个在用 key 的三列元数据（退役 key 保持三列 NULL）
UPDATE admin.managed_config_keys
SET value_kind = NULL,
    max_text_chars = NULL,
    validator = NULL
WHERE retired_at IS NOT NULL;

UPDATE admin.managed_config_keys AS m
SET value_kind = v.value_kind,
    max_text_chars = v.max_text_chars,
    validator = v.validator
FROM (
  VALUES
    ('android_client_update_config',          'json', NULL::integer, 'admin.validate_android_client_update_config(jsonb)'),
    ('bio_link_config',                       'json', NULL::integer, 'admin.validate_bio_link_config(jsonb,text)'),
    ('chat_recovery_config',                  'json', NULL::integer, 'admin.validate_chat_recovery_config(jsonb,text)'),
    ('choice_rules',                          'json', NULL::integer, 'admin.validate_choice_rules(jsonb,text)'),
    ('creator_assistant_prompt',              'text', 24000,         NULL::text),
    ('creator_character_review_prompt',       'text', 12000,         NULL::text),
    ('drive_mode_options',                    'json', NULL::integer, 'admin.validate_drive_mode_options(jsonb,text)'),
    ('feature_free_trial_limits',             'json', NULL::integer, 'admin.validate_feature_free_trial_limits(jsonb)'),
    ('free_zone_config',                      'json', NULL::integer, 'admin.validate_json_object_config(jsonb,text)'),
    ('growth_experiments',                    'json', NULL::integer, 'admin.validate_growth_experiments(jsonb,text)'),
    ('image_plaza_enabled',                   'json', NULL::integer, 'admin.validate_json_boolean_config(jsonb,text)'),
    ('image_plaza_model_catalog',             'json', NULL::integer, 'admin.validate_image_plaza_model_catalog(jsonb)'),
    ('image_plaza_share_tip',                 'json', NULL::integer, 'admin.validate_image_plaza_share_tip(jsonb)'),
    ('image_plaza_tags',                      'json', NULL::integer, 'admin.validate_image_plaza_tags(jsonb)'),
    ('image_plaza_video_model_catalog',       'json', NULL::integer, 'admin.validate_image_plaza_video_model_catalog(jsonb)'),
    ('llm_model_catalog',                     'json', NULL::integer, 'admin.validate_llm_model_catalog(jsonb,text)'),
    ('llm_pricing_config',                    'json', NULL::integer, 'admin.validate_fixed_llm_deduction_config(jsonb)'),
    ('llm_provider_routing_config',           'json', NULL::integer, 'admin.validate_llm_provider_routing_config(jsonb)'),
    ('llm_relay_provider_config',             'json', NULL::integer, 'admin.validate_llm_relay_provider_config(jsonb)'),
    ('lobby_ranking_params',                  'json', NULL::integer, 'admin.validate_lobby_ranking_params(jsonb)'),
    ('memory_bar_prompt',                     'text', 12000,         NULL::text),
    ('miniapp_checkin_new_user_credits',      'json', NULL::integer, 'admin.validate_checkin_tier_credits(jsonb,text)'),
    ('miniapp_checkin_veteran_credits',       'json', NULL::integer, 'admin.validate_checkin_tier_credits(jsonb,text)'),
    ('miniapp_invite_center_config',          'json', NULL::integer, 'admin.validate_invite_center_config(jsonb)'),
    ('miniapp_invite_entry_enabled',          'json', NULL::integer, 'admin.validate_json_boolean_config(jsonb,text)'),
    ('miniapp_invite_reward_rules',           'json', NULL::integer, 'admin.validate_invite_reward_rules(jsonb)'),
    ('miniapp_new_user_signup_bonus_credits', 'json', NULL::integer, 'admin.validate_nonnegative_number_config(jsonb,text)'),
    ('miniapp_payment_plans',                 'json', NULL::integer, 'admin.validate_payment_plans_config(jsonb,text)'),
    ('miniapp_text_postprocess_config',       'json', NULL::integer, NULL::text),
    ('narrative_person_config',               'json', NULL::integer, 'admin.validate_narrative_person_config(jsonb,text)'),
    ('novel_feed_config',                     'json', NULL::integer, 'admin.validate_novel_feed_config(jsonb,text)'),
    ('novel_paywall_config',                  'json', NULL::integer, 'admin.validate_novel_paywall_config(jsonb,text)'),
    ('pref_word_count_tiers',                 'json', NULL::integer, 'admin.validate_pref_word_count_tiers(jsonb)'),
    ('reply_style_options',                   'json', NULL::integer, 'admin.validate_reply_style_options(jsonb,text)'),
    ('status_memory_model_config',            'json', NULL::integer, 'admin.validate_status_memory_model_config(jsonb,text)'),
    ('story_memory_config',                   'json', NULL::integer, 'admin.validate_json_object_config(jsonb,text)'),
    ('story_memory_prompt',                   'text', 20000,         NULL::text),
    ('system_instructions',                   'text', NULL::integer, 'admin.validate_system_instructions(jsonb,text)'),
    ('vip_checkin_bonus_config',              'json', NULL::integer, 'admin.validate_vip_checkin_bonus_config(jsonb)'),
    ('vip_plans_config',                      'json', NULL::integer, 'admin.validate_vip_plans_config(jsonb)'),
    ('vip_purchase_enabled',                  'json', NULL::integer, 'admin.validate_json_boolean_config(jsonb,text)'),
    ('vip_reminders_enabled',                 'json', NULL::integer, 'admin.validate_json_boolean_config(jsonb,text)'),
    ('vip_text_discount_rate',                'json', NULL::integer, 'admin.validate_vip_text_discount_rate(jsonb)')
) AS v(config_key, value_kind, max_text_chars, validator)
WHERE m.config_key = v.config_key
  AND m.retired_at IS NULL;

-- 4. 登记表命名约束（幂等添加）
DO $constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'admin.managed_config_keys'::regclass
      AND conname = 'managed_config_keys_value_kind_check'
  ) THEN
    ALTER TABLE admin.managed_config_keys
      ADD CONSTRAINT managed_config_keys_value_kind_check
      CHECK (value_kind IS NULL OR value_kind IN ('json', 'text'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'admin.managed_config_keys'::regclass
      AND conname = 'managed_config_keys_active_value_kind_check'
  ) THEN
    ALTER TABLE admin.managed_config_keys
      ADD CONSTRAINT managed_config_keys_active_value_kind_check
      CHECK (retired_at IS NOT NULL OR value_kind IS NOT NULL);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'admin.managed_config_keys'::regclass
      AND conname = 'managed_config_keys_max_text_chars_check'
  ) THEN
    ALTER TABLE admin.managed_config_keys
      ADD CONSTRAINT managed_config_keys_max_text_chars_check
      CHECK (max_text_chars IS NULL OR (value_kind = 'text' AND max_text_chars > 0));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'admin.managed_config_keys'::regclass
      AND conname = 'managed_config_keys_validator_format_check'
  ) THEN
    ALTER TABLE admin.managed_config_keys
      ADD CONSTRAINT managed_config_keys_validator_format_check
      CHECK (validator IS NULL OR validator ~ '^admin\.validate_[a-z0-9_]+\(jsonb(, ?text)?\)$');
  END IF;
END
$constraints$;

-- 5. 通用校验分发函数（不含任何具体 key 名）
CREATE OR REPLACE FUNCTION admin.validate_managed_config_value(
  p_config_key text,
  p_value jsonb,
  p_text_value text DEFAULT NULL::text
)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_key_row admin.managed_config_keys%ROWTYPE;
  v_trimmed text;
  v_utf16_len bigint;
  v_proc regprocedure;
  v_nspname text;
  v_proname text;
  v_nargs smallint;
BEGIN
  IF p_config_key IS NULL THEN
    RAISE EXCEPTION 'config key is not managed by admin: <null>'
      USING ERRCODE = '22023';
  END IF;

  SELECT m.*
  INTO v_key_row
  FROM admin.managed_config_keys AS m
  WHERE m.config_key = p_config_key
    AND m.managed_via = 'operations_config'
    AND m.retired_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'config key is not managed by admin: %', p_config_key
      USING ERRCODE = '22023';
  END IF;

  IF v_key_row.value_kind = 'json' THEN
    IF p_text_value IS NOT NULL THEN
      RAISE EXCEPTION '% must not use text_value', p_config_key
        USING ERRCODE = '22023';
    END IF;
    IF p_value IS NULL OR jsonb_typeof(p_value) = 'null' THEN
      RAISE EXCEPTION '% requires a non-null JSON value', p_config_key
        USING ERRCODE = '22023';
    END IF;
  ELSIF v_key_row.value_kind = 'text' THEN
    IF p_value IS NOT NULL OR p_text_value IS NULL THEN
      RAISE EXCEPTION '% requires text only', p_config_key
        USING ERRCODE = '22023';
    END IF;
    v_trimmed := btrim(
      p_text_value,
      U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'
    );
    IF v_trimmed = '' THEN
      RAISE EXCEPTION '% requires nonempty text_value', p_config_key
        USING ERRCODE = '22023';
    END IF;
    IF v_key_row.max_text_chars IS NOT NULL THEN
      SELECT coalesce(sum(CASE WHEN ascii(glyph) > 65535 THEN 2 ELSE 1 END), 0)
      INTO v_utf16_len
      FROM regexp_split_to_table(v_trimmed, '') AS glyph
      WHERE glyph <> '';

      IF v_utf16_len > v_key_row.max_text_chars THEN
        RAISE EXCEPTION '% requires text between 1 and % characters', p_config_key, v_key_row.max_text_chars
          USING ERRCODE = '22023';
      END IF;
    END IF;
  ELSE
    RAISE EXCEPTION 'managed config validation is missing for key: %', p_config_key
      USING ERRCODE = '22023';
  END IF;

  IF v_key_row.validator IS NOT NULL THEN
    v_proc := to_regprocedure(v_key_row.validator);
    IF v_proc IS NULL THEN
      RAISE EXCEPTION 'registered validator not found for key %: %', p_config_key, v_key_row.validator
        USING ERRCODE = '22023';
    END IF;

    SELECT n.nspname, p.proname, p.pronargs
    INTO v_nspname, v_proname, v_nargs
    FROM pg_proc AS p
    JOIN pg_namespace AS n ON n.oid = p.pronamespace
    WHERE p.oid = v_proc
      AND n.nspname = 'admin'
      AND (
        (p.pronargs = 1
         AND v_key_row.value_kind = 'json'
         AND p.proargtypes[0] = 'pg_catalog.jsonb'::regtype::oid)
        OR
        (p.pronargs = 2
         AND p.proargtypes[0] = 'pg_catalog.jsonb'::regtype::oid
         AND p.proargtypes[1] = 'pg_catalog.text'::regtype::oid)
      );

    IF NOT FOUND THEN
      RAISE EXCEPTION 'registered validator has invalid signature for key %: %', p_config_key, v_key_row.validator
        USING ERRCODE = '22023';
    END IF;

    IF v_nargs = 1 THEN
      EXECUTE format('SELECT %I.%I($1)', v_nspname, v_proname) USING p_value;
    ELSE
      EXECUTE format('SELECT %I.%I($1, $2)', v_nspname, v_proname) USING p_value, p_text_value;
    END IF;
  END IF;
END;
$function$;

-- 6. 删除已并入校验函数的三个草稿触发器与触发器函数
DROP TRIGGER IF EXISTS config_drafts_validate_model_catalog_prd ON admin.config_drafts;
DROP TRIGGER IF EXISTS config_drafts_validate_operations_config ON admin.config_drafts;
DROP TRIGGER IF EXISTS config_drafts_validate_payment_plan_ids ON admin.config_drafts;

DROP FUNCTION IF EXISTS admin.validate_model_catalog_draft_trigger();
DROP FUNCTION IF EXISTS admin.validate_operations_config_draft_trigger();
DROP FUNCTION IF EXISTS admin.validate_payment_plans_draft_trigger();
DROP FUNCTION IF EXISTS admin.validate_recharge_page_config(jsonb);

-- 7. 事务内自检：全部在用登记行函数可达，现网所有已发布配置与现存草稿在迁移前后的校验结果逐行一致（不得放过原非法值，也不得误伤原合法值）
DO $verify$
DECLARE
  r record;
  v_proc regprocedure;
  v_rc_snap jsonb := COALESCE(NULLIF(current_setting('admin.migration_rc_snapshot', true), ''), '{}')::jsonb;
  v_draft_snap jsonb := COALESCE(NULLIF(current_setting('admin.migration_draft_snapshot', true), ''), '{}')::jsonb;
  v_old_ok boolean;
  v_new_ok boolean;
  v_err text;
BEGIN
  FOR r IN
    SELECT config_key, value_kind, validator
    FROM admin.managed_config_keys
    WHERE retired_at IS NULL AND managed_via = 'operations_config'
    ORDER BY config_key
  LOOP
    IF r.validator IS NOT NULL THEN
      v_proc := to_regprocedure(r.validator);
      IF v_proc IS NULL THEN
        RAISE EXCEPTION 'post-migration check failed: missing validator % for key %', r.validator, r.config_key;
      END IF;
      IF NOT EXISTS (
        SELECT 1
        FROM pg_proc AS p
        JOIN pg_namespace AS n ON n.oid = p.pronamespace
        WHERE p.oid = v_proc
          AND n.nspname = 'admin'
          AND (
            (p.pronargs = 1 AND r.value_kind = 'json' AND p.proargtypes[0] = 'pg_catalog.jsonb'::regtype::oid)
            OR
            (p.pronargs = 2 AND p.proargtypes[0] = 'pg_catalog.jsonb'::regtype::oid AND p.proargtypes[1] = 'pg_catalog.text'::regtype::oid)
          )
      ) THEN
        RAISE EXCEPTION 'post-migration check failed: invalid validator signature % for key %', r.validator, r.config_key;
      END IF;
    END IF;
  END LOOP;

  FOR r IN
    SELECT rc.key, rc.value, rc.text_value
    FROM app_core.runtime_config AS rc
    JOIN admin.managed_config_keys AS m ON m.config_key = rc.key
    WHERE m.retired_at IS NULL AND m.managed_via = 'operations_config'
    ORDER BY rc.key
  LOOP
    v_old_ok := (v_rc_snap ->> r.key)::boolean;
    BEGIN
      PERFORM admin.validate_managed_config_value(r.key, r.value, r.text_value);
      v_new_ok := true;
      v_err := NULL;
    EXCEPTION WHEN OTHERS THEN
      v_new_ok := false;
      v_err := SQLERRM;
    END;
    IF v_new_ok IS DISTINCT FROM v_old_ok THEN
      RAISE EXCEPTION 'post-migration runtime_config parity mismatch on key % (before=%, after=%, err=%)',
        r.key, v_old_ok, v_new_ok, COALESCE(v_err, 'none');
    END IF;
  END LOOP;

  FOR r IN
    SELECT d.id, d.config_key, d.value, d.text_value
    FROM admin.config_drafts AS d
    JOIN admin.managed_config_keys AS m ON m.config_key = d.config_key
    WHERE d.status = 'draft' AND m.retired_at IS NULL AND m.managed_via = 'operations_config'
    ORDER BY d.config_key, d.id
  LOOP
    v_old_ok := (v_draft_snap ->> (r.id::text))::boolean;
    BEGIN
      PERFORM admin.validate_managed_config_value(r.config_key, r.value, r.text_value);
      v_new_ok := true;
      v_err := NULL;
    EXCEPTION WHEN OTHERS THEN
      v_new_ok := false;
      v_err := SQLERRM;
    END;
    IF v_new_ok IS DISTINCT FROM v_old_ok THEN
      RAISE EXCEPTION 'post-migration config_drafts parity mismatch on draft % key % (before=%, after=%, err=%)',
        r.id, r.config_key, v_old_ok, v_new_ok, COALESCE(v_err, 'none');
    END IF;
  END LOOP;
END
$verify$;

COMMIT;
