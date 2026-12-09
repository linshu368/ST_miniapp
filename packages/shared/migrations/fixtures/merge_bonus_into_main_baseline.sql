-- 20261209_merge_bonus_into_main.sql 的本地验证底座：生产 2026-12-09 的钱包相关表结构（列、默认值、CHECK、
-- 唯一索引、触发器，不含外键）与迁移前的函数原文（pg_get_functiondef 只读采集，\r\n 统一成 \n）。
-- 只用于一次性本地库，不连任何远端。
CREATE SCHEMA IF NOT EXISTS app_core;
CREATE SCHEMA IF NOT EXISTS billing;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE app_core.users (id uuid DEFAULT gen_random_uuid() NOT NULL, tg_id text, created_at timestamp with time zone DEFAULT now() NOT NULL, updated_at timestamp with time zone DEFAULT now() NOT NULL, tg_username text, tg_first_name text, tg_last_name text, tg_avatar_url text, display_name text, custom_avatar_url text, origin_surface text DEFAULT 'telegram'::text NOT NULL);
CREATE TABLE billing.usage_charges (id uuid NOT NULL, user_id uuid NOT NULL, kind text NOT NULL, subject_id uuid, status text NOT NULL, billing_mode text, wallet_policy text, quoted_credits numeric(14,1), charged_credits numeric(14,1) DEFAULT 0 NOT NULL, debit_ledger_id uuid, refund_ledger_id uuid, generation_id text, quote jsonb DEFAULT '{}'::jsonb NOT NULL, settled_at timestamp with time zone, created_at timestamp with time zone DEFAULT now() NOT NULL, updated_at timestamp with time zone DEFAULT now() NOT NULL, reserved_main_credits numeric(14,1) DEFAULT 0 NOT NULL, reserved_bonus_credits numeric(14,1) DEFAULT 0 NOT NULL);
CREATE TABLE billing.user_wallets (user_id uuid NOT NULL, main_credits numeric(14,1) DEFAULT 0 NOT NULL, bonus_credits numeric(14,1) DEFAULT 0 NOT NULL, created_at timestamp with time zone DEFAULT now() NOT NULL, updated_at timestamp with time zone DEFAULT now() NOT NULL, first_paid_at timestamp with time zone, last_paid_at timestamp with time zone, total_paid_amount numeric(12,2) DEFAULT 0 NOT NULL, total_credits numeric(14,1) GENERATED ALWAYS AS ((main_credits + bonus_credits)) STORED);
CREATE TABLE billing.wallet_ledger (id uuid DEFAULT gen_random_uuid() NOT NULL, user_id uuid NOT NULL, entry_type text NOT NULL, amount numeric(14,1) NOT NULL, main_delta numeric(14,1) DEFAULT 0 NOT NULL, bonus_delta numeric(14,1) DEFAULT 0 NOT NULL, balance_main numeric(14,1) NOT NULL, balance_bonus numeric(14,1) NOT NULL, reference_type text, reference_id text, metadata jsonb DEFAULT '{}'::jsonb NOT NULL, created_at timestamp with time zone DEFAULT now() NOT NULL, debit_key text);
CREATE TABLE billing.wallet_refunds (refund_key text NOT NULL, debit_ledger_id uuid NOT NULL, refund_ledger_id uuid NOT NULL, user_id uuid NOT NULL, main_amount numeric(14,1) NOT NULL, bonus_amount numeric(14,1) NOT NULL, total_amount numeric(14,1) NOT NULL, reason text, created_at timestamp with time zone DEFAULT now() NOT NULL);

