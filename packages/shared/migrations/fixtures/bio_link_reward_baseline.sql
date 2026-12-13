-- 20261210_bio_link_reward.sql 的本地验证底座：生产 2026-12-10 的表结构（列、默认值、主键/唯一/CHECK、唯一索引，
-- 不含外键）与迁移前的函数原文（pg_get_functiondef 只读采集）。只用于一次性本地库，不连任何远端。
CREATE SCHEMA IF NOT EXISTS app_core;
CREATE SCHEMA IF NOT EXISTS admin;
CREATE SCHEMA IF NOT EXISTS traffic;
CREATE SCHEMA IF NOT EXISTS features;
CREATE SCHEMA IF NOT EXISTS billing;
CREATE SCHEMA IF NOT EXISTS experience;

CREATE TABLE app_core.users (id uuid DEFAULT gen_random_uuid() NOT NULL, tg_id text, created_at timestamp with time zone DEFAULT now() NOT NULL, updated_at timestamp with time zone DEFAULT now() NOT NULL, tg_username text, tg_first_name text, tg_last_name text, tg_avatar_url text, display_name text, custom_avatar_url text, origin_surface text DEFAULT 'telegram'::text NOT NULL);
CREATE TABLE app_core.runtime_config (key text NOT NULL, value jsonb, description text, version integer DEFAULT 1, updated_at timestamp(6) with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL, text_value text);
CREATE TABLE admin.managed_config_keys (config_key text NOT NULL, managed_via text DEFAULT 'operations_config'::text NOT NULL, retired_at timestamp with time zone, note text, created_at timestamp with time zone DEFAULT now() NOT NULL);
CREATE TABLE traffic.invite_codes (user_id uuid NOT NULL, code text NOT NULL, center_first_entered_at timestamp with time zone, created_at timestamp with time zone DEFAULT now() NOT NULL);
CREATE TABLE traffic.invite_relations (id uuid DEFAULT gen_random_uuid() NOT NULL, inviter_user_id uuid NOT NULL, invitee_user_id uuid NOT NULL, invite_code text NOT NULL, bound_at timestamp with time zone DEFAULT now() NOT NULL);
CREATE TABLE traffic.invite_reward_logs (id uuid DEFAULT gen_random_uuid() NOT NULL, relation_id uuid NOT NULL, inviter_user_id uuid NOT NULL, rule_key text NOT NULL, event_ref text NOT NULL, credits integer NOT NULL, granted_at timestamp with time zone DEFAULT now() NOT NULL);
CREATE TABLE features.free_chat_grants (id uuid DEFAULT gen_random_uuid() NOT NULL, user_id uuid NOT NULL, starts_at timestamp with time zone NOT NULL, ends_at timestamp with time zone NOT NULL, hours integer NOT NULL, operator text NOT NULL, reason text, granted_at timestamp with time zone DEFAULT now() NOT NULL);
CREATE TABLE features.notifications (id uuid DEFAULT gen_random_uuid() NOT NULL, scope text NOT NULL, category text NOT NULL, title text NOT NULL, body text NOT NULL, user_id uuid, sort_order integer DEFAULT 0 NOT NULL, is_published boolean DEFAULT false NOT NULL, published_at timestamp with time zone, created_by uuid, created_at timestamp with time zone DEFAULT now() NOT NULL, updated_at timestamp with time zone DEFAULT now() NOT NULL, deleted_at timestamp with time zone, kind text, business_key text, action_path text, metadata jsonb);
CREATE TABLE features.user_marks (user_id uuid NOT NULL, mark_key text NOT NULL, count integer DEFAULT 0 NOT NULL, first_at timestamp with time zone, last_at timestamp with time zone, last_action text, last_action_at timestamp with time zone, created_at timestamp with time zone DEFAULT now() NOT NULL, updated_at timestamp with time zone DEFAULT now() NOT NULL);
CREATE TABLE billing.user_wallets (user_id uuid NOT NULL, main_credits numeric(14,1) DEFAULT 0 NOT NULL, bonus_credits numeric(14,1) DEFAULT 0 NOT NULL, created_at timestamp with time zone DEFAULT now() NOT NULL, updated_at timestamp with time zone DEFAULT now() NOT NULL, first_paid_at timestamp with time zone, last_paid_at timestamp with time zone, total_paid_amount numeric(12,2) DEFAULT 0 NOT NULL, total_credits numeric(14,1) GENERATED ALWAYS AS ((main_credits + bonus_credits)) STORED);
CREATE TABLE billing.wallet_ledger (id uuid DEFAULT gen_random_uuid() NOT NULL, user_id uuid NOT NULL, entry_type text NOT NULL, amount numeric(14,1) NOT NULL, main_delta numeric(14,1) DEFAULT 0 NOT NULL, bonus_delta numeric(14,1) DEFAULT 0 NOT NULL, balance_main numeric(14,1) NOT NULL, balance_bonus numeric(14,1) NOT NULL, reference_type text, reference_id text, metadata jsonb DEFAULT '{}'::jsonb NOT NULL, created_at timestamp with time zone DEFAULT now() NOT NULL, debit_key text);
CREATE TABLE billing.payment_orders (id text NOT NULL, user_id uuid NOT NULL, status text DEFAULT 'pending'::text NOT NULL, payment_type text NOT NULL, amount_cents integer NOT NULL, credits_amount integer NOT NULL, bonus_credits integer DEFAULT 0 NOT NULL, provider_transaction_id text, credits_added boolean DEFAULT false NOT NULL, created_at timestamp with time zone DEFAULT now() NOT NULL, expires_at timestamp with time zone NOT NULL, paid_at timestamp with time zone, settled_by text, product_type text DEFAULT 'credits'::text NOT NULL, product_id text, vip_duration_days integer, vip_bonus_credits integer, fulfillment_applied boolean DEFAULT false NOT NULL, vip_valid_until timestamp with time zone, vip_bonus_main_credits integer DEFAULT 0 NOT NULL);
CREATE TABLE experience.user_chat_stats (user_id uuid NOT NULL, total_round bigint DEFAULT 0 NOT NULL, updated_at timestamp with time zone DEFAULT now() NOT NULL);

