-- Production baseline fixture (2026-12-11 read-only schema & function definitions, zero business/user rows)
-- For scripts/test-managed-config-key-validators-migration.sh on disposable local PG17.

CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(pg_catalog.current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

CREATE SCHEMA app_core;
CREATE SCHEMA admin;

CREATE TABLE app_core.runtime_config (
  key text PRIMARY KEY,
  value jsonb,
  description text,
  version integer DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  text_value text
);

CREATE TABLE admin.environment_config (
  id smallint PRIMARY KEY DEFAULT 1,
  environment text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE admin.admin_users (
  user_id uuid PRIMARY KEY,
  email text NOT NULL,
  role text NOT NULL,
  can_access_test boolean NOT NULL DEFAULT true,
  can_access_prod boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  display_name text
);

CREATE TABLE admin.managed_config_keys (
  config_key text NOT NULL,
  managed_via text NOT NULL DEFAULT 'operations_config'::text,
  retired_at timestamptz,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT managed_config_keys_pkey PRIMARY KEY (config_key),
  CONSTRAINT managed_config_keys_key_format CHECK (config_key ~ '^[a-z][a-z0-9_]*$'::text),
  CONSTRAINT managed_config_keys_managed_via_check CHECK (managed_via = ANY (ARRAY['operations_config'::text, 'text_postprocess'::text]))
);
ALTER TABLE admin.managed_config_keys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE admin.managed_config_keys FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE admin.config_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment text NOT NULL,
  config_key text NOT NULL REFERENCES admin.managed_config_keys(config_key),
  value jsonb,
  text_value text,
  description text,
  base_version integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'draft'::text,
  created_by uuid NOT NULL,
  updated_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  published_at timestamptz,
  content_digest text
);

CREATE TABLE admin.config_releases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  environment text NOT NULL,
  config_key text NOT NULL REFERENCES admin.managed_config_keys(config_key),
  runtime_version integer NOT NULL,
  value jsonb,
  text_value text,
  description text,
  source_draft_id uuid,
  rollback_of_release_id uuid,
  released_by uuid NOT NULL,
  released_at timestamptz NOT NULL DEFAULT now(),
  released_by_name text
);

CREATE TABLE admin.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid,
  actor_email text NOT NULL,
  environment text NOT NULL,
  action text NOT NULL,
  schema_name text NOT NULL,
  table_name text NOT NULL,
  record_id text NOT NULL,
  before_value jsonb,
  after_value jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  actor_name text,
  request_id uuid,
  request_digest text
);

