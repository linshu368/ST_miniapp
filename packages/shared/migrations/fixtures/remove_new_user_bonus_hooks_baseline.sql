-- 20261211_remove_new_user_bonus_hooks.sql 的本地验证底座：生产 2026-12-11 的表结构（列、默认值、主键/CHECK、
-- 唯一索引，不含外键）与迁移前的函数原文（pg_get_functiondef 只读采集）。
-- 不建与本链路无关的触发器：users 新用户钱包触发器（测试直接调发放函数）、user_wallets 预留余额保护（只拦扣减）、
-- runtime_config 文本后处理写保护（只管 text_postprocess key）。只用于一次性本地库，不连任何远端。
CREATE SCHEMA IF NOT EXISTS app_core;
CREATE SCHEMA IF NOT EXISTS admin;
CREATE SCHEMA IF NOT EXISTS analytics;
CREATE SCHEMA IF NOT EXISTS billing;
CREATE SCHEMA IF NOT EXISTS features;

CREATE TABLE app_core.users (id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY, tg_id text UNIQUE, created_at timestamp with time zone DEFAULT now() NOT NULL, updated_at timestamp with time zone DEFAULT now() NOT NULL, tg_username text, tg_first_name text, tg_last_name text, tg_avatar_url text, display_name text, custom_avatar_url text, origin_surface text DEFAULT 'telegram'::text NOT NULL);
CREATE TABLE app_core.runtime_config (key text NOT NULL PRIMARY KEY, value jsonb, description text, version integer DEFAULT 1, updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL, text_value text);
CREATE TABLE billing.user_wallets (user_id uuid NOT NULL PRIMARY KEY, main_credits numeric(14,1) DEFAULT 0 NOT NULL CHECK ((main_credits >= (0)::numeric)), bonus_credits numeric(14,1) DEFAULT 0 NOT NULL CHECK ((bonus_credits >= (0)::numeric)), created_at timestamp with time zone DEFAULT now() NOT NULL, updated_at timestamp with time zone DEFAULT now() NOT NULL, first_paid_at timestamp with time zone, last_paid_at timestamp with time zone, total_paid_amount numeric(12,2) DEFAULT 0 NOT NULL, total_credits numeric(14,1) GENERATED ALWAYS AS ((main_credits + bonus_credits)) STORED);
CREATE TABLE billing.wallet_ledger (id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY, user_id uuid NOT NULL, entry_type text NOT NULL, amount numeric(14,1) NOT NULL CHECK ((amount <> (0)::numeric)), main_delta numeric(14,1) DEFAULT 0 NOT NULL, bonus_delta numeric(14,1) DEFAULT 0 NOT NULL, balance_main numeric(14,1) NOT NULL CHECK ((balance_main >= (0)::numeric)), balance_bonus numeric(14,1) NOT NULL CHECK ((balance_bonus >= (0)::numeric)), reference_type text, reference_id text, metadata jsonb DEFAULT '{}'::jsonb NOT NULL, created_at timestamp with time zone DEFAULT now() NOT NULL, debit_key text);
ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_entry_type_check CHECK (((entry_type = ANY (ARRAY['recharge'::text, 'chat_debit'::text, 'refund'::text, 'adjustment'::text, 'checkin_bonus'::text, 'wish_reward'::text, 'invite_reward'::text, 'community_reward'::text, 'image_generation'::text, 'vip_bonus'::text, 'image_plaza_generation'::text, 'image_plaza_share_reward'::text])) OR (entry_type = ANY (ARRAY['creator_reward'::text, 'creator_reward_reversal'::text])) OR (entry_type = 'survey_reward'::text) OR (entry_type = ANY (ARRAY['media_plaza_video_reserve'::text, 'media_plaza_video_refund'::text])) OR (entry_type = 'status_refresh'::text) OR (entry_type = 'novel_unlock'::text) OR (entry_type = 'bonus_merge'::text) OR (entry_type = 'bio_link_reward'::text))) NOT VALID;
CREATE INDEX idx_miniapp_wallet_ledger_user_created ON billing.wallet_ledger USING btree (user_id, created_at DESC);
CREATE INDEX idx_miniapp_wallet_ledger_reference ON billing.wallet_ledger USING btree (reference_type, reference_id);
CREATE UNIQUE INDEX uq_wallet_ledger_debit_key ON billing.wallet_ledger USING btree (debit_key) WHERE (debit_key IS NOT NULL);
CREATE TABLE billing.vip_memberships (user_id uuid NOT NULL PRIMARY KEY, valid_from timestamp with time zone NOT NULL, valid_until timestamp with time zone NOT NULL, last_plan_id text NOT NULL CHECK ((last_plan_id = ANY (ARRAY['week'::text, 'month'::text]))), version bigint DEFAULT 1 NOT NULL CHECK ((version > 0)), created_at timestamp with time zone DEFAULT now() NOT NULL, updated_at timestamp with time zone DEFAULT now() NOT NULL, CHECK ((valid_until > valid_from)));
CREATE TABLE features.daily_checkins (id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY, user_id uuid NOT NULL, reward_credits integer NOT NULL CHECK ((reward_credits > 0)), claimed_at timestamp with time zone DEFAULT now() NOT NULL);
CREATE INDEX idx_miniapp_daily_checkins_user_claimed ON features.daily_checkins USING btree (user_id, claimed_at DESC);
CREATE TABLE analytics.experiment_assignments (user_id uuid NOT NULL, experiment_key text NOT NULL CHECK ((experiment_key ~ '^[a-z0-9][a-z0-9_-]{1,63}$'::text)), variant text NOT NULL CHECK ((variant = ANY (ARRAY['control'::text, 'treatment'::text]))), assigned_at timestamp with time zone DEFAULT now() NOT NULL, PRIMARY KEY (user_id, experiment_key));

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
$function$
;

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
$function$
;

