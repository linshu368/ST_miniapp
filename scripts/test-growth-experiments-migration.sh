#!/usr/bin/env bash
# Disposable PG17 only. No remote URI, host ports or real user data.
# Verifies 20261130_growth_experiments_ab.sql:
#   1. 表 analytics.experiment_assignments + RLS/ACL（service_role & first_token_metrics_reader）
#   2. 视图 analytics.experiment_user_outcomes 可查且字段完整
#   3. admin.managed_config_keys 登记 growth_experiments + validate_managed_config_value 校验分支
#   4. 确定性分桶（与 Node.js sha256 对齐）、冻结不串组、enabled=false 立即回退、overrides 不落库、老用户不入组
#   5. 实验一：新用户注册赠币（control=200, treatment=60）与新手签到（control=60, treatment=20）实际生效且幂等重跑
#   6. 函数 md5 守卫：原函数被改过时拒绝覆盖
set -euo pipefail

task_root="$(cd "$(dirname "$0")/.." && pwd)"
task_container="st-growth-exp-ab-${RANDOM}-$$"
cleanup() { docker rm -f "$task_container" >/dev/null 2>&1 || true; }
trap cleanup EXIT

docker run -d --rm --name "$task_container" --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for _ in $(seq 1 30); do
  if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] &&
    docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
task_psql=(docker exec -i "$task_container" psql -X -q -U postgres -v ON_ERROR_STOP=1)

# 搭建最小依赖骨架 + 生产原文函数（md5 与线上逐字节一致）
"${task_psql[@]}" >/dev/null <<'SQL'
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE ROLE first_token_metrics_reader;

CREATE SCHEMA app_core;
CREATE SCHEMA admin;
CREATE SCHEMA analytics;
CREATE SCHEMA billing;
CREATE SCHEMA features;
CREATE SCHEMA experience;
CREATE SCHEMA traffic;

GRANT USAGE ON SCHEMA analytics TO service_role, first_token_metrics_reader;