ALTER TABLE app_core.users ADD CONSTRAINT users_tg_id_key UNIQUE (tg_id);
ALTER TABLE app_core.users ADD CONSTRAINT users_pkey PRIMARY KEY (id);
ALTER TABLE app_core.users ADD CONSTRAINT users_origin_surface_format_check CHECK ((origin_surface ~ '^[a-z][a-z0-9_]{1,31}$'::text));
ALTER TABLE app_core.runtime_config ADD CONSTRAINT runtime_config_pkey PRIMARY KEY (key);
ALTER TABLE admin.managed_config_keys ADD CONSTRAINT managed_config_keys_pkey PRIMARY KEY (config_key);
ALTER TABLE admin.managed_config_keys ADD CONSTRAINT managed_config_keys_key_format CHECK ((config_key ~ '^[a-z][a-z0-9_]*$'::text));
ALTER TABLE admin.managed_config_keys ADD CONSTRAINT managed_config_keys_managed_via_check CHECK ((managed_via = ANY (ARRAY['operations_config'::text, 'text_postprocess'::text])));
ALTER TABLE traffic.invite_codes ADD CONSTRAINT invite_codes_code_key UNIQUE (code);
ALTER TABLE traffic.invite_codes ADD CONSTRAINT invite_codes_pkey PRIMARY KEY (user_id);
ALTER TABLE traffic.invite_codes ADD CONSTRAINT invite_codes_code_check CHECK ((code ~ '^[A-Z0-9]{8}$'::text));
ALTER TABLE traffic.invite_relations ADD CONSTRAINT invite_relations_invitee_user_id_key UNIQUE (invitee_user_id);
ALTER TABLE traffic.invite_relations ADD CONSTRAINT invite_relations_pkey PRIMARY KEY (id);
ALTER TABLE traffic.invite_relations ADD CONSTRAINT invite_no_self CHECK ((inviter_user_id <> invitee_user_id));
ALTER TABLE traffic.invite_reward_logs ADD CONSTRAINT invite_reward_dedup UNIQUE (relation_id, rule_key, event_ref);
ALTER TABLE traffic.invite_reward_logs ADD CONSTRAINT invite_reward_logs_pkey PRIMARY KEY (id);
ALTER TABLE traffic.invite_reward_logs ADD CONSTRAINT invite_reward_logs_credits_check CHECK ((credits > 0));
ALTER TABLE features.free_chat_grants ADD CONSTRAINT free_chat_grants_pkey PRIMARY KEY (id);
ALTER TABLE features.free_chat_grants ADD CONSTRAINT free_chat_grants_hours_check CHECK (((hours >= 1) AND (hours <= 720)));
ALTER TABLE features.free_chat_grants ADD CONSTRAINT free_chat_grants_window_check CHECK ((ends_at > starts_at));
ALTER TABLE features.notifications ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);
ALTER TABLE features.notifications ADD CONSTRAINT notifications_action_path_check CHECK (((action_path IS NULL) OR (((char_length(action_path) >= 1) AND (char_length(action_path) <= 200)) AND (action_path ~~ '/%'::text))));
ALTER TABLE features.notifications ADD CONSTRAINT notifications_body_check CHECK (((char_length(TRIM(BOTH FROM body)) >= 1) AND (char_length(TRIM(BOTH FROM body)) <= 4000)));
ALTER TABLE features.notifications ADD CONSTRAINT notifications_category_check CHECK ((category = ANY (ARRAY['announcement'::text, 'activity'::text, 'system'::text, 'interaction'::text])));
ALTER TABLE features.notifications ADD CONSTRAINT notifications_kind_check CHECK (((kind IS NULL) OR (kind = ANY (ARRAY['vip_expiry'::text, 'character_wish_response'::text]))));
ALTER TABLE features.notifications ADD CONSTRAINT notifications_scope_check CHECK ((scope = ANY (ARRAY['official'::text, 'personal'::text])));
ALTER TABLE features.notifications ADD CONSTRAINT notifications_scope_target_check CHECK (((scope = 'official'::text) OR ((scope = 'personal'::text) AND (user_id IS NOT NULL))));
ALTER TABLE features.notifications ADD CONSTRAINT notifications_sort_order_check CHECK ((sort_order >= 0));
ALTER TABLE features.notifications ADD CONSTRAINT notifications_title_check CHECK (((char_length(TRIM(BOTH FROM title)) >= 1) AND (char_length(TRIM(BOTH FROM title)) <= 120)));
ALTER TABLE features.notifications ADD CONSTRAINT notifications_vip_expiry_shape_check CHECK ((((kind IS NULL) AND (business_key IS NULL) AND (metadata IS NULL)) OR ((kind = 'vip_expiry'::text) AND (business_key IS NOT NULL) AND (user_id IS NOT NULL) AND (scope = 'official'::text) AND (metadata IS NOT NULL) AND (jsonb_typeof(metadata) = 'object'::text) AND (((metadata - 'reminder_window'::text) - 'observed_valid_until'::text) = '{}'::jsonb) AND ((metadata ->> 'reminder_window'::text) = ANY (ARRAY['expiring_soon'::text, 'expires_today'::text])) AND (char_length(TRIM(BOTH FROM (metadata ->> 'observed_valid_until'::text))) > 0)) OR ((kind = 'character_wish_response'::text) AND (business_key IS NOT NULL) AND (user_id IS NOT NULL) AND (scope = 'personal'::text) AND (category = 'interaction'::text) AND (metadata IS NOT NULL) AND (jsonb_typeof(metadata) = 'object'::text) AND (metadata ?& ARRAY['wish_id'::text, 'character_id'::text]) AND (((metadata - 'wish_id'::text) - 'character_id'::text) = '{}'::jsonb) AND (COALESCE((metadata ->> 'wish_id'::text), ''::text) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) AND (COALESCE((metadata ->> 'character_id'::text), ''::text) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) AND (action_path IS NOT NULL) AND (action_path = ('/wishes/'::text || (metadata ->> 'wish_id'::text))))));
CREATE UNIQUE INDEX uq_notifications_business_key ON features.notifications USING btree (business_key) WHERE (business_key IS NOT NULL);
ALTER TABLE features.user_marks ADD CONSTRAINT user_marks_pkey PRIMARY KEY (user_id, mark_key);
ALTER TABLE features.user_marks ADD CONSTRAINT user_marks_count_check CHECK ((count >= 0));
ALTER TABLE features.user_marks ADD CONSTRAINT user_marks_last_action_check CHECK (((last_action IS NULL) OR (last_action ~ '^[a-z][a-z_]{0,31}$'::text)));
ALTER TABLE features.user_marks ADD CONSTRAINT user_marks_mark_key_check CHECK ((mark_key ~ '^[a-z][a-z0-9_]{0,31}\.[a-z][a-z0-9_]{0,31}$'::text));
ALTER TABLE billing.user_wallets ADD CONSTRAINT user_wallets_pkey PRIMARY KEY (user_id);
ALTER TABLE billing.user_wallets ADD CONSTRAINT user_wallets_bonus_credits_check CHECK ((bonus_credits >= (0)::numeric));
ALTER TABLE billing.user_wallets ADD CONSTRAINT user_wallets_main_credits_check CHECK ((main_credits >= (0)::numeric));
ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_pkey PRIMARY KEY (id);
ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_amount_check CHECK ((amount <> (0)::numeric));
ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_balance_bonus_check CHECK ((balance_bonus >= (0)::numeric));
ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_balance_main_check CHECK ((balance_main >= (0)::numeric));
ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_entry_type_check CHECK (((entry_type = ANY (ARRAY['recharge'::text, 'chat_debit'::text, 'refund'::text, 'adjustment'::text, 'checkin_bonus'::text, 'wish_reward'::text, 'invite_reward'::text, 'community_reward'::text, 'image_generation'::text, 'vip_bonus'::text, 'image_plaza_generation'::text, 'image_plaza_share_reward'::text])) OR (entry_type = ANY (ARRAY['creator_reward'::text, 'creator_reward_reversal'::text])) OR (entry_type = 'survey_reward'::text) OR (entry_type = ANY (ARRAY['media_plaza_video_reserve'::text, 'media_plaza_video_refund'::text])) OR (entry_type = 'status_refresh'::text) OR (entry_type = 'novel_unlock'::text) OR (entry_type = 'bonus_merge'::text))) NOT VALID;
CREATE UNIQUE INDEX idx_wallet_ledger_outreach_grant_request ON billing.wallet_ledger USING btree (reference_id) WHERE (reference_type = 'outreach_grant'::text);
CREATE UNIQUE INDEX uq_wallet_ledger_image_generation_reference ON billing.wallet_ledger USING btree (reference_type, reference_id) WHERE (reference_type = 'image_generation'::text);
CREATE UNIQUE INDEX media_plaza_video_reserve_ledger_unique ON billing.wallet_ledger USING btree (reference_id) WHERE (reference_type = 'media_plaza_video_reserve'::text);
CREATE UNIQUE INDEX media_plaza_video_refund_ledger_unique ON billing.wallet_ledger USING btree (reference_id) WHERE (reference_type = 'media_plaza_video_refund'::text);
CREATE UNIQUE INDEX uq_wallet_ledger_debit_key ON billing.wallet_ledger USING btree (debit_key) WHERE (debit_key IS NOT NULL);
CREATE UNIQUE INDEX uq_wallet_ledger_recharge_payment_order ON billing.wallet_ledger USING btree (reference_id) WHERE ((reference_type = 'payment_order'::text) AND (entry_type = 'recharge'::text));
CREATE UNIQUE INDEX uq_wallet_ledger_vip_bonus_order ON billing.wallet_ledger USING btree (reference_id) WHERE (entry_type = 'vip_bonus'::text);
CREATE UNIQUE INDEX uq_wallet_ledger_refund_key ON billing.wallet_ledger USING btree (reference_id) WHERE ((reference_type = 'wallet_refund'::text) AND (entry_type = 'refund'::text));
CREATE UNIQUE INDEX image_plaza_generation_ledger_unique ON billing.wallet_ledger USING btree (reference_type, reference_id) WHERE (reference_type = 'image_plaza_generation'::text);
CREATE UNIQUE INDEX image_plaza_share_reward_ledger_unique ON billing.wallet_ledger USING btree (reference_type, reference_id) WHERE (reference_type = 'image_plaza_share_reward'::text);
ALTER TABLE billing.payment_orders ADD CONSTRAINT payment_orders_pkey PRIMARY KEY (id);
ALTER TABLE billing.payment_orders ADD CONSTRAINT payment_orders_amount_cents_check CHECK ((amount_cents > 0));
ALTER TABLE billing.payment_orders ADD CONSTRAINT payment_orders_bonus_credits_check CHECK ((bonus_credits >= 0));
ALTER TABLE billing.payment_orders ADD CONSTRAINT payment_orders_credits_amount_check CHECK ((credits_amount >= 0));
ALTER TABLE billing.payment_orders ADD CONSTRAINT payment_orders_payment_type_check CHECK ((payment_type = ANY (ARRAY['alipay'::text, 'wxpay'::text])));
ALTER TABLE billing.payment_orders ADD CONSTRAINT payment_orders_product_snapshot_check CHECK ((((product_type = 'credits'::text) AND (vip_duration_days IS NULL) AND (vip_bonus_credits IS NULL) AND (vip_valid_until IS NULL)) OR ((product_type = 'vip'::text) AND (credits_amount = 0) AND (bonus_credits = 0) AND (product_id = ANY (ARRAY['week'::text, 'month'::text])) AND ((amount_cents >= 1) AND (amount_cents <= 1000000)) AND ((vip_duration_days >= 1) AND (vip_duration_days <= 3660)) AND (((product_id = 'week'::text) AND (COALESCE(vip_bonus_credits, 0) = 0)) OR ((product_id = 'month'::text) AND ((vip_bonus_credits >= 0) AND (vip_bonus_credits <= 1000000)))))));
ALTER TABLE billing.payment_orders ADD CONSTRAINT payment_orders_product_type_check CHECK ((product_type = ANY (ARRAY['credits'::text, 'vip'::text])));
ALTER TABLE billing.payment_orders ADD CONSTRAINT payment_orders_settled_by_check CHECK ((settled_by = ANY (ARRAY['webhook'::text, 'return'::text, 'query'::text, 'cron'::text])));
ALTER TABLE billing.payment_orders ADD CONSTRAINT payment_orders_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'completed'::text, 'expired'::text, 'failed'::text])));
ALTER TABLE billing.payment_orders ADD CONSTRAINT payment_orders_vip_main_reward_check CHECK ((((vip_bonus_main_credits >= 0) AND (vip_bonus_main_credits <= 1000000)) AND ((product_type = 'vip'::text) OR (vip_bonus_main_credits = 0)) AND ((product_id IS DISTINCT FROM 'week'::text) OR (vip_bonus_main_credits = 0))));
ALTER TABLE experience.user_chat_stats ADD CONSTRAINT user_chat_stats_pkey PRIMARY KEY (user_id);
ALTER TABLE experience.user_chat_stats ADD CONSTRAINT user_chat_stats_total_round_check CHECK ((total_round >= 0));

