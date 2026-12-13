-- Domain: billing / features（注册送币、每日签到）
--
-- 实验 exp_new_user_bonus（注册送币与新手签到收薄）11-30 开跑、已关闭（growth_experiments 里 enabled=false），
-- 关闭后两个函数里的实验钩子 analytics.resolve_experiment_config(...) 恒返回 NULL，发放走默认配置。
-- 本迁移删掉这两处钩子，发放金额、流水 metadata、签到返回值与关闭时完全一致：
--   - billing.grant_new_user_signup_bonus(uuid)：按 miniapp_new_user_signup_bonus_credits（默认 600）发放
--   - features.claim_daily_checkin(uuid)：新手档按 miniapp_checkin_new_user_credits（默认 60）
-- 其余逻辑、属主、权限、search_path、SECURITY DEFINER 不变（CREATE OR REPLACE 保留 ACL）。
-- 执行前核对两个函数的现行原文 md5：必须是审核过的生产原文或本迁移的新文本，否则拒绝执行；重跑无变化。
-- analytics.resolve_experiment_config 与 experiment_assignments 历史分组保留（其他实验仍在用）。
--
-- 执行：TEST → 生产。无锁表、无数据变更；与应用发布顺序无关。
-- 回滚：从 fixtures/remove_new_user_bonus_hooks_baseline.sql 取两个函数的旧原文另写迁移重建，不改本文件。
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $guard$
DECLARE
  v_signup text := md5(replace(pg_get_functiondef('billing.grant_new_user_signup_bonus(uuid)'::regprocedure), chr(13), ''));
  v_checkin text := md5(replace(pg_get_functiondef('features.claim_daily_checkin(uuid)'::regprocedure), chr(13), ''));
BEGIN
  IF v_signup NOT IN ('19119ebfadb3ace6cc7bdfc0f6e67e13', 'c5972acfe886913038b51d9cf540765e') THEN
    RAISE EXCEPTION 'billing.grant_new_user_signup_bonus differs from the reviewed production text (md5 %)', v_signup;
  END IF;
  IF v_checkin NOT IN ('a2882d7956ad9f7fe00aabdd41cbd0a7', '79e0b3c057430c7576271653538d8083') THEN
    RAISE EXCEPTION 'features.claim_daily_checkin differs from the reviewed production text (md5 %)', v_checkin;
  END IF;
END
$guard$;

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

  SELECT * INTO v_grant
  FROM billing.grant_bonus_credits(
    p_user_id, v_bonus, 'adjustment', 'signup_bonus', p_user_id::text,
    jsonb_build_object('reason', 'signup_bonus')
  );
  v_ledger_id := v_grant.o_ledger_id;
  v_wallet := v_grant.o_wallet;

  RETURN v_wallet;
END;
$function$;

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
$function$;

COMMIT;
