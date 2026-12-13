-- 20261209_gifts_to_main_wallet.sql 的本地验证底座：生产 2026-12-09 的表结构（列、默认值、CHECK、唯一索引，
-- 不含外键）与迁移前的函数原文（pg_get_functiondef 只读采集）。只用于一次性本地库，不连任何远端。
CREATE SCHEMA IF NOT EXISTS app_core;
CREATE SCHEMA IF NOT EXISTS billing;
CREATE SCHEMA IF NOT EXISTS features;
CREATE SCHEMA IF NOT EXISTS analytics;
CREATE SCHEMA IF NOT EXISTS admin;

CREATE TABLE analytics.drama_survey_responses (survey_key text NOT NULL, user_id uuid NOT NULL, status text NOT NULL, open_reasons text[] DEFAULT '{}'::text[] NOT NULL, open_other_text text, watch_reasons text[] DEFAULT '{}'::text[] NOT NULL, watch_other_text text, comment text, platform text, engaged_dramas integer, max_episode integer, reward_credits integer, wallet_ledger_id uuid, created_at timestamp with time zone DEFAULT now() NOT NULL, submitted_at timestamp with time zone);
CREATE TABLE analytics.experiment_assignments (user_id uuid NOT NULL, experiment_key text NOT NULL, variant text NOT NULL, assigned_at timestamp with time zone DEFAULT now() NOT NULL);
CREATE TABLE app_core.runtime_config (key text NOT NULL, value jsonb, description text, version integer DEFAULT 1, updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL, text_value text);
CREATE TABLE app_core.users (id uuid DEFAULT gen_random_uuid() NOT NULL, tg_id text, created_at timestamp with time zone DEFAULT now() NOT NULL, updated_at timestamp with time zone DEFAULT now() NOT NULL, tg_username text, tg_first_name text, tg_last_name text, tg_avatar_url text, display_name text, custom_avatar_url text, origin_surface text DEFAULT 'telegram'::text NOT NULL);
CREATE TABLE billing.character_creator_reward_balances (creator_user_id uuid NOT NULL, outstanding_debt numeric(14,1) DEFAULT 0 NOT NULL, updated_at timestamp with time zone DEFAULT now() NOT NULL);
CREATE TABLE billing.character_creator_rewards (charge_key uuid NOT NULL, character_id uuid NOT NULL, creator_user_id uuid NOT NULL, payer_user_id uuid NOT NULL, charged_amount numeric(14,1) NOT NULL, reward_rate numeric NOT NULL, reward_amount numeric(14,1) NOT NULL, debt_offset_amount numeric(14,1) DEFAULT 0 NOT NULL, credited_amount numeric(14,1) NOT NULL, grant_ledger_id uuid, reversal_recovered_amount numeric(14,1) DEFAULT 0 NOT NULL, reversal_debt_amount numeric(14,1) DEFAULT 0 NOT NULL, reversal_ledger_id uuid, reversed_at timestamp with time zone, created_at timestamp with time zone DEFAULT now() NOT NULL);
CREATE TABLE billing.payment_orders (id text NOT NULL, user_id uuid NOT NULL, status text DEFAULT 'pending'::text NOT NULL, payment_type text NOT NULL, amount_cents integer NOT NULL, credits_amount integer NOT NULL, bonus_credits integer DEFAULT 0 NOT NULL, provider_transaction_id text, credits_added boolean DEFAULT false NOT NULL, created_at timestamp with time zone DEFAULT now() NOT NULL, expires_at timestamp with time zone NOT NULL, paid_at timestamp with time zone, settled_by text, product_type text DEFAULT 'credits'::text NOT NULL, product_id text, vip_duration_days integer, vip_bonus_credits integer, fulfillment_applied boolean DEFAULT false NOT NULL, vip_valid_until timestamp with time zone, vip_bonus_main_credits integer DEFAULT 0 NOT NULL);
CREATE TABLE billing.usage_charges (id uuid NOT NULL, user_id uuid NOT NULL, kind text NOT NULL, subject_id uuid, status text NOT NULL, billing_mode text, wallet_policy text, quoted_credits numeric(14,1), charged_credits numeric(14,1) DEFAULT 0 NOT NULL, debit_ledger_id uuid, refund_ledger_id uuid, generation_id text, quote jsonb DEFAULT '{}'::jsonb NOT NULL, settled_at timestamp with time zone, created_at timestamp with time zone DEFAULT now() NOT NULL, updated_at timestamp with time zone DEFAULT now() NOT NULL, reserved_main_credits numeric(14,1) DEFAULT 0 NOT NULL, reserved_bonus_credits numeric(14,1) DEFAULT 0 NOT NULL);
CREATE TABLE billing.user_wallets (user_id uuid NOT NULL, main_credits numeric(14,1) DEFAULT 0 NOT NULL, bonus_credits numeric(14,1) DEFAULT 0 NOT NULL, created_at timestamp with time zone DEFAULT now() NOT NULL, updated_at timestamp with time zone DEFAULT now() NOT NULL, first_paid_at timestamp with time zone, last_paid_at timestamp with time zone, total_paid_amount numeric(12,2) DEFAULT 0 NOT NULL, total_credits numeric(14,1) GENERATED ALWAYS AS ((main_credits + bonus_credits)) STORED);
CREATE TABLE billing.vip_memberships (user_id uuid NOT NULL, valid_from timestamp with time zone NOT NULL, valid_until timestamp with time zone NOT NULL, last_plan_id text NOT NULL, version bigint DEFAULT 1 NOT NULL, created_at timestamp with time zone DEFAULT now() NOT NULL, updated_at timestamp with time zone DEFAULT now() NOT NULL);
CREATE TABLE billing.vip_purchase_grants (order_id text NOT NULL, user_id uuid NOT NULL, plan_id text NOT NULL, amount_cents integer NOT NULL, duration_days integer NOT NULL, bonus_credits integer NOT NULL, previous_valid_until timestamp with time zone, new_valid_from timestamp with time zone NOT NULL, new_valid_until timestamp with time zone NOT NULL, granted_at timestamp with time zone DEFAULT now() NOT NULL, bonus_main_credits integer DEFAULT 0 NOT NULL);
CREATE TABLE billing.wallet_ledger (id uuid DEFAULT gen_random_uuid() NOT NULL, user_id uuid NOT NULL, entry_type text NOT NULL, amount numeric(14,1) NOT NULL, main_delta numeric(14,1) DEFAULT 0 NOT NULL, bonus_delta numeric(14,1) DEFAULT 0 NOT NULL, balance_main numeric(14,1) NOT NULL, balance_bonus numeric(14,1) NOT NULL, reference_type text, reference_id text, metadata jsonb DEFAULT '{}'::jsonb NOT NULL, created_at timestamp with time zone DEFAULT now() NOT NULL, debit_key text);
CREATE TABLE features.daily_checkins (id uuid DEFAULT gen_random_uuid() NOT NULL, user_id uuid NOT NULL, reward_credits integer NOT NULL, claimed_at timestamp with time zone DEFAULT now() NOT NULL);