CREATE OR REPLACE FUNCTION traffic.bind_invite(p_invitee_user_id uuid, p_invite_code text)
 RETURNS TABLE(status text, inviter_user_id uuid, relation_id uuid)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  -- "新用户"判定窗：users.created_at 距今超过该值视为已有账户，不建立关系。
  -- 窗口用于吸收首次打开时多个鉴权请求并发建号与绑定上报之间的时差（详见阶段一计划 D4）。
  v_new_user_window CONSTANT INTERVAL := INTERVAL '30 minutes';
  v_inviter UUID;
  v_created TIMESTAMPTZ;
  v_relation_id UUID;
  v_existing_inviter UUID;
  v_existing_id UUID;
BEGIN
  SELECT c.user_id INTO v_inviter
  FROM traffic.invite_codes AS c
  WHERE c.code = upper(trim(p_invite_code));

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'invalid_code'::TEXT, NULL::UUID, NULL::UUID;
    RETURN;
  END IF;

  IF v_inviter = p_invitee_user_id THEN
    RETURN QUERY SELECT 'self_invite'::TEXT, NULL::UUID, NULL::UUID;
    RETURN;
  END IF;

  SELECT r.inviter_user_id, r.id INTO v_existing_inviter, v_existing_id
  FROM traffic.invite_relations AS r
  WHERE r.invitee_user_id = p_invitee_user_id;

  IF FOUND THEN
    RETURN QUERY SELECT 'already_bound'::TEXT, v_existing_inviter, v_existing_id;
    RETURN;
  END IF;

  SELECT u.created_at INTO v_created
  FROM app_core.users AS u
  WHERE u.id = p_invitee_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'bind_invite: 被邀请用户 % 不存在', p_invitee_user_id
      USING ERRCODE = '22023';
  END IF;

  IF v_created < now() - v_new_user_window THEN
    RETURN QUERY SELECT 'not_new_user'::TEXT, NULL::UUID, NULL::UUID;
    RETURN;
  END IF;

  INSERT INTO traffic.invite_relations (
    inviter_user_id, invitee_user_id, invite_code
  ) VALUES (
    v_inviter, p_invitee_user_id, upper(trim(p_invite_code))
  )
  ON CONFLICT (invitee_user_id) DO NOTHING
  RETURNING id INTO v_relation_id;

  IF v_relation_id IS NULL THEN
    -- 并发下另一请求先完成绑定：回读并按已绑定返回。
    SELECT r.inviter_user_id, r.id INTO v_existing_inviter, v_existing_id
    FROM traffic.invite_relations AS r
    WHERE r.invitee_user_id = p_invitee_user_id;
    RETURN QUERY SELECT 'already_bound'::TEXT, v_existing_inviter, v_existing_id;
    RETURN;
  END IF;

  -- 绑定只建立归因关系；若用户在绑定补报前已满足轮次阈值，这里补做一次达标检查。
  PERFORM traffic.check_invite_chat_rounds_reward(p_invitee_user_id);

  RETURN QUERY SELECT 'bound'::TEXT, v_inviter, v_relation_id;
