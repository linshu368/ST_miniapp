-- 20261216_creator_reward_no_secondary.sql 的本地验证底座：
-- 生产 2026-12-16 迁移前的相关表结构（列、默认值、CHECK、唯一索引、触发器）与函数原文（pg_get_functiondef 只读采集，CRLF 统一为 LF）。
-- 只用于一次性隔离本地库，不连任何远端。

CREATE SCHEMA IF NOT EXISTS app_core;
CREATE SCHEMA IF NOT EXISTS billing;
CREATE SCHEMA IF NOT EXISTS experience;
CREATE SCHEMA IF NOT EXISTS media_plaza;

DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN CREATE ROLE service_role NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;

GRANT USAGE ON SCHEMA app_core, billing, experience, media_plaza TO service_role;

CREATE TABLE app_core.users (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  tg_id text,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE app_core.characters (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  name text DEFAULT 'card' NOT NULL
);

CREATE TABLE billing.user_wallets (
  user_id uuid NOT NULL PRIMARY KEY REFERENCES app_core.users(id) ON DELETE CASCADE,
  main_credits numeric(14,1) DEFAULT 0 NOT NULL,
  bonus_credits numeric(14,1) DEFAULT 0 NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  first_paid_at timestamptz,
  last_paid_at timestamptz,
  total_paid_amount numeric(12,2) DEFAULT 0 NOT NULL,
  total_credits numeric(14,1) GENERATED ALWAYS AS ((main_credits + bonus_credits)) STORED,
  CONSTRAINT user_wallets_bonus_credits_check CHECK ((bonus_credits >= (0)::numeric)),
  CONSTRAINT user_wallets_main_credits_check CHECK ((main_credits >= (0)::numeric))
);

CREATE TABLE billing.wallet_ledger (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_core.users(id) ON DELETE CASCADE,
  entry_type text NOT NULL,
  amount numeric(14,1) NOT NULL,
  main_delta numeric(14,1) DEFAULT 0 NOT NULL,
  bonus_delta numeric(14,1) DEFAULT 0 NOT NULL,
  balance_main numeric(14,1) NOT NULL,
  balance_bonus numeric(14,1) NOT NULL,
  reference_type text,
  reference_id text,
  metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
  created_at timestamptz DEFAULT now() NOT NULL,
  debit_key text,
  CONSTRAINT wallet_ledger_amount_check CHECK ((amount <> (0)::numeric)),
  CONSTRAINT wallet_ledger_balance_bonus_check CHECK ((balance_bonus >= (0)::numeric)),
  CONSTRAINT wallet_ledger_balance_main_check CHECK ((balance_main >= (0)::numeric)),
  CONSTRAINT wallet_ledger_entry_type_check CHECK (
    ((entry_type = ANY (ARRAY['recharge'::text, 'chat_debit'::text, 'refund'::text, 'adjustment'::text, 'checkin_bonus'::text, 'wish_reward'::text, 'invite_reward'::text, 'community_reward'::text, 'image_generation'::text, 'vip_bonus'::text, 'image_plaza_generation'::text, 'image_plaza_share_reward'::text]))
     OR (entry_type = ANY (ARRAY['creator_reward'::text, 'creator_reward_reversal'::text]))
     OR (entry_type = 'survey_reward'::text)
     OR (entry_type = ANY (ARRAY['media_plaza_video_reserve'::text, 'media_plaza_video_refund'::text]))
     OR (entry_type = 'status_refresh'::text)
     OR (entry_type = 'novel_unlock'::text)
     OR (entry_type = 'bonus_merge'::text)
     OR (entry_type = 'bio_link_reward'::text))
  ) NOT VALID
);

CREATE TABLE billing.usage_charges (
  id uuid NOT NULL PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_core.users(id) ON DELETE CASCADE,
  kind text NOT NULL,
  subject_id uuid,
  status text NOT NULL,
  billing_mode text,
  wallet_policy text,
  quoted_credits numeric(14,1),
  charged_credits numeric(14,1) DEFAULT 0 NOT NULL,
  debit_ledger_id uuid REFERENCES billing.wallet_ledger(id),
  refund_ledger_id uuid REFERENCES billing.wallet_ledger(id),
  generation_id text,
  quote jsonb DEFAULT '{}'::jsonb NOT NULL,
  settled_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL,
  reserved_main_credits numeric(14,1) DEFAULT 0 NOT NULL,
  reserved_bonus_credits numeric(14,1) DEFAULT 0 NOT NULL,
  CONSTRAINT usage_charges_kind_check CHECK ((kind = ANY (ARRAY['chat_text'::text, 'chat_voice'::text, 'plaza_image'::text, 'plaza_video'::text, 'status_refresh'::text, 'novel_unlock'::text]))),
  CONSTRAINT usage_charges_reservation_nonnegative CHECK (((reserved_main_credits >= (0)::numeric) AND (reserved_bonus_credits >= (0)::numeric))),
  CONSTRAINT usage_charges_status_check CHECK ((status = ANY (ARRAY['quoted'::text, 'reserved'::text, 'pending'::text, 'charged'::text, 'free'::text, 'failed'::text, 'waived'::text, 'refunded'::text, 'partial'::text, 'reconciled'::text, 'historical'::text])))
);

CREATE TABLE billing.wallet_refunds (
  refund_key text NOT NULL PRIMARY KEY,
  debit_ledger_id uuid NOT NULL UNIQUE REFERENCES billing.wallet_ledger(id),
  refund_ledger_id uuid NOT NULL UNIQUE REFERENCES billing.wallet_ledger(id),
  user_id uuid NOT NULL REFERENCES app_core.users(id) ON DELETE CASCADE,
  main_amount numeric(14,1) NOT NULL CHECK (main_amount >= 0),
  bonus_amount numeric(14,1) NOT NULL CHECK (bonus_amount >= 0),
  total_amount numeric(14,1) NOT NULL CHECK (total_amount > 0),
  reason text,
  created_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT wallet_refunds_split_check CHECK (((main_amount + bonus_amount) = total_amount))
);

CREATE TABLE billing.character_creator_reward_balances (
  creator_user_id uuid NOT NULL PRIMARY KEY REFERENCES app_core.users(id),
  outstanding_debt numeric(14,1) DEFAULT 0 NOT NULL CONSTRAINT character_creator_reward_balances_outstanding_debt_check CHECK ((outstanding_debt >= (0)::numeric)),
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE billing.character_creator_rewards (
  charge_key uuid NOT NULL PRIMARY KEY,
  character_id uuid NOT NULL REFERENCES app_core.characters(id),
  creator_user_id uuid NOT NULL REFERENCES app_core.users(id),
  payer_user_id uuid NOT NULL REFERENCES app_core.users(id),
  charged_amount numeric(14,1) NOT NULL CONSTRAINT character_creator_rewards_charged_amount_check CHECK ((charged_amount > (0)::numeric)),
  reward_rate numeric(4,2) NOT NULL CONSTRAINT character_creator_rewards_reward_rate_check CHECK ((reward_rate = 0.4)),
  reward_amount numeric(14,1) NOT NULL CONSTRAINT character_creator_rewards_reward_amount_check CHECK ((reward_amount > (0)::numeric)),
  debt_offset_amount numeric(14,1) DEFAULT 0 NOT NULL CONSTRAINT character_creator_rewards_debt_offset_amount_check CHECK ((debt_offset_amount >= (0)::numeric)),
  credited_amount numeric(14,1) NOT NULL CONSTRAINT character_creator_rewards_credited_amount_check CHECK ((credited_amount >= (0)::numeric)),
  grant_ledger_id uuid REFERENCES billing.wallet_ledger(id),
  reversal_recovered_amount numeric(14,1) DEFAULT 0 NOT NULL CONSTRAINT character_creator_rewards_reversal_recovered_amount_check CHECK ((reversal_recovered_amount >= (0)::numeric)),
  reversal_debt_amount numeric(14,1) DEFAULT 0 NOT NULL CONSTRAINT character_creator_rewards_reversal_debt_amount_check CHECK ((reversal_debt_amount >= (0)::numeric)),
  reversal_ledger_id uuid REFERENCES billing.wallet_ledger(id),
  reversed_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT character_creator_rewards_check CHECK ((creator_user_id <> payer_user_id)),
  CONSTRAINT character_creator_rewards_check1 CHECK ((reward_amount = round((charged_amount * reward_rate), 1))),
  CONSTRAINT character_creator_rewards_check2 CHECK (((credited_amount + debt_offset_amount) = reward_amount)),
  CONSTRAINT character_creator_rewards_check3 CHECK (
    (((reversed_at IS NULL) AND (reversal_recovered_amount = (0)::numeric) AND (reversal_debt_amount = (0)::numeric))
     OR ((reversed_at IS NOT NULL) AND ((reversal_recovered_amount + reversal_debt_amount) = reward_amount)))
  )
);

CREATE TABLE experience.chat_history (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  user_id uuid NOT NULL,
  status text DEFAULT 'success' NOT NULL,
  assistant_reply text DEFAULT 'ok',
  llm_finish_reason text DEFAULT 'stop',
  llm_charge_id uuid
);

CREATE TABLE experience.chat_generation_requests (
  chat_history_id uuid NOT NULL PRIMARY KEY REFERENCES experience.chat_history(id),
  requires_visible_token boolean DEFAULT false NOT NULL,
  recoverable_delivery boolean DEFAULT false NOT NULL,
  client_delivery_failed boolean DEFAULT false NOT NULL,
  first_token_timeout boolean DEFAULT false NOT NULL,
  server_timeout_stage text,
  user_stop_billing_enabled boolean DEFAULT false NOT NULL,
  billing_rejected boolean DEFAULT false NOT NULL,
  client_outcome text,
  client_reason text,
  client_first_token_visible_ms integer,
  request_received_at timestamptz DEFAULT now() NOT NULL,
  first_token_deadline_ms integer DEFAULT 10000 NOT NULL,
  delivery_attempt_id uuid,
  server_first_token_ready_ms integer
);

CREATE TABLE experience.chat_message_audio (
  id uuid NOT NULL PRIMARY KEY,
  message_id uuid NOT NULL,
  user_id uuid NOT NULL,
  status text DEFAULT 'pending' NOT NULL,
  is_active boolean DEFAULT false NOT NULL,
  spoken_text text,
  spoken_chars integer,
  storage_path text,
  audio_url text,
  duration_ms integer,
  error_code text,
  credits_charged numeric(14,1),
  debit_ledger_id uuid,
  charged_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE media_plaza.image_plaza_conversations (
  id uuid NOT NULL PRIMARY KEY,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE media_plaza.image_plaza_messages (
  id uuid NOT NULL PRIMARY KEY,
  content text DEFAULT '' NOT NULL
);

CREATE TABLE media_plaza.image_plaza_attempts (
  id uuid NOT NULL PRIMARY KEY,
  user_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  assistant_message_id uuid NOT NULL,
  model_id text DEFAULT 'img-m1' NOT NULL,
  mode text DEFAULT 'generate' NOT NULL,
  aspect_ratio text DEFAULT '1:1' NOT NULL,
  resolution text DEFAULT '1k' NOT NULL,
  reasoning boolean DEFAULT false NOT NULL,
  auto_optimize boolean DEFAULT false NOT NULL,
  quote_credits numeric(14,1) NOT NULL,
  status text DEFAULT 'leased' NOT NULL,
  lease_owner text,
  lease_expires_at timestamptz,
  error_code text,
  debit_ledger_id uuid,
  credits_charged numeric(14,1),
  charged_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz DEFAULT now() NOT NULL,
  updated_at timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE media_plaza.image_plaza_artifacts (
  id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
  attempt_id uuid NOT NULL,
  position smallint NOT NULL,
  storage_path text NOT NULL,
  mime_type text NOT NULL,
  byte_size integer NOT NULL,
  width integer NOT NULL,
  height integer NOT NULL
);

CREATE UNIQUE INDEX uq_wallet_ledger_debit_key ON billing.wallet_ledger USING btree (debit_key) WHERE (debit_key IS NOT NULL);
CREATE UNIQUE INDEX uq_wallet_ledger_refund_key ON billing.wallet_ledger USING btree (reference_id) WHERE ((reference_type = 'wallet_refund'::text) AND (entry_type = 'refund'::text));
CREATE UNIQUE INDEX image_plaza_generation_ledger_unique ON billing.wallet_ledger USING btree (reference_type, reference_id) WHERE (reference_type = 'image_plaza_generation'::text);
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
  SELECT COALESCE(sum(reserved_main_credits),0),COALESCE(sum(reserved_bonus_credits),0)
    INTO v_main,v_bonus FROM billing.usage_charges WHERE user_id=NEW.user_id
      AND (reserved_main_credits>0 OR reserved_bonus_credits>0);
  IF NEW.main_credits<v_main OR NEW.bonus_credits<v_bonus THEN
    RAISE EXCEPTION 'TOTAL_CREDITS_INSUFFICIENT' USING ERRCODE='P0001';
  END IF;
  RETURN NEW;
END $function$;

CREATE TRIGGER protect_chat_reserved_balance
  BEFORE UPDATE OF main_credits, bonus_credits ON billing.user_wallets
  FOR EACH ROW EXECUTE FUNCTION billing.protect_chat_reserved_balance();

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
END $function$;

CREATE TRIGGER guard_chat_reservation
  BEFORE INSERT OR UPDATE ON billing.usage_charges
  FOR EACH ROW EXECUTE FUNCTION billing.guard_chat_reservation();

CREATE OR REPLACE FUNCTION billing.chat_charge_json(p_charge billing.usage_charges)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT jsonb_build_object(
    'charge_key', p_charge.id, 'generation_id', p_charge.generation_id, 'user_id', p_charge.user_id,
    'model_id', c -> 'model_id', 'model_openrouter_id', c -> 'model_openrouter_id', 'model_display_name', c -> 'model_display_name',
    'catalog_version', c -> 'catalog_version', 'pricing_config_version', c -> 'pricing_config_version', 'usage_cost_usd', NULL,
    'exchange_rate', c -> 'exchange_rate', 'model_markup', c -> 'model_markup', 'initial_amount', c -> 'initial_amount',
    'calculated_amount', c -> 'calculated_amount', 'charged_amount', p_charge.charged_credits, 'fallback_used', c -> 'fallback_used',
    'status', p_charge.status, 'debit_ledger_id', p_charge.debit_ledger_id, 'metadata', c -> 'metadata',
    'created_at', c -> 'charged_at', 'updated_at', p_charge.updated_at, 'reconciled_at', c -> 'reconciled_at')
  FROM (SELECT p_charge.quote -> 'charge' AS c) d
$function$;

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
  UPDATE billing.usage_charges SET status='failed',settled_at=now(),
    reserved_main_credits=0,reserved_bonus_credits=0,updated_at=now()
    WHERE id=p_charge_id AND kind='chat_text' AND settled_at IS NULL
      AND status IN ('quoted','pending','partial');
END $function$;


CREATE OR REPLACE FUNCTION billing.chat_archived_charge_result(p_charge billing.usage_charges, p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  -- A settled charge whose detail was pruned before db reorg 6b-1 (formerly llm_usage_charge_dedup):
  -- only the durable result survives, never a fabricated detail row.
  IF p_charge.user_id IS DISTINCT FROM p_user_id
     OR p_charge.status NOT IN ('failed','free','charged','partial','reconciled','historical')
     OR p_charge.charged_credits IS NULL OR p_charge.charged_credits < 0 THEN
    RAISE EXCEPTION 'Invalid archived LLM charge result' USING ERRCODE='22023';
  END IF;
  RETURN jsonb_build_object(
    'charge_status','already_archived',
    'archived_charge',jsonb_build_object(
      'charge_key',p_charge.id,'generation_id',p_charge.generation_id,
      'user_id',p_charge.user_id,'status',p_charge.status,
      'charged_amount',p_charge.charged_credits));
END
$function$;

CREATE OR REPLACE FUNCTION billing.chat_delivery_billing_gate(p_charge_key uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE r experience.chat_generation_requests%ROWTYPE; h experience.chat_history%ROWTYPE; v_snapshot jsonb;
BEGIN
  SELECT r0.* INTO r FROM experience.chat_generation_requests r0
  JOIN experience.chat_history h0 ON h0.id=r0.chat_history_id
  WHERE h0.llm_charge_id=p_charge_key FOR UPDATE OF r0;
  IF NOT FOUND OR NOT r.requires_visible_token THEN RETURN 'legacy'; END IF;
  -- db reorg 6b-1b: the frozen quote is read from billing.usage_charges, the row p_charge_key names.
  SELECT u.quote -> 'snapshot' INTO v_snapshot FROM billing.usage_charges u WHERE u.id = p_charge_key;
  IF r.recoverable_delivery THEN
    SELECT * INTO h FROM experience.chat_history WHERE id=r.chat_history_id;
    -- server-facts-delivery-v1: only a failure the server declared can waive a reply.
    -- client_delivery_failed now means a relayed server failure; older rows keep their waiver.
    IF r.client_delivery_failed OR r.first_token_timeout OR r.server_timeout_stage IN ('global','primary','fallback')
       OR h.llm_finish_reason='timeout'
      THEN RETURN 'waived'; END IF;
    IF h.llm_finish_reason='user_cancelled' AND r.user_stop_billing_enabled AND NOT r.billing_rejected
       AND v_snapshot->>'charge_id'=p_charge_key::text
       AND v_snapshot->>'billing_mode'='fixed_tier'
       AND jsonb_typeof(v_snapshot->'payable_credits')='number'
      THEN RETURN 'user_stopped'; END IF;
    IF r.client_outcome='missing' THEN
      IF clock_timestamp() >= r.request_received_at + make_interval(secs=>r.first_token_deadline_ms::double precision/1000+15) THEN RETURN 'waived'; END IF;
      RETURN 'pending';
    END IF;
    -- A durable complete reply belongs to the user even if they left before reading it.
    IF h.status='success' AND h.llm_finish_reason='stop' AND length(btrim(COALESCE(h.assistant_reply,'')))>0
       AND r.delivery_attempt_id IS NOT NULL AND r.server_first_token_ready_ms < r.first_token_deadline_ms
      THEN RETURN 'visible'; END IF;
    IF h.status <> 'streaming' THEN RETURN 'waived'; END IF;
    RETURN 'pending';
  END IF;
  -- A system cutoff cannot become chargeable through a competing stop click.
  IF r.first_token_timeout OR r.server_timeout_stage IN ('global','primary','fallback')
     OR r.client_outcome='timed_out'
     OR (r.client_outcome='not_observed' AND r.client_reason IN
       ('server_timeout','primary_timeout','fallback_timeout')) THEN RETURN 'waived'; END IF;
  SELECT * INTO h FROM experience.chat_history WHERE id=r.chat_history_id;
  IF h.llm_finish_reason='user_cancelled' AND r.user_stop_billing_enabled AND NOT r.billing_rejected
     AND v_snapshot->>'charge_id'=p_charge_key::text
     AND v_snapshot->>'billing_mode'='fixed_tier'
     AND jsonb_typeof(v_snapshot->'payable_credits')='number'
    THEN RETURN 'user_stopped'; END IF;
  IF r.client_outcome='observed' AND r.client_first_token_visible_ms IS NOT NULL
     AND r.client_first_token_visible_ms < r.first_token_deadline_ms THEN RETURN 'visible'; END IF;
  IF r.client_outcome IN ('timed_out','not_observed')
     OR clock_timestamp() >= r.request_received_at
       + make_interval(secs => r.first_token_deadline_ms::double precision / 1000 + 15)
    THEN RETURN 'waived'; END IF;
  RETURN 'pending';
END;
$function$;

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
$function$;

CREATE OR REPLACE FUNCTION billing.lock_character_creator_wallets(p_payer uuid, p_reward jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_creator uuid; v_character uuid;
BEGIN
  IF p_reward IS NULL THEN RETURN; END IF;
  IF jsonb_typeof(p_reward) <> 'object'
     OR p_reward->>'wallet' IS DISTINCT FROM 'bonus'
     OR p_reward->>'policy_version' IS DISTINCT FROM '1'
     OR (p_reward->>'rate')::numeric IS DISTINCT FROM 0.4 THEN
    RAISE EXCEPTION 'Invalid frozen creator reward policy' USING ERRCODE='22023';
  END IF;
  v_creator := (p_reward->>'creator_user_id')::uuid;
  v_character := (p_reward->>'character_id')::uuid;
  IF p_payer IS NULL OR v_creator IS NULL OR v_character IS NULL THEN
    RAISE EXCEPTION 'Incomplete frozen creator reward identity' USING ERRCODE='22023';
  END IF;
  IF v_creator = p_payer THEN RETURN; END IF;
  -- Prelock BOTH wallets before apply_wallet_debit. A uses B's card while B uses
  -- A's card must never acquire their two wallet locks in opposite orders.
  INSERT INTO billing.user_wallets(user_id)
    SELECT u FROM unnest(ARRAY[p_payer, v_creator]) AS ids(u) ORDER BY u
    ON CONFLICT(user_id) DO NOTHING;
  PERFORM w.user_id FROM billing.user_wallets w
    WHERE w.user_id IN (p_payer, v_creator) ORDER BY w.user_id FOR UPDATE;
END $function$;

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
$function$;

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

  -- 2026-12-09 起不再有专项：退款一律退回通用（流水与退款记录都记 main）。
  v_main := v_total;
  v_bonus := 0;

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
$function$;

CREATE OR REPLACE FUNCTION billing.grant_character_creator_reward(p_charge billing.usage_charges)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_rule jsonb; v_creator uuid; v_reward numeric(14,1); v_offset numeric(14,1);
  v_credit numeric(14,1); v_debt numeric(14,1); v_ledger uuid; v_metadata jsonb;
BEGIN
  -- db reorg 6b-1c: the charge detail lives in usage_charges.quote.charge; same rules as the llm_usage_charges overload.
  v_metadata := p_charge.quote->'charge'->'metadata';
  v_rule := v_metadata->'creator_reward';
  IF v_rule IS NULL OR p_charge.charged_credits <= 0
    OR p_charge.status IN ('pending','free','failed')
    OR v_metadata->>'business_status' = 'refunded' THEN RETURN; END IF;
  v_creator := (v_rule->>'creator_user_id')::uuid;
  IF v_creator = p_charge.user_id THEN RETURN; END IF;
  -- Called only by the final charge branch; an archived or duplicate charge
  -- returns earlier and cannot recreate grants after detail retention.
  IF EXISTS(SELECT 1 FROM billing.character_creator_rewards WHERE charge_key=p_charge.id) THEN RETURN; END IF;
  v_reward := round(p_charge.charged_credits * (v_rule->>'rate')::numeric, 1);
  IF v_reward <= 0 THEN RETURN; END IF;
  INSERT INTO billing.character_creator_reward_balances(creator_user_id)
    VALUES(v_creator) ON CONFLICT(creator_user_id) DO NOTHING;
  SELECT outstanding_debt INTO v_debt FROM billing.character_creator_reward_balances
    WHERE creator_user_id=v_creator FOR UPDATE;
  v_offset := least(v_debt, v_reward);
  v_credit := v_reward-v_offset;
  UPDATE billing.character_creator_reward_balances
    SET outstanding_debt=outstanding_debt-v_offset, updated_at=now()
    WHERE creator_user_id=v_creator;
  IF v_credit > 0 THEN
    SELECT o_ledger_id INTO v_ledger FROM billing.grant_bonus_credits(
      v_creator, v_credit, 'creator_reward', 'llm_creator_reward', p_charge.id::text,
      jsonb_build_object('charge_key',p_charge.id,'character_id',v_rule->>'character_id',
        'charged_amount',p_charge.charged_credits,'reward_amount',v_reward,
        'debt_offset_amount',v_offset,'policy_version',1));
  END IF;
  INSERT INTO billing.character_creator_rewards(charge_key, character_id, creator_user_id,
    payer_user_id, charged_amount, reward_rate, reward_amount, debt_offset_amount,
    credited_amount, grant_ledger_id)
  VALUES(p_charge.id,(v_rule->>'character_id')::uuid,v_creator,p_charge.user_id,
    p_charge.charged_credits,0.4,v_reward,v_offset,v_credit,v_ledger);
END
$function$;

CREATE OR REPLACE FUNCTION billing.reverse_character_creator_reward(p_charge_key uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE r billing.character_creator_rewards; w billing.user_wallets;
  v_reserved_main numeric; v_reserved_bonus numeric;
  v_from_bonus numeric(14,1); v_from_main numeric(14,1);
  v_recovered numeric(14,1); v_debt numeric(14,1); v_ledger uuid;
BEGIN
  SELECT * INTO r FROM billing.character_creator_rewards WHERE charge_key=p_charge_key FOR UPDATE;
  IF NOT FOUND OR r.reversed_at IS NOT NULL THEN RETURN; END IF;
  SELECT * INTO w FROM billing.user_wallets WHERE user_id=r.creator_user_id FOR UPDATE;
  -- Never block the payer's refund because the creator already spent a reward.
  -- Reversing a reward that had offset older debt reinstates the same gross debt.
  -- 只扣没被作者自己进行中对话预留的部分，否则 protect_chat_reserved_balance 会让付款方退款失败。
  SELECT COALESCE(sum(reserved_main_credits),0), COALESCE(sum(reserved_bonus_credits),0)
    INTO v_reserved_main, v_reserved_bonus FROM billing.usage_charges
    WHERE user_id=r.creator_user_id AND (reserved_main_credits>0 OR reserved_bonus_credits>0);
  v_from_bonus := greatest(0, least(w.bonus_credits-v_reserved_bonus, r.reward_amount));
  v_from_main := greatest(0, least(w.main_credits-v_reserved_main, r.reward_amount-v_from_bonus));
  v_recovered := v_from_bonus+v_from_main;
  v_debt := r.reward_amount-v_recovered;
  IF v_recovered > 0 THEN
    UPDATE billing.user_wallets SET bonus_credits=bonus_credits-v_from_bonus,
      main_credits=main_credits-v_from_main, updated_at=now()
      WHERE user_id=r.creator_user_id RETURNING * INTO w;
    INSERT INTO billing.wallet_ledger(user_id,entry_type,amount,main_delta,bonus_delta,
      balance_main,balance_bonus,reference_type,reference_id,metadata)
    VALUES(r.creator_user_id,'creator_reward_reversal',-v_recovered,-v_from_main,-v_from_bonus,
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

CREATE OR REPLACE FUNCTION billing.reserve_chat_charge(p_history_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  c billing.usage_charges; w billing.user_wallets;
  v_amount numeric; v_policy text; v_main numeric; v_bonus numeric;
BEGIN
  SELECT u.* INTO STRICT c FROM billing.usage_charges u
    JOIN experience.chat_history h ON h.llm_charge_id=u.id
    WHERE h.id=p_history_id AND u.kind='chat_text' AND u.subject_id=h.id;
  v_amount := COALESCE((c.quote#>>'{snapshot,payable_credits}')::numeric,
    (c.quote#>>'{snapshot,fixed_deduction}')::numeric);
  v_policy := c.quote#>>'{snapshot,wallet_policy}';
  IF v_amount IS NULL OR v_amount < 0 OR v_amount <> trunc(v_amount)
     OR v_policy IS NULL OR v_policy NOT IN ('main_only','main_then_bonus') THEN
    RAISE EXCEPTION 'Invalid chat reservation quote' USING ERRCODE='22023';
  END IF;
  IF c.settled_at IS NOT NULL OR c.status NOT IN ('quoted','pending') THEN
    RAISE EXCEPTION 'Chat reservation is no longer open' USING ERRCODE='PT409';
  END IF;
  IF c.reserved_main_credits+c.reserved_bonus_credits > 0 THEN
    IF c.reserved_main_credits+c.reserved_bonus_credits <> v_amount THEN
      RAISE EXCEPTION 'Chat reservation quote differs' USING ERRCODE='22023';
    END IF;
    RETURN;
  END IF;
  IF v_amount=0 THEN RETURN; END IF;
  -- All admission and consumption arbitrate through the same wallet row lock.
  SELECT * INTO STRICT w FROM billing.user_wallets WHERE user_id=c.user_id FOR UPDATE;
  SELECT w.main_credits-COALESCE(sum(u.reserved_main_credits),0),
         w.bonus_credits-COALESCE(sum(u.reserved_bonus_credits),0)
    INTO v_main,v_bonus FROM billing.usage_charges u WHERE u.user_id=c.user_id
      AND (u.reserved_main_credits>0 OR u.reserved_bonus_credits>0);
  IF v_policy='main_only' THEN
    IF v_main<v_amount THEN
      RAISE EXCEPTION 'MAIN_CREDITS_INSUFFICIENT' USING ERRCODE='P0001',
        DETAIL=json_build_object('credits_required',v_amount,'credits_available',greatest(v_main,0))::text;
    END IF;
    v_main:=v_amount; v_bonus:=0;
  ELSE
    IF v_main+v_bonus<v_amount THEN
      RAISE EXCEPTION 'TOTAL_CREDITS_INSUFFICIENT' USING ERRCODE='P0001',
        DETAIL=json_build_object('credits_required',v_amount,'credits_available',greatest(v_main+v_bonus,0))::text;
    END IF;
    v_bonus:=least(v_bonus,v_amount); v_main:=v_amount-v_bonus;
  END IF;
  UPDATE billing.usage_charges SET reserved_main_credits=v_main,reserved_bonus_credits=v_bonus
    WHERE id=c.id;
END $function$;

CREATE OR REPLACE FUNCTION billing.charge_llm_usage(p_charge_key uuid, p_generation_id text, p_user_id uuid, p_model_id text, p_model_openrouter_id text, p_model_display_name text, p_catalog_version integer, p_pricing_config_version integer, p_usage_cost_usd numeric, p_exchange_rate numeric, p_model_markup numeric, p_calculated_amount numeric, p_fallback_used boolean, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  -- db reorg 6b-1c: billing.usage_charges is the only charge record. A row is
  --   * charged detail  (quote ? 'charge')            -> what llm_usage_charges used to hold;
  --   * archived result (no detail, terminal status)  -> what llm_usage_charge_dedup used to hold after pruning;
  --   * open quote      (no detail, status 'quoted')  -> no charge yet: this call charges and fills that row.
  v_existing billing.usage_charges;
  v_charge billing.usage_charges;
  v_metadata JSONB := COALESCE(p_metadata, '{}'::JSONB);
  v_stored JSONB;
  v_quote_metadata JSONB;
  v_fixed BOOLEAN;
  v_chat_status TEXT;
  v_finish_reason TEXT;
  v_waiting_finish BOOLEAN;
  v_non_billable_fixed BOOLEAN;
  v_pending BOOLEAN;
  v_quoted NUMERIC;
  v_amount NUMERIC(14,1);
  v_policy TEXT;
  v_category TEXT;
  v_debit_key TEXT;
  v_debit JSONB;
  v_ledger_id UUID;
  v_main NUMERIC(14,1) := 0;
  v_bonus NUMERIC(14,1) := 0;
  v_wallet_json JSONB;
  v_billing_gate TEXT;
  v_difference_reason TEXT;
  v_has_existing BOOLEAN := false;
  v_open_quote BOOLEAN := false;
  v_delivery_gate TEXT;
  v_stop_snapshot JSONB;
  v_status TEXT;
  v_recorded NUMERIC(14,1);
BEGIN
  -- chat-balance-terminal-v1
  PERFORM 1 FROM billing.usage_charges WHERE id=p_charge_key FOR UPDATE;
  BEGIN
  IF p_charge_key IS NULL OR p_user_id IS NULL
     OR COALESCE(btrim(p_model_openrouter_id), '') = ''
     OR COALESCE(btrim(p_model_display_name), '') = ''
     OR p_exchange_rate <= 0 OR p_model_markup < 0 THEN
    RAISE EXCEPTION 'invalid LLM usage charge input' USING ERRCODE = '22023';
  END IF;

  -- Read-only terminal fast path: no request-row lock for settled keys.
  -- Charged rows outrank archived results, which outrank open quotes; the own key wins ties.
  SELECT * INTO v_existing
  FROM billing.usage_charges
  WHERE kind = 'chat_text'
    AND (id = p_charge_key OR (p_generation_id IS NOT NULL AND generation_id = p_generation_id))
  ORDER BY (quote ? 'charge') DESC, (status <> 'quoted') DESC, (id = p_charge_key) DESC
  LIMIT 1;
  IF FOUND AND v_existing.quote ? 'charge' THEN
    IF v_existing.user_id IS DISTINCT FROM p_user_id THEN
      RAISE EXCEPTION 'LLM charge owner mismatch' USING ERRCODE='22023';
    END IF;
    IF v_existing.status <> 'pending' THEN
      SELECT to_jsonb(w.*) INTO v_wallet_json FROM billing.user_wallets w
      WHERE w.user_id=v_existing.user_id;
      IF NOT FOUND THEN RAISE EXCEPTION 'Settled LLM charge wallet missing'; END IF;
      RETURN jsonb_build_object('charge_status','already_charged',
        'wallet',v_wallet_json,'charge',billing.chat_charge_json(v_existing));
    END IF;
  ELSIF FOUND AND v_existing.status <> 'quoted' THEN
    RETURN billing.chat_archived_charge_result(v_existing, p_user_id);
  END IF;

  v_delivery_gate := billing.chat_delivery_billing_gate(p_charge_key);
  IF v_delivery_gate='user_stopped' THEN
    SELECT quote -> 'snapshot' INTO v_stop_snapshot FROM billing.usage_charges
      WHERE id=p_charge_key;
    -- The persisted accepted quote wins; no repricing from the current catalogue.
    v_metadata := v_metadata || v_stop_snapshot || jsonb_build_object(
      'billing_mode','fixed_tier','billing_trigger','user_stop',
      'chat_status','stream_interrupted','finish_reason','user_cancelled');
  END IF;
  IF v_delivery_gate <> 'legacy' THEN
    v_metadata := v_metadata || jsonb_build_object('delivery_billing_gate', v_delivery_gate);
    IF COALESCE(v_metadata->>'chat_status', 'success') = 'success'
       AND (v_metadata->>'finish_reason' IS NULL OR v_metadata->>'finish_reason' = 'stop') THEN
      IF v_delivery_gate = 'pending' THEN
        v_metadata := v_metadata || jsonb_build_object(
          'billing_mode', 'fixed_tier', 'finish_reason', NULL);
      ELSIF v_delivery_gate = 'waived' THEN
        v_metadata := v_metadata || jsonb_build_object(
          'billing_mode', 'fixed_tier', 'chat_status', 'stream_interrupted', 'finish_reason', 'timeout');
      END IF;
    END IF;
  END IF;

  v_fixed := COALESCE(v_metadata ->> 'billing_mode', '') = 'fixed_tier';
  v_chat_status := COALESCE(v_metadata ->> 'chat_status', 'success');
  v_finish_reason := v_metadata ->> 'finish_reason';
  v_waiting_finish := v_fixed AND v_chat_status = 'success' AND v_finish_reason IS NULL;
  v_non_billable_fixed := v_fixed
    AND NOT v_waiting_finish
    AND v_delivery_gate <> 'user_stopped'
    AND (v_chat_status <> 'success' OR v_finish_reason <> 'stop');
  v_pending := CASE
    WHEN v_fixed THEN v_waiting_finish
    ELSE p_model_markup > 0
      AND (COALESCE(p_fallback_used, false) OR p_usage_cost_usd IS NULL)
  END;
  v_debit_key := p_charge_key::TEXT;

  SELECT * INTO v_existing
  FROM billing.usage_charges
  WHERE kind = 'chat_text'
    AND (id = p_charge_key OR (p_generation_id IS NOT NULL AND generation_id = p_generation_id))
  ORDER BY (quote ? 'charge') DESC, (status <> 'quoted') DESC, (id = p_charge_key) DESC
  LIMIT 1
  FOR UPDATE;
  v_has_existing := FOUND AND v_existing.quote ? 'charge';
  IF FOUND AND NOT v_has_existing THEN
    IF v_existing.status <> 'quoted' THEN
      RETURN billing.chat_archived_charge_result(v_existing, p_user_id);
    END IF;
    v_open_quote := v_existing.id = p_charge_key;
  END IF;

  IF v_has_existing AND v_existing.status <> 'pending' THEN
    SELECT to_jsonb(w.*) INTO v_wallet_json
    FROM billing.user_wallets w
    WHERE w.user_id = v_existing.user_id
    FOR UPDATE;
    RETURN jsonb_build_object(
      'charge_status', 'already_charged',
      'wallet', v_wallet_json,
      'charge', billing.chat_charge_json(v_existing)
    );
  END IF;

  v_quote_metadata := CASE
    WHEN NOT v_has_existing THEN '{}'::JSONB
    ELSE COALESCE(v_existing.quote -> 'charge' -> 'metadata', '{}'::JSONB)
  END;
  -- 已落库的快照优先于本次参数，避免目录改价或 VIP 到期后重放改写本轮实付。
  v_quoted := COALESCE(
    NULLIF(v_quote_metadata ->> 'payable_credits', '')::NUMERIC,
    NULLIF(v_quote_metadata ->> 'fixed_deduction', '')::NUMERIC,
    NULLIF(v_metadata ->> 'payable_credits', '')::NUMERIC,
    NULLIF(v_metadata ->> 'fixed_deduction', '')::NUMERIC,
    p_calculated_amount,
    0
  );
  IF v_quoted < 0 OR (v_quoted > 0 AND v_quoted <> trunc(v_quoted)) THEN
    RAISE EXCEPTION 'INVALID_AMOUNT' USING ERRCODE = 'P0001';
  END IF;

  v_amount := CASE
    WHEN v_fixed AND (v_waiting_finish OR v_non_billable_fixed) THEN 0
    WHEN v_fixed THEN v_quoted
    WHEN p_model_markup = 0 OR v_pending THEN 0
    ELSE v_quoted
  END;

  v_category := COALESCE(
    NULLIF(v_quote_metadata ->> 'fixed_deduction_category', ''),
    NULLIF(v_metadata ->> 'fixed_deduction_category', ''),
    NULLIF(v_quote_metadata ->> 'model_tier', ''),
    NULLIF(v_metadata ->> 'model_tier', '')
  );
  v_policy := NULLIF(btrim(COALESCE(
    NULLIF(v_quote_metadata ->> 'wallet_policy', ''),
    NULLIF(v_metadata ->> 'wallet_policy', '')
  )), '');
  IF v_policy IS NULL AND v_amount > 0 THEN
    -- free_quota* stay for 1654 stale pending charges from before 6b-1q (newest 2026-09-29).
    IF v_category IN ('light', 'free_quota', 'free_quota_exhausted', 'text_light') THEN
      v_policy := 'main_then_bonus';
    ELSIF v_category IN ('standard', 'premium', 'standard_fallback', 'text_standard', 'text_premium') THEN
      v_policy := 'main_only';
    END IF;
  END IF;
  IF v_amount > 0 AND v_policy IS NULL THEN
    RAISE EXCEPTION 'UNSUPPORTED_WALLET_POLICY' USING ERRCODE = 'P0001';
  END IF;
  IF v_policy IS NOT NULL AND v_policy NOT IN ('main_only', 'main_then_bonus') THEN
    RAISE EXCEPTION 'UNSUPPORTED_WALLET_POLICY' USING ERRCODE = 'P0001';
  END IF;

  v_billing_gate := CASE
    WHEN v_fixed AND v_waiting_finish THEN 'pending_finish_reason'
    WHEN v_fixed AND v_non_billable_fixed THEN 'non_billable'
    WHEN v_fixed AND v_amount = 0 THEN 'free'
    WHEN v_fixed THEN 'billable'
    WHEN p_model_markup = 0 THEN 'free'
    WHEN v_pending THEN 'deferred'
    ELSE 'actual_usage'
  END;
  v_difference_reason := CASE
    WHEN v_delivery_gate = 'user_stopped' THEN 'user_stop'
    WHEN v_delivery_gate = 'pending' THEN 'awaiting_visible_token'
    WHEN v_delivery_gate = 'waived' THEN 'no_visible_token'
    WHEN v_fixed AND v_waiting_finish THEN 'awaiting_finish_reason'
    WHEN v_fixed AND v_chat_status = 'stream_interrupted' THEN 'stream_interrupted'
    WHEN v_fixed AND v_chat_status = 'upstream_error' THEN 'upstream_error'
    WHEN v_fixed AND v_finish_reason = 'content_filter' THEN 'content_filter'
    WHEN v_fixed AND v_finish_reason = 'length' THEN 'length'
    WHEN v_fixed AND v_finish_reason IN ('tool_calls', 'function_call') THEN 'tool_call'
    WHEN v_fixed AND v_non_billable_fixed THEN 'non_stop_finish_reason'
    WHEN NOT v_fixed AND p_model_markup = 0 THEN 'free_model'
    WHEN NOT v_fixed AND v_pending THEN 'awaiting_openrouter_usage'
    ELSE NULL
  END;

  IF v_has_existing AND v_existing.status = 'pending' AND v_waiting_finish THEN
    SELECT to_jsonb(w.*) INTO v_wallet_json
    FROM billing.user_wallets w
    WHERE w.user_id = v_existing.user_id
    FOR UPDATE;
    RETURN jsonb_build_object(
      'charge_status', 'already_pending',
      'wallet', v_wallet_json,
      'charge', billing.chat_charge_json(v_existing)
    );
  END IF;

  v_stored := CASE
    WHEN NOT v_has_existing THEN v_metadata
    ELSE COALESCE(v_existing.quote -> 'charge' -> 'metadata', '{}'::JSONB) || (
      v_metadata
        - 'payable_credits' - 'fixed_deduction' - 'wallet_policy'
        - 'original_credits' - 'discount_rate' - 'discounted_exact'
        - 'vip_active' - 'vip_valid_until' - 'model_tier'
        - 'requires_vip' - 'fixed_deduction_category'
        - 'creator_reward'
    )
  END;
  v_stored := v_stored || jsonb_strip_nulls(jsonb_build_object(
    'payable_credits', v_quoted,
    'wallet_policy', v_policy,
    'billing_mode', CASE
      WHEN v_fixed THEN 'fixed_tier'
      WHEN p_model_markup = 0 THEN 'free'
      WHEN v_pending THEN 'deferred'
      ELSE 'actual_usage'
    END,
    'billing_gate', v_billing_gate,
    'finish_reason', v_finish_reason,
    'difference_reason', v_difference_reason
  ));

  IF v_amount > 0 THEN
    PERFORM billing.lock_character_creator_wallets(p_user_id, v_stored->'creator_reward');
  END IF;

  IF v_has_existing THEN
    IF v_amount > 0 THEN
      -- 不足时异常冒泡，整笔回滚。pending 保持原状，由 sync 以后重试，不写 partial。
      v_debit_key := v_existing.id::TEXT;
      v_debit := billing.apply_wallet_debit(
        v_existing.user_id,
        v_debit_key,
        v_policy,
        v_amount,
        'chat_debit',
        'llm_usage',
        v_debit_key,
        v_stored || jsonb_build_object(
          'generation_id', COALESCE(p_generation_id, v_existing.generation_id),
          'model', p_model_openrouter_id,
          'calculated_amount', v_amount
        )
      );
      v_ledger_id := (v_debit ->> 'ledger_id')::UUID;
      v_main := (v_debit -> 'split' ->> 'main_credits')::NUMERIC;
      v_bonus := (v_debit -> 'split' ->> 'bonus_credits')::NUMERIC;
      v_wallet_json := v_debit -> 'wallet';
      v_stored := v_stored || jsonb_build_object(
        'main_delta', -v_main,
        'bonus_delta', -v_bonus,
        'debit_key', v_debit_key
      );
    ELSE
      INSERT INTO billing.user_wallets (user_id)
      VALUES (v_existing.user_id)
      ON CONFLICT (user_id) DO NOTHING;
      SELECT to_jsonb(w.*) INTO v_wallet_json
      FROM billing.user_wallets w
      WHERE w.user_id = v_existing.user_id;
    END IF;

    UPDATE billing.usage_charges
    SET generation_id = COALESCE(p_generation_id, generation_id),
        status = CASE
          WHEN v_non_billable_fixed THEN 'failed'
          WHEN v_amount = 0 THEN 'free'
          ELSE 'charged'
        END,
        charged_credits = v_amount,
        debit_ledger_id = COALESCE(v_ledger_id, debit_ledger_id),
        billing_mode = COALESCE(v_stored ->> 'billing_mode', billing_mode),
        quote = quote || jsonb_build_object('charge', (quote -> 'charge') || jsonb_build_object(
          'model_openrouter_id', p_model_openrouter_id,
          'model_display_name', p_model_display_name,
          'calculated_amount', v_amount,
          'fallback_used', false,
          'metadata', v_stored,
          'reconciled_at', now())),
        updated_at = now()
    WHERE id = v_existing.id
    RETURNING * INTO v_charge;
  ELSE
    BEGIN
      IF v_amount > 0 THEN
        v_debit := billing.apply_wallet_debit(
          p_user_id,
          v_debit_key,
          v_policy,
          v_amount,
          'chat_debit',
          'llm_usage',
          v_debit_key,
          v_stored || jsonb_build_object(
            'generation_id', p_generation_id,
            'model', p_model_openrouter_id,
            'calculated_amount', v_amount
          )
        );
        v_ledger_id := (v_debit ->> 'ledger_id')::UUID;
        v_main := (v_debit -> 'split' ->> 'main_credits')::NUMERIC;
        v_bonus := (v_debit -> 'split' ->> 'bonus_credits')::NUMERIC;
        v_wallet_json := v_debit -> 'wallet';
        v_stored := v_stored || jsonb_build_object(
          'main_delta', -v_main,
          'bonus_delta', -v_bonus,
          'debit_key', v_debit_key
        );
      ELSE
        INSERT INTO billing.user_wallets (user_id)
        VALUES (p_user_id)
        ON CONFLICT (user_id) DO NOTHING;
        SELECT to_jsonb(w.*) INTO v_wallet_json
        FROM billing.user_wallets w
        WHERE w.user_id = p_user_id;
      END IF;

      v_status := CASE
        WHEN v_pending THEN 'pending'
        WHEN v_fixed AND v_non_billable_fixed THEN 'failed'
        WHEN v_amount = 0 THEN 'free'
        ELSE 'charged'
      END;
      v_recorded := v_amount;
      -- Only free-model failures are represented as failed spending details
      -- (formerly the BEFORE INSERT trigger on llm_usage_charges).
      IF p_model_markup = 0 AND COALESCE(v_stored ->> 'chat_status', 'success') <> 'success' THEN
        v_status := 'failed';
        v_recorded := 0;
        v_stored := v_stored || jsonb_build_object(
          'billing_mode', 'failed_free',
          'difference_reason', 'generation_failed'
        );
      END IF;
      v_stored := jsonb_build_object(
        'model_id', p_model_id, 'model_openrouter_id', p_model_openrouter_id,
        'model_display_name', p_model_display_name,
        'catalog_version', COALESCE(p_catalog_version, 0),
        'pricing_config_version', COALESCE(p_pricing_config_version, 0),
        'exchange_rate', p_exchange_rate::numeric(14,4), 'model_markup', p_model_markup::numeric(4,1),
        'initial_amount', v_recorded, 'calculated_amount', v_recorded, 'fallback_used', false,
        'metadata', v_stored, 'reconciled_at', NULL, 'charged_at', now());

      IF v_open_quote THEN
        UPDATE billing.usage_charges
        SET status = v_status,
            charged_credits = v_recorded,
            debit_ledger_id = v_ledger_id,
            generation_id = COALESCE(p_generation_id, generation_id),
            billing_mode = COALESCE(v_stored -> 'metadata' ->> 'billing_mode', billing_mode),
            quote = quote || jsonb_build_object('charge', v_stored),
            updated_at = now()
        WHERE id = p_charge_key
        RETURNING * INTO v_charge;
      ELSE
        INSERT INTO billing.usage_charges (
          id, user_id, kind, status, charged_credits, debit_ledger_id, generation_id,
          billing_mode, quote, created_at, updated_at
        ) VALUES (
          p_charge_key, p_user_id, 'chat_text', v_status, v_recorded, v_ledger_id, p_generation_id,
          v_stored -> 'metadata' ->> 'billing_mode', jsonb_build_object('charge', v_stored), now(), now()
        ) RETURNING * INTO v_charge;
      END IF;
    EXCEPTION
      WHEN unique_violation THEN
        -- This subtransaction has rolled back its debit. Return only durable proof of the winner.
        SELECT * INTO v_existing
        FROM billing.usage_charges
        WHERE kind = 'chat_text'
          AND (id = p_charge_key OR (p_generation_id IS NOT NULL AND generation_id = p_generation_id))
        ORDER BY (quote ? 'charge') DESC, (status <> 'quoted') DESC, (id = p_charge_key) DESC
        LIMIT 1;
        IF FOUND AND v_existing.quote ? 'charge' THEN
          IF v_existing.user_id IS DISTINCT FROM p_user_id THEN
            RAISE EXCEPTION 'LLM charge owner mismatch' USING ERRCODE='22023';
          END IF;
          SELECT to_jsonb(w.*) INTO v_wallet_json FROM billing.user_wallets w
          WHERE w.user_id=v_existing.user_id;
          IF NOT FOUND THEN RAISE EXCEPTION 'Existing LLM charge wallet missing'; END IF;
          RETURN jsonb_build_object(
            'charge_status',CASE WHEN v_existing.status='pending' THEN 'already_pending' ELSE 'already_charged' END,
            'wallet',v_wallet_json,'charge',billing.chat_charge_json(v_existing));
        ELSIF FOUND AND v_existing.status <> 'quoted' THEN
          RETURN billing.chat_archived_charge_result(v_existing, p_user_id);
        END IF;
        -- An unrelated uniqueness failure is an error, not a successful empty result.
        RAISE;
    END;
  END IF;

  PERFORM billing.grant_character_creator_reward(v_charge);

  RETURN jsonb_build_object(
    'charge_status', v_charge.status,
    'wallet', v_wallet_json,
    'charge', billing.chat_charge_json(v_charge)
  );
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM NOT IN ('MAIN_CREDITS_INSUFFICIENT','TOTAL_CREDITS_INSUFFICIENT') THEN RAISE; END IF;
    PERFORM billing.fail_chat_charge_for_balance(p_charge_key,SQLERRM);
    RETURN jsonb_build_object('charge_status','insufficient_balance','error_code',SQLERRM);
  END;
END
$function$;

CREATE OR REPLACE FUNCTION billing.refund_llm_usage_charge(p_charge_key uuid, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  -- db reorg 6b-1c: reads and writes billing.usage_charges; a row without charge detail is not refundable here.
  v_charge billing.usage_charges;
  v_debit_key TEXT;
  v_ledger_key TEXT;
  v_refund JSONB;
  v_wallet_json JSONB;
  v_status TEXT;
  v_metadata JSONB;
BEGIN
  IF p_charge_key IS NULL THEN
    RAISE EXCEPTION 'INVALID_AMOUNT' USING ERRCODE = 'P0001';
  END IF;

  SELECT * INTO v_charge
  FROM billing.usage_charges
  WHERE id = p_charge_key AND kind = 'chat_text' AND quote ? 'charge'
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status', 'not_found');
  END IF;

  SELECT to_jsonb(w.*) INTO v_wallet_json
  FROM billing.user_wallets w
  WHERE w.user_id = v_charge.user_id;

  IF v_charge.charged_credits <= 0 OR v_charge.debit_ledger_id IS NULL
     OR v_charge.status IN ('pending', 'free', 'failed') THEN
    RETURN jsonb_build_object(
      'ok', true,
      'status', 'not_debited',
      'wallet', v_wallet_json,
      'charge', billing.chat_charge_json(v_charge)
    );
  END IF;

  v_debit_key := p_charge_key::TEXT;
  SELECT ledger.debit_key INTO v_ledger_key
  FROM billing.wallet_ledger ledger
  WHERE ledger.id = v_charge.debit_ledger_id;

  -- 旧扣款没有 debit_key，不能猜拆分。保持余额不动。
  IF v_ledger_key IS NULL OR v_ledger_key IS DISTINCT FROM v_debit_key THEN
    RETURN jsonb_build_object(
      'ok', true,
      'status', 'not_refundable',
      'wallet', v_wallet_json,
      'charge', billing.chat_charge_json(v_charge)
    );
  END IF;

  PERFORM billing.lock_character_creator_wallets(v_charge.user_id, v_charge.quote->'charge'->'metadata'->'creator_reward');
  v_refund := billing.refund_wallet_debit(
    'llm-refund:' || v_debit_key,
    v_debit_key,
    'llm_usage'
  );
  v_status := v_refund ->> 'status';
  PERFORM billing.reverse_character_creator_reward(p_charge_key);
  v_wallet_json := v_refund -> 'wallet';

  v_metadata := COALESCE(v_charge.quote -> 'charge' -> 'metadata', '{}'::JSONB) || jsonb_strip_nulls(jsonb_build_object(
    'compensation_status', 'refunded',
    'business_status', 'refunded',
    'refund_key', v_refund ->> 'refund_key',
    'refund_of', v_debit_key,
    'compensation_reason', NULLIF(btrim(COALESCE(p_reason, '')), '')
  ));
  UPDATE billing.usage_charges
  SET billing_mode = COALESCE(v_metadata ->> 'billing_mode', billing_mode),
      quote = quote || jsonb_build_object('charge', (quote -> 'charge') || jsonb_build_object(
        'metadata', v_metadata,
        'reconciled_at', now())),
      updated_at = now()
  WHERE id = p_charge_key
  RETURNING * INTO v_charge;

  RETURN jsonb_build_object(
    'ok', true,
    'status', v_status,
    'wallet', v_wallet_json,
    'charge', billing.chat_charge_json(v_charge),
    'split', v_refund -> 'split'
  );
END;
$function$;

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

    v_bonus := 0; -- 2026-12-09 起不再有专项：多扣返还一律退回通用。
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
$function$;

CREATE OR REPLACE FUNCTION billing.settle_image_plaza_generation(p_attempt_id uuid, p_user_id uuid, p_artifacts jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_attempt media_plaza.image_plaza_attempts%ROWTYPE;
  v_wallet billing.user_wallets%ROWTYPE;
  v_item JSONB;
  v_bonus NUMERIC(14,1);
  v_main NUMERIC(14,1);
  v_ledger UUID;
BEGIN
  SELECT * INTO v_attempt
  FROM media_plaza.image_plaza_attempts
  WHERE id = p_attempt_id
  FOR UPDATE;
  IF NOT FOUND OR v_attempt.user_id <> p_user_id THEN
    RAISE EXCEPTION 'attempt not found or owner mismatch' USING ERRCODE = '42501';
  END IF;
  IF v_attempt.debit_ledger_id IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'already_settled', 'ledger_id', v_attempt.debit_ledger_id);
  END IF;
  IF v_attempt.status NOT IN ('leased', 'generating', 'storing') THEN
    RAISE EXCEPTION 'attempt is not settleable' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p_artifacts) <> 'array' OR jsonb_array_length(p_artifacts) NOT BETWEEN 1 AND 3 THEN
    RAISE EXCEPTION 'one to three stored artifacts are required' USING ERRCODE = '22023';
  END IF;

  INSERT INTO billing.user_wallets(user_id) VALUES (p_user_id) ON CONFLICT(user_id) DO NOTHING;
  SELECT * INTO v_wallet FROM billing.user_wallets WHERE user_id = p_user_id FOR UPDATE;
  IF v_wallet.main_credits + v_wallet.bonus_credits < v_attempt.quote_credits THEN
    UPDATE media_plaza.image_plaza_attempts
    SET status = 'failed', error_code = 'image_plaza_insufficient_balance', completed_at = now(), updated_at = now()
    WHERE id = p_attempt_id;
    RETURN jsonb_build_object('status', 'insufficient_balance');
  END IF;

  v_bonus := LEAST(v_wallet.bonus_credits, v_attempt.quote_credits);
  v_main := v_attempt.quote_credits - v_bonus;
  UPDATE billing.user_wallets
  SET bonus_credits = bonus_credits - v_bonus,
      main_credits = main_credits - v_main,
      updated_at = now()
  WHERE user_id = p_user_id
  RETURNING * INTO v_wallet;

  INSERT INTO billing.wallet_ledger(
    user_id, entry_type, amount, main_delta, bonus_delta, balance_main, balance_bonus,
    reference_type, reference_id, metadata
  ) VALUES (
    p_user_id, 'image_plaza_generation', -v_attempt.quote_credits, -v_main, -v_bonus,
    v_wallet.main_credits, v_wallet.bonus_credits,
    'image_plaza_generation', p_attempt_id::TEXT,
    jsonb_build_object('conversation_id', v_attempt.conversation_id, 'model_id', v_attempt.model_id,
      'mode', v_attempt.mode, 'aspect_ratio', v_attempt.aspect_ratio,
      'resolution', v_attempt.resolution, 'reasoning', v_attempt.reasoning,
      'auto_optimize', v_attempt.auto_optimize)
  ) RETURNING id INTO v_ledger;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_artifacts)
  LOOP
    INSERT INTO media_plaza.image_plaza_artifacts(
      attempt_id, position, storage_path, mime_type, byte_size, width, height
    ) VALUES (
      p_attempt_id, (v_item->>'position')::SMALLINT, v_item->>'storage_path',
      v_item->>'mime_type', (v_item->>'byte_size')::INTEGER,
      (v_item->>'width')::INTEGER, (v_item->>'height')::INTEGER
    );
  END LOOP;

  UPDATE media_plaza.image_plaza_attempts
  SET status = 'ready', debit_ledger_id = v_ledger, credits_charged = quote_credits,
      charged_at = now(), completed_at = now(), lease_owner = NULL, lease_expires_at = NULL,
      error_code = NULL, updated_at = now()
  WHERE id = p_attempt_id;

  UPDATE media_plaza.image_plaza_messages
  SET content = '生成完成'
  WHERE id = v_attempt.assistant_message_id;
  UPDATE media_plaza.image_plaza_conversations
  SET updated_at = now() WHERE id = v_attempt.conversation_id;
  RETURN jsonb_build_object('status', 'settled', 'ledger_id', v_ledger);
END;
$function$;

CREATE OR REPLACE FUNCTION billing.charge_voice_usage(p_charge_key uuid, p_user_id uuid, p_audio_id uuid, p_amount numeric, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_audio experience.chat_message_audio;
  v_wallet billing.user_wallets;
  v_amount NUMERIC(14,1) := round(GREATEST(COALESCE(p_amount, 0), 0), 1);
  v_available NUMERIC(14,1);
  v_bonus NUMERIC(14,1);
  v_main NUMERIC(14,1);
  v_ledger UUID;
BEGIN
  IF p_charge_key IS NULL OR p_audio_id IS NULL OR p_charge_key <> p_audio_id
     OR p_user_id IS NULL OR v_amount <= 0 THEN
    RAISE EXCEPTION 'invalid voice usage charge input' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_audio FROM experience.chat_message_audio
  WHERE id = p_audio_id FOR UPDATE;
  IF NOT FOUND OR v_audio.user_id <> p_user_id THEN
    RAISE EXCEPTION 'voice attempt not found or owner mismatch' USING ERRCODE = '42501';
  END IF;
  IF v_audio.debit_ledger_id IS NOT NULL THEN
    SELECT * INTO v_wallet FROM billing.user_wallets WHERE user_id = p_user_id;
    RETURN jsonb_build_object('charge_status','already_charged','wallet',to_jsonb(v_wallet),
      'ledger_id',v_audio.debit_ledger_id);
  END IF;
  IF v_audio.status <> 'pending' THEN
    RAISE EXCEPTION 'voice attempt is not pending' USING ERRCODE = '55000';
  END IF;

  INSERT INTO billing.user_wallets(user_id) VALUES(p_user_id) ON CONFLICT(user_id) DO NOTHING;
  SELECT * INTO v_wallet FROM billing.user_wallets WHERE user_id = p_user_id FOR UPDATE;
  v_available := v_wallet.main_credits + v_wallet.bonus_credits;
  IF v_available < v_amount THEN
    RETURN jsonb_build_object('charge_status','insufficient_balance','wallet',to_jsonb(v_wallet),
      'required',v_amount,'available',v_available);
  END IF;

  v_bonus := LEAST(v_wallet.bonus_credits, v_amount);
  v_main := v_amount - v_bonus;
  UPDATE billing.user_wallets SET bonus_credits=bonus_credits-v_bonus,
    main_credits=main_credits-v_main, updated_at=now()
  WHERE user_id=p_user_id RETURNING * INTO v_wallet;

  INSERT INTO billing.wallet_ledger(user_id,entry_type,amount,main_delta,bonus_delta,
    balance_main,balance_bonus,reference_type,reference_id,metadata)
  VALUES(p_user_id,'chat_debit',-v_amount,-v_main,-v_bonus,v_wallet.main_credits,
    v_wallet.bonus_credits,'voice_usage',p_audio_id::TEXT,COALESCE(p_metadata,'{}'::JSONB))
  RETURNING id INTO v_ledger;

  UPDATE experience.chat_message_audio SET is_active=false, updated_at=now()
  WHERE message_id=v_audio.message_id AND is_active=true AND id<>p_audio_id;

  UPDATE experience.chat_message_audio SET status='ready', is_active=true,
    -- metadata 缺字段或显式传 JSON null 时不得清空前序阶段已经落库的结果。
    spoken_text=COALESCE(p_metadata->>'spoken_text', spoken_text),
    spoken_chars=char_length(COALESCE(p_metadata->>'spoken_text', spoken_text, '')),
    storage_path=COALESCE(p_metadata->>'storage_path', storage_path),
    audio_url=COALESCE(p_metadata->>'audio_url', audio_url),
    duration_ms=COALESCE(NULLIF(p_metadata->>'duration_ms','')::INTEGER, duration_ms),
    error_code=NULL,
    credits_charged=v_amount, debit_ledger_id=v_ledger, charged_at=now(), updated_at=now()
  WHERE id=p_audio_id;

  RETURN jsonb_build_object('charge_status','charged','wallet',to_jsonb(v_wallet),'ledger_id',v_ledger);
END;
$function$;


REVOKE ALL ON FUNCTION billing.grant_bonus_credits(uuid,numeric,text,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION billing.grant_bonus_credits(uuid,numeric,text,text,text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb) TO service_role;
REVOKE ALL ON FUNCTION billing.refund_wallet_debit(text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION billing.refund_wallet_debit(text,text,text) TO service_role;
REVOKE ALL ON FUNCTION billing.reconcile_llm_usage(uuid,numeric,numeric,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION billing.reconcile_llm_usage(uuid,numeric,numeric,jsonb) TO service_role;
REVOKE ALL ON FUNCTION billing.settle_image_plaza_generation(uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION billing.settle_image_plaza_generation(uuid,uuid,jsonb) TO service_role;
REVOKE ALL ON FUNCTION billing.charge_voice_usage(uuid,uuid,uuid,numeric,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION billing.charge_voice_usage(uuid,uuid,uuid,numeric,jsonb) TO service_role;
REVOKE ALL ON FUNCTION billing.charge_llm_usage(uuid,text,uuid,text,text,text,integer,integer,numeric,numeric,numeric,numeric,boolean,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION billing.charge_llm_usage(uuid,text,uuid,text,text,text,integer,integer,numeric,numeric,numeric,numeric,boolean,jsonb) TO service_role;
REVOKE ALL ON FUNCTION billing.refund_llm_usage_charge(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION billing.refund_llm_usage_charge(uuid,text) TO service_role;
REVOKE ALL ON FUNCTION billing.grant_character_creator_reward(billing.usage_charges) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION billing.grant_character_creator_reward(billing.usage_charges) TO postgres;
REVOKE ALL ON FUNCTION billing.reverse_character_creator_reward(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION billing.reverse_character_creator_reward(uuid) TO postgres;