INSERT INTO admin.managed_config_keys (config_key, managed_via, retired_at) VALUES
  ('android_client_update_config', 'operations_config', NULL),
  ('bio_link_config', 'operations_config', NULL),
  ('chat_recovery_config', 'operations_config', NULL),
  ('choice_rules', 'operations_config', NULL),
  ('creator_assistant_prompt', 'operations_config', NULL),
  ('creator_character_review_prompt', 'operations_config', NULL),
  ('drive_mode_options', 'operations_config', NULL),
  ('feature_free_trial_limits', 'operations_config', NULL),
  ('free_zone_config', 'operations_config', NULL),
  ('growth_experiments', 'operations_config', NULL),
  ('image_default_art_style', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('image_description_failed_hint', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('image_description_system_prompt', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('image_failed_unknown_hint', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('image_generation_credits', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('image_generation_enabled', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('image_generation_failed_hint', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('image_height', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('image_max_output_bytes', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('image_max_prompt_chars', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('image_plaza_enabled', 'operations_config', NULL),
  ('image_plaza_model_catalog', 'operations_config', NULL),
  ('image_plaza_share_tip', 'operations_config', NULL),
  ('image_plaza_tags', 'operations_config', NULL),
  ('image_plaza_tags_feature_enabled', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('image_plaza_video_model_catalog', 'operations_config', NULL),
  ('image_price_label', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('image_prompt_over_limit_hint', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('image_prompt_policy', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('image_text_model_config', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('image_width', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('llm_model_catalog', 'operations_config', NULL),
  ('llm_pricing_config', 'operations_config', NULL),
  ('llm_provider_routing_config', 'operations_config', NULL),
  ('llm_relay_provider_config', 'operations_config', NULL),
  ('lobby_pinned_characters', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('lobby_ranking_params', 'operations_config', NULL),
  ('media_feature_free_trial_limit', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('memory_bar_prompt', 'operations_config', NULL),
  ('memory_rules', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('miniapp_character_free_chat_quota_limit', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('miniapp_checkin_new_user_credits', 'operations_config', NULL),
  ('miniapp_checkin_veteran_credits', 'operations_config', NULL),
  ('miniapp_daily_checkin_bonus_credits', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('miniapp_free_quota_exhausted_dialog_config', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('miniapp_invite_center_config', 'operations_config', NULL),
  ('miniapp_invite_entry_enabled', 'operations_config', NULL),
  ('miniapp_invite_reward_rules', 'operations_config', NULL),
  ('miniapp_new_user_signup_bonus_credits', 'operations_config', NULL),
  ('miniapp_payment_plans', 'operations_config', NULL),
  ('miniapp_payment_prompt_dialog_config', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('miniapp_recharge_page_config', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('miniapp_text_postprocess_config', 'text_postprocess', NULL),
  ('narrative_person_config', 'operations_config', NULL),
  ('novel_feed_config', 'operations_config', NULL),
  ('novel_paywall_config', 'operations_config', NULL),
  ('pref_word_count_tiers', 'operations_config', NULL),
  ('reply_style_options', 'operations_config', NULL),
  ('status_memory_model_config', 'operations_config', NULL),
  ('status_rules', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('story_memory_config', 'operations_config', NULL),
  ('story_memory_prompt', 'operations_config', NULL),
  ('system_fallback_character_id', 'operations_config', '2026-11-17T00:00:00Z'::timestamptz),
  ('system_instructions', 'operations_config', NULL),
  ('vip_checkin_bonus_config', 'operations_config', NULL),
  ('vip_plans_config', 'operations_config', NULL),
  ('vip_purchase_enabled', 'operations_config', NULL),
  ('vip_reminders_enabled', 'operations_config', NULL),
  ('vip_text_discount_rate', 'operations_config', NULL);

CREATE OR REPLACE FUNCTION admin.current_environment()
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_environment TEXT;
BEGIN
  SELECT config.environment
  INTO v_environment
  FROM admin.environment_config AS config
  WHERE config.id = 1;

  IF NOT FOUND OR v_environment NOT IN ('test', 'production') THEN
    RAISE EXCEPTION 'admin environment is not configured'
      USING
        ERRCODE = '55000',
        HINT = 'Bootstrap admin.environment_config as service_role or postgres.';
  END IF;

  RETURN v_environment;
END;
$function$;

REVOKE ALL ON FUNCTION admin.current_environment() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin.current_environment() TO service_role;

CREATE OR REPLACE FUNCTION admin.text_postprocess_writer_ok()
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  RETURN pg_catalog.current_setting('admin.text_postprocess_writer_guard', true) = 'on';
END;
$function$;

REVOKE ALL ON FUNCTION admin.text_postprocess_writer_ok() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin.text_postprocess_writer_ok() TO anon;
GRANT EXECUTE ON FUNCTION admin.text_postprocess_writer_ok() TO authenticated;
GRANT EXECUTE ON FUNCTION admin.text_postprocess_writer_ok() TO service_role;

CREATE OR REPLACE FUNCTION admin.guard_text_postprocess_audit_request()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_request uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    v_request := OLD.request_id;
  ELSIF TG_OP = 'UPDATE' THEN
    v_request := COALESCE(NEW.request_id, OLD.request_id);
  ELSE
    v_request := NEW.request_id;
  END IF;

  IF v_request IS NULL THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NEW;
  END IF;

  IF NOT admin.text_postprocess_writer_ok() THEN
    RAISE EXCEPTION 'forbidden: text-postprocess request audit requires the dedicated RPC'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION admin.guard_text_postprocess_audit_request() FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.guard_text_postprocess_config_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_new_key text;
  v_old_key text;
  v_touched boolean := false;
BEGIN
  IF TG_TABLE_NAME = 'runtime_config' THEN
    IF TG_OP <> 'INSERT' THEN
      v_old_key := OLD.key;
    END IF;

    IF TG_OP <> 'DELETE' THEN
      v_new_key := NEW.key;
    END IF;
  ELSE
    IF TG_OP <> 'INSERT' THEN
      v_old_key := OLD.config_key;
    END IF;

    IF TG_OP <> 'DELETE' THEN
      v_new_key := NEW.config_key;
    END IF;
  END IF;

  -- IS NOT DISTINCT FROM 始终返回 true/false，避免
  -- 普通 INSERT 因 false OR NULL 得到 NULL 而误入保护分支。
  v_touched :=
    v_new_key IS NOT DISTINCT FROM 'miniapp_text_postprocess_config'
    OR v_old_key IS NOT DISTINCT FROM 'miniapp_text_postprocess_config';

  IF NOT v_touched THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;

    RETURN NEW;
  END IF;

  IF NOT admin.text_postprocess_writer_ok() THEN
    RAISE EXCEPTION
      'forbidden: miniapp_text_postprocess_config requires the dedicated text-postprocess RPC'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION admin.guard_text_postprocess_config_write() FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.snapshot_operator_name()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_name TEXT;
BEGIN
  IF TG_TABLE_NAME = 'audit_logs' THEN
    SELECT au.display_name
    INTO v_name
    FROM admin.admin_users AS au
    WHERE au.user_id = NEW.actor_user_id;

    IF COALESCE(char_length(trim(v_name)), 0) = 0 THEN
      RAISE EXCEPTION 'operator name is required; sign in again'
        USING ERRCODE = '42501';
    END IF;

    NEW.actor_name := v_name;
  ELSIF TG_TABLE_NAME = 'config_releases' THEN
    SELECT au.display_name
    INTO v_name
    FROM admin.admin_users AS au
    WHERE au.user_id = NEW.released_by;

    IF COALESCE(char_length(trim(v_name)), 0) = 0 THEN
      RAISE EXCEPTION 'operator name is required; sign in again'
        USING ERRCODE = '42501';
    END IF;

    NEW.released_by_name := v_name;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION admin.snapshot_operator_name() FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.reject_generic_text_postprocess_write(p_config_key text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_config_key = 'miniapp_text_postprocess_config' THEN
    RAISE EXCEPTION 'forbidden: miniapp_text_postprocess_config requires the dedicated text-postprocess RPC'
      USING ERRCODE = '42501';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION admin.reject_generic_text_postprocess_write(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.is_managed_config_key(p_config_key text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
    SELECT CASE WHEN p_config_key IS NULL THEN NULL ELSE EXISTS (
      SELECT 1 FROM admin.managed_config_keys m
      WHERE m.config_key = p_config_key AND m.managed_via = 'operations_config' AND m.retired_at IS NULL
    ) END
  $function$;

REVOKE ALL ON FUNCTION admin.is_managed_config_key(text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.assert_vip_json_int(p_value jsonb, p_min integer, p_max integer, p_label text)
 RETURNS integer
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_text TEXT;
  v_int INTEGER;
BEGIN
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION '% must be a JSON number', p_label USING ERRCODE = '22023';
  END IF;
  v_text := p_value #>> '{}';
  IF v_text !~ '^-?[0-9]+$' OR char_length(v_text) > 10 THEN
    RAISE EXCEPTION '% must be an integer', p_label USING ERRCODE = '22023';
  END IF;
  v_int := v_text::integer;
  IF v_int < p_min OR v_int > p_max THEN
    RAISE EXCEPTION '% must be between % and %', p_label, p_min, p_max USING ERRCODE = '22023';
  END IF;
  RETURN v_int;
END;
$function$;

REVOKE ALL ON FUNCTION admin.assert_vip_json_int(jsonb,integer,integer,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.assert_vip_json_text(p_value jsonb, p_min integer, p_max integer, p_allow_null boolean, p_label text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_text TEXT;
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) = 'null' THEN
    IF p_allow_null THEN
      RETURN NULL;
    END IF;
    RAISE EXCEPTION '% is required', p_label USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION '% must be a string', p_label USING ERRCODE = '22023';
  END IF;
  v_text := btrim(p_value #>> '{}');
  IF char_length(v_text) < p_min OR char_length(v_text) > p_max THEN
    RAISE EXCEPTION '% length is out of range', p_label USING ERRCODE = '22023';
  END IF;
  RETURN v_text;
END;
$function$;

REVOKE ALL ON FUNCTION admin.assert_vip_json_text(jsonb,integer,integer,boolean,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_provider_slug_list(p_list jsonb, p_field text)
 RETURNS text[]
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_item JSONB;
  v_slug TEXT;
  v_slugs TEXT[] := ARRAY[]::TEXT[];
BEGIN
  IF p_list IS NULL OR jsonb_typeof(p_list) = 'null' THEN
    RETURN v_slugs;
  END IF;
  IF jsonb_typeof(p_list) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'llm_provider_routing_config: % must be an array', p_field
      USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_list) > 20 THEN
    RAISE EXCEPTION 'llm_provider_routing_config: % must not exceed 20 entries', p_field
      USING ERRCODE = '22023';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_list)
  LOOP
    IF jsonb_typeof(v_item) IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'llm_provider_routing_config: % must contain only strings', p_field
        USING ERRCODE = '22023';
    END IF;
    v_slug := trim(v_item #>> '{}');
    IF v_slug = ''
       OR char_length(v_slug) > 64
       OR v_slug !~ '^[a-zA-Z0-9]([a-zA-Z0-9._/-]*[a-zA-Z0-9])?$' THEN
      RAISE EXCEPTION 'llm_provider_routing_config: % contains an invalid provider slug: %', p_field, v_slug
        USING ERRCODE = '22023';
    END IF;
    IF lower(v_slug) = ANY (v_slugs) THEN
      RAISE EXCEPTION 'llm_provider_routing_config: % must not repeat provider %', p_field, v_slug
        USING ERRCODE = '22023';
    END IF;
    v_slugs := array_append(v_slugs, lower(v_slug));
  END LOOP;
  RETURN v_slugs;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_provider_slug_list(jsonb,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_vip_plan_terms(p_plan jsonb, p_id text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_keys TEXT[];
BEGIN
  IF jsonb_typeof(p_plan) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'vip plan % must be an object', p_id USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(array_agg(key ORDER BY key), ARRAY[]::TEXT[])
    INTO v_keys
  FROM jsonb_object_keys(p_plan) AS key;
  IF v_keys IS DISTINCT FROM ARRAY['badge_text','bonus_credits','description','duration_days','price_cents','title']
     AND v_keys IS DISTINCT FROM ARRAY['badge_text','bonus_credits','bonus_main_credits','description','duration_days','price_cents','title'] THEN
    RAISE EXCEPTION 'vip plan % has unexpected fields', p_id USING ERRCODE = '22023';
  END IF;
  PERFORM admin.assert_vip_json_int(p_plan->'price_cents', 1, 1000000, p_id || '.price_cents');
  PERFORM admin.assert_vip_json_int(p_plan->'duration_days', 1, 3660, p_id || '.duration_days');
  PERFORM admin.assert_vip_json_int(p_plan->'bonus_credits', 0, 1000000, p_id || '.bonus_credits');
  PERFORM admin.assert_vip_json_int(COALESCE(p_plan->'bonus_main_credits','0'::jsonb), 0, 1000000, p_id || '.bonus_main_credits');
  PERFORM admin.assert_vip_json_text(p_plan->'title', 1, 40, false, p_id || '.title');
  PERFORM admin.assert_vip_json_text(p_plan->'description', 0, 200, true, p_id || '.description');
  PERFORM admin.assert_vip_json_text(p_plan->'badge_text', 1, 40, true, p_id || '.badge_text');
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_vip_plan_terms(jsonb,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_model_catalog_first_token(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_deadline numeric := 10000; v_fallback_wait numeric := 2000; v_tier jsonb; v_model jsonb; v_wait numeric;
BEGIN
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN RETURN; END IF;
  IF p_value ? 'first_token_deadline_ms' THEN
    IF jsonb_typeof(p_value->'first_token_deadline_ms') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'first_token_deadline_ms must be an integer' USING ERRCODE='22023';
    END IF;
    v_deadline := (p_value->>'first_token_deadline_ms')::numeric;
  END IF;
  IF v_deadline <= 0 OR v_deadline > 110000 OR v_deadline <> trunc(v_deadline) THEN
    RAISE EXCEPTION 'invalid global first-token deadline' USING ERRCODE='22023';
  END IF;
  IF p_value ? 'fallback_timeout_ms' THEN
    IF jsonb_typeof(p_value->'fallback_timeout_ms') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'fallback_timeout_ms must be an integer' USING ERRCODE='22023';
    END IF;
    v_fallback_wait := (p_value->>'fallback_timeout_ms')::numeric;
  END IF;
  IF v_fallback_wait <= 0 OR v_fallback_wait <> trunc(v_fallback_wait) OR v_fallback_wait >= v_deadline THEN
    RAISE EXCEPTION 'fallback wait must be positive and below total deadline' USING ERRCODE='22023';
  END IF;
  IF p_value ? 'first_token_timeout_rate_target' THEN
    IF jsonb_typeof(p_value->'first_token_timeout_rate_target') IS DISTINCT FROM 'number'
       OR (p_value->>'first_token_timeout_rate_target')::numeric NOT BETWEEN 0 AND 1 THEN
      RAISE EXCEPTION 'timeout rate target must be a ratio in [0,1]' USING ERRCODE='22023';
    END IF;
  END IF;
  IF p_value ? 'fallback_model_id' THEN
    IF jsonb_typeof(p_value->'fallback_model_id') IS DISTINCT FROM 'string'
       OR length(p_value->>'fallback_model_id') > 200
       OR (p_value->>'fallback_model_id') !~ '^[a-zA-Z0-9][a-zA-Z0-9._-]*/[a-zA-Z0-9][a-zA-Z0-9._:/-]*$' THEN
      RAISE EXCEPTION 'fallback_model_id must be an OpenRouter model ID' USING ERRCODE='22023';
    END IF;
  END IF;
  
  -- fallback-provider-pairs-v1: config writes only, no database queries.
  DECLARE
    routes jsonb := COALESCE(p_value->'fallback_provider_routes', '[]'::jsonb);
    route jsonb;
    providers jsonb;
    model_id text;
    selected_model text := COALESCE(p_value->>'fallback_model_id', 'deepseek/deepseek-v4.1-flash-1017');
    seen text[] := ARRAY[]::text[];
    matched boolean := false;
  BEGIN
    IF jsonb_typeof(routes) IS DISTINCT FROM 'array' OR jsonb_array_length(routes) > 100 THEN
      RAISE EXCEPTION 'fallback_provider_routes must be an array of at most 100 models' USING ERRCODE='22023';
    END IF;
    FOR route IN SELECT value FROM jsonb_array_elements(routes) LOOP
      model_id := route->>'model_id';
      providers := route->'preferred_providers';
      IF jsonb_typeof(route->'model_id') IS DISTINCT FROM 'string'
         OR length(model_id) > 200 OR model_id !~ '^[^[:space:]/]+/[^[:space:]/]+$'
         OR lower(model_id) = ANY(seen) THEN
        RAISE EXCEPTION 'fallback provider model IDs must be valid and unique' USING ERRCODE='22023';
      END IF;
      seen := array_append(seen, lower(model_id));
      IF jsonb_typeof(providers) IS DISTINCT FROM 'array' OR jsonb_array_length(providers) <> 2 THEN
        RAISE EXCEPTION 'fallback requires exactly two preferred providers' USING ERRCODE='22023';
      END IF;
      IF jsonb_typeof(providers->0) IS DISTINCT FROM 'string'
         OR jsonb_typeof(providers->1) IS DISTINCT FROM 'string'
         OR length(providers->>0) NOT BETWEEN 1 AND 64 OR length(providers->>1) NOT BETWEEN 1 AND 64
         OR (providers->>0) !~* '^[a-z0-9]([a-z0-9._/-]*[a-z0-9])?$'
         OR (providers->>1) !~* '^[a-z0-9]([a-z0-9._/-]*[a-z0-9])?$'
         OR lower(providers->>0) = lower(providers->>1) THEN
        RAISE EXCEPTION 'fallback requires two distinct valid provider slugs' USING ERRCODE='22023';
      END IF;
      matched := matched OR lower(model_id) = lower(selected_model);
    END LOOP;
    IF NOT matched AND selected_model <> 'deepseek/deepseek-v4.1-flash-1017' THEN
      RAISE EXCEPTION 'configure two preferred providers for the selected fallback model' USING ERRCODE='22023';
    END IF;
  END;
  IF jsonb_typeof(p_value->'tiers') IS DISTINCT FROM 'array' THEN RETURN; END IF;
  FOR v_tier IN SELECT value FROM jsonb_array_elements(p_value->'tiers') LOOP
    IF jsonb_typeof(v_tier->'models') IS DISTINCT FROM 'array' THEN CONTINUE; END IF;
    FOR v_model IN SELECT value FROM jsonb_array_elements(v_tier->'models') LOOP
      v_wait := 4000;
      IF v_model ? 'first_token_timeout_ms' THEN
        IF jsonb_typeof(v_model->'first_token_timeout_ms') IS DISTINCT FROM 'number' THEN
          RAISE EXCEPTION 'first_token_timeout_ms must be an integer' USING ERRCODE='22023';
        END IF;
        v_wait := (v_model->>'first_token_timeout_ms')::numeric;
      END IF;
      IF v_wait <= 0 OR v_wait <> trunc(v_wait) OR v_wait >= v_deadline THEN
        RAISE EXCEPTION 'model first-token wait must be positive and below the global deadline' USING ERRCODE='22023';
      END IF;
    END LOOP;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_model_catalog_first_token(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin.validate_model_catalog_first_token(jsonb) TO service_role;

CREATE OR REPLACE FUNCTION admin.validate_model_catalog_core(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  PERFORM admin.validate_model_catalog_first_token(p_value);
  IF p_value IS NULL
     OR jsonb_typeof(p_value) IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_value -> 'tiers') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_value -> 'tiers') = 0
     OR jsonb_typeof(p_value -> 'default_model_id') IS DISTINCT FROM 'string'
     OR COALESCE(char_length(trim(p_value ->> 'default_model_id')), 0) = 0 THEN
    RAISE EXCEPTION 'llm_model_catalog must include nonempty tiers and default_model_id'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_value -> 'tiers') AS tier
    WHERE jsonb_typeof(tier) IS DISTINCT FROM 'object'
      OR COALESCE(tier ->> 'tier', '') NOT IN ('light', 'standard', 'premium')
      OR COALESCE(char_length(trim(tier ->> 'label')), 0) = 0
      OR COALESCE(char_length(trim(tier ->> 'color')), 0) = 0
      OR jsonb_typeof(tier -> 'sort_order') IS DISTINCT FROM 'number'
      OR jsonb_typeof(tier -> 'models') IS DISTINCT FROM 'array'
  ) THEN
    RAISE EXCEPTION 'llm_model_catalog contains an invalid tier' USING ERRCODE = '22023';
  END IF;

  IF (SELECT count(*) <> count(DISTINCT tier ->> 'tier')
      FROM jsonb_array_elements(p_value -> 'tiers') AS tier) THEN
    RAISE EXCEPTION 'llm_model_catalog tier keys must be unique' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_value -> 'tiers') AS tier
    CROSS JOIN LATERAL jsonb_array_elements(tier -> 'models') AS model
    WHERE jsonb_typeof(model) IS DISTINCT FROM 'object'
      OR COALESCE(char_length(trim(model ->> 'id')), 0) = 0
      OR COALESCE(model ->> 'provider', '') NOT IN ('openrouter', 'venice', 'surplus', 'packy', 'onexmodel', 'apipaths')
      OR COALESCE(char_length(trim(model ->> 'provider_model_id')), 0) = 0
      OR COALESCE(char_length(trim(model ->> 'openrouter_model_id')), 0) = 0
      OR COALESCE(char_length(trim(model ->> 'display_name')), 0) = 0
      OR COALESCE(char_length(trim(model ->> 'tagline')), 0) = 0
      OR jsonb_typeof(model -> 'enabled') IS DISTINCT FROM 'boolean'
      OR jsonb_typeof(model -> 'sort_order') IS DISTINCT FROM 'number'
  ) THEN
    RAISE EXCEPTION 'llm_model_catalog contains an invalid model' USING ERRCODE = '22023';
  END IF;

  IF (SELECT count(*) <> count(DISTINCT model ->> 'id')
      FROM jsonb_array_elements(p_value -> 'tiers') AS tier
      CROSS JOIN LATERAL jsonb_array_elements(tier -> 'models') AS model) THEN
    RAISE EXCEPTION 'llm_model_catalog model ids must be unique' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_value -> 'tiers') AS tier
    CROSS JOIN LATERAL jsonb_array_elements(tier -> 'models') AS model
    WHERE model ->> 'id' = p_value ->> 'default_model_id'
      AND model -> 'enabled' = 'true'::JSONB
  ) THEN
    RAISE EXCEPTION 'llm_model_catalog default_model_id must identify an enabled model'
      USING ERRCODE = '22023';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_model_catalog_core(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_model_catalog_prd(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  PERFORM admin.validate_model_catalog_first_token(p_value);
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_value -> 'tiers') AS tier
    WHERE trim(tier ->> 'label') = ''
      OR char_length(trim(tier ->> 'label')) > 20
      OR COALESCE(tier ->> 'color', '') !~ '^#[0-9A-Fa-f]{6}$'
      OR COALESCE(char_length(trim(tier ->> 'cost_hint')), 0) NOT BETWEEN 1 AND 50
      OR jsonb_array_length(tier -> 'models') = 0
      OR (tier ->> 'sort_order')::NUMERIC < 0
      OR (tier ->> 'sort_order')::NUMERIC <> trunc((tier ->> 'sort_order')::NUMERIC)
  ) THEN
    RAISE EXCEPTION 'llm_model_catalog contains invalid PRD tier fields' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_value -> 'tiers') AS tier
    CROSS JOIN LATERAL jsonb_array_elements(tier -> 'models') AS model
    WHERE COALESCE(model ->> 'id', '') !~ '^[a-z0-9]([a-z0-9._-]*[a-z0-9])?$'
      OR char_length(model ->> 'id') > 64
      OR COALESCE(model ->> 'provider_model_id', '') !~ '^[^[:space:]]+$'
      OR char_length(model ->> 'provider_model_id') > 200
      OR model ->> 'openrouter_model_id' <> model ->> 'provider_model_id'
      OR COALESCE(char_length(trim(model ->> 'display_name')), 0) NOT BETWEEN 1 AND 40
      OR COALESCE(char_length(trim(model ->> 'tagline')), 0) NOT BETWEEN 1 AND 40
      OR (model ? 'is_free' AND jsonb_typeof(model -> 'is_free') IS DISTINCT FROM 'boolean')
      OR model ? 'markup'
      OR model ? 'deduct_markup'
      OR (model ->> 'sort_order')::NUMERIC < 0
      OR (model ->> 'sort_order')::NUMERIC <> trunc((model ->> 'sort_order')::NUMERIC)
  ) THEN
    RAISE EXCEPTION 'llm_model_catalog contains invalid PRD model fields' USING ERRCODE = '22023';
  END IF;

  IF (SELECT count(*) <> count(DISTINCT concat(model ->> 'provider', E'\x1f', model ->> 'provider_model_id'))
      FROM jsonb_array_elements(p_value -> 'tiers') AS tier
      CROSS JOIN LATERAL jsonb_array_elements(tier -> 'models') AS model) THEN
    RAISE EXCEPTION 'llm_model_catalog provider mappings must be unique' USING ERRCODE = '22023';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_model_catalog_prd(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_payment_plan_ids(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF (
    SELECT count(*) <> count(DISTINCT plan ->> 'id')
    FROM jsonb_array_elements(p_value) AS plan
  ) THEN
    RAISE EXCEPTION 'miniapp_payment_plans plan ids must be unique'
      USING ERRCODE = '22023';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_payment_plan_ids(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_payment_plan_list(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_value IS NULL
     OR jsonb_typeof(p_value) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_value) = 0 THEN
    RAISE EXCEPTION 'miniapp_payment_plans must be a nonempty JSON array'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_value) AS plan
    WHERE jsonb_typeof(plan) IS DISTINCT FROM 'object'
      OR COALESCE(char_length(trim(plan ->> 'id')), 0) = 0
      OR jsonb_typeof(plan -> 'price_cents') IS DISTINCT FROM 'number'
      OR jsonb_typeof(plan -> 'credits_amount') IS DISTINCT FROM 'number'
      OR jsonb_typeof(plan -> 'bonus_credits') IS DISTINCT FROM 'number'
      OR CASE
           WHEN jsonb_typeof(plan -> 'price_cents') = 'number'
           THEN (plan ->> 'price_cents')::NUMERIC < 0
           ELSE true
         END
      OR CASE
           WHEN jsonb_typeof(plan -> 'credits_amount') = 'number'
           THEN (plan ->> 'credits_amount')::NUMERIC < 0
           ELSE true
         END
      OR CASE
           WHEN jsonb_typeof(plan -> 'bonus_credits') = 'number'
           THEN (plan ->> 'bonus_credits')::NUMERIC < 0
           ELSE true
         END
      OR COALESCE(plan ->> 'variant', '') NOT IN (
        'entry', 'standard', 'recommended', 'premium'
      )
  ) THEN
    RAISE EXCEPTION 'miniapp_payment_plans contains an invalid plan'
      USING ERRCODE = '22023';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_payment_plan_list(jsonb) FROM PUBLIC;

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

REVOKE ALL ON FUNCTION admin.validate_payment_plans_config(jsonb,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_android_client_update_config(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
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


CREATE OR REPLACE FUNCTION admin.validate_bio_link_config(p_value jsonb, p_text_value text)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
-- 只保证落库形状；字段细则以 shared BioLinkConfigSchema 为准。cap_days 可选（缺省后端按 3 天处理）。
DECLARE
  v_platform text;
  v_url jsonb;
BEGIN
  IF p_text_value IS NOT NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
     OR (p_value - 'enabled' - 'daily_credits' - 'cap_days' - 'monthly_credits' - 'intro_text' - 'prompt' - 'tutorial') <> '{}'::jsonb
     OR jsonb_typeof(p_value -> 'enabled') IS DISTINCT FROM 'boolean'
     OR COALESCE(p_value ->> 'daily_credits', '') !~ '^[1-9][0-9]{0,2}$|^1000$'
     OR jsonb_typeof(p_value -> 'daily_credits') IS DISTINCT FROM 'number'
     OR (
       p_value ? 'cap_days' AND (
         jsonb_typeof(p_value -> 'cap_days') IS DISTINCT FROM 'number'
         OR COALESCE(p_value ->> 'cap_days', '') !~ '^([1-9]|[12][0-9]|30)$'
       )
     )
     OR COALESCE(p_value ->> 'monthly_credits', '') !~ '^[1-9][0-9]{0,4}$|^100000$'
     OR jsonb_typeof(p_value -> 'monthly_credits') IS DISTINCT FROM 'number'
     OR jsonb_typeof(p_value -> 'intro_text') IS DISTINCT FROM 'string'
     OR char_length(btrim(p_value ->> 'intro_text')) NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'bio_link_config requires enabled, daily_credits 1-1000, optional cap_days 1-30, monthly_credits, intro_text 1-60 chars, prompt, tutorial'
      USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_value -> 'prompt') IS DISTINCT FROM 'object'
     OR ((p_value -> 'prompt') - 'enabled' - 'min_account_age_days' - 'max_shows' - 'min_interval_hours') <> '{}'::jsonb
     OR jsonb_typeof(p_value #> '{prompt,enabled}') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_value #> '{prompt,min_account_age_days}') IS DISTINCT FROM 'number'
     OR (p_value #>> '{prompt,min_account_age_days}') !~ '^([0-9]|[1-9][0-9]|[12][0-9][0-9]|3[0-5][0-9]|36[0-5])$'
     OR jsonb_typeof(p_value #> '{prompt,max_shows}') IS DISTINCT FROM 'number'
     OR (p_value #>> '{prompt,max_shows}') !~ '^([1-9]|10)$'
     OR jsonb_typeof(p_value #> '{prompt,min_interval_hours}') IS DISTINCT FROM 'number'
     OR (p_value #>> '{prompt,min_interval_hours}') !~ '^[1-9][0-9]{0,2}$'
     OR (p_value #>> '{prompt,min_interval_hours}')::integer > 720 THEN
    RAISE EXCEPTION 'bio_link_config.prompt requires enabled, min_account_age_days 0-365, max_shows 1-10, min_interval_hours 1-720'
      USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_value -> 'tutorial') IS DISTINCT FROM 'object'
     OR ((p_value -> 'tutorial') - 'ios' - 'android') <> '{}'::jsonb THEN
    RAISE EXCEPTION 'bio_link_config.tutorial requires ios and android image lists' USING ERRCODE = '22023';
  END IF;
  FOREACH v_platform IN ARRAY ARRAY['ios', 'android'] LOOP
    IF jsonb_typeof(p_value -> 'tutorial' -> v_platform) IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_value -> 'tutorial' -> v_platform) > 6 THEN
      RAISE EXCEPTION 'bio_link_config.tutorial.% must be an array of at most 6 image URLs', v_platform
        USING ERRCODE = '22023';
    END IF;
    FOR v_url IN SELECT jsonb_array_elements(p_value -> 'tutorial' -> v_platform) LOOP
      IF jsonb_typeof(v_url) IS DISTINCT FROM 'string' OR (v_url #>> '{}') !~ '^https://\S+$'
         OR char_length(v_url #>> '{}') > 500 THEN
        RAISE EXCEPTION 'bio_link_config.tutorial.% items must be https URLs', v_platform USING ERRCODE = '22023';
      END IF;
    END LOOP;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_bio_link_config(jsonb,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_feature_free_trial_limits(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_keys TEXT[];
BEGIN
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'feature_free_trial_limits must be an object' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(array_agg(key ORDER BY key), ARRAY[]::TEXT[])
    INTO v_keys
  FROM jsonb_object_keys(p_value) AS key;
  IF v_keys IS DISTINCT FROM ARRAY['basic_image','voice'] THEN
    RAISE EXCEPTION 'feature_free_trial_limits must contain voice and basic_image' USING ERRCODE = '22023';
  END IF;
  PERFORM admin.assert_vip_json_int(p_value->'voice', 0, 20, 'voice');
  PERFORM admin.assert_vip_json_int(p_value->'basic_image', 0, 20, 'basic_image');
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_feature_free_trial_limits(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_fixed_llm_deduction_config(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_value IS NULL
     OR jsonb_typeof(p_value) IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_value -> 'fixedDeduction') IS DISTINCT FROM 'object'
     OR (p_value -> 'fixedDeduction' ? 'freeQuotaExhausted'
         AND jsonb_typeof(p_value -> 'fixedDeduction' -> 'freeQuotaExhausted') IS DISTINCT FROM 'number')
     OR jsonb_typeof(p_value -> 'fixedDeduction' -> 'light') IS DISTINCT FROM 'number'
     OR jsonb_typeof(p_value -> 'fixedDeduction' -> 'standard') IS DISTINCT FROM 'number'
     OR jsonb_typeof(p_value -> 'fixedDeduction' -> 'premium') IS DISTINCT FROM 'number'
     OR COALESCE((p_value #>> '{fixedDeduction,freeQuotaExhausted}')::NUMERIC, 0) < 0
     OR (p_value #>> '{fixedDeduction,light}')::NUMERIC < 0
     OR (p_value #>> '{fixedDeduction,standard}')::NUMERIC < 0
     OR (p_value #>> '{fixedDeduction,premium}')::NUMERIC < 0 THEN
    RAISE EXCEPTION
      'llm_pricing_config.fixedDeduction must include nonnegative light, standard and premium amounts'
      USING ERRCODE = '22023';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_fixed_llm_deduction_config(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_image_plaza_model_catalog(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_model JSONB;
  v_resolution JSONB;
  v_aspect JSONB;
  v_default TEXT;
  v_ids TEXT[] := ARRAY[]::TEXT[];
  v_aspects TEXT[];
BEGIN
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_value->'models') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_value->'models') NOT BETWEEN 1 AND 30 THEN
    RAISE EXCEPTION 'image_plaza_model_catalog has invalid shape' USING ERRCODE = '22023';
  END IF;
  v_default := btrim(COALESCE(p_value->>'default_model_id', ''));
  IF v_default = '' THEN
    RAISE EXCEPTION 'image plaza default model is required' USING ERRCODE = '22023';
  END IF;
  FOR v_model IN SELECT value FROM jsonb_array_elements(p_value->'models') LOOP
    IF char_length(btrim(COALESCE(v_model->>'id', ''))) NOT BETWEEN 1 AND 80
       OR char_length(btrim(COALESCE(v_model->>'provider_model_id', ''))) NOT BETWEEN 1 AND 160
       OR char_length(btrim(COALESCE(v_model->>'name', ''))) NOT BETWEEN 1 AND 80
       OR char_length(btrim(COALESCE(v_model->>'description', ''))) NOT BETWEEN 1 AND 240
       OR COALESCE(v_model->>'sizing_mode', '') NOT IN ('aspect_ratio', 'resolution', 'pixels')
       OR jsonb_typeof(v_model->'enabled') IS DISTINCT FROM 'boolean'
       OR jsonb_typeof(v_model->'supports_i2i') IS DISTINCT FROM 'boolean'
       OR jsonb_typeof(v_model->'supports_edit') IS DISTINCT FROM 'boolean'
       OR COALESCE(v_model->>'sort_order', '') !~ '^[0-9]+$'
       OR jsonb_typeof(v_model->'aspect_ratios') IS DISTINCT FROM 'array'
       OR jsonb_array_length(v_model->'aspect_ratios') NOT BETWEEN 1 AND 9
       OR jsonb_typeof(v_model->'resolutions') IS DISTINCT FROM 'array'
       OR jsonb_array_length(v_model->'resolutions') NOT BETWEEN 1 AND 12
       OR jsonb_typeof(v_model->'internal_tags') IS DISTINCT FROM 'array'
       OR jsonb_array_length(v_model->'internal_tags') > 12 THEN
      RAISE EXCEPTION 'image plaza model has invalid shape' USING ERRCODE = '22023';
    END IF;
    IF v_model->'supports_edit' = 'true'::JSONB
       AND v_model->'supports_i2i' IS DISTINCT FROM 'true'::JSONB THEN
      RAISE EXCEPTION 'image plaza edit model must support references' USING ERRCODE = '22023';
    END IF;
    IF v_model->'supports_edit' = 'true'::JSONB
       AND btrim(COALESCE(v_model->>'edit_provider_model_id', '')) = '' THEN
      RAISE EXCEPTION 'image plaza edit model id is required' USING ERRCODE = '22023';
    END IF;
    IF (v_model->>'id') = ANY(v_ids) THEN
      RAISE EXCEPTION 'image plaza model id is duplicated' USING ERRCODE = '22023';
    END IF;
    v_ids := array_append(v_ids, v_model->>'id');
    v_aspects := ARRAY[]::TEXT[];
    FOR v_aspect IN SELECT value FROM jsonb_array_elements(v_model->'aspect_ratios') LOOP
      IF jsonb_typeof(v_aspect) IS DISTINCT FROM 'string'
         OR trim(BOTH '"' FROM v_aspect::TEXT) NOT IN
           ('1:1','2:3','3:2','3:4','4:3','4:5','9:16','16:9','21:9')
         OR trim(BOTH '"' FROM v_aspect::TEXT) = ANY(v_aspects) THEN
        RAISE EXCEPTION 'image plaza aspect ratio is invalid' USING ERRCODE = '22023';
      END IF;
      v_aspects := array_append(v_aspects, trim(BOTH '"' FROM v_aspect::TEXT));
    END LOOP;
    FOR v_resolution IN SELECT value FROM jsonb_array_elements(v_model->'resolutions') LOOP
      IF COALESCE(v_resolution->>'id', '') NOT IN ('1K', '2K', 'fixed')
         OR char_length(btrim(COALESCE(v_resolution->>'label', ''))) NOT BETWEEN 1 AND 20
         OR COALESCE(v_resolution->>'credits', '') !~ '^[1-9][0-9]*$' THEN
        RAISE EXCEPTION 'image plaza resolution price is invalid' USING ERRCODE = '22023';
      END IF;
    END LOOP;
  END LOOP;
  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_value->'models') AS model
    WHERE model->>'id' = v_default AND model->'enabled' = 'true'::JSONB
  ) THEN
    RAISE EXCEPTION 'image plaza default model must be enabled' USING ERRCODE = '22023';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_image_plaza_model_catalog(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_image_plaza_share_tip(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_text TEXT;
BEGIN
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_value->'enabled') IS DISTINCT FROM 'boolean'
     OR char_length(btrim(COALESCE(p_value->>'title', ''))) NOT BETWEEN 1 AND 80
     OR char_length(btrim(COALESCE(p_value->>'description', ''))) NOT BETWEEN 1 AND 300
     OR char_length(btrim(COALESCE(p_value->>'reference_note', ''))) > 160
     OR char_length(btrim(COALESCE(p_value->>'button_label', ''))) NOT BETWEEN 1 AND 40 THEN
    RAISE EXCEPTION 'image_plaza_share_tip has invalid shape' USING ERRCODE = '22023';
  END IF;
  FOREACH v_text IN ARRAY ARRAY[
    p_value->>'title', p_value->>'description', COALESCE(p_value->>'reference_note', ''),
    p_value->>'button_label'
  ] LOOP
    IF regexp_replace(v_text, '\{(rate|model)\}', '', 'g') ~ '\{[^}]+\}' THEN
      RAISE EXCEPTION 'image plaza share tip placeholder is invalid' USING ERRCODE = '22023';
    END IF;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_image_plaza_share_tip(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_image_plaza_tags(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_tag JSONB;
  v_media JSONB;
  v_ids TEXT[] := ARRAY[]::TEXT[];
  v_media_ids TEXT[];
  v_group_ids TEXT[] := ARRAY[]::TEXT[];
  v_group_labels TEXT[] := ARRAY[]::TEXT[];
  v_group_sort_orders INTEGER[] := ARRAY[]::INTEGER[];
  v_group_layouts TEXT[] := ARRAY[]::TEXT[];
  v_group_id TEXT;
  v_group_label TEXT;
  v_group_sort_order INTEGER;
  v_group_layout TEXT;
  v_group_index INTEGER;
BEGIN
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'array' OR jsonb_array_length(p_value) > 80 THEN
    RAISE EXCEPTION 'image_plaza_tags has invalid shape' USING ERRCODE = '22023';
  END IF;

  FOR v_tag IN SELECT value FROM jsonb_array_elements(p_value) LOOP
    IF jsonb_typeof(v_tag) IS DISTINCT FROM 'object'
       OR char_length(btrim(COALESCE(v_tag->>'id', ''))) NOT BETWEEN 1 AND 40
       OR v_tag->>'id' = 'all'
       OR char_length(btrim(COALESCE(v_tag->>'label', ''))) NOT BETWEEN 1 AND 40
       OR jsonb_typeof(v_tag->'enabled') IS DISTINCT FROM 'boolean'
       OR jsonb_typeof(v_tag->'sort_order') IS DISTINCT FROM 'number'
       OR COALESCE(v_tag->>'sort_order', '') !~ '^[0-9]+$' THEN
      RAISE EXCEPTION 'image plaza tag is invalid' USING ERRCODE = '22023';
    END IF;
    IF (v_tag->>'id') = ANY(v_ids) THEN
      RAISE EXCEPTION 'image plaza tag id is duplicated' USING ERRCODE = '22023';
    END IF;
    v_ids := array_append(v_ids, v_tag->>'id');

    IF (v_tag ? 'group_id' AND jsonb_typeof(v_tag->'group_id') IS DISTINCT FROM 'string')
       OR (v_tag ? 'group_label' AND jsonb_typeof(v_tag->'group_label') IS DISTINCT FROM 'string')
       OR (v_tag ? 'group_sort_order' AND jsonb_typeof(v_tag->'group_sort_order') IS DISTINCT FROM 'number')
       OR (v_tag ? 'group_layout' AND jsonb_typeof(v_tag->'group_layout') IS DISTINCT FROM 'string') THEN
      RAISE EXCEPTION 'image plaza tag group fields have invalid types' USING ERRCODE = '22023';
    END IF;

    v_group_id := btrim(COALESCE(v_tag->>'group_id', 'style'));
    v_group_label := btrim(COALESCE(v_tag->>'group_label', '风格'));
    v_group_layout := COALESCE(v_tag->>'group_layout', 'chips');
    IF COALESCE(v_tag->>'group_sort_order', '0') !~ '^[0-9]+$' THEN
      RAISE EXCEPTION 'image plaza tag group order is invalid' USING ERRCODE = '22023';
    END IF;
    v_group_sort_order := COALESCE((v_tag->>'group_sort_order')::INTEGER, 0);

    IF char_length(v_group_id) NOT BETWEEN 1 AND 40
       OR v_group_id = 'all'
       OR char_length(v_group_label) NOT BETWEEN 1 AND 40
       OR v_group_layout NOT IN ('chips', 'grid') THEN
      RAISE EXCEPTION 'image plaza tag group is invalid' USING ERRCODE = '22023';
    END IF;

    v_group_index := array_position(v_group_ids, v_group_id);
    IF v_group_index IS NULL THEN
      v_group_ids := array_append(v_group_ids, v_group_id);
      v_group_labels := array_append(v_group_labels, v_group_label);
      v_group_sort_orders := array_append(v_group_sort_orders, v_group_sort_order);
      v_group_layouts := array_append(v_group_layouts, v_group_layout);
    ELSIF v_group_labels[v_group_index] IS DISTINCT FROM v_group_label
       OR v_group_sort_orders[v_group_index] IS DISTINCT FROM v_group_sort_order
       OR v_group_layouts[v_group_index] IS DISTINCT FROM v_group_layout THEN
      RAISE EXCEPTION 'image plaza tag group metadata conflicts for %', v_group_id
        USING ERRCODE = '22023';
    END IF;

    -- Legacy-only compatibility. Current Admin no longer writes this field.
    v_media_ids := ARRAY[]::TEXT[];
    IF v_tag ? 'media_types' THEN
      IF jsonb_typeof(v_tag->'media_types') <> 'array'
         OR jsonb_array_length(v_tag->'media_types') NOT BETWEEN 1 AND 2 THEN
        RAISE EXCEPTION 'image plaza tag media_types is invalid' USING ERRCODE = '22023';
      END IF;
      FOR v_media IN SELECT value FROM jsonb_array_elements(v_tag->'media_types') LOOP
        IF jsonb_typeof(v_media) <> 'string' OR (v_media#>>'{}') NOT IN ('image', 'video')
           OR (v_media#>>'{}') = ANY(v_media_ids) THEN
          RAISE EXCEPTION 'image plaza tag media_types is invalid' USING ERRCODE = '22023';
        END IF;
        v_media_ids := array_append(v_media_ids, v_media#>>'{}');
      END LOOP;
    END IF;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_image_plaza_tags(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_image_plaza_video_model_catalog(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_model JSONB;
  v_other JSONB;
  v_duration JSONB;
  v_resolution JSONB;
  v_audio BOOLEAN;
  v_key TEXT;
  v_ids TEXT[] := ARRAY[]::TEXT[];
  v_expected_keys TEXT[];
  v_default TEXT;
BEGIN
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_value->'models') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_value->'models') NOT BETWEEN 1 AND 30
     OR char_length(btrim(COALESCE(p_value->>'default_model_id', ''))) NOT BETWEEN 1 AND 80 THEN
    RAISE EXCEPTION 'image_plaza_video_model_catalog has invalid shape' USING ERRCODE = '22023';
  END IF;
  v_default := p_value->>'default_model_id';

  FOR v_model IN SELECT value FROM jsonb_array_elements(p_value->'models') LOOP
    IF char_length(btrim(COALESCE(v_model->>'id', ''))) NOT BETWEEN 1 AND 80
       OR char_length(btrim(COALESCE(v_model->>'name', ''))) NOT BETWEEN 1 AND 80
       OR char_length(btrim(COALESCE(v_model->>'description', ''))) NOT BETWEEN 1 AND 240
       OR COALESCE(v_model->>'image_input', '') NOT IN (
         'none', 'optional_first_frame', 'optional_reference', 'required_reference'
       )
       OR jsonb_typeof(v_model->'provider_ids') IS DISTINCT FROM 'object'
       OR jsonb_typeof(v_model->'durations') IS DISTINCT FROM 'array'
       OR jsonb_array_length(v_model->'durations') < 1
       OR jsonb_typeof(v_model->'resolutions') IS DISTINCT FROM 'array'
       OR jsonb_array_length(v_model->'resolutions') < 1
       OR jsonb_typeof(v_model->'aspect_ratios') IS DISTINCT FROM 'array'
       OR jsonb_typeof(v_model->'audio_configurable') IS DISTINCT FROM 'boolean'
       OR jsonb_typeof(v_model->'default_audio') IS DISTINCT FROM 'boolean'
       OR jsonb_typeof(v_model->'enabled') IS DISTINCT FROM 'boolean'
       OR COALESCE(v_model->>'sort_order', '') !~ '^[0-9]+$'
       OR COALESCE(v_model->>'default_duration', '') !~ '^[1-9][0-9]*$'
       OR char_length(btrim(COALESCE(v_model->>'default_resolution', ''))) NOT BETWEEN 1 AND 24
       OR jsonb_typeof(v_model->'price_matrix') IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'video model has invalid shape' USING ERRCODE = '22023';
    END IF;
    IF (v_model->>'id') = ANY(v_ids) THEN
      RAISE EXCEPTION 'video model id is duplicated' USING ERRCODE = '22023';
    END IF;
    v_ids := array_append(v_ids, v_model->>'id');
    v_expected_keys := ARRAY[]::TEXT[];

    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_model->'durations') AS item(value)
                   WHERE item.value = v_model->>'default_duration')
       OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(v_model->'resolutions') AS item(value)
                      WHERE item.value = v_model->>'default_resolution') THEN
      RAISE EXCEPTION 'video model default is outside its options' USING ERRCODE = '22023';
    END IF;

    IF (v_model->>'image_input' = 'none'
        AND (NULLIF(v_model->'provider_ids'->>'t2v', '') IS NULL
             OR v_model->'provider_ids' ? 'i2v' OR v_model->'provider_ids' ? 'r2v'))
       OR (v_model->>'image_input' = 'optional_first_frame'
        AND (NULLIF(v_model->'provider_ids'->>'t2v', '') IS NULL
             OR NULLIF(v_model->'provider_ids'->>'i2v', '') IS NULL))
       OR (v_model->>'image_input' = 'optional_reference'
        AND (NULLIF(v_model->'provider_ids'->>'t2v', '') IS NULL
             OR NULLIF(v_model->'provider_ids'->>'r2v', '') IS NULL))
       OR (v_model->>'image_input' = 'required_reference'
        AND (v_model->'provider_ids' ? 't2v'
             OR (NULLIF(v_model->'provider_ids'->>'i2v', '') IS NULL
                 AND NULLIF(v_model->'provider_ids'->>'r2v', '') IS NULL))) THEN
      RAISE EXCEPTION 'video model provider mapping is invalid' USING ERRCODE = '22023';
    END IF;

    FOR v_duration IN SELECT value FROM jsonb_array_elements(v_model->'durations') LOOP
      IF jsonb_typeof(v_duration) <> 'number' OR (v_duration#>>'{}') !~ '^[1-9][0-9]*$'
         OR (v_duration#>>'{}')::INTEGER > 300 THEN
        RAISE EXCEPTION 'video duration is invalid' USING ERRCODE = '22023';
      END IF;
      FOR v_resolution IN SELECT value FROM jsonb_array_elements(v_model->'resolutions') LOOP
        IF jsonb_typeof(v_resolution) <> 'string'
           OR char_length(btrim(v_resolution#>>'{}')) NOT BETWEEN 1 AND 24 THEN
          RAISE EXCEPTION 'video resolution is invalid' USING ERRCODE = '22023';
        END IF;
        FOR v_audio IN SELECT value
          FROM unnest(CASE WHEN (v_model->>'audio_configurable')::BOOLEAN
            THEN ARRAY[false, true] ELSE ARRAY[(v_model->>'default_audio')::BOOLEAN] END) AS option(value)
        LOOP
          v_key := (v_duration#>>'{}') || '|' || (v_resolution#>>'{}') || '|'
            || CASE WHEN v_audio THEN '1' ELSE '0' END;
          v_expected_keys := array_append(v_expected_keys, v_key);
          IF jsonb_typeof(v_model->'price_matrix'->v_key) IS DISTINCT FROM 'number'
             OR (v_model->'price_matrix'->>v_key)::NUMERIC <= 0 THEN
            RAISE EXCEPTION 'video price matrix has a missing or invalid entry' USING ERRCODE = '22023';
          END IF;
        END LOOP;
      END LOOP;
    END LOOP;

    FOR v_key, v_other IN SELECT key, value FROM jsonb_each(v_model->'price_matrix') LOOP
      IF jsonb_typeof(v_other) <> 'number' OR (v_other#>>'{}')::NUMERIC <= 0
         OR NOT (v_key = ANY(v_expected_keys)) THEN
        RAISE EXCEPTION 'video price matrix contains an invalid entry' USING ERRCODE = '22023';
      END IF;
    END LOOP;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM jsonb_array_elements(p_value->'models') AS model(value)
    WHERE model.value->>'id' = v_default AND model.value->>'enabled' = 'true'
  ) THEN
    RAISE EXCEPTION 'default video model must be enabled' USING ERRCODE = '22023';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_image_plaza_video_model_catalog(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_invite_center_config(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_template JSONB;
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'miniapp_invite_center_config must be an object'
      USING ERRCODE = '22023';
  END IF;
  -- poster_url 允许为空串（海报未发布时 C 端降级不展示），但必须是字符串。
  IF jsonb_typeof(p_value -> 'poster_url') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'poster_url must be a string'
      USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_value -> 'copy_templates') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_value -> 'copy_templates') < 1 THEN
    RAISE EXCEPTION 'copy_templates must be a non-empty array'
      USING ERRCODE = '22023';
  END IF;
  FOR v_template IN SELECT jsonb_array_elements(p_value -> 'copy_templates') LOOP
    IF jsonb_typeof(v_template) IS DISTINCT FROM 'string'
       OR COALESCE(char_length(trim(v_template #>> '{}')), 0) NOT BETWEEN 1 AND 1000 THEN
      RAISE EXCEPTION 'each copy template must be a non-empty string within 1000 chars'
        USING ERRCODE = '22023';
    END IF;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_invite_center_config(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_invite_reward_rules(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
-- 2026-12-10 起拉新送邀请人免费畅聊：{ rules: [{ rule_key, enabled, free_chat_days, threshold_rounds? }] }。
DECLARE
  v_rule jsonb;
  v_key text;
  v_seen text[] := ARRAY[]::text[];
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) IS DISTINCT FROM 'object'
     OR (p_value - 'rules') <> '{}'::jsonb THEN
    RAISE EXCEPTION 'miniapp_invite_reward_rules must be an object with only rules' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_value -> 'rules') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_value -> 'rules') NOT BETWEEN 1 AND 2 THEN
    RAISE EXCEPTION 'rules must be an array of 1-2 rules' USING ERRCODE = '22023';
  END IF;

  FOR v_rule IN SELECT jsonb_array_elements(p_value -> 'rules') LOOP
    IF jsonb_typeof(v_rule) IS DISTINCT FROM 'object'
       OR (v_rule - 'rule_key' - 'enabled' - 'free_chat_days' - 'threshold_rounds') <> '{}'::jsonb THEN
      RAISE EXCEPTION 'each rule only allows rule_key, enabled, free_chat_days, threshold_rounds' USING ERRCODE = '22023';
    END IF;
    v_key := v_rule ->> 'rule_key';
    IF v_key IS NULL OR v_key NOT IN ('invitee_chat_rounds', 'invitee_first_paid') THEN
      RAISE EXCEPTION 'rule_key must be invitee_chat_rounds or invitee_first_paid' USING ERRCODE = '22023';
    END IF;
    IF v_key = ANY (v_seen) THEN
      RAISE EXCEPTION 'duplicated rule_key: %', v_key USING ERRCODE = '22023';
    END IF;
    v_seen := v_seen || v_key;
    IF jsonb_typeof(v_rule -> 'enabled') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'rule % enabled must be a boolean', v_key USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(v_rule -> 'free_chat_days') IS DISTINCT FROM 'number'
       OR (v_rule ->> 'free_chat_days') !~ '^([1-9]|[12][0-9]|30)$' THEN
      RAISE EXCEPTION 'rule % free_chat_days must be an integer 1-30', v_key USING ERRCODE = '22023';
    END IF;
    IF v_rule ? 'threshold_rounds' AND (
         v_key <> 'invitee_chat_rounds'
         OR jsonb_typeof(v_rule -> 'threshold_rounds') IS DISTINCT FROM 'number'
         OR (v_rule ->> 'threshold_rounds') !~ '^[1-9][0-9]?$'
       ) THEN
      RAISE EXCEPTION 'threshold_rounds must be an integer 1-99 on invitee_chat_rounds' USING ERRCODE = '22023';
    END IF;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_invite_reward_rules(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_llm_provider_routing_config(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_rule JSONB;
  v_model TEXT;
  v_models TEXT[] := ARRAY[]::TEXT[];
  v_blocked TEXT[];
  v_preferred TEXT[];
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'llm_provider_routing_config must be a JSON object'
      USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_value -> 'rules') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'llm_provider_routing_config.rules must be an array'
      USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_value -> 'rules') > 100 THEN
    RAISE EXCEPTION 'llm_provider_routing_config.rules must not exceed 100 entries'
      USING ERRCODE = '22023';
  END IF;

  FOR v_rule IN SELECT value FROM jsonb_array_elements(p_value -> 'rules')
  LOOP
    IF jsonb_typeof(v_rule) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'llm_provider_routing_config.rules must contain only objects'
        USING ERRCODE = '22023';
    END IF;

    v_model := trim(v_rule ->> 'openrouter_model_id');
    IF v_model IS NULL
       OR char_length(v_model) < 3
       OR char_length(v_model) > 200
       OR v_model !~ '^[^[:space:]/]+/[^[:space:]/]+$' THEN
      RAISE EXCEPTION
        'llm_provider_routing_config: openrouter_model_id must look like vendor/model, got %',
        COALESCE(v_model, '<null>')
        USING ERRCODE = '22023';
    END IF;
    IF lower(v_model) = ANY (v_models) THEN
      RAISE EXCEPTION 'llm_provider_routing_config: duplicate rule for model %', v_model
        USING ERRCODE = '22023';
    END IF;
    v_models := array_append(v_models, lower(v_model));

    v_blocked := admin.validate_provider_slug_list(v_rule -> 'blocked_providers', 'blocked_providers');
    v_preferred := admin.validate_provider_slug_list(v_rule -> 'preferred_providers', 'preferred_providers');

    IF COALESCE(array_length(v_blocked, 1), 0) = 0
       AND COALESCE(array_length(v_preferred, 1), 0) = 0 THEN
      RAISE EXCEPTION
        'llm_provider_routing_config: rule for % must list at least one blocked or preferred provider',
        v_model
        USING ERRCODE = '22023';
    END IF;
    IF v_blocked && v_preferred THEN
      RAISE EXCEPTION
        'llm_provider_routing_config: rule for % lists a provider as both blocked and preferred',
        v_model
        USING ERRCODE = '22023';
    END IF;

    IF v_rule ? 'note' AND jsonb_typeof(v_rule -> 'note') NOT IN ('string', 'null') THEN
      RAISE EXCEPTION 'llm_provider_routing_config: note must be a string'
        USING ERRCODE = '22023';
    END IF;
    IF char_length(COALESCE(v_rule ->> 'note', '')) > 200 THEN
      RAISE EXCEPTION 'llm_provider_routing_config: note must not exceed 200 characters'
        USING ERRCODE = '22023';
    END IF;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_llm_provider_routing_config(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_llm_relay_provider_config(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE provider text; policy jsonb; field text;
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) IS DISTINCT FROM 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_value) k WHERE k NOT IN ('packy','onexmodel','apipaths')) THEN
    RAISE EXCEPTION 'Invalid relay provider policy' USING ERRCODE='22023';
  END IF;
  FOREACH provider IN ARRAY ARRAY['packy','onexmodel','apipaths'] LOOP
    policy := p_value->provider;
    -- Policies published before apipaths exist without this key; absence means defaults.
    IF policy IS NULL AND provider = 'apipaths' THEN CONTINUE; END IF;
    IF jsonb_typeof(policy) IS DISTINCT FROM 'object' OR EXISTS (SELECT 1 FROM jsonb_object_keys(policy) k
       WHERE k NOT IN ('quota_per_unit','cny_per_unit','usd_per_cny','conversion_version','conversion_source','monitor_enabled','low_balance_quota')) THEN
      RAISE EXCEPTION 'Invalid relay provider policy fields' USING ERRCODE='22023';
    END IF;
    FOREACH field IN ARRAY ARRAY['quota_per_unit','cny_per_unit','usd_per_cny','low_balance_quota'] LOOP
      IF policy ? field AND policy->field <> 'null'::jsonb THEN
        IF jsonb_typeof(policy->field) IS DISTINCT FROM 'number' THEN RAISE EXCEPTION 'Invalid relay policy number' USING ERRCODE='22023'; END IF;
        IF (policy->>field)::numeric < 0 OR (field <> 'low_balance_quota' AND (policy->>field)::numeric=0) THEN
          RAISE EXCEPTION 'Invalid relay policy range' USING ERRCODE='22023';
        END IF;
      END IF;
    END LOOP;
    FOREACH field IN ARRAY ARRAY['conversion_version','conversion_source'] LOOP
      IF policy ? field AND policy->field <> 'null'::jsonb AND (jsonb_typeof(policy->field) IS DISTINCT FROM 'string'
         OR length(btrim(policy->>field)) NOT BETWEEN 1 AND CASE field WHEN 'conversion_version' THEN 64 ELSE 256 END) THEN
        RAISE EXCEPTION 'Invalid relay conversion provenance' USING ERRCODE='22023';
      END IF;
    END LOOP;
    IF policy ? 'monitor_enabled' AND jsonb_typeof(policy->'monitor_enabled') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'Invalid relay monitor flag' USING ERRCODE='22023';
    END IF;
    IF policy->'monitor_enabled'='true'::jsonb AND COALESCE(policy->'low_balance_quota','null'::jsonb)='null'::jsonb THEN
      RAISE EXCEPTION 'Relay monitoring requires a native threshold' USING ERRCODE='22023';
    END IF;
    IF COALESCE(policy->'usd_per_cny','null'::jsonb)<>'null'::jsonb AND (
       COALESCE(policy->'quota_per_unit','null'::jsonb)='null'::jsonb OR COALESCE(policy->'cny_per_unit','null'::jsonb)='null'::jsonb
       OR COALESCE(policy->'conversion_version','null'::jsonb)='null'::jsonb OR COALESCE(policy->'conversion_source','null'::jsonb)='null'::jsonb) THEN
      RAISE EXCEPTION 'Relay USD conversion requires units and provenance' USING ERRCODE='22023';
    END IF;
  END LOOP;
END
$function$;

REVOKE ALL ON FUNCTION admin.validate_llm_relay_provider_config(jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin.validate_llm_relay_provider_config(jsonb) TO service_role;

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
  END;
  $function$;

REVOKE ALL ON FUNCTION admin.validate_lobby_ranking_params(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_pref_word_count_tiers(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_tier JSONB;
  v_ids TEXT[];
  v_default TEXT;
  v_columns NUMERIC;
  v_enabled_default BOOLEAN := FALSE;
BEGIN
  IF p_value IS NULL
     OR jsonb_typeof(p_value) IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_value -> 'tiers') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_value -> 'tiers') = 0
     OR jsonb_typeof(p_value -> 'default_tier_id') IS DISTINCT FROM 'string'
     OR COALESCE(char_length(trim(p_value ->> 'default_tier_id')), 0) = 0 THEN
    RAISE EXCEPTION
      'pref_word_count_tiers must include nonempty tiers and default_tier_id'
      USING ERRCODE = '22023';
  END IF;

  v_columns := NULLIF(p_value #>> '{layout,columns}', '')::NUMERIC;
  IF v_columns IS NULL OR v_columns NOT IN (2, 3, 4) THEN
    RAISE EXCEPTION 'pref_word_count_tiers.layout.columns must be 2, 3 or 4'
      USING ERRCODE = '22023';
  END IF;

  v_ids := ARRAY[]::TEXT[];
  v_default := trim(p_value ->> 'default_tier_id');
  FOR v_tier IN SELECT value FROM jsonb_array_elements(p_value -> 'tiers')
  LOOP
    IF jsonb_typeof(v_tier) IS DISTINCT FROM 'object'
       OR COALESCE(char_length(trim(v_tier ->> 'id')), 0) = 0
       OR COALESCE(char_length(trim(v_tier ->> 'ui_label')), 0) = 0
       OR COALESCE(char_length(trim(v_tier ->> 'prompt_value')), 0) = 0
       OR jsonb_typeof(v_tier -> 'enabled') IS DISTINCT FROM 'boolean'
       OR jsonb_typeof(v_tier -> 'sort_order') IS DISTINCT FROM 'number' THEN
      RAISE EXCEPTION 'pref_word_count_tiers contains an invalid tier'
        USING ERRCODE = '22023';
    END IF;

    IF trim(v_tier ->> 'id') = ANY (v_ids) THEN
      RAISE EXCEPTION 'pref_word_count_tiers tier ids must be unique'
        USING ERRCODE = '22023';
    END IF;
    v_ids := array_append(v_ids, trim(v_tier ->> 'id'));

    IF trim(v_tier ->> 'id') = v_default AND (v_tier ->> 'enabled')::BOOLEAN IS TRUE THEN
      v_enabled_default := TRUE;
    END IF;
  END LOOP;

  IF NOT v_enabled_default THEN
    RAISE EXCEPTION 'pref_word_count_tiers.default_tier_id must match an enabled tier'
      USING ERRCODE = '22023';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_pref_word_count_tiers(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_recharge_page_config(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_value IS NULL
     OR jsonb_typeof(p_value) IS DISTINCT FROM 'object'
     OR COALESCE(char_length(trim(p_value ->> 'title')), 0) NOT BETWEEN 1 AND 30
     OR COALESCE(char_length(trim(p_value ->> 'description')), 0) NOT BETWEEN 1 AND 120
     OR COALESCE(char_length(trim(p_value ->> 'button_text')), 0) NOT BETWEEN 1 AND 20
     OR COALESCE(p_value ->> 'theme_color', '') !~ '^#[0-9A-Fa-f]{6}$'
     OR COALESCE(p_value ->> 'balance_color', '') !~ '^#[0-9A-Fa-f]{6}$'
     OR COALESCE(p_value ->> 'selected_plan_color', '') !~ '^#[0-9A-Fa-f]{6}$'
     OR COALESCE(p_value ->> 'badge_color', '') !~ '^#[0-9A-Fa-f]{6}$'
     OR COALESCE(p_value ->> 'button_color', '') !~ '^#[0-9A-Fa-f]{6}$' THEN
    RAISE EXCEPTION 'miniapp_recharge_page_config is invalid'
      USING ERRCODE = '22023';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_recharge_page_config(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_reply_style_options(p_value jsonb, p_text_value text)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_option JSONB;
  v_field TEXT;
  v_text TEXT;
  v_length BIGINT;
  v_limit INTEGER;
  v_ids TEXT[] := ARRAY[]::TEXT[];
  v_markers TEXT[] := ARRAY[]::TEXT[];
BEGIN
  IF p_text_value IS NOT NULL OR jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'reply_style_options must use JSON value only' USING ERRCODE = '22023';
  END IF;
  IF (SELECT count(*) FROM jsonb_object_keys(p_value)) <> 1
     OR jsonb_typeof(p_value -> 'options') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'reply_style_options must contain only an options array' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_value -> 'options') > 24 THEN
    RAISE EXCEPTION 'reply_style_options allows at most 24 options' USING ERRCODE = '22023';
  END IF;
  FOR v_option IN SELECT jsonb_array_elements(p_value -> 'options') LOOP
    IF jsonb_typeof(v_option) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'reply style option must be an object' USING ERRCODE = '22023';
    END IF;
    IF (SELECT count(*) FROM jsonb_object_keys(v_option)) <> 6
       OR EXISTS (SELECT 1 FROM jsonb_object_keys(v_option) AS key
         WHERE key NOT IN ('id', 'name', 'description', 'marker', 'rules', 'enabled'))
       OR jsonb_typeof(v_option -> 'id') IS DISTINCT FROM 'string'
       OR (v_option ->> 'id') !~ '^style-[a-z0-9][a-z0-9-]{0,58}$'
       OR jsonb_typeof(v_option -> 'enabled') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'reply style option has invalid fields or identity' USING ERRCODE = '22023';
    END IF;
    IF (v_option ->> 'id') = ANY(v_ids) THEN
      RAISE EXCEPTION 'reply style option identities must be unique' USING ERRCODE = '22023';
    END IF;
    v_ids := array_append(v_ids, v_option ->> 'id');
    FOREACH v_field IN ARRAY ARRAY['name', 'description', 'marker', 'rules'] LOOP
      IF jsonb_typeof(v_option -> v_field) IS DISTINCT FROM 'string' THEN
        RAISE EXCEPTION 'reply style text fields must be strings' USING ERRCODE = '22023';
      END IF;
      -- Match ECMAScript TrimString, including NBSP and pasted byte-order marks.
      v_text := btrim(v_option ->> v_field, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
      -- Match JavaScript/Zod's UTF-16 length even for supplementary characters.
      SELECT coalesce(sum(CASE WHEN ascii(glyph) > 65535 THEN 2 ELSE 1 END), 0)
        INTO v_length FROM regexp_split_to_table(v_text, '') AS glyph WHERE glyph <> '';
      v_limit := CASE v_field WHEN 'name' THEN 40 WHEN 'description' THEN 200
        WHEN 'marker' THEN 120 ELSE 12000 END;
      IF v_length > v_limit OR (v_field = 'name' AND v_length = 0) THEN
        RAISE EXCEPTION 'reply style text field exceeds its bounds' USING ERRCODE = '22023';
      END IF;
      IF v_field = 'marker' AND v_text <> '' THEN
        IF v_text = ANY(v_markers) THEN
          RAISE EXCEPTION 'nonempty reply style markers must be unique' USING ERRCODE = '22023';
        END IF;
        v_markers := array_append(v_markers, v_text);
      END IF;
    END LOOP;
  END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_reply_style_options(jsonb,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_vip_checkin_bonus_config(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_bonus integer; v_main integer;
BEGIN
  IF jsonb_typeof(p_value) = 'number' THEN
    PERFORM admin.assert_vip_json_int(p_value, 0, 1000000, 'vip_checkin_bonus_config');
  ELSE
    IF jsonb_typeof(p_value) IS DISTINCT FROM 'object'
       OR (SELECT array_agg(key ORDER BY key) FROM jsonb_object_keys(p_value) key)
         IS DISTINCT FROM ARRAY['bonus_credits','main_credits'] THEN
      RAISE EXCEPTION 'Expected VIP checkin wallet split' USING ERRCODE = '22023';
    END IF;
    v_bonus := admin.assert_vip_json_int(p_value->'bonus_credits',0,1000000,'checkin.bonus_credits');
    v_main := admin.assert_vip_json_int(p_value->'main_credits',0,1000000,'checkin.main_credits');
    IF v_bonus + v_main > 1000000 THEN RAISE EXCEPTION 'VIP checkin total exceeds limit' USING ERRCODE='22023'; END IF;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_vip_checkin_bonus_config(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_vip_plans_config(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_keys TEXT[];
BEGIN
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'vip_plans_config must be an object' USING ERRCODE = '22023';
  END IF;
  SELECT COALESCE(array_agg(key ORDER BY key), ARRAY[]::TEXT[])
    INTO v_keys
  FROM jsonb_object_keys(p_value) AS key;
  IF v_keys IS DISTINCT FROM ARRAY['month'] THEN
    RAISE EXCEPTION 'vip_plans_config must contain only month' USING ERRCODE = '22023';
  END IF;
  PERFORM admin.validate_vip_plan_terms(p_value->'month', 'month');
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_vip_plans_config(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_vip_text_discount_rate(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_text TEXT;
  v_rate NUMERIC;
BEGIN
  IF jsonb_typeof(p_value) IS DISTINCT FROM 'number' THEN
    RAISE EXCEPTION 'vip_text_discount_rate must be a JSON number' USING ERRCODE = '22023';
  END IF;
  v_text := p_value #>> '{}';
  IF v_text !~ '^[0-9]+(\.[0-9]+)?$' THEN
    RAISE EXCEPTION 'vip_text_discount_rate must be a finite decimal' USING ERRCODE = '22023';
  END IF;
  v_rate := v_text::numeric;
  IF v_rate <= 0 OR v_rate > 1 THEN
    RAISE EXCEPTION 'vip_text_discount_rate must be within (0, 1]' USING ERRCODE = '22023';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_vip_text_discount_rate(jsonb) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_managed_config_value(p_config_key text, p_value jsonb, p_text_value text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
-- 单层分发（数据库重组 3d）。加 key：admin.managed_config_keys 插一行 + 下面加一个 WHEN（长校验拆成具名函数）。
-- 字段细则在 shared zod；这里保证落库的形状，报错文案供运营平台显示。
DECLARE
  v_text text;
  v_length bigint;
  v_field text;
  v_rotation jsonb;
  v_value numeric;
  v_lower integer;
  v_upper integer;
BEGIN
  IF admin.is_managed_config_key(p_config_key) IS NOT TRUE THEN
    RAISE EXCEPTION 'config key is not managed by admin: %', p_config_key USING ERRCODE = '22023';
  END IF;

  -- 只收 JSON 值的 key：带 text_value 一律先拒（与原各层第一句一致）。
  IF p_text_value IS NOT NULL AND p_config_key IN (
    'miniapp_checkin_new_user_credits', 'miniapp_checkin_veteran_credits',
    'image_plaza_enabled', 'image_plaza_model_catalog', 'image_plaza_share_tip', 'image_plaza_tags',
    'vip_purchase_enabled', 'vip_reminders_enabled', 'vip_plans_config', 'vip_text_discount_rate',
    'vip_checkin_bonus_config', 'feature_free_trial_limits',
    'llm_provider_routing_config',
    'miniapp_invite_reward_rules', 'miniapp_invite_center_config',
    'lobby_ranking_params', 'pref_word_count_tiers'
  ) THEN
    RAISE EXCEPTION '% must not use text_value', p_config_key USING ERRCODE = '22023';
  END IF;

  CASE p_config_key
    -- 对话：模式、指令、回复风格、记忆 ----------------------------------------------------------
    WHEN 'narrative_person_config' THEN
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
    WHEN 'android_client_update_config' THEN
      IF p_text_value IS NOT NULL THEN
        RAISE EXCEPTION 'android_client_update_config does not accept text_value' USING ERRCODE = '22023';
      END IF;
      PERFORM admin.validate_android_client_update_config(p_value);
    WHEN 'drive_mode_options' THEN
      IF p_text_value IS NOT NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
         OR jsonb_typeof(p_value -> 'modes') IS DISTINCT FROM 'array'
         OR jsonb_typeof(p_value -> 'default_mode_id') IS DISTINCT FROM 'string' THEN
        RAISE EXCEPTION 'drive mode options require a JSON object with modes and default_mode_id'
          USING ERRCODE = '22023';
      END IF;

    WHEN 'system_instructions' THEN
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

    WHEN 'choice_rules' THEN
      IF p_text_value IS NOT NULL
         OR jsonb_typeof(p_value) IS DISTINCT FROM 'object'
         OR (SELECT count(*) FROM jsonb_object_keys(p_value)) <> 3
         OR EXISTS (
           SELECT 1 FROM jsonb_object_keys(p_value) AS key
           WHERE key NOT IN ('on_first_two_turns', 'on_later_turns', 'off')
         ) THEN
        RAISE EXCEPTION '% must be a three-field JSONB instruction-slot value', p_config_key
          USING ERRCODE = '22023';
      END IF;
      FOREACH v_field IN ARRAY ARRAY['on_first_two_turns', 'on_later_turns', 'off'] LOOP
        IF jsonb_typeof(p_value -> v_field) IS DISTINCT FROM 'string'
           OR char_length(btrim(p_value ->> v_field)) = 0 THEN
          RAISE EXCEPTION '% field % must be a nonempty string', p_config_key, v_field
            USING ERRCODE = '22023';
        END IF;
      END LOOP;

    WHEN 'reply_style_options' THEN
      PERFORM admin.validate_reply_style_options(p_value, p_text_value);

    WHEN 'pref_word_count_tiers' THEN
      PERFORM admin.validate_pref_word_count_tiers(p_value);

    WHEN 'chat_recovery_config' THEN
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
    WHEN 'growth_experiments' THEN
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
    WHEN 'novel_paywall_config' THEN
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
    WHEN 'novel_feed_config' THEN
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
    WHEN 'status_memory_model_config' THEN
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
    WHEN 'story_memory_config' THEN
      IF p_text_value IS NOT NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
        RAISE EXCEPTION 'story memory config requires a JSON object' USING ERRCODE = '22023';
      END IF;

    WHEN 'memory_bar_prompt' THEN
      v_text := btrim(p_text_value, U&'\0009\000A\000B\000C\000D\0020\00A0\3000\FEFF');
      SELECT coalesce(sum(CASE WHEN ascii(glyph) > 65535 THEN 2 ELSE 1 END), 0)
        INTO v_length FROM regexp_split_to_table(v_text, '') AS glyph WHERE glyph <> '';
      IF p_value IS NOT NULL OR p_text_value IS NULL OR v_length = 0 OR v_length > 12000 THEN
        RAISE EXCEPTION 'memory bar prompt requires text only, between 1 and 12000 characters'
          USING ERRCODE = '22023';
      END IF;
    WHEN 'creator_assistant_prompt' THEN
      v_text := btrim(p_text_value, U&'\0009\000A\000B\000C\000D\0020\00A0\3000\FEFF');
      SELECT coalesce(sum(CASE WHEN ascii(glyph) > 65535 THEN 2 ELSE 1 END), 0)
        INTO v_length FROM regexp_split_to_table(v_text, '') AS glyph WHERE glyph <> '';
      IF p_value IS NOT NULL OR p_text_value IS NULL OR v_length = 0 OR v_length > 24000 THEN
        RAISE EXCEPTION 'creator assistant prompt requires text only, between 1 and 24000 characters'
          USING ERRCODE = '22023';
      END IF;
    WHEN 'story_memory_prompt' THEN
      v_text := btrim(p_text_value, U&'\0009\000A\000B\000C\000D\0020\00A0\3000\FEFF');
      SELECT coalesce(sum(CASE WHEN ascii(glyph) > 65535 THEN 2 ELSE 1 END), 0)
        INTO v_length FROM regexp_split_to_table(v_text, '') AS glyph WHERE glyph <> '';
      IF p_value IS NOT NULL OR p_text_value IS NULL OR v_length = 0 OR v_length > 20000 THEN
        RAISE EXCEPTION 'story memory prompt requires text only, between 1 and 20000 characters'
          USING ERRCODE = '22023';
      END IF;

    -- 模型与计费 ---------------------------------------------------------------------------------
    WHEN 'llm_relay_provider_config' THEN
      IF p_text_value IS NOT NULL THEN RAISE EXCEPTION 'Relay policy must not use text_value' USING ERRCODE='22023'; END IF;
      PERFORM admin.validate_llm_relay_provider_config(p_value);
    WHEN 'llm_model_catalog' THEN
      PERFORM admin.validate_model_catalog_core(p_value);
      PERFORM admin.validate_model_catalog_prd(p_value);

    WHEN 'llm_pricing_config' THEN
      PERFORM admin.validate_fixed_llm_deduction_config(p_value);

    WHEN 'llm_provider_routing_config' THEN
      PERFORM admin.validate_llm_provider_routing_config(p_value);

    WHEN 'free_zone_config' THEN
      IF p_text_value IS NOT NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
        RAISE EXCEPTION 'free zone config requires a JSON object' USING ERRCODE = '22023';
      END IF;

    -- 积分、签到、邀请、充值、VIP ---------------------------------------------------------------
    WHEN 'miniapp_new_user_signup_bonus_credits' THEN
      IF p_value IS NULL
         OR jsonb_typeof(p_value) IS DISTINCT FROM 'number'
         OR (p_value #>> '{}')::NUMERIC < 0 THEN
        RAISE EXCEPTION '% must be a nonnegative JSON number', p_config_key
          USING ERRCODE = '22023';
      END IF;

    WHEN 'miniapp_checkin_new_user_credits', 'miniapp_checkin_veteran_credits' THEN
      IF p_value IS NULL
         OR jsonb_typeof(p_value) IS DISTINCT FROM 'number'
         OR (p_value #>> '{}') !~ '^[0-9]+$'
         OR (p_value #>> '{}')::integer > 1000000 THEN
        RAISE EXCEPTION '% must be a nonnegative integer JSON number', p_config_key
          USING ERRCODE = '22023';
      END IF;

    WHEN 'bio_link_config' THEN
      PERFORM admin.validate_bio_link_config(p_value, p_text_value);
    WHEN 'miniapp_invite_reward_rules' THEN
      PERFORM admin.validate_invite_reward_rules(p_value);

    WHEN 'miniapp_invite_center_config' THEN
      PERFORM admin.validate_invite_center_config(p_value);

    WHEN 'miniapp_invite_entry_enabled' THEN
      IF p_text_value IS NOT NULL OR jsonb_typeof(p_value) IS DISTINCT FROM 'boolean' THEN
        RAISE EXCEPTION 'miniapp_invite_entry_enabled must be a JSON boolean' USING ERRCODE = '22023';
      END IF;

    WHEN 'miniapp_payment_plans' THEN
      PERFORM admin.validate_payment_plans_config(p_value, p_text_value);

    WHEN 'vip_purchase_enabled', 'vip_reminders_enabled' THEN
      IF jsonb_typeof(p_value) IS DISTINCT FROM 'boolean' THEN
        RAISE EXCEPTION '% must be a JSON boolean', p_config_key USING ERRCODE = '22023';
      END IF;

    WHEN 'vip_plans_config' THEN
      PERFORM admin.validate_vip_plans_config(p_value);

    WHEN 'vip_text_discount_rate' THEN
      PERFORM admin.validate_vip_text_discount_rate(p_value);

    WHEN 'vip_checkin_bonus_config' THEN
      PERFORM admin.validate_vip_checkin_bonus_config(p_value);

    WHEN 'feature_free_trial_limits' THEN
      PERFORM admin.validate_feature_free_trial_limits(p_value);

    -- 大厅与角色卡 -------------------------------------------------------------------------------
    WHEN 'lobby_ranking_params' THEN
      PERFORM admin.validate_lobby_ranking_params(p_value);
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
          v_value := (v_rotation ->> v_field)::numeric;
          IF v_value <> trunc(v_value) OR v_value < v_lower OR v_value > v_upper THEN
            RAISE EXCEPTION 'Invalid lobby rotation range %', v_field USING ERRCODE = '22023';
          END IF;
        END LOOP;
      END IF;

    WHEN 'creator_character_review_prompt' THEN
      v_text := btrim(p_text_value, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
      SELECT coalesce(sum(CASE WHEN ascii(glyph) > 65535 THEN 2 ELSE 1 END), 0)
        INTO v_length FROM regexp_split_to_table(v_text, '') AS glyph WHERE glyph <> '';
      IF p_value IS NOT NULL OR p_text_value IS NULL OR v_length = 0 OR v_length > 12000 THEN
        RAISE EXCEPTION 'creator review policy requires text only, between 1 and 12000 characters'
          USING ERRCODE = '22023';
      END IF;

    -- 图片：广场、视频广场 -----------------------------------------------------------
    WHEN 'image_plaza_video_model_catalog' THEN
      IF p_text_value IS NOT NULL THEN
        RAISE EXCEPTION 'video catalog must not use text_value' USING ERRCODE = '22023';
      END IF;
      PERFORM admin.validate_image_plaza_video_model_catalog(p_value);

    WHEN 'image_plaza_enabled' THEN
      IF jsonb_typeof(p_value) <> 'boolean' THEN
        RAISE EXCEPTION 'image_plaza_enabled must be boolean' USING ERRCODE = '22023';
      END IF;

    WHEN 'image_plaza_model_catalog', 'image_plaza_share_tip', 'image_plaza_tags' THEN
      IF jsonb_typeof(p_value) NOT IN ('object', 'array') THEN
        RAISE EXCEPTION '% has invalid shape', p_config_key USING ERRCODE = '22023';
      END IF;
      CASE p_config_key
        WHEN 'image_plaza_model_catalog' THEN PERFORM admin.validate_image_plaza_model_catalog(p_value);
        WHEN 'image_plaza_share_tip' THEN PERFORM admin.validate_image_plaza_share_tip(p_value);
        ELSE PERFORM admin.validate_image_plaza_tags(p_value);
      END CASE;

    ELSE
      RAISE EXCEPTION 'managed config validation is missing for key: %', p_config_key
        USING ERRCODE = '22023';
  END CASE;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_managed_config_value(text,jsonb,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_model_catalog_draft_trigger()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF NEW.config_key = 'llm_model_catalog' THEN
    PERFORM admin.validate_model_catalog_prd(NEW.value);
  END IF;
  RETURN NEW;
END;
$function$;


CREATE OR REPLACE FUNCTION admin.validate_operations_config_draft_trigger()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF NEW.config_key = 'miniapp_recharge_page_config' THEN
    PERFORM admin.validate_recharge_page_config(NEW.value);
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_operations_config_draft_trigger() FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.validate_payment_plans_draft_trigger()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF NEW.config_key = 'miniapp_payment_plans' THEN
    IF jsonb_typeof(NEW.value) = 'object' THEN
      PERFORM admin.validate_payment_plan_ids(NEW.value -> 'plans');
    ELSE
      PERFORM admin.validate_payment_plan_ids(NEW.value);
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION admin.validate_payment_plans_draft_trigger() FROM PUBLIC;

CREATE OR REPLACE FUNCTION admin.get_managed_configs()
 RETURNS TABLE(key text, value jsonb, description text, version integer, updated_at timestamp with time zone, text_value text)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_actor        admin.admin_users%ROWTYPE;
  v_environment TEXT;
BEGIN
  SELECT au.*
  INTO v_actor
  FROM admin.admin_users AS au
  WHERE au.user_id = auth.uid();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'registered admin required'
      USING ERRCODE = '42501';
  END IF;

  v_environment := admin.current_environment();

  IF (v_environment = 'test' AND NOT v_actor.can_access_test)
     OR (v_environment = 'production' AND NOT v_actor.can_access_prod) THEN
    RAISE EXCEPTION 'admin is not permitted to access configured environment: %', v_environment
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT rc.*
  FROM app_core.runtime_config AS rc
  WHERE admin.is_managed_config_key(rc.key)
  ORDER BY rc.key;
END;
$function$;

REVOKE ALL ON FUNCTION admin.get_managed_configs() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin.get_managed_configs() TO authenticated;
GRANT EXECUTE ON FUNCTION admin.get_managed_configs() TO service_role;

CREATE OR REPLACE FUNCTION admin.save_config_draft(p_environment text, p_config_key text, p_value jsonb, p_text_value text DEFAULT NULL::text, p_description text DEFAULT NULL::text)
 RETURNS admin.config_drafts
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_actor         admin.admin_users%ROWTYPE;
  v_environment   TEXT;
  v_base_version  INTEGER;
  v_draft         admin.config_drafts%ROWTYPE;
BEGIN
  IF p_environment IS NULL OR p_environment NOT IN ('test', 'production') THEN
    RAISE EXCEPTION 'invalid environment: %', p_environment
      USING ERRCODE = '22023';
  END IF;

  SELECT au.*
  INTO v_actor
  FROM admin.admin_users AS au
  WHERE au.user_id = auth.uid();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'registered admin required'
      USING ERRCODE = '42501';
  END IF;

  IF v_actor.role NOT IN ('owner', 'operator') THEN
    RAISE EXCEPTION 'viewer accounts are read-only'
      USING ERRCODE = '42501';
  END IF;

  v_environment := admin.current_environment();

  IF p_environment <> v_environment THEN
    RAISE EXCEPTION 'requested environment % does not match configured database environment %',
      p_environment, v_environment
      USING ERRCODE = '42501';
  END IF;

  IF (v_environment = 'test' AND NOT v_actor.can_access_test)
     OR (v_environment = 'production' AND NOT v_actor.can_access_prod) THEN
    RAISE EXCEPTION 'admin is not permitted to access configured environment: %', v_environment
      USING ERRCODE = '42501';
  END IF;

  PERFORM admin.reject_generic_text_postprocess_write(p_config_key);

  PERFORM admin.validate_managed_config_value(
    p_config_key,
    p_value,
    p_text_value
  );

  SELECT COALESCE(rc.version, 0)
  INTO v_base_version
  FROM app_core.runtime_config AS rc
  WHERE rc.key = p_config_key;

  v_base_version := COALESCE(v_base_version, 0);

  INSERT INTO admin.config_drafts (
    environment,
    config_key,
    value,
    text_value,
    description,
    base_version,
    created_by,
    updated_by
  ) VALUES (
    v_environment,
    p_config_key,
    p_value,
    p_text_value,
    p_description,
    v_base_version,
    v_actor.user_id,
    v_actor.user_id
  )
  RETURNING * INTO v_draft;

  INSERT INTO admin.audit_logs (
    actor_user_id,
    actor_email,
    environment,
    action,
    schema_name,
    table_name,
    record_id,
    before_value,
    after_value
  ) VALUES (
    v_actor.user_id,
    v_actor.email,
    v_environment,
    'config.draft.save',
    'admin',
    'config_drafts',
    v_draft.id::TEXT,
    NULL,
    to_jsonb(v_draft)
  );

  RETURN v_draft;
END;
$function$;

REVOKE ALL ON FUNCTION admin.save_config_draft(text,text,jsonb,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin.save_config_draft(text,text,jsonb,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION admin.save_config_draft(text,text,jsonb,text,text) TO service_role;

CREATE OR REPLACE FUNCTION admin.upsert_config_draft(p_environment text, p_config_key text, p_value jsonb, p_text_value text DEFAULT NULL::text, p_description text DEFAULT NULL::text)
 RETURNS admin.config_drafts
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_actor   admin.admin_users%ROWTYPE;
  v_before  JSONB;
  v_draft   admin.config_drafts%ROWTYPE;
BEGIN
  SELECT au.* INTO v_actor
  FROM admin.admin_users AS au
  WHERE au.user_id = auth.uid();

  IF NOT FOUND OR v_actor.role NOT IN ('owner', 'operator') THEN
    RAISE EXCEPTION 'operator access required' USING ERRCODE = '42501';
  END IF;

  IF p_environment <> admin.current_environment()
     OR (p_environment = 'test' AND NOT v_actor.can_access_test)
     OR (p_environment = 'production' AND NOT v_actor.can_access_prod) THEN
    RAISE EXCEPTION 'admin is not permitted to access requested environment'
      USING ERRCODE = '42501';
  END IF;

  PERFORM admin.reject_generic_text_postprocess_write(p_config_key);

  PERFORM admin.validate_managed_config_value(p_config_key, p_value, p_text_value);

  SELECT draft.*
  INTO v_draft
  FROM admin.config_drafts AS draft
  WHERE draft.environment = p_environment
    AND draft.config_key = p_config_key
    AND draft.status = 'draft'
  FOR UPDATE;

  IF FOUND THEN
    v_before := to_jsonb(v_draft);
    UPDATE admin.config_drafts
    SET value = p_value,
        text_value = p_text_value,
        description = p_description,
        updated_by = v_actor.user_id,
        updated_at = now()
    WHERE id = v_draft.id
    RETURNING * INTO v_draft;

    INSERT INTO admin.audit_logs (
      actor_user_id, actor_email, environment, action, schema_name,
      table_name, record_id, before_value, after_value
    ) VALUES (
      v_actor.user_id, v_actor.email, p_environment, 'config.draft.autosave',
      'admin', 'config_drafts', v_draft.id::TEXT, v_before, to_jsonb(v_draft)
    );
    RETURN v_draft;
  END IF;

  RETURN admin.save_config_draft(
    p_environment,
    p_config_key,
    p_value,
    p_text_value,
    p_description
  );
END;
$function$;

REVOKE ALL ON FUNCTION admin.upsert_config_draft(text,text,jsonb,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin.upsert_config_draft(text,text,jsonb,text,text) TO authenticated;
GRANT EXECUTE ON FUNCTION admin.upsert_config_draft(text,text,jsonb,text,text) TO service_role;

CREATE OR REPLACE FUNCTION admin.publish_config_draft(p_draft_id uuid)
 RETURNS admin.config_releases
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_actor        admin.admin_users%ROWTYPE;
  v_environment  TEXT;
  v_draft        admin.config_drafts%ROWTYPE;
  v_runtime      app_core.runtime_config%ROWTYPE;
  v_before       JSONB;
  v_release      admin.config_releases%ROWTYPE;
BEGIN
  SELECT au.*
  INTO v_actor
  FROM admin.admin_users AS au
  WHERE au.user_id = auth.uid();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'registered admin required'
      USING ERRCODE = '42501';
  END IF;

  IF v_actor.role NOT IN ('owner', 'operator') THEN
    RAISE EXCEPTION 'viewer accounts are read-only'
      USING ERRCODE = '42501';
  END IF;

  v_environment := admin.current_environment();

  SELECT config_draft.*
  INTO v_draft
  FROM admin.config_drafts AS config_draft
  WHERE config_draft.id = p_draft_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'config draft not found: %', p_draft_id
      USING ERRCODE = 'P0002';
  END IF;

  IF v_draft.status <> 'draft' THEN
    RAISE EXCEPTION 'config draft has already been published: %', p_draft_id
      USING ERRCODE = '55000';
  END IF;

  IF v_draft.environment <> v_environment THEN
    RAISE EXCEPTION 'draft environment % does not match configured database environment %',
      v_draft.environment, v_environment
      USING ERRCODE = '42501';
  END IF;

  PERFORM admin.reject_generic_text_postprocess_write(v_draft.config_key);

  IF admin.is_managed_config_key(v_draft.config_key) IS NOT TRUE THEN
    RAISE EXCEPTION 'config draft contains an invalid environment or config key'
      USING ERRCODE = '22023';
  END IF;

  IF (v_environment = 'test' AND NOT v_actor.can_access_test)
     OR (v_environment = 'production' AND NOT v_actor.can_access_prod) THEN
    RAISE EXCEPTION 'admin is not permitted to access configured environment: %', v_environment
      USING ERRCODE = '42501';
  END IF;

  PERFORM admin.validate_managed_config_value(
    v_draft.config_key,
    v_draft.value,
    v_draft.text_value
  );

  PERFORM pg_advisory_xact_lock(
    hashtextextended('admin.runtime_config:' || v_draft.config_key, 0)
  );

  SELECT to_jsonb(rc)
  INTO v_before
  FROM app_core.runtime_config AS rc
  WHERE rc.key = v_draft.config_key
  FOR UPDATE;

  INSERT INTO app_core.runtime_config AS rc (
    key,
    value,
    description,
    version,
    updated_at,
    text_value
  ) VALUES (
    v_draft.config_key,
    v_draft.value,
    v_draft.description,
    1,
    now(),
    v_draft.text_value
  )
  ON CONFLICT (key) DO UPDATE SET
    value = EXCLUDED.value,
    description = EXCLUDED.description,
    version = COALESCE(rc.version, 0) + 1,
    updated_at = now(),
    text_value = EXCLUDED.text_value
  WHERE COALESCE(rc.version, 0) = v_draft.base_version
  RETURNING * INTO v_runtime;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'config changed after draft creation; save a new draft'
      USING ERRCODE = '40001';
  END IF;

  INSERT INTO admin.config_releases (
    environment,
    config_key,
    runtime_version,
    value,
    text_value,
    description,
    source_draft_id,
    released_by
  ) VALUES (
    v_environment,
    v_draft.config_key,
    v_runtime.version,
    v_runtime.value,
    v_runtime.text_value,
    v_runtime.description,
    v_draft.id,
    v_actor.user_id
  )
  RETURNING * INTO v_release;

  UPDATE admin.config_drafts
  SET
    status = 'published',
    updated_by = v_actor.user_id,
    updated_at = now(),
    published_at = now()
  WHERE id = v_draft.id;

  INSERT INTO admin.audit_logs (
    actor_user_id,
    actor_email,
    environment,
    action,
    schema_name,
    table_name,
    record_id,
    before_value,
    after_value
  ) VALUES (
    v_actor.user_id,
    v_actor.email,
    v_environment,
    'config.publish',
    'app_core',
    'runtime_config',
    v_draft.config_key,
    v_before,
    to_jsonb(v_runtime) || jsonb_build_object('release_id', v_release.id)
  );

  RETURN v_release;
END;
$function$;

REVOKE ALL ON FUNCTION admin.publish_config_draft(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin.publish_config_draft(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION admin.publish_config_draft(uuid) TO service_role;

CREATE OR REPLACE FUNCTION admin.rollback_config_release(p_release_id uuid)
 RETURNS admin.config_releases
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_actor         admin.admin_users%ROWTYPE;
  v_environment   TEXT;
  v_target        admin.config_releases%ROWTYPE;
  v_runtime       app_core.runtime_config%ROWTYPE;
  v_before        JSONB;
  v_new_release   admin.config_releases%ROWTYPE;
BEGIN
  SELECT au.*
  INTO v_actor
  FROM admin.admin_users AS au
  WHERE au.user_id = auth.uid();

  IF NOT FOUND THEN
    RAISE EXCEPTION 'registered admin required'
      USING ERRCODE = '42501';
  END IF;

  IF v_actor.role NOT IN ('owner', 'operator') THEN
    RAISE EXCEPTION 'viewer accounts are read-only'
      USING ERRCODE = '42501';
  END IF;

  v_environment := admin.current_environment();

  SELECT config_release.*
  INTO v_target
  FROM admin.config_releases AS config_release
  WHERE config_release.id = p_release_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'config release not found: %', p_release_id
      USING ERRCODE = 'P0002';
  END IF;

  IF v_target.environment <> v_environment THEN
    RAISE EXCEPTION 'release environment % does not match configured database environment %',
      v_target.environment, v_environment
      USING ERRCODE = '42501';
  END IF;

  PERFORM admin.reject_generic_text_postprocess_write(v_target.config_key);

  IF admin.is_managed_config_key(v_target.config_key) IS NOT TRUE THEN
    RAISE EXCEPTION 'config release contains an invalid environment or config key'
      USING ERRCODE = '22023';
  END IF;

  IF (v_environment = 'test' AND NOT v_actor.can_access_test)
     OR (v_environment = 'production' AND NOT v_actor.can_access_prod) THEN
    RAISE EXCEPTION 'admin is not permitted to access configured environment: %', v_environment
      USING ERRCODE = '42501';
  END IF;

  PERFORM admin.validate_managed_config_value(
    v_target.config_key,
    v_target.value,
    v_target.text_value
  );

  PERFORM pg_advisory_xact_lock(
    hashtextextended('admin.runtime_config:' || v_target.config_key, 0)
  );

  SELECT to_jsonb(rc)
  INTO v_before
  FROM app_core.runtime_config AS rc
  WHERE rc.key = v_target.config_key
  FOR UPDATE;

  INSERT INTO app_core.runtime_config AS rc (
    key,
    value,
    description,
    version,
    updated_at,
    text_value
  ) VALUES (
    v_target.config_key,
    v_target.value,
    v_target.description,
    1,
    now(),
    v_target.text_value
  )
  ON CONFLICT (key) DO UPDATE SET
    value = EXCLUDED.value,
    description = EXCLUDED.description,
    version = COALESCE(rc.version, 0) + 1,
    updated_at = now(),
    text_value = EXCLUDED.text_value
  RETURNING * INTO v_runtime;

  INSERT INTO admin.config_releases (
    environment,
    config_key,
    runtime_version,
    value,
    text_value,
    description,
    rollback_of_release_id,
    released_by
  ) VALUES (
    v_environment,
    v_target.config_key,
    v_runtime.version,
    v_runtime.value,
    v_runtime.text_value,
    v_runtime.description,
    v_target.id,
    v_actor.user_id
  )
  RETURNING * INTO v_new_release;

  INSERT INTO admin.audit_logs (
    actor_user_id,
    actor_email,
    environment,
    action,
    schema_name,
    table_name,
    record_id,
    before_value,
    after_value
  ) VALUES (
    v_actor.user_id,
    v_actor.email,
    v_environment,
    'config.rollback',
    'app_core',
    'runtime_config',
    v_target.config_key,
    v_before,
    to_jsonb(v_runtime) || jsonb_build_object(
      'release_id', v_new_release.id,
      'rollback_of_release_id', v_target.id
    )
  );

  RETURN v_new_release;
END;
$function$;

REVOKE ALL ON FUNCTION admin.rollback_config_release(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin.rollback_config_release(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION admin.rollback_config_release(uuid) TO service_role;


CREATE TRIGGER audit_logs_snapshot_operator_name
  BEFORE INSERT ON admin.audit_logs
  FOR EACH ROW EXECUTE FUNCTION admin.snapshot_operator_name();

CREATE TRIGGER trg_guard_text_postprocess_audit_request
  BEFORE INSERT OR DELETE OR UPDATE ON admin.audit_logs
  FOR EACH ROW EXECUTE FUNCTION admin.guard_text_postprocess_audit_request();

CREATE TRIGGER config_drafts_validate_model_catalog_prd
  BEFORE INSERT OR UPDATE OF value ON admin.config_drafts
  FOR EACH ROW EXECUTE FUNCTION admin.validate_model_catalog_draft_trigger();

CREATE TRIGGER config_drafts_validate_operations_config
  BEFORE INSERT OR UPDATE OF value ON admin.config_drafts
  FOR EACH ROW EXECUTE FUNCTION admin.validate_operations_config_draft_trigger();

CREATE TRIGGER config_drafts_validate_payment_plan_ids
  BEFORE INSERT OR UPDATE OF value ON admin.config_drafts
  FOR EACH ROW EXECUTE FUNCTION admin.validate_payment_plans_draft_trigger();

CREATE TRIGGER trg_guard_text_postprocess_config_drafts
  BEFORE INSERT OR DELETE OR UPDATE ON admin.config_drafts
  FOR EACH ROW EXECUTE FUNCTION admin.guard_text_postprocess_config_write();

CREATE TRIGGER config_releases_snapshot_operator_name
  BEFORE INSERT ON admin.config_releases
  FOR EACH ROW EXECUTE FUNCTION admin.snapshot_operator_name();

CREATE TRIGGER trg_guard_text_postprocess_config_releases
  BEFORE INSERT OR DELETE OR UPDATE ON admin.config_releases
  FOR EACH ROW EXECUTE FUNCTION admin.guard_text_postprocess_config_write();