ALTER TABLE app_core.users ADD CONSTRAINT users_pkey PRIMARY KEY (id);
ALTER TABLE billing.user_wallets ADD CONSTRAINT user_wallets_bonus_credits_check CHECK ((bonus_credits >= (0)::numeric));
ALTER TABLE billing.user_wallets ADD CONSTRAINT user_wallets_main_credits_check CHECK ((main_credits >= (0)::numeric));
ALTER TABLE billing.user_wallets ADD CONSTRAINT user_wallets_pkey PRIMARY KEY (user_id);
ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_amount_check CHECK ((amount <> (0)::numeric));
ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_balance_bonus_check CHECK ((balance_bonus >= (0)::numeric));
ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_balance_main_check CHECK ((balance_main >= (0)::numeric));
ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_entry_type_check CHECK (((entry_type = ANY (ARRAY['recharge'::text, 'chat_debit'::text, 'refund'::text, 'adjustment'::text, 'checkin_bonus'::text, 'wish_reward'::text, 'invite_reward'::text, 'community_reward'::text, 'image_generation'::text, 'vip_bonus'::text, 'image_plaza_generation'::text, 'image_plaza_share_reward'::text])) OR (entry_type = ANY (ARRAY['creator_reward'::text, 'creator_reward_reversal'::text])) OR (entry_type = 'survey_reward'::text) OR (entry_type = ANY (ARRAY['media_plaza_video_reserve'::text, 'media_plaza_video_refund'::text])) OR (entry_type = 'status_refresh'::text) OR (entry_type = 'novel_unlock'::text))) NOT VALID;
ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_pkey PRIMARY KEY (id);
ALTER TABLE billing.usage_charges ADD CONSTRAINT usage_charges_pkey PRIMARY KEY (id);
ALTER TABLE billing.usage_charges ADD CONSTRAINT usage_charges_reservation_nonnegative CHECK (((reserved_main_credits >= (0)::numeric) AND (reserved_bonus_credits >= (0)::numeric)));
ALTER TABLE billing.usage_charges ADD CONSTRAINT usage_charges_kind_check CHECK ((kind = ANY (ARRAY['chat_text'::text, 'chat_voice'::text, 'plaza_image'::text, 'plaza_video'::text, 'status_refresh'::text, 'novel_unlock'::text])));
ALTER TABLE billing.usage_charges ADD CONSTRAINT usage_charges_status_check CHECK ((status = ANY (ARRAY['quoted'::text, 'reserved'::text, 'pending'::text, 'charged'::text, 'free'::text, 'failed'::text, 'waived'::text, 'refunded'::text, 'partial'::text, 'reconciled'::text, 'historical'::text])));
ALTER TABLE billing.wallet_refunds ADD CONSTRAINT wallet_refunds_bonus_amount_check CHECK ((bonus_amount >= (0)::numeric));
ALTER TABLE billing.wallet_refunds ADD CONSTRAINT wallet_refunds_debit_ledger_id_key UNIQUE (debit_ledger_id);
ALTER TABLE billing.wallet_refunds ADD CONSTRAINT wallet_refunds_main_amount_check CHECK ((main_amount >= (0)::numeric));
ALTER TABLE billing.wallet_refunds ADD CONSTRAINT wallet_refunds_pkey PRIMARY KEY (refund_key);
ALTER TABLE billing.wallet_refunds ADD CONSTRAINT wallet_refunds_refund_ledger_id_key UNIQUE (refund_ledger_id);
ALTER TABLE billing.wallet_refunds ADD CONSTRAINT wallet_refunds_split_check CHECK (((main_amount + bonus_amount) = total_amount));
ALTER TABLE billing.wallet_refunds ADD CONSTRAINT wallet_refunds_total_amount_check CHECK ((total_amount > (0)::numeric));