END;
$function$;

CREATE OR REPLACE FUNCTION traffic.check_invite_chat_rounds_reward(p_invitee_user_id uuid)
 RETURNS TABLE(status text, credits integer, total_round bigint, threshold_rounds integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_relation traffic.invite_relations%ROWTYPE;
  v_cfg JSONB;
  v_rule JSONB;
  v_total_round BIGINT;
  v_threshold INTEGER;
  v_already_granted BOOLEAN;
  v_grant RECORD;
BEGIN
  SELECT r.* INTO v_relation
  FROM traffic.invite_relations AS r
  WHERE r.invitee_user_id = p_invitee_user_id;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'no_relation'::TEXT, 0, 0::BIGINT, NULL::INTEGER;
    RETURN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM app_core.users AS u WHERE u.id = p_invitee_user_id) THEN
    RAISE EXCEPTION 'check_invite_chat_rounds_reward: 被邀请用户 % 不存在', p_invitee_user_id
      USING ERRCODE = '22023';
  END IF;
  v_total_round := experience.user_total_round(p_invitee_user_id);

  SELECT EXISTS (
    SELECT 1
    FROM traffic.invite_reward_logs AS l
    WHERE l.relation_id = v_relation.id
      -- 108 上线前已经按注册规则发过 200 的历史关系，不能在达标后再补发一次。
      AND l.rule_key IN ('invitee_registered', 'invitee_chat_rounds')
      AND l.event_ref = p_invitee_user_id::text
  ) INTO v_already_granted;

  IF v_already_granted THEN
    RETURN QUERY SELECT 'duplicated'::TEXT, 0, v_total_round, NULL::INTEGER;
    RETURN;
  END IF;

  SELECT rc.value INTO v_cfg
  FROM app_core.runtime_config AS rc
  WHERE rc.key = 'miniapp_invite_reward_rules';

  SELECT r.rule INTO v_rule
  FROM jsonb_array_elements(COALESCE(v_cfg -> 'rules', '[]'::jsonb)) AS r(rule)
  WHERE r.rule ->> 'rule_key' = 'invitee_chat_rounds';

  IF v_rule IS NULL
     OR COALESCE((v_rule ->> 'enabled')::boolean, FALSE) IS NOT TRUE
     OR COALESCE((v_rule ->> 'credits')::integer, 0) <= 0 THEN
    RETURN QUERY SELECT 'skipped'::TEXT, 0, v_total_round, NULL::INTEGER;
    RETURN;
  END IF;

  v_threshold := COALESCE((v_rule ->> 'threshold_rounds')::integer, 3);

  IF v_total_round < v_threshold THEN
    RETURN QUERY SELECT 'below_threshold'::TEXT, 0, v_total_round, v_threshold;
    RETURN;
  END IF;

  SELECT * INTO v_grant
  FROM traffic.grant_invite_reward(
    v_relation.id,
    'invitee_chat_rounds',
    p_invitee_user_id::text
  );

  RETURN QUERY SELECT v_grant.status::TEXT, v_grant.credits::INTEGER, v_total_round, v_threshold;