ALTER TABLE app_core.users ADD CONSTRAINT users_pkey PRIMARY KEY (id);
ALTER TABLE app_core.runtime_config ADD CONSTRAINT runtime_config_pkey PRIMARY KEY (key);
ALTER TABLE billing.user_wallets ADD CONSTRAINT user_wallets_bonus_credits_check CHECK ((bonus_credits >= (0)::numeric));
ALTER TABLE billing.user_wallets ADD CONSTRAINT user_wallets_main_credits_check CHECK ((main_credits >= (0)::numeric));
ALTER TABLE billing.user_wallets ADD CONSTRAINT user_wallets_pkey PRIMARY KEY (user_id);
ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_amount_check CHECK ((amount <> (0)::numeric));
ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_balance_bonus_check CHECK ((balance_bonus >= (0)::numeric));
ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_balance_main_check CHECK ((balance_main >= (0)::numeric));
ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_entry_type_check CHECK (((entry_type = ANY (ARRAY['recharge'::text, 'chat_debit'::text, 'refund'::text, 'adjustment'::text, 'checkin_bonus'::text, 'wish_reward'::text, 'invite_reward'::text, 'community_reward'::text, 'image_generation'::text, 'vip_bonus'::text, 'image_plaza_generation'::text, 'image_plaza_share_reward'::text])) OR (entry_type = ANY (ARRAY['creator_reward'::text, 'creator_reward_reversal'::text])) OR (entry_type = 'survey_reward'::text) OR (entry_type = ANY (ARRAY['media_plaza_video_reserve'::text, 'media_plaza_video_refund'::text])) OR (entry_type = 'status_refresh'::text) OR (entry_type = 'novel_unlock'::text))) NOT VALID;
ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_pkey PRIMARY KEY (id);
ALTER TABLE billing.payment_orders ADD CONSTRAINT payment_orders_amount_cents_check CHECK ((amount_cents > 0));
ALTER TABLE billing.payment_orders ADD CONSTRAINT payment_orders_bonus_credits_check CHECK ((bonus_credits >= 0));
ALTER TABLE billing.payment_orders ADD CONSTRAINT payment_orders_credits_amount_check CHECK ((credits_amount >= 0));
ALTER TABLE billing.payment_orders ADD CONSTRAINT payment_orders_payment_type_check CHECK ((payment_type = ANY (ARRAY['alipay'::text, 'wxpay'::text])));
ALTER TABLE billing.payment_orders ADD CONSTRAINT payment_orders_pkey PRIMARY KEY (id);
ALTER TABLE billing.payment_orders ADD CONSTRAINT payment_orders_product_snapshot_check CHECK ((((product_type = 'credits'::text) AND (vip_duration_days IS NULL) AND (vip_bonus_credits IS NULL) AND (vip_valid_until IS NULL)) OR ((product_type = 'vip'::text) AND (credits_amount = 0) AND (bonus_credits = 0) AND (product_id = ANY (ARRAY['week'::text, 'month'::text])) AND ((amount_cents >= 1) AND (amount_cents <= 1000000)) AND ((vip_duration_days >= 1) AND (vip_duration_days <= 3660)) AND (((product_id = 'week'::text) AND (COALESCE(vip_bonus_credits, 0) = 0)) OR ((product_id = 'month'::text) AND ((vip_bonus_credits >= 0) AND (vip_bonus_credits <= 1000000)))))));
ALTER TABLE billing.payment_orders ADD CONSTRAINT payment_orders_product_type_check CHECK ((product_type = ANY (ARRAY['credits'::text, 'vip'::text])));
ALTER TABLE billing.payment_orders ADD CONSTRAINT payment_orders_settled_by_check CHECK ((settled_by = ANY (ARRAY['webhook'::text, 'return'::text, 'query'::text, 'cron'::text])));
ALTER TABLE billing.payment_orders ADD CONSTRAINT payment_orders_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'completed'::text, 'expired'::text, 'failed'::text])));
ALTER TABLE billing.payment_orders ADD CONSTRAINT payment_orders_vip_main_reward_check CHECK ((((vip_bonus_main_credits >= 0) AND (vip_bonus_main_credits <= 1000000)) AND ((product_type = 'vip'::text) OR (vip_bonus_main_credits = 0)) AND ((product_id IS DISTINCT FROM 'week'::text) OR (vip_bonus_main_credits = 0))));
ALTER TABLE billing.vip_purchase_grants ADD CONSTRAINT vip_purchase_grants_main_reward_check CHECK ((((bonus_main_credits >= 0) AND (bonus_main_credits <= 1000000)) AND ((plan_id <> 'week'::text) OR (bonus_main_credits = 0))));
ALTER TABLE billing.vip_purchase_grants ADD CONSTRAINT vip_purchase_grants_pkey PRIMARY KEY (order_id);
ALTER TABLE billing.vip_purchase_grants ADD CONSTRAINT vip_purchase_grants_terms_check CHECK ((((amount_cents >= 1) AND (amount_cents <= 1000000)) AND ((bonus_credits >= 0) AND (bonus_credits <= 1000000)) AND (((plan_id = 'week'::text) AND (bonus_credits = 0)) OR (plan_id = 'month'::text))));
ALTER TABLE billing.vip_purchase_grants ADD CONSTRAINT vip_purchase_grants_until_after_from_check CHECK ((new_valid_until > new_valid_from));
ALTER TABLE billing.vip_memberships ADD CONSTRAINT vip_memberships_pkey PRIMARY KEY (user_id);
ALTER TABLE billing.vip_memberships ADD CONSTRAINT vip_memberships_valid_until_after_from_check CHECK ((valid_until > valid_from));
ALTER TABLE features.daily_checkins ADD CONSTRAINT daily_checkins_pkey PRIMARY KEY (id);
ALTER TABLE features.daily_checkins ADD CONSTRAINT daily_checkins_reward_credits_check CHECK ((reward_credits > 0));
ALTER TABLE billing.character_creator_rewards ADD CONSTRAINT character_creator_rewards_check1 CHECK ((reward_amount = round((charged_amount * reward_rate), 1)));
ALTER TABLE billing.character_creator_rewards ADD CONSTRAINT character_creator_rewards_check2 CHECK (((credited_amount + debt_offset_amount) = reward_amount));
ALTER TABLE billing.character_creator_rewards ADD CONSTRAINT character_creator_rewards_check3 CHECK ((((reversed_at IS NULL) AND (reversal_recovered_amount = (0)::numeric) AND (reversal_debt_amount = (0)::numeric)) OR ((reversed_at IS NOT NULL) AND ((reversal_recovered_amount + reversal_debt_amount) = reward_amount))));
ALTER TABLE billing.character_creator_rewards ADD CONSTRAINT character_creator_rewards_reversal_debt_amount_check CHECK ((reversal_debt_amount >= (0)::numeric));
ALTER TABLE billing.character_creator_rewards ADD CONSTRAINT character_creator_rewards_reversal_recovered_amount_check CHECK ((reversal_recovered_amount >= (0)::numeric));
ALTER TABLE billing.character_creator_rewards ADD CONSTRAINT character_creator_rewards_pkey PRIMARY KEY (charge_key);
ALTER TABLE billing.character_creator_reward_balances ADD CONSTRAINT character_creator_reward_balances_outstanding_debt_check CHECK ((outstanding_debt >= (0)::numeric));
ALTER TABLE billing.character_creator_reward_balances ADD CONSTRAINT character_creator_reward_balances_pkey PRIMARY KEY (creator_user_id);
ALTER TABLE billing.usage_charges ADD CONSTRAINT usage_charges_pkey PRIMARY KEY (id);
ALTER TABLE billing.usage_charges ADD CONSTRAINT usage_charges_reservation_nonnegative CHECK (((reserved_main_credits >= (0)::numeric) AND (reserved_bonus_credits >= (0)::numeric)));
ALTER TABLE analytics.drama_survey_responses ADD CONSTRAINT drama_survey_responses_pkey PRIMARY KEY (survey_key, user_id);
ALTER TABLE analytics.drama_survey_responses ADD CONSTRAINT drama_survey_responses_status_check CHECK ((status = ANY (ARRAY['submitted'::text, 'dismissed'::text])));
ALTER TABLE analytics.experiment_assignments ADD CONSTRAINT experiment_assignments_pkey PRIMARY KEY (user_id, experiment_key);
CREATE UNIQUE INDEX idx_wallet_ledger_outreach_grant_request ON billing.wallet_ledger USING btree (reference_id) WHERE (reference_type = 'outreach_grant'::text);
CREATE UNIQUE INDEX uq_wallet_ledger_recharge_payment_order ON billing.wallet_ledger USING btree (reference_id) WHERE ((reference_type = 'payment_order'::text) AND (entry_type = 'recharge'::text));
CREATE UNIQUE INDEX uq_wallet_ledger_vip_bonus_order ON billing.wallet_ledger USING btree (reference_id) WHERE (entry_type = 'vip_bonus'::text);