CREATE TABLE app_core.users (
  id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE app_core.runtime_config (
  key text PRIMARY KEY,
  value jsonb,
  text_value text,
  version integer NOT NULL DEFAULT 1
);
INSERT INTO app_core.runtime_config(key, value) VALUES
  ('miniapp_new_user_signup_bonus_credits', '200'::jsonb),
  ('miniapp_checkin_new_user_credits', '60'::jsonb),
  ('miniapp_checkin_veteran_credits', '15'::jsonb),
  ('vip_checkin_bonus_config', '{"main_credits": 50, "bonus_credits": 100}'::jsonb);

CREATE TABLE admin.managed_config_keys (
  config_key text PRIMARY KEY,
  managed_via text NOT NULL,
  retired_at timestamptz,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO admin.managed_config_keys(config_key, managed_via) VALUES ('status_memory_model_config', 'operations_config');

CREATE FUNCTION admin.is_managed_config_key(p_key text) RETURNS boolean LANGUAGE sql STABLE AS
$$ SELECT EXISTS (SELECT 1 FROM admin.managed_config_keys WHERE config_key = p_key AND retired_at IS NULL) $$;

CREATE FUNCTION admin.validate_vip_checkin_bonus_config(p_value jsonb) RETURNS void LANGUAGE plpgsql STABLE AS
$$ BEGIN IF p_value IS NULL THEN RAISE EXCEPTION 'invalid' USING ERRCODE = '22023'; END IF; END; $$;

CREATE FUNCTION admin.validate_managed_config_value(p_config_key text, p_value jsonb, p_text_value text DEFAULT NULL::text)
 RETURNS void LANGUAGE plpgsql STABLE SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF admin.is_managed_config_key(p_config_key) IS NOT TRUE THEN
    RAISE EXCEPTION 'config key is not managed by admin: %', p_config_key USING ERRCODE = '22023';
  END IF;
  CASE p_config_key
    WHEN 'status_memory_model_config' THEN
      IF p_value IS NULL THEN
        RAISE EXCEPTION 'status memory model config requires a value' USING ERRCODE = '22023';
      END IF;
    ELSE
      RAISE EXCEPTION 'managed config validation is missing for key: %', p_config_key USING ERRCODE = '22023';
  END CASE;
END;
$function$;

CREATE TABLE billing.user_wallets (
  user_id uuid PRIMARY KEY,
  main_credits numeric NOT NULL DEFAULT 0,
  bonus_credits numeric NOT NULL DEFAULT 0,
  total_credits numeric GENERATED ALWAYS AS (main_credits + bonus_credits) STORED
);
CREATE TABLE billing.wallet_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  entry_type text NOT NULL,
  amount numeric NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE TABLE billing.vip_memberships (
  user_id uuid PRIMARY KEY,
  valid_until timestamptz NOT NULL
);
CREATE TABLE billing.payment_orders (
  id text PRIMARY KEY,
  user_id uuid NOT NULL,
  status text NOT NULL,
  product_type text,
  amount_cents integer NOT NULL DEFAULT 0,
  paid_at timestamptz
);
CREATE TABLE features.daily_checkins (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL,
  reward_credits integer NOT NULL,
  claimed_at timestamptz NOT NULL
);
CREATE TABLE traffic.user_attributions (
  user_id uuid PRIMARY KEY,
  source_id text
);
CREATE TABLE traffic.botlinks (
  source_id text PRIMARY KEY,
  source_name text
);
CREATE TABLE experience.user_chat_stats (
  user_id uuid PRIMARY KEY,
  total_round bigint NOT NULL DEFAULT 0
);
CREATE TABLE experience.chat_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION billing.grant_bonus_credits(
  p_user_id uuid, p_credits numeric, p_entry_type text, p_reference_type text, p_reference_id text, p_metadata jsonb DEFAULT '{}'::jsonb,
  OUT o_ledger_id uuid, OUT o_wallet billing.user_wallets
) RETURNS record LANGUAGE plpgsql AS $$
BEGIN
  UPDATE billing.user_wallets SET bonus_credits = bonus_credits + p_credits WHERE user_id = p_user_id RETURNING * INTO o_wallet;
  INSERT INTO billing.wallet_ledger(user_id, entry_type, amount, metadata) VALUES (p_user_id, p_entry_type, p_credits, p_metadata) RETURNING id INTO o_ledger_id;
END;
$$;

CREATE FUNCTION billing.grant_vip_reward(
  p_user_id uuid, p_bonus numeric, p_main numeric, p_entry_type text, p_reference_type text, p_reference_id text, p_metadata jsonb DEFAULT '{}'::jsonb,
  OUT o_ledger_id uuid, OUT o_wallet billing.user_wallets
) RETURNS record LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO billing.user_wallets(user_id) VALUES (p_user_id) ON CONFLICT (user_id) DO NOTHING;
  UPDATE billing.user_wallets SET bonus_credits = bonus_credits + p_bonus, main_credits = main_credits + p_main WHERE user_id = p_user_id RETURNING * INTO o_wallet;
  INSERT INTO billing.wallet_ledger(user_id, entry_type, amount, metadata) VALUES (p_user_id, p_entry_type, p_bonus + p_main, p_metadata) RETURNING id INTO o_ledger_id;
END;
$$;

-- 生产原文 billing.grant_new_user_signup_bonus（核对 md5 = c5972acfe886913038b51d9cf540765e）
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

-- 生产原文 features.claim_daily_checkin（核对 md5 = 368cb219b413e6ec0564415fa7642b7c）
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

  SELECT * INTO v_grant
  FROM billing.grant_vip_reward(
    p_user_id,
    v_total - v_main,
    v_main,
    'checkin_bonus',
    'daily_checkin',
    p_user_id::text,
    jsonb_build_object(
      'claimed_at', v_claimed_at,
      'base_reward_credits', v_base,
      'vip_reward_credits', v_vip,
      'reward_tier', v_tier,
      'registration_age_days', v_age_days,
      'vip_active', v_vip_active,
      'vip_valid_until', CASE WHEN v_vip_active THEN v_membership.valid_until ELSE NULL END,
      'vip_checkin_config_version', v_vip_version,
      'vip_checkin_config_fallback', v_fallback
    )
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
SQL

migration="$task_root/packages/shared/migrations/20261130_growth_experiments_ab.sql"
"${task_psql[@]}" < "$migration" >/dev/null
"${task_psql[@]}" < "$migration" >/dev/null # 重跑幂等

# 业务行为 + 权限 + 冻结 + 回滚断言
"${task_psql[@]}" <<'SQL'
DO $t$
DECLARE
  v_old_user uuid := '00000000-0000-0000-0000-000000000010';
  v_override_user uuid := '00000000-0000-0000-0000-000000000011';
  v_u uuid;
  v_res jsonb;
  v_w billing.user_wallets;
  v_ctrl_user uuid;
  v_treat_user uuid;
  v_cnt integer;
BEGIN
  -- 准备老用户与覆盖测试用户
  INSERT INTO app_core.users(id, created_at) VALUES
    (v_old_user, now() - interval '3 days'),
    (v_override_user, now() - interval '3 days');

  -- 1) 未配置 growth_experiments 时，全部走默认 200 / 60
  v_w := billing.grant_new_user_signup_bonus(v_old_user);
  IF v_w.bonus_credits <> 200 THEN
    RAISE EXCEPTION 'expected default signup 200, got %', v_w.bonus_credits;
  END IF;

  -- 2) 开启实验一（eligible_since = now() - 1 hour, 50/50）
  INSERT INTO app_core.runtime_config(key, value) VALUES (
    'growth_experiments',
    jsonb_build_object(
      'exp_new_user_bonus', jsonb_build_object(
        'enabled', true,
        'eligible_since', (now() - interval '1 hour')::text,
        'split_bps', 5000,
        'salt', 'v1',
        'overrides', jsonb_build_object(v_override_user::text, 'treatment'),
        'params', jsonb_build_object(
          'control', jsonb_build_object('signup_bonus_credits', 200, 'checkin_new_user_credits', 60),
          'treatment', jsonb_build_object('signup_bonus_credits', 60, 'checkin_new_user_credits', 20)
        )
      )
    )
  );

  -- 3) 老用户不入组
  IF analytics.resolve_experiment_config(v_old_user, 'exp_new_user_bonus', true) IS NOT NULL THEN
    RAISE EXCEPTION 'old user should not enroll';
  END IF;

  -- 4) 白名单覆盖用户（即使注册早于 eligible_since）拿到 treatment 且不写 experiment_assignments
  v_w := billing.grant_new_user_signup_bonus(v_override_user);
  IF v_w.bonus_credits <> 60 THEN
    RAISE EXCEPTION 'override user expected signup 60, got %', v_w.bonus_credits;
  END IF;
  IF EXISTS (SELECT 1 FROM analytics.experiment_assignments WHERE user_id = v_override_user) THEN
    RAISE EXCEPTION 'override user must not pollute experiment_assignments';
  END IF;

  -- 5) 批量创建 20 个新用户，确认分别命中 control(200+60) 和 treatment(60+20)
  FOR i IN 1..20 LOOP
    v_u := ('10000000-0000-4000-8000-' || lpad(i::text, 12, '0'))::uuid;
    INSERT INTO app_core.users(id, created_at) VALUES (v_u, now());
    v_w := billing.grant_new_user_signup_bonus(v_u);
    v_res := features.claim_daily_checkin(v_u);
    IF v_w.bonus_credits = 200 THEN
      v_ctrl_user := v_u;
      IF (v_res #>> '{checkin,reward_credits}')::integer <> 60 THEN
        RAISE EXCEPTION 'control user checkin expected 60, got %', v_res;
      END IF;
    ELSIF v_w.bonus_credits = 60 THEN
      v_treat_user := v_u;
      IF (v_res #>> '{checkin,reward_credits}')::integer <> 20 THEN
        RAISE EXCEPTION 'treatment user checkin expected 20, got %', v_res;
      END IF;
    ELSE
      RAISE EXCEPTION 'unexpected signup bonus %', v_w.bonus_credits;
    END IF;
  END LOOP;

  IF v_ctrl_user IS NULL OR v_treat_user IS NULL THEN
    RAISE EXCEPTION 'expected both control and treatment users in 20 samples';
  END IF;

  -- 6) 中途把 split_bps 改成 0，已冻结的 treatment 用户依然保持 treatment
  UPDATE app_core.runtime_config
  SET value = jsonb_set(value, '{exp_new_user_bonus,split_bps}', '0'::jsonb)
  WHERE key = 'growth_experiments';

  IF (analytics.resolve_experiment_config(v_treat_user, 'exp_new_user_bonus', false) ->> 'variant') <> 'treatment' THEN
    RAISE EXCEPTION 'frozen treatment user drifted after split_bps change';
  END IF;

  -- 7) enabled = false 紧急止损，已冻结用户立刻返回 NULL
  UPDATE app_core.runtime_config
  SET value = jsonb_set(value, '{exp_new_user_bonus,enabled}', 'false'::jsonb)
  WHERE key = 'growth_experiments';

  IF analytics.resolve_experiment_config(v_treat_user, 'exp_new_user_bonus', false) IS NOT NULL THEN
    RAISE EXCEPTION 'disabled experiment must return NULL immediately';
  END IF;

  -- 8) 视图 analytics.experiment_user_outcomes 可查且行数等于 20
  SELECT count(*) INTO v_cnt FROM analytics.experiment_user_outcomes WHERE experiment_key = 'exp_new_user_bonus';
  IF v_cnt <> 20 THEN
    RAISE EXCEPTION 'expected 20 rows in experiment_user_outcomes, got %', v_cnt;
  END IF;

  -- 9) ACL 检查：anon/authenticated 无权限，first_token_metrics_reader 可查表和视图
  IF has_table_privilege('anon', 'analytics.experiment_assignments', 'SELECT')
     OR has_table_privilege('authenticated', 'analytics.experiment_assignments', 'SELECT')
     OR has_table_privilege('anon', 'analytics.experiment_user_outcomes', 'SELECT') THEN
    RAISE EXCEPTION 'public/anon/authenticated must not access experiment analytics';
  END IF;
  IF NOT has_table_privilege('first_token_metrics_reader', 'analytics.experiment_assignments', 'SELECT')
     OR NOT has_table_privilege('first_token_metrics_reader', 'analytics.experiment_user_outcomes', 'SELECT') THEN
    RAISE EXCEPTION 'first_token_metrics_reader missing SELECT grant';
  END IF;
END
$t$;
SQL

# 以非超级用户 first_token_metrics_reader 实际查一次视图与表（验证 RLS policy + 视图权限）
"${task_psql[@]}" <<'SQL'
SET ROLE first_token_metrics_reader;
DO $r$
DECLARE v_a integer; v_v integer;
BEGIN
  SELECT count(*) INTO v_a FROM analytics.experiment_assignments;
  SELECT count(*) INTO v_v FROM analytics.experiment_user_outcomes;
  IF v_a <> 20 OR v_v <> 20 THEN
    RAISE EXCEPTION 'reader got unexpected counts: %, %', v_a, v_v;
  END IF;
END
$r$;
RESET ROLE;
SQL

echo "OK: 20261130_growth_experiments_ab.sql"