END;
$function$;

CREATE OR REPLACE FUNCTION traffic.check_invite_first_paid_reward(p_invitee_user_id uuid, p_order_id text)
 RETURNS TABLE(status text, credits integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_relation traffic.invite_relations%ROWTYPE;
  v_order billing.payment_orders%ROWTYPE;
  v_settled_orders BIGINT;
  v_already_granted BOOLEAN;
  v_grant RECORD;
BEGIN
  SELECT r.* INTO v_relation
  FROM traffic.invite_relations AS r
  WHERE r.invitee_user_id = p_invitee_user_id;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'no_relation'::TEXT, 0;
    RETURN;
  END IF;

  SELECT o.* INTO v_order
  FROM billing.payment_orders AS o
  WHERE o.id = p_order_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'check_invite_first_paid_reward: 支付订单 % 不存在', p_order_id
      USING ERRCODE = '22023';
  END IF;

  IF v_order.user_id IS DISTINCT FROM p_invitee_user_id THEN
    RAISE EXCEPTION 'check_invite_first_paid_reward: 订单 % 不属于用户 %',
      p_order_id, p_invitee_user_id
      USING ERRCODE = '22023';
  END IF;

  -- VIP 履约后 credits_added 仍为 false。已履约现金支付认 fulfillment_applied；
  -- 非 VIP 的历史行在 fulfillment 回填前仍认 credits_added。
  IF v_order.status <> 'completed'
     OR NOT (
       COALESCE(v_order.fulfillment_applied, false)
       OR (
         COALESCE(v_order.product_type, 'credits') <> 'vip'
         AND v_order.credits_added IS TRUE
       )
     ) THEN
    RETURN QUERY SELECT 'not_settled'::TEXT, 0;
    RETURN;
  END IF;

  -- 本笔自己也在计数里，所以 >1 才不是首笔。不读 first_paid_at，履约后它已经非空。
  SELECT count(*) INTO v_settled_orders
  FROM billing.payment_orders AS o
  WHERE o.user_id = p_invitee_user_id
    AND o.status = 'completed'
    AND (
      COALESCE(o.fulfillment_applied, false)
      OR (
        COALESCE(o.product_type, 'credits') <> 'vip'
        AND o.credits_added IS TRUE
      )
    );

  IF v_settled_orders > 1 THEN
    RETURN QUERY SELECT 'not_first_paid'::TEXT, 0;
    RETURN;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM traffic.invite_reward_logs AS l
    WHERE l.relation_id = v_relation.id
      AND l.rule_key = 'invitee_first_paid'
  ) INTO v_already_granted;

  IF v_already_granted THEN
    RETURN QUERY SELECT 'duplicated'::TEXT, 0;
    RETURN;
  END IF;

  SELECT * INTO v_grant
  FROM traffic.grant_invite_reward(
    v_relation.id,
    'invitee_first_paid',
    p_order_id
  );

  RETURN QUERY SELECT v_grant.status::TEXT, v_grant.credits::INTEGER;