-- ===== 迁移前的生产函数原文 =====

CREATE OR REPLACE FUNCTION billing.protect_chat_reserved_balance()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_main numeric; v_bonus numeric;
BEGIN
  IF NEW.main_credits>=OLD.main_credits AND NEW.bonus_credits>=OLD.bonus_credits THEN RETURN NEW; END IF;
  -- Defence in depth for existing consumers that still write a wallet directly.
  -- The canonical debit consumes its own reservation before this UPDATE.
  SELECT COALESCE(sum(reserved_main_credits),0),COALESCE(sum(reserved_bonus_credits),0)
    INTO v_main,v_bonus FROM billing.usage_charges WHERE user_id=NEW.user_id
      AND (reserved_main_credits>0 OR reserved_bonus_credits>0);
  IF NEW.main_credits<v_main OR NEW.bonus_credits<v_bonus THEN
    RAISE EXCEPTION 'TOTAL_CREDITS_INSUFFICIENT' USING ERRCODE='P0001';
  END IF;
  RETURN NEW;
END $function$;
CREATE TRIGGER protect_chat_reserved_balance BEFORE UPDATE OF main_credits, bonus_credits ON billing.user_wallets FOR EACH ROW EXECUTE FUNCTION billing.protect_chat_reserved_balance();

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