CREATE UNIQUE INDEX idx_wallet_ledger_outreach_grant_request ON billing.wallet_ledger USING btree (reference_id) WHERE (reference_type = 'outreach_grant'::text);
CREATE UNIQUE INDEX uq_wallet_ledger_recharge_payment_order ON billing.wallet_ledger USING btree (reference_id) WHERE ((reference_type = 'payment_order'::text) AND (entry_type = 'recharge'::text));
CREATE UNIQUE INDEX uq_wallet_ledger_vip_bonus_order ON billing.wallet_ledger USING btree (reference_id) WHERE (entry_type = 'vip_bonus'::text);
CREATE UNIQUE INDEX uq_wallet_ledger_debit_key ON billing.wallet_ledger USING btree (debit_key) WHERE (debit_key IS NOT NULL);
CREATE UNIQUE INDEX uq_wallet_ledger_refund_key ON billing.wallet_ledger USING btree (reference_id) WHERE ((reference_type = 'wallet_refund'::text) AND (entry_type = 'refund'::text));
CREATE UNIQUE INDEX image_plaza_generation_ledger_unique ON billing.wallet_ledger USING btree (reference_type, reference_id) WHERE (reference_type = 'image_plaza_generation'::text);
CREATE UNIQUE INDEX image_plaza_share_reward_ledger_unique ON billing.wallet_ledger USING btree (reference_type, reference_id) WHERE (reference_type = 'image_plaza_share_reward'::text);
CREATE UNIQUE INDEX media_plaza_video_reserve_ledger_unique ON billing.wallet_ledger USING btree (reference_id) WHERE (reference_type = 'media_plaza_video_reserve'::text);
CREATE UNIQUE INDEX media_plaza_video_refund_ledger_unique ON billing.wallet_ledger USING btree (reference_id) WHERE (reference_type = 'media_plaza_video_refund'::text);
CREATE UNIQUE INDEX uq_wallet_ledger_image_generation_reference ON billing.wallet_ledger USING btree (reference_type, reference_id) WHERE (reference_type = 'image_generation'::text);
CREATE UNIQUE INDEX usage_charges_generation_key ON billing.usage_charges USING btree (generation_id) WHERE (generation_id IS NOT NULL);
CREATE INDEX usage_charges_reserved_user_idx ON billing.usage_charges USING btree (user_id) WHERE ((reserved_main_credits > (0)::numeric) OR (reserved_bonus_credits > (0)::numeric));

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

CREATE OR REPLACE FUNCTION billing.guard_chat_reservation()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF TG_OP='UPDATE' AND OLD.reserved_main_credits+OLD.reserved_bonus_credits>0
     AND ((NEW.quote->'snapshot') - ARRAY['provider','provider_model_id'])
       IS DISTINCT FROM ((OLD.quote->'snapshot') - ARRAY['provider','provider_model_id']) THEN
    RAISE EXCEPTION 'Reserved chat quote is immutable' USING ERRCODE='22023';
  END IF;
  IF TG_OP='UPDATE' AND OLD.kind='chat_text' AND OLD.status='failed' AND OLD.settled_at IS NOT NULL THEN
    NEW.status:='failed'; NEW.settled_at:=OLD.settled_at; NEW.charged_credits:=OLD.charged_credits;
  END IF;
  IF NEW.settled_at IS NOT NULL OR NEW.status NOT IN ('quoted','pending','reserved') THEN
    NEW.reserved_main_credits:=0; NEW.reserved_bonus_credits:=0;
  END IF;
  RETURN NEW;
END $function$
;
CREATE TRIGGER guard_chat_reservation BEFORE INSERT OR UPDATE ON billing.usage_charges FOR EACH ROW EXECUTE FUNCTION billing.guard_chat_reservation();

CREATE OR REPLACE FUNCTION billing.chat_charge_json(p_charge billing.usage_charges)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- 文本扣费返回给后端的形状，与 6b-1c 之前旧扣费表的一行相同（不含旧表自增 id；上游成本归 ops.llm_calls，恒为 null）。
  SELECT jsonb_build_object(
    'charge_key', p_charge.id, 'generation_id', p_charge.generation_id, 'user_id', p_charge.user_id,
    'model_id', c -> 'model_id', 'model_openrouter_id', c -> 'model_openrouter_id', 'model_display_name', c -> 'model_display_name',
    'catalog_version', c -> 'catalog_version', 'pricing_config_version', c -> 'pricing_config_version', 'usage_cost_usd', NULL,
    'exchange_rate', c -> 'exchange_rate', 'model_markup', c -> 'model_markup', 'initial_amount', c -> 'initial_amount',
    'calculated_amount', c -> 'calculated_amount', 'charged_amount', p_charge.charged_credits, 'fallback_used', c -> 'fallback_used',
    'status', p_charge.status, 'debit_ledger_id', p_charge.debit_ledger_id, 'metadata', c -> 'metadata',
    'created_at', c -> 'charged_at', 'updated_at', p_charge.updated_at, 'reconciled_at', c -> 'reconciled_at')
  FROM (SELECT p_charge.quote -> 'charge' AS c) d