END;
$function$;

CREATE OR REPLACE FUNCTION traffic.grant_invite_reward(p_relation_id uuid, p_rule_key text, p_event_ref text)
 RETURNS TABLE(status text, credits integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_inviter UUID;
  v_cfg JSONB;
  v_rule JSONB;
  v_cap INTEGER;
  v_credits INTEGER;
  v_granted INTEGER;
  v_log_id UUID;
  v_ledger_id UUID;
  v_grant RECORD;
  v_wallet billing.user_wallets%ROWTYPE;
BEGIN
  -- 锁关系行：串行化同一关系的并发发奖，保证上限校验不被并发穿透。
  SELECT r.inviter_user_id INTO v_inviter
  FROM traffic.invite_relations AS r
  WHERE r.id = p_relation_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'grant_invite_reward: 邀请关系 % 不存在', p_relation_id
      USING ERRCODE = '22023';
  END IF;

  SELECT rc.value INTO v_cfg
  FROM app_core.runtime_config AS rc
  WHERE rc.key = 'miniapp_invite_reward_rules';

  IF v_cfg IS NULL THEN
    RETURN QUERY SELECT 'skipped'::TEXT, 0;
    RETURN;
  END IF;

  SELECT r.rule INTO v_rule
  FROM jsonb_array_elements(COALESCE(v_cfg -> 'rules', '[]'::jsonb)) AS r(rule)
  WHERE r.rule ->> 'rule_key' = p_rule_key;

  IF v_rule IS NULL
     OR COALESCE((v_rule ->> 'enabled')::boolean, FALSE) IS NOT TRUE
     OR COALESCE((v_rule ->> 'credits')::integer, 0) <= 0 THEN
    RETURN QUERY SELECT 'skipped'::TEXT, 0;
    RETURN;
  END IF;

  v_credits := (v_rule ->> 'credits')::integer;
  v_cap := COALESCE((v_cfg ->> 'total_cap_credits')::integer, 2200);

  SELECT COALESCE(SUM(l.credits), 0)::integer INTO v_granted
  FROM traffic.invite_reward_logs AS l
  WHERE l.relation_id = p_relation_id;

  IF v_granted >= v_cap THEN
    RETURN QUERY SELECT 'cap_reached'::TEXT, 0;
    RETURN;
  END IF;
  -- 触及上限时截断本次金额，保证单关系累计恰好不超过 cap。
  v_credits := LEAST(v_credits, v_cap - v_granted);

  INSERT INTO traffic.invite_reward_logs (
    relation_id, inviter_user_id, rule_key, event_ref, credits
  ) VALUES (
    p_relation_id, v_inviter, p_rule_key, p_event_ref, v_credits
  )
  ON CONFLICT ON CONSTRAINT invite_reward_dedup DO NOTHING
  RETURNING id INTO v_log_id;

  IF v_log_id IS NULL THEN
    -- 幂等出口：同一 (关系, 规则, 事件) 重放到此为止，账务零变化。
    RETURN QUERY SELECT 'duplicated'::TEXT, 0;
    RETURN;
  END IF;

  SELECT * INTO v_grant
  FROM billing.grant_bonus_credits(
    v_inviter, v_credits, 'invite_reward', 'invite_reward', v_log_id::text,
    jsonb_build_object(
      'relation_id', p_relation_id,
      'rule_key', p_rule_key,
      'event_ref', p_event_ref
    )
  );
  v_ledger_id := v_grant.o_ledger_id;
  v_wallet := v_grant.o_wallet;

  RETURN QUERY SELECT 'granted'::TEXT, v_credits;
END;
$function$;

CREATE OR REPLACE FUNCTION traffic.ensure_invite_code(p_user_id uuid)
 RETURNS TABLE(code text, first_visit boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_existing traffic.invite_codes%ROWTYPE;
  v_code TEXT;
  v_attempt INTEGER := 0;
BEGIN
  LOOP
    v_attempt := v_attempt + 1;
    IF v_attempt > 5 THEN
      RAISE EXCEPTION 'ensure_invite_code: 分配邀请码重试超限（user %）', p_user_id;
    END IF;

    -- 8 位大写十六进制短码，与 Telegram startapp 允许字符集兼容。
    v_code := upper(substr(md5(gen_random_uuid()::text), 1, 8));
    BEGIN
      INSERT INTO traffic.invite_codes (user_id, code, center_first_entered_at)
      VALUES (p_user_id, v_code, now());
      RETURN QUERY SELECT v_code, TRUE;
      RETURN;
    EXCEPTION WHEN unique_violation THEN
      SELECT * INTO v_existing
      FROM traffic.invite_codes
      WHERE user_id = p_user_id;

      IF FOUND THEN
        -- 用户已有码：必要时补记首次进入时间（并发下由 IS NULL 守卫保证只记一次）。
        IF v_existing.center_first_entered_at IS NULL THEN
          UPDATE traffic.invite_codes
          SET center_first_entered_at = now()
          WHERE user_id = p_user_id
            AND center_first_entered_at IS NULL;
          RETURN QUERY SELECT v_existing.code, TRUE;
        ELSE
          RETURN QUERY SELECT v_existing.code, FALSE;
        END IF;
        RETURN;
      END IF;
      -- 码撞车（非 user_id 冲突）：换码重试。
    END;
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION features.grant_free_chat_manual(p_user_id uuid, p_hours integer, p_extend_from timestamp with time zone, p_operator text, p_reason text)
 RETURNS TABLE(starts_at timestamp with time zone, ends_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_starts TIMESTAMPTZ;
  v_ends TIMESTAMPTZ;
BEGIN
  IF p_hours IS NULL OR p_hours < 1 OR p_hours > 720 THEN
    RAISE EXCEPTION 'p_hours 必须在 1..720' USING ERRCODE = '22023';
  END IF;
  IF p_extend_from IS NOT NULL AND p_extend_from > now() + INTERVAL '62 days' THEN
    RAISE EXCEPTION 'p_extend_from 过远' USING ERRCODE = '22023';
  END IF;
  IF coalesce(btrim(p_operator), '') = '' THEN
    RAISE EXCEPTION 'p_operator 不能为空' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app_core.users u WHERE u.id = p_user_id) THEN
    RAISE EXCEPTION '用户不存在' USING ERRCODE = 'P0002';
  END IF;

  v_starts := GREATEST(now(), COALESCE(p_extend_from, now()));
  v_ends := v_starts + make_interval(hours => p_hours);
  INSERT INTO features.free_chat_grants (user_id, starts_at, ends_at, hours, operator, reason)
  VALUES (p_user_id, v_starts, v_ends, p_hours, btrim(p_operator), NULLIF(btrim(coalesce(p_reason, '')), ''));
  RETURN QUERY SELECT v_starts, v_ends;
END;
$function$;

CREATE OR REPLACE FUNCTION features.record_growth_prompt_event(p_user_id uuid, p_prompt text, p_event text, p_max_shows integer, p_min_interval_seconds integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET statement_timeout TO '3s'
AS $function$
DECLARE
  v_count integer;
  v_key text;
BEGIN
  IF p_user_id IS NULL OR p_prompt NOT IN ('community', 'vip')
    OR p_event NOT IN ('shown', 'accepted', 'dismissed') THEN
    RAISE EXCEPTION 'invalid growth prompt event';
  END IF;
  v_key := 'growth_prompt.' || p_prompt;

  IF p_event = 'shown' THEN
    -- 条件 upsert：未达上限且距上次展示已过间隔才计数；两台设备同时弹也只会有一次成功。
    INSERT INTO features.user_marks AS m
      (user_id, mark_key, count, first_at, last_at, updated_at)
    VALUES (p_user_id, v_key, 1, clock_timestamp(), clock_timestamp(), clock_timestamp())
    ON CONFLICT (user_id, mark_key) DO UPDATE
      SET count = m.count + 1,
          first_at = COALESCE(m.first_at, EXCLUDED.first_at),
          last_at = EXCLUDED.last_at,
          updated_at = EXCLUDED.updated_at
      WHERE m.count < GREATEST(COALESCE(p_max_shows, 0), 0)
        AND (m.last_at IS NULL
          OR m.last_at <= clock_timestamp() - make_interval(secs => GREATEST(COALESCE(p_min_interval_seconds, 0), 0)))
    RETURNING m.count INTO v_count;
    IF v_count IS NULL THEN
      SELECT m.count INTO v_count FROM features.user_marks m
        WHERE m.user_id = p_user_id AND m.mark_key = v_key;
      RETURN jsonb_build_object('recorded', false, 'shown_count', COALESCE(v_count, 0));
    END IF;
    RETURN jsonb_build_object('recorded', true, 'shown_count', v_count);
  END IF;

  UPDATE features.user_marks m
    SET last_action = p_event, last_action_at = clock_timestamp(), updated_at = clock_timestamp()
    WHERE m.user_id = p_user_id AND m.mark_key = v_key
    RETURNING m.count INTO v_count;
  RETURN jsonb_build_object('recorded', v_count IS NOT NULL, 'shown_count', COALESCE(v_count, 0));
END;
$function$;

CREATE OR REPLACE FUNCTION admin.validate_invite_reward_rules(p_value jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_rule JSONB;
  v_seen TEXT[] := ARRAY[]::TEXT[];
  v_key TEXT;
  v_threshold NUMERIC;
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'miniapp_invite_reward_rules must be an object'
      USING ERRCODE = '22023';
  END IF;
  IF COALESCE((p_value ->> 'total_cap_credits')::numeric, 0) <= 0
     OR (p_value ->> 'total_cap_credits')::numeric <> floor((p_value ->> 'total_cap_credits')::numeric) THEN
    RAISE EXCEPTION 'total_cap_credits must be a positive integer'
      USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_value -> 'rules') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'rules must be an array'
      USING ERRCODE = '22023';
  END IF;

  FOR v_rule IN SELECT jsonb_array_elements(p_value -> 'rules') LOOP
    v_key := trim(COALESCE(v_rule ->> 'rule_key', ''));
    IF v_key = '' OR char_length(v_key) > 64 THEN
      RAISE EXCEPTION 'rule_key must be a non-empty string within 64 chars'
        USING ERRCODE = '22023';
    END IF;
    IF v_key = ANY (v_seen) THEN
      RAISE EXCEPTION 'duplicated rule_key: %', v_key
        USING ERRCODE = '22023';
    END IF;
    v_seen := v_seen || v_key;
    IF COALESCE((v_rule ->> 'credits')::numeric, 0) <= 0
       OR (v_rule ->> 'credits')::numeric <> floor((v_rule ->> 'credits')::numeric) THEN
      RAISE EXCEPTION 'rule % credits must be a positive integer', v_key
        USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(v_rule -> 'enabled') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'rule % enabled must be a boolean', v_key
        USING ERRCODE = '22023';
    END IF;
    IF v_rule ? 'threshold_rounds' THEN
      IF jsonb_typeof(v_rule -> 'threshold_rounds') IS DISTINCT FROM 'number' THEN
        RAISE EXCEPTION 'rule % threshold_rounds must be a positive integer', v_key
          USING ERRCODE = '22023';
      END IF;
      v_threshold := (v_rule ->> 'threshold_rounds')::numeric;
      IF v_threshold <= 0 OR v_threshold <> floor(v_threshold) THEN
        RAISE EXCEPTION 'rule % threshold_rounds must be a positive integer', v_key
          USING ERRCODE = '22023';
      END IF;
    END IF;
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION admin.list_invite_records(p_inviter_ref text DEFAULT NULL::text, p_invitee_ref text DEFAULT NULL::text, p_bound_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_bound_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_reward_status text DEFAULT NULL::text, p_limit integer DEFAULT 50, p_offset integer DEFAULT 0)
 RETURNS TABLE(relation_id uuid, inviter_user_id uuid, inviter_tg_id text, inviter_display_name text, invitee_user_id uuid, invitee_tg_id text, invitee_display_name text, invite_code text, bound_at timestamp with time zone, reward_credits_total integer, reward_entries jsonb, total_count bigint)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_limit INTEGER := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
  v_offset INTEGER := GREATEST(COALESCE(p_offset, 0), 0);
  v_status TEXT := NULLIF(trim(COALESCE(p_reward_status, '')), '');
  v_inviter_ref TEXT := NULLIF(trim(COALESCE(p_inviter_ref, '')), '');
  v_invitee_ref TEXT := NULLIF(trim(COALESCE(p_invitee_ref, '')), '');
  v_inviter_id UUID;
  v_invitee_id UUID;
BEGIN
  -- 只读查询：环境权限校验即可（can_access_environment 内部含 admin_users 成员校验，
  -- viewer 亦可查），对齐 admin.list_announcements（066）。
  IF NOT admin.can_access_environment(admin.current_environment()) THEN
    RAISE EXCEPTION 'admin is not permitted to access current environment'
      USING ERRCODE = '42501';
  END IF;

  IF v_status IS NOT NULL AND v_status NOT IN ('granted', 'none') THEN
    RAISE EXCEPTION 'reward status must be granted / none / null'
      USING ERRCODE = '22023';
  END IF;

  -- ref → user id：先按 UUID 解析，失败再按 tg_id 精确匹配；查无此人直接空集返回。
  IF v_inviter_ref IS NOT NULL THEN
    v_inviter_id := admin.resolve_invite_user_ref(v_inviter_ref);
    IF v_inviter_id IS NULL THEN
      RETURN;
    END IF;
  END IF;
  IF v_invitee_ref IS NOT NULL THEN
    v_invitee_id := admin.resolve_invite_user_ref(v_invitee_ref);
    IF v_invitee_id IS NULL THEN
      RETURN;
    END IF;
  END IF;

  RETURN QUERY
  SELECT
    r.id,
    r.inviter_user_id,
    ui.tg_id,
    COALESCE(si.display_name, si.tg_first_name),
    r.invitee_user_id,
    uv.tg_id,
    COALESCE(sv.display_name, sv.tg_first_name),
    r.invite_code,
    r.bound_at,
    COALESCE(rw.credits_total, 0)::integer,
    COALESCE(rw.entries, '[]'::jsonb),
    count(*) OVER ()
  FROM traffic.invite_relations AS r
  JOIN app_core.users AS ui ON ui.id = r.inviter_user_id
  JOIN app_core.users AS uv ON uv.id = r.invitee_user_id
  LEFT JOIN app_core.users AS si ON si.id = r.inviter_user_id
  LEFT JOIN app_core.users AS sv ON sv.id = r.invitee_user_id
  LEFT JOIN LATERAL (
    SELECT
      SUM(l.credits) AS credits_total,
      jsonb_agg(
        jsonb_build_object(
          'rule_key', l.rule_key,
          'credits', l.credits,
          'granted_at', l.granted_at
        )
        ORDER BY l.granted_at DESC
      ) AS entries
    FROM traffic.invite_reward_logs AS l
    WHERE l.relation_id = r.id
  ) AS rw ON TRUE
  WHERE (v_inviter_id IS NULL OR r.inviter_user_id = v_inviter_id)
    AND (v_invitee_id IS NULL OR r.invitee_user_id = v_invitee_id)
    AND (p_bound_from IS NULL OR r.bound_at >= p_bound_from)
    AND (p_bound_to IS NULL OR r.bound_at < p_bound_to)
    AND (
      v_status IS NULL
      OR (v_status = 'granted' AND rw.credits_total IS NOT NULL)
      OR (v_status = 'none' AND rw.credits_total IS NULL)
    )
  ORDER BY r.bound_at DESC
  LIMIT v_limit OFFSET v_offset;
END;
$function$;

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

CREATE OR REPLACE FUNCTION experience.user_total_round(p_user_id uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT COALESCE((SELECT s.total_round FROM experience.user_chat_stats s WHERE s.user_id = p_user_id), 0::bigint)
$function$;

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