-- 生产版做实验分组；本底座没有配置 growth_experiments，原函数此时同样返回 NULL。
CREATE OR REPLACE FUNCTION analytics.resolve_experiment_config(p_user_id uuid, p_experiment_key text, p_persist boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE sql
AS $function$ SELECT NULL::jsonb $function$;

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

  UPDATE billing.user_wallets
  SET
    bonus_credits = billing.user_wallets.bonus_credits + p_credits,
    updated_at = now()
  WHERE user_id = p_user_id
  RETURNING * INTO o_wallet;

  INSERT INTO billing.wallet_ledger (
    user_id, entry_type, amount, main_delta, bonus_delta,
    balance_main, balance_bonus, reference_type, reference_id, metadata
  ) VALUES (
    p_user_id, p_entry_type, p_credits, 0, p_credits,
    o_wallet.main_credits, o_wallet.bonus_credits, p_reference_type, p_reference_id,
    COALESCE(p_metadata, '{}'::jsonb)
  )
  RETURNING id INTO o_ledger_id;
END;
$function$;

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
  IF p_bonus > 0 THEN
    SELECT * INTO v_grant
    FROM billing.grant_bonus_credits(p_user_id, p_bonus, p_entry_type, p_reference_type,
      p_reference_id, p_metadata);
    o_ledger_id := v_grant.o_ledger_id;
    o_wallet := v_grant.o_wallet;
  END IF;
  IF p_main > 0 THEN
    INSERT INTO billing.user_wallets(user_id) VALUES (p_user_id) ON CONFLICT (user_id) DO NOTHING;
    UPDATE billing.user_wallets SET main_credits = main_credits + p_main, updated_at = now()
      WHERE user_id = p_user_id RETURNING * INTO o_wallet;
    -- Finish the new, uncommitted ledger in this transaction. The existing unique
    -- VIP order key remains one row, carrying both deltas and the final balances.
    IF p_bonus > 0 THEN
      UPDATE billing.wallet_ledger SET amount = p_bonus + p_main, main_delta = p_main,
        balance_main = o_wallet.main_credits, balance_bonus = o_wallet.bonus_credits
      WHERE id = o_ledger_id AND user_id = p_user_id;
    ELSE
    INSERT INTO billing.wallet_ledger(user_id, entry_type, amount, main_delta, bonus_delta,
      balance_main, balance_bonus, reference_type, reference_id, metadata)
    VALUES(p_user_id, p_entry_type, p_main, p_main, 0, o_wallet.main_credits,
      o_wallet.bonus_credits, p_reference_type, p_reference_id,
      COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object('wallet_kind', 'main'))
    RETURNING id INTO o_ledger_id;
    END IF;
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION billing.complete_payment_order(p_order_id text, p_provider_transaction_id text, p_settled_by text DEFAULT NULL::text)
 RETURNS billing.payment_orders
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_order billing.payment_orders;
  v_wallet billing.user_wallets;
  v_paid_amount NUMERIC(12, 2);
  v_now TIMESTAMPTZ := now();
  v_product_type TEXT;
  v_plan_id TEXT;
  v_duration INTEGER;
  v_bonus INTEGER;
  v_bonus_main INTEGER;
  v_inserted INTEGER;
  v_membership billing.vip_memberships;
  v_previous_until TIMESTAMPTZ;
  v_new_from TIMESTAMPTZ;
  v_new_until TIMESTAMPTZ;
  v_base TIMESTAMPTZ;
  v_grant billing.vip_purchase_grants;
BEGIN
  SELECT *
  INTO v_order
  FROM billing.payment_orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'payment order not found: %', p_order_id
      USING ERRCODE = 'P0002';
  END IF;

  v_product_type := COALESCE(v_order.product_type, 'credits');

  IF v_order.status = 'completed'
     AND (
       v_order.fulfillment_applied
       OR (v_product_type = 'credits' AND v_order.credits_added)
     ) THEN
    RETURN v_order;
  END IF;

  IF EXISTS (
    SELECT 1 FROM billing.vip_purchase_grants WHERE order_id = p_order_id
  ) THEN
    SELECT * INTO v_order FROM billing.payment_orders WHERE id = p_order_id;
    RETURN v_order;
  END IF;

  IF v_order.status <> 'pending' THEN
    RAISE EXCEPTION 'payment order is not pending: %', p_order_id
      USING ERRCODE = 'P0001';
  END IF;

  IF p_settled_by IS NOT NULL AND p_settled_by NOT IN ('webhook', 'return', 'query', 'cron') THEN
    RAISE EXCEPTION 'payment order settled_by is invalid: %', p_order_id
      USING ERRCODE = '22023';
  END IF;

  v_paid_amount := (v_order.amount_cents::NUMERIC / 100)::NUMERIC(12, 2);

  IF v_product_type = 'credits' THEN
    UPDATE billing.payment_orders
    SET
      status = 'completed',
      provider_transaction_id = COALESCE(p_provider_transaction_id, provider_transaction_id),
      credits_added = true,
      fulfillment_applied = true,
      settled_by = COALESCE(p_settled_by, settled_by),
      paid_at = v_now
    WHERE id = p_order_id
    RETURNING * INTO v_order;

    INSERT INTO billing.user_wallets (
      user_id,
      main_credits,
      bonus_credits,
      first_paid_at,
      last_paid_at,
      total_paid_amount,
      updated_at
    ) VALUES (
      v_order.user_id,
      v_order.credits_amount,
      v_order.bonus_credits,
      v_now,
      v_now,
      v_paid_amount,
      v_now
    )
    ON CONFLICT (user_id) DO UPDATE
    SET
      main_credits = EXCLUDED.main_credits + billing.user_wallets.main_credits,
      bonus_credits = EXCLUDED.bonus_credits + billing.user_wallets.bonus_credits,
      first_paid_at = COALESCE(billing.user_wallets.first_paid_at, EXCLUDED.first_paid_at),
      last_paid_at = EXCLUDED.last_paid_at,
      total_paid_amount = billing.user_wallets.total_paid_amount + EXCLUDED.total_paid_amount,
      updated_at = now()
    RETURNING * INTO v_wallet;

    INSERT INTO billing.wallet_ledger (
      user_id,
      entry_type,
      amount,
      main_delta,
      bonus_delta,
      balance_main,
      balance_bonus,
      reference_type,
      reference_id,
      metadata
    ) VALUES (
      v_order.user_id,
      'recharge',
      v_order.credits_amount + v_order.bonus_credits,
      v_order.credits_amount,
      v_order.bonus_credits,
      v_wallet.main_credits,
      v_wallet.bonus_credits,
      'payment_order',
      v_order.id,
      jsonb_build_object(
        'provider_transaction_id', p_provider_transaction_id,
        'paid_amount', v_paid_amount,
        'settled_by', v_order.settled_by,
        'product_type', 'credits'
      )
    );

    RETURN v_order;
  END IF;

  IF v_product_type <> 'vip' THEN
    RAISE EXCEPTION 'unsupported payment product_type: %', v_product_type
      USING ERRCODE = '22023';
  END IF;

  v_plan_id := v_order.product_id;
  v_duration := v_order.vip_duration_days;
  v_bonus := COALESCE(v_order.vip_bonus_credits, 0);
  v_bonus_main := v_order.vip_bonus_main_credits;

  -- 不读 vip_plans_config。创建订单时写入的列就是之后履约使用的快照。
  IF v_plan_id NOT IN ('week', 'month')
     OR v_order.credits_amount <> 0
     OR v_order.bonus_credits <> 0
     OR v_duration IS NULL
     OR v_duration < 1
     OR v_duration > 3660
     OR v_order.amount_cents < 1
     OR v_order.amount_cents > 1000000
     OR v_bonus < 0
     OR v_bonus > 1000000
     OR v_bonus_main < 0 OR v_bonus_main > 1000000
     OR (v_plan_id = 'week' AND (v_bonus <> 0 OR v_bonus_main <> 0)) THEN
    RAISE EXCEPTION 'vip payment snapshot is invalid: %', p_order_id
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO billing.vip_memberships (
    user_id,
    valid_from,
    valid_until,
    last_plan_id,
    version,
    created_at,
    updated_at
  ) VALUES (
    v_order.user_id,
    v_now,
    v_now + make_interval(days => v_duration),
    v_plan_id,
    1,
    v_now,
    v_now
  )
  ON CONFLICT (user_id) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  SELECT *
  INTO v_membership
  FROM billing.vip_memberships
  WHERE user_id = v_order.user_id
  FOR UPDATE;

  IF v_inserted = 0 THEN
    v_previous_until := v_membership.valid_until;
    v_base := GREATEST(v_now, v_membership.valid_until);
    v_new_from := CASE
      WHEN v_membership.valid_until > v_now THEN v_membership.valid_from
      ELSE v_now
    END;
    v_new_until := v_base + make_interval(days => v_duration);

    UPDATE billing.vip_memberships
    SET
      valid_from = v_new_from,
      valid_until = v_new_until,
      last_plan_id = v_plan_id,
      version = billing.vip_memberships.version + 1,
      updated_at = v_now
    WHERE user_id = v_order.user_id
    RETURNING * INTO v_membership;
  ELSE
    v_previous_until := NULL;
    v_new_from := v_membership.valid_from;
    v_new_until := v_membership.valid_until;
  END IF;

  INSERT INTO billing.vip_purchase_grants (
    order_id,
    user_id,
    plan_id,
    amount_cents,
    duration_days,
    bonus_credits,
    bonus_main_credits,
    previous_valid_until,
    new_valid_from,
    new_valid_until,
    granted_at
  ) VALUES (
    v_order.id,
    v_order.user_id,
    v_plan_id,
    v_order.amount_cents,
    v_duration,
    v_bonus,
    v_bonus_main,
    v_previous_until,
    v_new_from,
    v_new_until,
    v_now
  )
  RETURNING * INTO v_grant;

  INSERT INTO billing.user_wallets (
    user_id,
    first_paid_at,
    last_paid_at,
    total_paid_amount,
    updated_at
  ) VALUES (
    v_order.user_id,
    v_now,
    v_now,
    v_paid_amount,
    v_now
  )
  ON CONFLICT (user_id) DO UPDATE
  SET
    first_paid_at = COALESCE(billing.user_wallets.first_paid_at, EXCLUDED.first_paid_at),
    last_paid_at = EXCLUDED.last_paid_at,
    total_paid_amount = billing.user_wallets.total_paid_amount + EXCLUDED.total_paid_amount,
    updated_at = now();

  IF v_bonus + v_bonus_main > 0 THEN
    PERFORM billing.grant_vip_reward(
      v_order.user_id,
      v_bonus,
      v_bonus_main,
      'vip_bonus',
      'payment_order',
      v_order.id,
      jsonb_build_object(
        'plan_id', v_plan_id,
        'order_id', v_order.id,
        'settled_by', COALESCE(p_settled_by, v_order.settled_by)
      )
    );
  END IF;

  UPDATE billing.payment_orders
  SET
    status = 'completed',
    provider_transaction_id = COALESCE(p_provider_transaction_id, provider_transaction_id),
    credits_added = false,
    fulfillment_applied = true,
    settled_by = COALESCE(p_settled_by, settled_by),
    paid_at = v_now,
    vip_valid_until = v_new_until
  WHERE id = p_order_id
  RETURNING * INTO v_order;

  RETURN v_order;
END;
$function$;

CREATE OR REPLACE FUNCTION billing.submit_drama_survey(p_user_id uuid, p_survey_key text, p_reward_credits integer, p_open_reasons text[], p_open_other_text text, p_watch_reasons text[], p_watch_other_text text, p_comment text, p_platform text, p_engaged_dramas integer, p_max_episode integer)
 RETURNS TABLE(result_status text, result_credits integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_claimed boolean;
  v_wallet billing.user_wallets%ROWTYPE;
  v_ledger_id uuid;
BEGIN
  IF p_user_id IS NULL OR p_reward_credits IS NULL OR p_reward_credits <= 0 OR p_reward_credits > 1000 THEN
    RAISE EXCEPTION 'invalid drama survey input' USING ERRCODE = '22023';
  END IF;

  INSERT INTO analytics.drama_survey_responses AS r
    (survey_key, user_id, status, open_reasons, open_other_text, watch_reasons, watch_other_text,
     comment, platform, engaged_dramas, max_episode, reward_credits, submitted_at)
  VALUES (
    p_survey_key, p_user_id, 'submitted',
    COALESCE(p_open_reasons, '{}'), NULLIF(btrim(p_open_other_text), ''),
    COALESCE(p_watch_reasons, '{}'), NULLIF(btrim(p_watch_other_text), ''),
    NULLIF(btrim(p_comment), ''), NULLIF(btrim(p_platform), ''),
    p_engaged_dramas, p_max_episode, p_reward_credits, now()
  )
  ON CONFLICT ON CONSTRAINT drama_survey_responses_pkey DO UPDATE SET
    status = 'submitted',
    open_reasons = EXCLUDED.open_reasons,
    open_other_text = EXCLUDED.open_other_text,
    watch_reasons = EXCLUDED.watch_reasons,
    watch_other_text = EXCLUDED.watch_other_text,
    comment = EXCLUDED.comment,
    platform = EXCLUDED.platform,
    engaged_dramas = EXCLUDED.engaged_dramas,
    max_episode = EXCLUDED.max_episode,
    reward_credits = EXCLUDED.reward_credits,
    submitted_at = EXCLUDED.submitted_at
  WHERE r.status = 'dismissed'
  RETURNING true INTO v_claimed;

  IF v_claimed IS NULL THEN
    RETURN QUERY
      SELECT 'already_rewarded'::text, r.reward_credits
      FROM analytics.drama_survey_responses r
      WHERE r.survey_key = p_survey_key AND r.user_id = p_user_id;
    RETURN;
  END IF;

  INSERT INTO billing.user_wallets (user_id) VALUES (p_user_id) ON CONFLICT (user_id) DO NOTHING;
  UPDATE billing.user_wallets w
    SET bonus_credits = w.bonus_credits + p_reward_credits, updated_at = now()
    WHERE w.user_id = p_user_id
    RETURNING w.* INTO v_wallet;

  INSERT INTO billing.wallet_ledger
    (user_id, entry_type, amount, main_delta, bonus_delta, balance_main, balance_bonus,
     reference_type, reference_id, metadata)
  VALUES (p_user_id, 'survey_reward', p_reward_credits, 0, p_reward_credits,
    v_wallet.main_credits, v_wallet.bonus_credits, 'survey', p_survey_key,
    jsonb_build_object('survey_key', p_survey_key))
  RETURNING id INTO v_ledger_id;

  UPDATE analytics.drama_survey_responses r
    SET wallet_ledger_id = v_ledger_id
    WHERE r.survey_key = p_survey_key AND r.user_id = p_user_id;

  RETURN QUERY SELECT 'rewarded'::text, p_reward_credits;
END $function$;

CREATE OR REPLACE FUNCTION billing.reverse_character_creator_reward(p_charge_key uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE r billing.character_creator_rewards; w billing.user_wallets;
  v_recovered numeric(14,1); v_debt numeric(14,1); v_ledger uuid;
BEGIN
  SELECT * INTO r FROM billing.character_creator_rewards WHERE charge_key=p_charge_key FOR UPDATE;
  IF NOT FOUND OR r.reversed_at IS NOT NULL THEN RETURN; END IF;
  SELECT * INTO w FROM billing.user_wallets WHERE user_id=r.creator_user_id FOR UPDATE;
  -- Never block the payer's refund because the creator already spent a reward.
  -- Reversing a reward that had offset older debt reinstates the same gross debt.
  v_recovered := least(w.bonus_credits, r.reward_amount);
  v_debt := r.reward_amount-v_recovered;
  IF v_recovered > 0 THEN
    UPDATE billing.user_wallets SET bonus_credits=bonus_credits-v_recovered, updated_at=now()
      WHERE user_id=r.creator_user_id RETURNING * INTO w;
    INSERT INTO billing.wallet_ledger(user_id,entry_type,amount,main_delta,bonus_delta,
      balance_main,balance_bonus,reference_type,reference_id,metadata)
    VALUES(r.creator_user_id,'creator_reward_reversal',-v_recovered,0,-v_recovered,
      w.main_credits,w.bonus_credits,'llm_creator_reward',p_charge_key::text,
      jsonb_build_object('charge_key',p_charge_key,'reward_amount',r.reward_amount,
        'outstanding_debt',v_debt)) RETURNING id INTO v_ledger;
  END IF;
  INSERT INTO billing.character_creator_reward_balances(creator_user_id,outstanding_debt)
    VALUES(r.creator_user_id,v_debt)
    ON CONFLICT(creator_user_id) DO UPDATE SET
      outstanding_debt=billing.character_creator_reward_balances.outstanding_debt+EXCLUDED.outstanding_debt,
      updated_at=now();
  UPDATE billing.character_creator_rewards SET reversed_at=now(),
    reversal_recovered_amount=v_recovered,reversal_debt_amount=v_debt,reversal_ledger_id=v_ledger
    WHERE charge_key=p_charge_key;
END $function$;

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
$function$;