CREATE OR REPLACE FUNCTION analytics.resolve_experiment_config(p_user_id uuid, p_experiment_key text, p_persist boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_all_cfg jsonb;
  v_rule jsonb;
  v_override text;
  v_existing text;
  v_created_at timestamptz;
  v_eligible_since timestamptz;
  v_split_bps integer;
  v_salt text;
  v_hash bytea;
  v_bucket bigint;
  v_variant text;
  v_params jsonb;
BEGIN
  IF p_user_id IS NULL OR p_experiment_key IS NULL OR p_experiment_key !~ '^[a-z0-9][a-z0-9_-]{1,63}$' THEN
    RETURN NULL;
  END IF;

  SELECT value INTO v_all_cfg
  FROM app_core.runtime_config
  WHERE key = 'growth_experiments';

  IF v_all_cfg IS NULL OR pg_catalog.jsonb_typeof(v_all_cfg) <> 'object' THEN
    RETURN NULL;
  END IF;

  v_rule := v_all_cfg -> p_experiment_key;
  IF v_rule IS NULL OR pg_catalog.jsonb_typeof(v_rule) <> 'object' THEN
    RETURN NULL;
  END IF;

  -- 总开关关闭时立刻回退默认逻辑（止损优先于已落库分组）
  IF pg_catalog.jsonb_typeof(v_rule -> 'enabled') IS DISTINCT FROM 'boolean'
     OR (v_rule ->> 'enabled')::boolean IS NOT TRUE THEN
    RETURN NULL;
  END IF;

  -- 白名单覆盖：用于内部 QA 验收，不写 experiment_assignments 以免污染看数
  IF pg_catalog.jsonb_typeof(v_rule -> 'overrides') = 'object' THEN
    v_override := v_rule #>> ARRAY['overrides', p_user_id::text];
    IF v_override IN ('control', 'treatment') THEN
      v_params := CASE
        WHEN pg_catalog.jsonb_typeof(v_rule #> ARRAY['params', v_override]) = 'object'
          THEN v_rule #> ARRAY['params', v_override]
        ELSE '{}'::jsonb
      END;
      RETURN pg_catalog.jsonb_build_object(
        'experiment_key', p_experiment_key,
        'variant', v_override,
        'params', v_params,
        'overridden', true
      );
    END IF;
  END IF;

  -- 已入组用户保持冻结分组，避免中途调整 split_bps 造成串组
  SELECT variant INTO v_existing
  FROM analytics.experiment_assignments
  WHERE user_id = p_user_id AND experiment_key = p_experiment_key;

  IF v_existing IS NOT NULL THEN
    v_params := CASE
      WHEN pg_catalog.jsonb_typeof(v_rule #> ARRAY['params', v_existing]) = 'object'
        THEN v_rule #> ARRAY['params', v_existing]
      ELSE '{}'::jsonb
    END;
    RETURN pg_catalog.jsonb_build_object(
      'experiment_key', p_experiment_key,
      'variant', v_existing,
      'params', v_params,
      'overridden', false
    );
  END IF;

  -- 新用户准入边界：老用户直接返回 NULL
  SELECT created_at INTO v_created_at
  FROM app_core.users
  WHERE id = p_user_id;

  IF NOT FOUND OR v_created_at IS NULL THEN
    RETURN NULL;
  END IF;

  IF pg_catalog.jsonb_typeof(v_rule -> 'eligible_since') = 'string'
     AND NULLIF(btrim(v_rule ->> 'eligible_since'), '') IS NOT NULL THEN
    BEGIN
      v_eligible_since := (v_rule ->> 'eligible_since')::timestamptz;
    EXCEPTION WHEN OTHERS THEN
      RETURN NULL;
    END;
    IF v_created_at < v_eligible_since THEN
      RETURN NULL;
    END IF;
  END IF;

  IF pg_catalog.jsonb_typeof(v_rule -> 'split_bps') <> 'number' THEN
    RETURN NULL;
  END IF;
  v_split_bps := floor((v_rule ->> 'split_bps')::numeric)::integer;
  IF v_split_bps < 0 OR v_split_bps > 10000 THEN
    RETURN NULL;
  END IF;

  v_salt := COALESCE(NULLIF(btrim(v_rule ->> 'salt'), ''), 'v1');

  -- 确定性哈希分桶：sha256(key:salt:user_id) 前 4 字节无符号整数 % 10000
  v_hash := pg_catalog.sha256(
    pg_catalog.convert_to(p_experiment_key || ':' || v_salt || ':' || p_user_id::text, 'UTF8')
  );
  v_bucket := (
      (pg_catalog.get_byte(v_hash, 0)::bigint << 24)
    + (pg_catalog.get_byte(v_hash, 1)::bigint << 16)
    + (pg_catalog.get_byte(v_hash, 2)::bigint << 8)
    +  pg_catalog.get_byte(v_hash, 3)::bigint
  ) % 10000;

  v_variant := CASE WHEN v_bucket < v_split_bps THEN 'treatment' ELSE 'control' END;

  IF COALESCE(p_persist, true) THEN
    INSERT INTO analytics.experiment_assignments (user_id, experiment_key, variant)
    VALUES (p_user_id, p_experiment_key, v_variant)
    ON CONFLICT (user_id, experiment_key) DO NOTHING;

    SELECT variant INTO v_variant
    FROM analytics.experiment_assignments
    WHERE user_id = p_user_id AND experiment_key = p_experiment_key;
  END IF;

  v_params := CASE
    WHEN pg_catalog.jsonb_typeof(v_rule #> ARRAY['params', v_variant]) = 'object'
      THEN v_rule #> ARRAY['params', v_variant]
    ELSE '{}'::jsonb
  END;

  RETURN pg_catalog.jsonb_build_object(
    'experiment_key', p_experiment_key,
    'variant', v_variant,
    'params', v_params,
    'overridden', false
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION billing.grant_bonus_credits(p_user_id uuid, p_credits numeric, p_entry_type text, p_reference_type text, p_reference_id text, p_metadata jsonb DEFAULT '{}'::jsonb, OUT o_ledger_id uuid, OUT o_wallet billing.user_wallets)
 RETURNS record
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_user_id IS NULL OR p_credits IS NULL OR p_credits <= 0 THEN
    RAISE EXCEPTION 'grant_bonus_credits: credits must be positive (user=%, credits=%)', p_user_id, p_credits
      USING ERRCODE = '22023';
  END IF;
  IF p_entry_type IS NULL OR p_reference_type IS NULL THEN
    RAISE EXCEPTION 'grant_bonus_credits: entry_type and reference_type are required'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO billing.user_wallets (user_id)
  VALUES (p_user_id)
  ON CONFLICT (user_id) DO NOTHING;

  -- 2026-12-09 起不再发专项：所有赠送记入通用（main），所有功能都能用。
  UPDATE billing.user_wallets
  SET
    main_credits = billing.user_wallets.main_credits + p_credits,
    updated_at = now()
  WHERE user_id = p_user_id
  RETURNING * INTO o_wallet;

  INSERT INTO billing.wallet_ledger (
    user_id, entry_type, amount, main_delta, bonus_delta,
    balance_main, balance_bonus, reference_type, reference_id, metadata
  ) VALUES (
    p_user_id, p_entry_type, p_credits, p_credits, 0,
    o_wallet.main_credits, o_wallet.bonus_credits, p_reference_type, p_reference_id,
    COALESCE(p_metadata, '{}'::jsonb)
  )
  RETURNING id INTO o_ledger_id;
END;
$function$
;

CREATE OR REPLACE FUNCTION billing.grant_vip_reward(p_user_id uuid, p_bonus numeric, p_main numeric, p_entry_type text, p_reference_type text, p_reference_id text, p_metadata jsonb, OUT o_ledger_id uuid, OUT o_wallet billing.user_wallets)
 RETURNS record
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_grant record;
BEGIN
  IF p_user_id IS NULL OR p_bonus IS NULL OR p_main IS NULL OR p_bonus < 0 OR p_main < 0
     OR p_bonus + p_main <= 0 OR p_bonus > 1000000 OR p_main > 1000000
     OR trunc(p_bonus) <> p_bonus OR trunc(p_main) <> p_main
     OR p_entry_type IS NULL OR p_entry_type NOT IN ('checkin_bonus', 'vip_bonus')
     OR p_reference_type IS NULL OR p_reference_id IS NULL THEN
    RAISE EXCEPTION 'Invalid VIP reward' USING ERRCODE = '22023';
  END IF;
  -- 调用方各自持有账户/订单锁并负责幂等（订单唯一键、签到北京日边界）。
  SELECT * INTO v_grant
  FROM billing.grant_bonus_credits(p_user_id, p_bonus + p_main, p_entry_type, p_reference_type,
    p_reference_id, p_metadata);
  o_ledger_id := v_grant.o_ledger_id;
  o_wallet := v_grant.o_wallet;
END;
$function$
;

CREATE OR REPLACE FUNCTION billing.grant_new_user_signup_bonus(p_user_id uuid)
 RETURNS billing.user_wallets
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'billing', 'public'
AS $function$
DECLARE
  v_wallet billing.user_wallets;
  v_bonus INTEGER;
  v_ledger_id UUID;
  v_grant RECORD;
  v_exp JSONB;
  v_exp_bonus INTEGER;
  v_metadata JSONB;
BEGIN
  SELECT COALESCE(
    floor(
      COALESCE(
        (
          SELECT NULLIF(value #>> '{}', '')::numeric
          FROM app_core.runtime_config
          WHERE key = 'miniapp_new_user_signup_bonus_credits'
        ),
        600
      )
    )::integer,
    600
  )
  INTO v_bonus;

  -- [EXP: exp_new_user_bonus] 新用户赠币 A/B 实验钩子（跑完可移除）
  v_exp := analytics.resolve_experiment_config(p_user_id, 'exp_new_user_bonus', true);
  IF v_exp IS NOT NULL AND jsonb_typeof(v_exp #> '{params,signup_bonus_credits}') = 'number' THEN
    v_exp_bonus := floor((v_exp #>> '{params,signup_bonus_credits}')::numeric)::integer;
    IF v_exp_bonus > 0 THEN
      v_bonus := v_exp_bonus;
    END IF;
  END IF;

  IF v_bonus <= 0 THEN
    RAISE EXCEPTION 'new user signup bonus must be positive: %', v_bonus
      USING ERRCODE = '22023';
  END IF;

  -- 仍要先锁钱包行：下面的幂等判定要在行锁内做。
  INSERT INTO billing.user_wallets (user_id)
  VALUES (p_user_id)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT *
  INTO v_wallet
  FROM billing.user_wallets
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF EXISTS (
    SELECT 1
    FROM billing.wallet_ledger
    WHERE user_id = p_user_id
      AND entry_type = 'adjustment'
      AND metadata ->> 'reason' = 'signup_bonus'
  ) THEN
    RETURN v_wallet;
  END IF;

  v_metadata := jsonb_build_object('reason', 'signup_bonus');
  IF v_exp IS NOT NULL THEN
    v_metadata := v_metadata || jsonb_build_object(
      'experiment_key', v_exp ->> 'experiment_key',
      'experiment_variant', v_exp ->> 'variant'
    );
  END IF;

  SELECT * INTO v_grant
  FROM billing.grant_bonus_credits(
    p_user_id, v_bonus, 'adjustment', 'signup_bonus', p_user_id::text,
    v_metadata
  );
  v_ledger_id := v_grant.o_ledger_id;
  v_wallet := v_grant.o_wallet;

  RETURN v_wallet;
END;
$function$
;

CREATE OR REPLACE FUNCTION features.claim_daily_checkin(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_claimed_at timestamptz := clock_timestamp();
  v_last_claimed_at timestamptz;
  v_created_at timestamptz;
  v_age_days integer;
  v_base integer := 0;
  v_vip integer := 0;
  v_total integer;
  v_main integer := 0;
  v_tier text;
  v_grant record;
  v_ledger_id uuid;
  v_wallet billing.user_wallets;
  v_membership billing.vip_memberships;
  v_vip_active boolean := false;
  v_vip_config jsonb;
  v_vip_version integer;
  v_new_user_credits integer;
  v_veteran_credits integer;
  v_vip_credits integer;
  v_fallback boolean := false;
  v_exp jsonb;
  v_exp_checkin integer;
  v_grant_meta jsonb;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'daily check-in user is required'
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(74210021, hashtext(p_user_id::text));

  SELECT created_at
  INTO v_created_at
  FROM app_core.users
  WHERE id = p_user_id
  FOR SHARE;

  IF NOT FOUND OR v_created_at IS NULL THEN
    RAISE EXCEPTION 'daily check-in user not found: %', p_user_id
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_membership
  FROM billing.vip_memberships
  WHERE user_id = p_user_id
  FOR UPDATE;

  -- Check the business date after waiting for account/membership locks.
  v_claimed_at := clock_timestamp();
  v_vip_active := FOUND AND v_membership.valid_until > v_claimed_at;

  SELECT claimed_at
  INTO v_last_claimed_at
  FROM features.daily_checkins
  WHERE user_id = p_user_id
  ORDER BY claimed_at DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND AND v_last_claimed_at >= (date_trunc('day', v_claimed_at AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai') THEN
    RAISE EXCEPTION 'daily check-in is not ready: %', p_user_id
      USING ERRCODE = 'P0001';
  END IF;

  v_age_days := floor(EXTRACT(EPOCH FROM (v_claimed_at - v_created_at)) / 86400.0)::integer;
  IF v_age_days < 0 THEN
    v_age_days := 0;
  END IF;

  SELECT COALESCE(
    floor(
      COALESCE(
        (
          SELECT NULLIF(value #>> '{}', '')::numeric
          FROM app_core.runtime_config
          WHERE key = 'miniapp_checkin_new_user_credits'
        ),
        60
      )
    )::integer,
    60
  )
  INTO v_new_user_credits;

  SELECT COALESCE(
    floor(
      COALESCE(
        (
          SELECT NULLIF(value #>> '{}', '')::numeric
          FROM app_core.runtime_config
          WHERE key = 'miniapp_checkin_veteran_credits'
        ),
        15
      )
    )::integer,
    15
  )
  INTO v_veteran_credits;

  SELECT value, version
  INTO v_vip_config, v_vip_version
  FROM app_core.runtime_config
  WHERE key = 'vip_checkin_bonus_config';

  BEGIN
    PERFORM admin.validate_vip_checkin_bonus_config(v_vip_config);
    IF jsonb_typeof(v_vip_config) = 'number' THEN
      v_vip_credits := (v_vip_config #>> '{}')::integer;
    ELSE
      v_main := CASE WHEN v_vip_active THEN (v_vip_config->>'main_credits')::integer ELSE 0 END;
      v_vip_credits := (v_vip_config->>'bonus_credits')::integer + (v_vip_config->>'main_credits')::integer;
    END IF;
  EXCEPTION WHEN invalid_parameter_value THEN
    v_fallback := true;
    v_vip_credits := 150;
    v_main := 0;
  END;

  IF v_vip_active THEN
    v_tier := 'vip';
    v_base := 0;
    v_vip := v_vip_credits;
  ELSIF v_age_days <= 14 THEN
    v_tier := 'new_user';
    -- [EXP: exp_new_user_bonus] 新手签到 A/B 实验钩子（跑完可移除）
    v_exp := analytics.resolve_experiment_config(p_user_id, 'exp_new_user_bonus', true);
    IF v_exp IS NOT NULL AND pg_catalog.jsonb_typeof(v_exp #> '{params,checkin_new_user_credits}') = 'number' THEN
      v_exp_checkin := floor((v_exp #>> '{params,checkin_new_user_credits}')::numeric)::integer;
      IF v_exp_checkin > 0 THEN
        v_new_user_credits := v_exp_checkin;
      END IF;
    END IF;
    v_base := v_new_user_credits;
    v_vip := 0;
  ELSE
    v_tier := 'veteran';
    v_base := v_veteran_credits;
    v_vip := 0;
  END IF;

  v_total := v_base + v_vip;
  IF v_total <= 0 THEN
    RAISE EXCEPTION 'daily check-in reward must be positive: %', v_total
      USING ERRCODE = '22023';
  END IF;

  v_grant_meta := jsonb_build_object(
    'claimed_at', v_claimed_at,
    'base_reward_credits', v_base,
    'vip_reward_credits', v_vip,
    'reward_tier', v_tier,
    'registration_age_days', v_age_days,
    'vip_active', v_vip_active,
    'vip_valid_until', CASE WHEN v_vip_active THEN v_membership.valid_until ELSE NULL END,
    'vip_checkin_config_version', v_vip_version,
    'vip_checkin_config_fallback', v_fallback
  );
  IF v_exp IS NOT NULL THEN
    v_grant_meta := v_grant_meta || jsonb_build_object(
      'experiment_key', v_exp ->> 'experiment_key',
      'experiment_variant', v_exp ->> 'variant'
    );
  END IF;

  SELECT * INTO v_grant
  FROM billing.grant_vip_reward(
    p_user_id,
    v_total - v_main,
    v_main,
    'checkin_bonus',
    'daily_checkin',
    p_user_id::text,
    v_grant_meta
  );
  v_ledger_id := v_grant.o_ledger_id;
  v_wallet := v_grant.o_wallet;

  INSERT INTO features.daily_checkins (
    user_id,
    reward_credits,
    claimed_at
  ) VALUES (
    p_user_id,
    v_total,
    v_claimed_at
  );

  RETURN jsonb_build_object(
    'wallet', to_jsonb(v_wallet),
    'checkin', jsonb_build_object(
      'claimed_at', v_claimed_at,
      'next_claim_at', (date_trunc('day', v_claimed_at AT TIME ZONE 'Asia/Shanghai') + interval '1 day') AT TIME ZONE 'Asia/Shanghai',
      'reward_credits', v_total,
      'main_reward_credits', v_main,
      'bonus_reward_credits', v_total - v_main,
      'base_reward_credits', v_base,
      'vip_reward_credits', v_vip,
      'vip_active', v_vip_active,
      'reward_tier', v_tier,
      'registration_age_days', v_age_days,
      'wallet_ledger_id', v_ledger_id,
      'vip_checkin_config_version', v_vip_version,
      'vip_checkin_config_fallback', v_fallback
    )
  );
END;
$function$
;

-- 生产权限
REVOKE ALL ON FUNCTION billing.grant_new_user_signup_bonus(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing.grant_new_user_signup_bonus(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION features.claim_daily_checkin(uuid) TO service_role, anon, authenticated;