$function$
;

CREATE OR REPLACE FUNCTION billing.fail_chat_charge_for_balance(p_charge_id uuid, p_error_code text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_error_code NOT IN ('MAIN_CREDITS_INSUFFICIENT','TOTAL_CREDITS_INSUFFICIENT') THEN
    RAISE EXCEPTION 'Invalid balance rejection code' USING ERRCODE='22023';
  END IF;
  -- A rejected debit has rolled back. Permanently close only its still-unsettled
  -- quote; never convert a concurrently successful debit into a free/failed bill.
  UPDATE billing.usage_charges SET status='failed',settled_at=now(),
    reserved_main_credits=0,reserved_bonus_credits=0,updated_at=now()
    WHERE id=p_charge_id AND kind='chat_text' AND settled_at IS NULL
      AND status IN ('quoted','pending','partial');
END $function$
;

CREATE OR REPLACE FUNCTION billing.apply_wallet_debit(p_user_id uuid, p_debit_key text, p_policy text, p_amount numeric, p_entry_type text, p_reference_type text, p_reference_id text, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_wallet billing.user_wallets;
  v_existing billing.wallet_ledger;
  v_amount NUMERIC(14,1);
  v_main NUMERIC(14,1);
  v_bonus NUMERIC(14,1);
  v_ledger_id UUID;
  v_debit_key TEXT;
  v_reference_id TEXT;
BEGIN
  v_debit_key := btrim(COALESCE(p_debit_key, ''));
  v_reference_id := btrim(COALESCE(p_reference_id, v_debit_key));
  v_amount := round(COALESCE(p_amount, 0), 1);

  IF p_user_id IS NULL OR v_debit_key = '' OR v_reference_id = '' THEN
    RAISE EXCEPTION 'INVALID_AMOUNT'
      USING ERRCODE = 'P0001';
  END IF;
  IF v_amount <= 0 OR v_amount <> trunc(v_amount) THEN
    RAISE EXCEPTION 'INVALID_AMOUNT'
      USING ERRCODE = 'P0001';
  END IF;
  IF p_policy IS NULL OR p_policy NOT IN ('main_only', 'main_then_bonus') THEN
    RAISE EXCEPTION 'UNSUPPORTED_WALLET_POLICY'
      USING ERRCODE = 'P0001';
  END IF;
  IF p_entry_type IS NULL OR p_entry_type NOT IN ('chat_debit', 'image_generation', 'media_plaza_video_reserve', 'status_refresh', 'novel_unlock') THEN
    RAISE EXCEPTION 'INVALID_AMOUNT'
      USING ERRCODE = 'P0001';
  END IF;
  IF p_reference_type IS NULL OR btrim(p_reference_type) = '' THEN
    RAISE EXCEPTION 'INVALID_AMOUNT'
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO billing.user_wallets (user_id)
  VALUES (p_user_id)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT *
  INTO v_wallet
  FROM billing.user_wallets
  WHERE user_id = p_user_id
  FOR UPDATE;

  SELECT *
  INTO v_existing
  FROM billing.wallet_ledger
  WHERE debit_key = v_debit_key;

  IF FOUND THEN
    IF v_existing.user_id IS DISTINCT FROM p_user_id THEN
      RAISE EXCEPTION 'INVALID_AMOUNT'
        USING ERRCODE = 'P0001';
    END IF;
    RETURN jsonb_build_object(
      'ok', true,
      'status', 'already_debited',
      'debit_key', v_debit_key,
      'ledger_id', v_existing.id,
      'wallet', to_jsonb(v_wallet),
      'split', jsonb_build_object(
        'policy', p_policy,
        'main_credits', abs(v_existing.main_delta),
        'bonus_credits', abs(v_existing.bonus_delta),
        'total_credits', abs(v_existing.amount)
      )
    );
  END IF;

  -- chat-wallet-reservation-v1: other consumers cannot spend this round's hold.
  SELECT v_wallet.main_credits-COALESCE(sum(u.reserved_main_credits),0),
    v_wallet.bonus_credits-COALESCE(sum(u.reserved_bonus_credits),0)
    INTO v_wallet.main_credits,v_wallet.bonus_credits
    FROM billing.usage_charges u WHERE u.user_id=p_user_id
      AND (u.reserved_main_credits>0 OR u.reserved_bonus_credits>0)
      AND NOT (p_entry_type='chat_debit' AND u.id::text=v_debit_key);
  UPDATE billing.usage_charges SET reserved_main_credits=0,reserved_bonus_credits=0
    WHERE user_id=p_user_id AND id::text=v_debit_key AND p_entry_type='chat_debit'
      AND (reserved_main_credits>0 OR reserved_bonus_credits>0);
  IF p_policy = 'main_only' THEN
    IF v_wallet.main_credits < v_amount THEN
      RAISE EXCEPTION 'MAIN_CREDITS_INSUFFICIENT'
        USING ERRCODE = 'P0001';
    END IF;
    v_main := v_amount;
    v_bonus := 0;
  ELSE
    IF (v_wallet.main_credits + v_wallet.bonus_credits) < v_amount THEN
      RAISE EXCEPTION 'TOTAL_CREDITS_INSUFFICIENT'
        USING ERRCODE = 'P0001';
    END IF;
    -- 专项星尘（bonus）优先，不足部分再扣通用星尘（main）。
    v_bonus := LEAST(v_wallet.bonus_credits, v_amount);
    v_main := v_amount - v_bonus;
  END IF;

  IF v_main + v_bonus <> v_amount THEN
    RAISE EXCEPTION 'INVALID_WALLET_SPLIT'
      USING ERRCODE = 'P0001';
  END IF;

  BEGIN
    UPDATE billing.user_wallets
    SET
      main_credits = billing.user_wallets.main_credits - v_main,
      bonus_credits = billing.user_wallets.bonus_credits - v_bonus,
      updated_at = now()
    WHERE user_id = p_user_id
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
      metadata,
      debit_key
    ) VALUES (
      p_user_id,
      p_entry_type,
      -v_amount,
      -v_main,
      -v_bonus,
      v_wallet.main_credits,
      v_wallet.bonus_credits,
      btrim(p_reference_type),
      v_reference_id,
      COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object(
        'policy', p_policy,
        'debit_key', v_debit_key
      ),
      v_debit_key
    )
    RETURNING id INTO v_ledger_id;
  EXCEPTION
    WHEN unique_violation THEN
      SELECT *
      INTO v_existing
      FROM billing.wallet_ledger
      WHERE debit_key = v_debit_key;
      IF NOT FOUND OR v_existing.user_id IS DISTINCT FROM p_user_id THEN
        RAISE EXCEPTION 'INVALID_AMOUNT'
          USING ERRCODE = 'P0001';
      END IF;
      SELECT * INTO v_wallet FROM billing.user_wallets WHERE user_id = p_user_id;
      RETURN jsonb_build_object(
        'ok', true,
        'status', 'already_debited',
        'debit_key', v_debit_key,
        'ledger_id', v_existing.id,
        'wallet', to_jsonb(v_wallet),
        'split', jsonb_build_object(
          'policy', p_policy,
          'main_credits', abs(v_existing.main_delta),
          'bonus_credits', abs(v_existing.bonus_delta),
          'total_credits', abs(v_existing.amount)
        )
      );
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'debited',
    'debit_key', v_debit_key,
    'ledger_id', v_ledger_id,
    'wallet', to_jsonb(v_wallet),
    'split', jsonb_build_object(
      'policy', p_policy,
      'main_credits', v_main,
      'bonus_credits', v_bonus,
      'total_credits', v_amount
    )
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION billing.refund_wallet_debit(p_refund_key text, p_debit_key text, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_refund_key TEXT;
  v_debit_key TEXT;
  v_debit billing.wallet_ledger;
  v_existing billing.wallet_refunds;
  v_wallet billing.user_wallets;
  v_main NUMERIC(14,1);
  v_bonus NUMERIC(14,1);
  v_total NUMERIC(14,1);
  v_refund_ledger_id UUID;
BEGIN
  v_refund_key := btrim(COALESCE(p_refund_key, ''));
  v_debit_key := btrim(COALESCE(p_debit_key, ''));
  IF v_refund_key = '' OR v_debit_key = '' THEN
    RAISE EXCEPTION 'INVALID_AMOUNT'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_existing
  FROM billing.wallet_refunds
  WHERE refund_key = v_refund_key;

  IF FOUND THEN
    SELECT *
    INTO v_debit
    FROM billing.wallet_ledger
    WHERE id = v_existing.debit_ledger_id;
    IF NOT FOUND OR v_debit.debit_key IS DISTINCT FROM v_debit_key THEN
      RAISE EXCEPTION 'INVALID_AMOUNT'
        USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO v_wallet FROM billing.user_wallets WHERE user_id = v_existing.user_id;
    RETURN jsonb_build_object(
      'ok', true,
      'status', 'already_refunded',
      'refund_key', v_refund_key,
      'debit_key', v_debit_key,
      'refund_id', v_existing.refund_key,
      'ledger_id', v_existing.refund_ledger_id,
      'wallet', to_jsonb(v_wallet),
      'split', jsonb_build_object(
        'main_credits', v_existing.main_amount,
        'bonus_credits', v_existing.bonus_amount,
        'total_credits', v_existing.total_amount
      )
    );
  END IF;

  SELECT *
  INTO v_debit
  FROM billing.wallet_ledger
  WHERE debit_key = v_debit_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_AMOUNT'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT *
  INTO v_existing
  FROM billing.wallet_refunds
  WHERE debit_ledger_id = v_debit.id;

  IF FOUND THEN
    SELECT * INTO v_wallet FROM billing.user_wallets WHERE user_id = v_existing.user_id;
    RETURN jsonb_build_object(
      'ok', true,
      'status', 'already_refunded',
      'refund_key', v_refund_key,
      'debit_key', v_debit_key,
      'refund_id', v_existing.refund_key,
      'ledger_id', v_existing.refund_ledger_id,
      'wallet', to_jsonb(v_wallet),
      'split', jsonb_build_object(
        'main_credits', v_existing.main_amount,
        'bonus_credits', v_existing.bonus_amount,
        'total_credits', v_existing.total_amount
      )
    );
  END IF;

  IF v_debit.amount >= 0 OR v_debit.main_delta > 0 OR v_debit.bonus_delta > 0 THEN
    RAISE EXCEPTION 'INVALID_WALLET_SPLIT'
      USING ERRCODE = 'P0001';
  END IF;
  IF v_debit.main_delta + v_debit.bonus_delta <> v_debit.amount THEN
    RAISE EXCEPTION 'INVALID_WALLET_SPLIT'
      USING ERRCODE = 'P0001';
  END IF;

  v_main := abs(v_debit.main_delta);
  v_bonus := abs(v_debit.bonus_delta);
  v_total := v_main + v_bonus;
  IF v_total <= 0 OR v_total <> abs(v_debit.amount) THEN
    RAISE EXCEPTION 'INVALID_AMOUNT'
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO billing.user_wallets (user_id)
  VALUES (v_debit.user_id)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT *
  INTO v_wallet
  FROM billing.user_wallets
  WHERE user_id = v_debit.user_id
  FOR UPDATE;

  BEGIN
    UPDATE billing.user_wallets
    SET
      main_credits = v_main + billing.user_wallets.main_credits,
      bonus_credits = v_bonus + billing.user_wallets.bonus_credits,
      updated_at = now()
    WHERE user_id = v_debit.user_id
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
      v_debit.user_id,
      'refund',
      v_total,
      v_main,
      v_bonus,
      v_wallet.main_credits,
      v_wallet.bonus_credits,
      'wallet_refund',
      v_refund_key,
      jsonb_build_object(
        'debit_key', v_debit_key,
        'refund_of', v_debit.id,
        'reason', p_reason
      )
    )
    RETURNING id INTO v_refund_ledger_id;

    INSERT INTO billing.wallet_refunds (
      refund_key,
      debit_ledger_id,
      refund_ledger_id,
      user_id,
      main_amount,
      bonus_amount,
      total_amount,
      reason
    ) VALUES (
      v_refund_key,
      v_debit.id,
      v_refund_ledger_id,
      v_debit.user_id,
      v_main,
      v_bonus,
      v_total,
      p_reason
    );
  EXCEPTION
    WHEN unique_violation THEN
      SELECT *
      INTO v_existing
      FROM billing.wallet_refunds
      WHERE debit_ledger_id = v_debit.id OR refund_key = v_refund_key
      LIMIT 1;
      IF NOT FOUND THEN
        RAISE;
      END IF;
      SELECT * INTO v_wallet FROM billing.user_wallets WHERE user_id = v_existing.user_id;
      RETURN jsonb_build_object(
        'ok', true,
        'status', 'already_refunded',
        'refund_key', v_existing.refund_key,
        'debit_key', v_debit_key,
        'refund_id', v_existing.refund_key,
        'ledger_id', v_existing.refund_ledger_id,
        'wallet', to_jsonb(v_wallet),
        'split', jsonb_build_object(
          'main_credits', v_existing.main_amount,
          'bonus_credits', v_existing.bonus_amount,
          'total_credits', v_existing.total_amount
        )
      );
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'refunded',
    'refund_key', v_refund_key,
    'debit_key', v_debit_key,
    'ledger_id', v_refund_ledger_id,
    'wallet', to_jsonb(v_wallet),
    'split', jsonb_build_object(
      'main_credits', v_main,
      'bonus_credits', v_bonus,
      'total_credits', v_total
    )
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION billing.reconcile_llm_usage(p_charge_key uuid, p_usage_cost_usd numeric, p_calculated_amount numeric, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  -- db reorg 6b-1c: reads and writes billing.usage_charges; only rows with a charge detail can be reconciled.
  v_charge billing.usage_charges;
  v_wallet billing.user_wallets;
  v_markup NUMERIC;
  v_target NUMERIC(14,1);
  v_delta NUMERIC(14,1);
  v_applied NUMERIC(14,1) := 0;
  v_bonus NUMERIC(14,1) := 0;
  v_main NUMERIC(14,1) := 0;
  v_net_bonus_debit NUMERIC(14,1);
  v_net_main_debit NUMERIC(14,1);
  v_metadata JSONB;
BEGIN
  -- chat-balance-terminal-v1
  PERFORM 1 FROM billing.usage_charges WHERE id=p_charge_key FOR UPDATE;
  BEGIN
  SELECT * INTO v_charge
  FROM billing.usage_charges
  WHERE id = p_charge_key AND kind = 'chat_text' AND quote ? 'charge'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'LLM usage charge not found: %', p_charge_key
      USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_wallet
  FROM billing.user_wallets
  WHERE user_id = v_charge.user_id
  FOR UPDATE;

  IF v_charge.status='failed' AND v_charge.settled_at IS NOT NULL THEN
    RETURN jsonb_build_object('reconcile_status','failed','wallet',to_jsonb(v_wallet),
      'charge',billing.chat_charge_json(v_charge));
  END IF;
  v_markup := (v_charge.quote -> 'charge' ->> 'model_markup')::NUMERIC;
  v_target := CASE
    WHEN v_markup = 0 THEN 0
    ELSE round(GREATEST(COALESCE(p_calculated_amount, 0), 0), 1)
  END;
  v_delta := v_target - v_charge.charged_credits;

  IF v_delta>0 AND v_wallet.main_credits+v_wallet.bonus_credits<v_delta THEN
    RAISE EXCEPTION 'TOTAL_CREDITS_INSUFFICIENT' USING ERRCODE='P0001';
  END IF;
  IF v_delta > 0 THEN
    v_applied := LEAST(v_delta, v_wallet.main_credits + v_wallet.bonus_credits);
    v_bonus := LEAST(v_wallet.bonus_credits, v_applied);
    v_main := v_applied - v_bonus;
    IF v_applied > 0 THEN
      UPDATE billing.user_wallets
      SET bonus_credits = bonus_credits - v_bonus,
          main_credits = main_credits - v_main,
          updated_at = now()
      WHERE user_id = v_charge.user_id
      RETURNING * INTO v_wallet;

      INSERT INTO billing.wallet_ledger(
        user_id, entry_type, amount, main_delta, bonus_delta,
        balance_main, balance_bonus, reference_type, reference_id, metadata
      ) VALUES (
        v_charge.user_id, 'adjustment', -v_applied, -v_main, -v_bonus,
        v_wallet.main_credits, v_wallet.bonus_credits,
        'llm_usage', v_charge.id::TEXT,
        COALESCE(p_metadata, '{}'::JSONB) || jsonb_build_object(
          'reason', 'late_usage_reconcile', 'target_amount', v_target
        )
      );
    END IF;
  ELSIF v_delta < 0 THEN
    v_applied := -v_delta;
    SELECT
      GREATEST(-COALESCE(sum(main_delta), 0), 0),
      GREATEST(-COALESCE(sum(bonus_delta), 0), 0)
    INTO v_net_main_debit, v_net_bonus_debit
    FROM billing.wallet_ledger
    WHERE reference_type = 'llm_usage'
      AND reference_id = v_charge.id::TEXT;

    v_bonus := LEAST(v_applied, v_net_bonus_debit);
    v_main := v_applied - v_bonus;
    UPDATE billing.user_wallets
    SET bonus_credits = bonus_credits + v_bonus,
        main_credits = main_credits + v_main,
        updated_at = now()
    WHERE user_id = v_charge.user_id
    RETURNING * INTO v_wallet;

    INSERT INTO billing.wallet_ledger(
      user_id, entry_type, amount, main_delta, bonus_delta,
      balance_main, balance_bonus, reference_type, reference_id, metadata
    ) VALUES (
      v_charge.user_id, 'refund', v_applied, v_main, v_bonus,
      v_wallet.main_credits, v_wallet.bonus_credits,
      'llm_usage', v_charge.id::TEXT,
      COALESCE(p_metadata, '{}'::JSONB) || jsonb_build_object(
        'reason', 'late_usage_reconcile', 'target_amount', v_target
      )
    );
    v_applied := -v_applied;
  END IF;

  v_metadata := COALESCE(v_charge.quote -> 'charge' -> 'metadata', '{}'::JSONB) || COALESCE(p_metadata, '{}'::JSONB);
  UPDATE billing.usage_charges
  SET charged_credits = charged_credits + v_applied,
      status = CASE
        WHEN v_markup = 0 THEN 'free'
        WHEN charged_credits + v_applied = v_target THEN 'reconciled'
        ELSE 'partial'
      END,
      billing_mode = COALESCE(v_metadata ->> 'billing_mode', billing_mode),
      quote = quote || jsonb_build_object('charge', (quote -> 'charge') || jsonb_build_object(
        'calculated_amount', v_target,
        'fallback_used', false,
        'metadata', v_metadata,
        'reconciled_at', now())),
      updated_at = now()
  WHERE id = v_charge.id
  RETURNING * INTO v_charge;

  RETURN jsonb_build_object(
    'reconcile_status', v_charge.status,
    'wallet', to_jsonb(v_wallet),
    'charge', billing.chat_charge_json(v_charge)
  );
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM NOT IN ('MAIN_CREDITS_INSUFFICIENT','TOTAL_CREDITS_INSUFFICIENT') THEN RAISE; END IF;
    PERFORM billing.fail_chat_charge_for_balance(p_charge_key,SQLERRM);
    RETURN jsonb_build_object('charge_status','insufficient_balance','error_code',SQLERRM);
  END;
END
$function$
;

REVOKE ALL ON FUNCTION billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION billing.refund_wallet_debit(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing.refund_wallet_debit(text,text,text) TO service_role;
REVOKE ALL ON FUNCTION billing.reconcile_llm_usage(uuid,numeric,numeric,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION billing.reconcile_llm_usage(uuid,numeric,numeric,jsonb) TO service_role;
