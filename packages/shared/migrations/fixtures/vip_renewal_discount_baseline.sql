-- 20261218_vip_renewal_discount.sql 的本地验证底座（scripts/test-vip-renewal-discount-migration.sh）。
-- 表：2026-12-18 生产只读采集的列与约束（只建迁移和测试用到的部分）；函数：迁移前的生产原文
-- （md5 与生产、TEST 一致，脚本第 1 步核对）。不含任何业务数据。回滚时从这里取原文重建。

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA app_core;
CREATE SCHEMA billing;
CREATE SCHEMA features;
CREATE SCHEMA admin;

CREATE TABLE app_core.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tg_id text
);

CREATE TABLE billing.vip_memberships (
  user_id uuid NOT NULL,
  valid_from timestamptz NOT NULL,
  valid_until timestamptz NOT NULL,
  last_plan_id text NOT NULL,
  version bigint NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vip_memberships_pkey PRIMARY KEY (user_id),
  CONSTRAINT vip_memberships_last_plan_id_check CHECK ((last_plan_id = ANY (ARRAY['week'::text, 'month'::text]))),
  CONSTRAINT vip_memberships_valid_until_after_from_check CHECK ((valid_until > valid_from)),
  CONSTRAINT vip_memberships_version_check CHECK ((version > 0))
);

CREATE TABLE billing.payment_orders (
  id text NOT NULL,
  user_id uuid NOT NULL REFERENCES app_core.users(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'pending'::text,
  payment_type text NOT NULL,
  amount_cents integer NOT NULL,
  credits_amount integer NOT NULL,
  bonus_credits integer NOT NULL DEFAULT 0,
  provider_transaction_id text,
  credits_added boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  paid_at timestamptz,
  settled_by text,
  product_type text NOT NULL DEFAULT 'credits'::text,
  product_id text,
  vip_duration_days integer,
  vip_bonus_credits integer,
  fulfillment_applied boolean NOT NULL DEFAULT false,
  vip_valid_until timestamptz,
  vip_bonus_main_credits integer NOT NULL DEFAULT 0,
  merchant_pid text,
  CONSTRAINT payment_orders_pkey PRIMARY KEY (id),
  CONSTRAINT payment_orders_amount_cents_check CHECK ((amount_cents > 0)),
  CONSTRAINT payment_orders_bonus_credits_check CHECK ((bonus_credits >= 0)),
  CONSTRAINT payment_orders_credits_amount_check CHECK ((credits_amount >= 0)),
  CONSTRAINT payment_orders_payment_type_check CHECK ((payment_type = ANY (ARRAY['alipay'::text, 'wxpay'::text]))),
  CONSTRAINT payment_orders_product_snapshot_check CHECK ((((product_type = 'credits'::text) AND (vip_duration_days IS NULL) AND (vip_bonus_credits IS NULL) AND (vip_valid_until IS NULL)) OR ((product_type = 'vip'::text) AND (credits_amount = 0) AND (bonus_credits = 0) AND (product_id = ANY (ARRAY['week'::text, 'month'::text])) AND ((amount_cents >= 1) AND (amount_cents <= 1000000)) AND ((vip_duration_days >= 1) AND (vip_duration_days <= 3660)) AND (((product_id = 'week'::text) AND (COALESCE(vip_bonus_credits, 0) = 0)) OR ((product_id = 'month'::text) AND ((vip_bonus_credits >= 0) AND (vip_bonus_credits <= 1000000))))))),
  CONSTRAINT payment_orders_product_type_check CHECK ((product_type = ANY (ARRAY['credits'::text, 'vip'::text]))),
  CONSTRAINT payment_orders_settled_by_check CHECK ((settled_by = ANY (ARRAY['webhook'::text, 'return'::text, 'query'::text, 'cron'::text]))),
  CONSTRAINT payment_orders_status_check CHECK ((status = ANY (ARRAY['creating'::text, 'pending'::text, 'completed'::text, 'expired'::text, 'failed'::text]))),
  CONSTRAINT payment_orders_vip_main_reward_check CHECK ((((vip_bonus_main_credits >= 0) AND (vip_bonus_main_credits <= 1000000)) AND ((product_type = 'vip'::text) OR (vip_bonus_main_credits = 0)) AND ((product_id IS DISTINCT FROM 'week'::text) OR (vip_bonus_main_credits = 0))))
);

CREATE TABLE features.notifications (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  scope text NOT NULL,
  category text NOT NULL,
  title text NOT NULL,
  body text NOT NULL,
  user_id uuid,
  sort_order integer NOT NULL DEFAULT 0,
  is_published boolean NOT NULL DEFAULT false,
  published_at timestamptz,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz,
  kind text,
  business_key text,
  action_path text,
  metadata jsonb,
  CONSTRAINT notifications_pkey PRIMARY KEY (id),
  CONSTRAINT notifications_action_path_check CHECK (((action_path IS NULL) OR (((char_length(action_path) >= 1) AND (char_length(action_path) <= 200)) AND (action_path ~~ '/%'::text)))),
  CONSTRAINT notifications_body_check CHECK (((char_length(TRIM(BOTH FROM body)) >= 1) AND (char_length(TRIM(BOTH FROM body)) <= 4000))),
  CONSTRAINT notifications_category_check CHECK ((category = ANY (ARRAY['announcement'::text, 'activity'::text, 'system'::text, 'interaction'::text]))),
  CONSTRAINT notifications_kind_check CHECK (((kind IS NULL) OR (kind = ANY (ARRAY['vip_expiry'::text, 'character_wish_response'::text])))),
  CONSTRAINT notifications_scope_check CHECK ((scope = ANY (ARRAY['official'::text, 'personal'::text]))),
  CONSTRAINT notifications_scope_target_check CHECK (((scope = 'official'::text) OR ((scope = 'personal'::text) AND (user_id IS NOT NULL)))),
  CONSTRAINT notifications_sort_order_check CHECK ((sort_order >= 0)),
  CONSTRAINT notifications_title_check CHECK (((char_length(TRIM(BOTH FROM title)) >= 1) AND (char_length(TRIM(BOTH FROM title)) <= 120))),
  CONSTRAINT notifications_vip_expiry_shape_check CHECK ((((kind IS NULL) AND (business_key IS NULL) AND (metadata IS NULL)) OR ((kind = 'vip_expiry'::text) AND (business_key IS NOT NULL) AND (user_id IS NOT NULL) AND (scope = 'official'::text) AND (metadata IS NOT NULL) AND (jsonb_typeof(metadata) = 'object'::text) AND (((metadata - 'reminder_window'::text) - 'observed_valid_until'::text) = '{}'::jsonb) AND ((metadata ->> 'reminder_window'::text) = ANY (ARRAY['expiring_soon'::text, 'expires_today'::text])) AND (char_length(TRIM(BOTH FROM (metadata ->> 'observed_valid_until'::text))) > 0)) OR ((kind = 'character_wish_response'::text) AND (business_key IS NOT NULL) AND (user_id IS NOT NULL) AND (scope = 'personal'::text) AND (category = 'interaction'::text) AND (metadata IS NOT NULL) AND (jsonb_typeof(metadata) = 'object'::text) AND (metadata ?& ARRAY['wish_id'::text, 'character_id'::text]) AND (((metadata - 'wish_id'::text) - 'character_id'::text) = '{}'::jsonb) AND (COALESCE((metadata ->> 'wish_id'::text), ''::text) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) AND (COALESCE((metadata ->> 'character_id'::text), ''::text) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'::text) AND (action_path IS NOT NULL) AND (action_path = ('/wishes/'::text || (metadata ->> 'wish_id'::text))))))
);
CREATE UNIQUE INDEX uq_notifications_business_key ON features.notifications USING btree (business_key) WHERE (business_key IS NOT NULL);

CREATE TABLE features.user_marks (
  user_id uuid NOT NULL,
  mark_key text NOT NULL,
  count integer NOT NULL DEFAULT 0,
  first_at timestamptz,
  last_at timestamptz,
  last_action text,
  last_action_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_marks_pkey PRIMARY KEY (user_id, mark_key),
  CONSTRAINT user_marks_count_check CHECK ((count >= 0)),
  CONSTRAINT user_marks_last_action_check CHECK (((last_action IS NULL) OR (last_action ~ '^[a-z][a-z_]{0,31}$'::text))),
  CONSTRAINT user_marks_mark_key_check CHECK ((mark_key ~ '^[a-z][a-z0-9_]{0,31}\.[a-z][a-z0-9_]{0,31}$'::text))
);

CREATE TABLE features.bot_pm_permissions (
  user_id uuid PRIMARY KEY REFERENCES app_core.users(id) ON DELETE CASCADE,
  allows_write_to_pm boolean NOT NULL,
  source text NOT NULL,
  prompt_result text,
  prompted_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE admin.managed_config_keys (
  config_key text NOT NULL,
  managed_via text NOT NULL DEFAULT 'operations_config'::text,
  retired_at timestamptz,
  note text,
  created_at timestamptz NOT NULL DEFAULT now(),
  value_kind text,
  max_text_chars integer,
  validator text,
  CONSTRAINT managed_config_keys_pkey PRIMARY KEY (config_key),
  CONSTRAINT managed_config_keys_active_value_kind_check CHECK (((retired_at IS NOT NULL) OR (value_kind IS NOT NULL))),
  CONSTRAINT managed_config_keys_key_format CHECK ((config_key ~ '^[a-z][a-z0-9_]*$'::text)),
  CONSTRAINT managed_config_keys_managed_via_check CHECK ((managed_via = ANY (ARRAY['operations_config'::text, 'text_postprocess'::text]))),
  CONSTRAINT managed_config_keys_max_text_chars_check CHECK (((max_text_chars IS NULL) OR ((value_kind = 'text'::text) AND (max_text_chars > 0)))),
  CONSTRAINT managed_config_keys_validator_format_check CHECK (((validator IS NULL) OR (validator ~ '^admin\.validate_[a-z0-9_]+\(jsonb(, ?text)?\)$'::text))),
  CONSTRAINT managed_config_keys_value_kind_check CHECK (((value_kind IS NULL) OR (value_kind = ANY (ARRAY['json'::text, 'text'::text]))))
);

CREATE OR REPLACE FUNCTION features.vip_expiry_reminder_business_key(p_user_id uuid, p_valid_until timestamp with time zone, p_reminder_window text)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT format(
    'vip_expiry:%s:%s:%s',
    p_user_id::text,
    to_char(p_valid_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    p_reminder_window
  );
$function$;

CREATE OR REPLACE FUNCTION features.vip_expiry_reminder_window(p_valid_until timestamp with time zone, p_now timestamp with time zone)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT CASE
    WHEN p_valid_until IS NULL OR p_now IS NULL THEN NULL
    WHEN (p_valid_until AT TIME ZONE 'Asia/Shanghai')::date
      = (((p_now AT TIME ZONE 'Asia/Shanghai')::date) + 3) THEN 'expiring_soon'
    WHEN (p_valid_until AT TIME ZONE 'Asia/Shanghai')::date
      = (p_now AT TIME ZONE 'Asia/Shanghai')::date THEN 'expires_today'
    ELSE NULL
  END;
$function$;

CREATE OR REPLACE FUNCTION features.list_vip_expiry_reminder_candidates(p_limit integer, p_after_user_id uuid DEFAULT NULL::uuid)
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_now TIMESTAMPTZ := pg_catalog.now();
  v_local_midnight TIMESTAMP;
  v_today_start TIMESTAMPTZ;
  v_tomorrow_start TIMESTAMPTZ;
  v_soon_start TIMESTAMPTZ;
  v_soon_end TIMESTAMPTZ;
BEGIN
  PERFORM set_config('statement_timeout', '5s', true);

  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'vip reminder batch limit must be 1..100'
      USING ERRCODE = '22023';
  END IF;

  v_local_midnight := date_trunc('day', v_now AT TIME ZONE 'Asia/Shanghai');
  v_today_start := v_local_midnight AT TIME ZONE 'Asia/Shanghai';
  v_tomorrow_start := (v_local_midnight + interval '1 day') AT TIME ZONE 'Asia/Shanghai';
  v_soon_start := (v_local_midnight + interval '3 day') AT TIME ZONE 'Asia/Shanghai';
  v_soon_end := (v_local_midnight + interval '4 day') AT TIME ZONE 'Asia/Shanghai';

  RETURN QUERY
  SELECT picked.user_id
  FROM (
    (
      SELECT m.user_id
      FROM billing.vip_memberships m
      WHERE m.valid_until >= v_today_start
        AND m.valid_until < v_tomorrow_start
        AND (p_after_user_id IS NULL OR m.user_id > p_after_user_id)
        AND NOT EXISTS (
          SELECT 1
          FROM features.notifications n
          WHERE n.business_key = features.vip_expiry_reminder_business_key(
            m.user_id, m.valid_until, 'expires_today'
          )
        )
      ORDER BY m.user_id
      LIMIT p_limit
    )
    UNION ALL
    (
      SELECT m.user_id
      FROM billing.vip_memberships m
      WHERE m.valid_until >= v_soon_start
        AND m.valid_until < v_soon_end
        AND (p_after_user_id IS NULL OR m.user_id > p_after_user_id)
        AND NOT EXISTS (
          SELECT 1
          FROM features.notifications n
          WHERE n.business_key = features.vip_expiry_reminder_business_key(
            m.user_id, m.valid_until, 'expiring_soon'
          )
        )
      ORDER BY m.user_id
      LIMIT p_limit
    )
  ) picked
  ORDER BY picked.user_id
  LIMIT p_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION features.insert_vip_expiry_reminder(p_user_id uuid, p_reminder_window text, p_observed_valid_until timestamp with time zone, p_title text, p_body text, p_action_path text DEFAULT '/vip'::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_membership billing.vip_memberships;
  v_key TEXT;
  v_existing UUID;
  v_row features.notifications;
  v_title TEXT := btrim(COALESCE(p_title, ''));
  v_body TEXT := btrim(COALESCE(p_body, ''));
  v_path TEXT := COALESCE(p_action_path, '/vip');
BEGIN
  IF p_user_id IS NULL
     OR p_reminder_window NOT IN ('expiring_soon', 'expires_today')
     OR p_observed_valid_until IS NULL THEN
    RAISE EXCEPTION 'invalid vip reminder input'
      USING ERRCODE = '22023';
  END IF;
  IF char_length(v_title) NOT BETWEEN 1 AND 120 OR char_length(v_body) NOT BETWEEN 1 AND 4000 THEN
    RAISE EXCEPTION 'reminder title/body is invalid'
      USING ERRCODE = '22023';
  END IF;
  IF v_path NOT LIKE '/%' OR char_length(v_path) > 200 THEN
    RAISE EXCEPTION 'reminder action_path is invalid'
      USING ERRCODE = '22023';
  END IF;

  -- 窗口和周期都在行锁内核对。续费若已提交，这里看到的是新 valid_until。
  SELECT *
  INTO v_membership
  FROM billing.vip_memberships
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'status', 'skipped_missing');
  END IF;

  IF v_membership.valid_until IS DISTINCT FROM p_observed_valid_until THEN
    RETURN jsonb_build_object('ok', true, 'status', 'skipped_stale');
  END IF;

  IF features.vip_expiry_reminder_window(v_membership.valid_until, pg_catalog.now())
     IS DISTINCT FROM p_reminder_window THEN
    RETURN jsonb_build_object('ok', true, 'status', 'skipped_window');
  END IF;

  v_key := features.vip_expiry_reminder_business_key(
    p_user_id,
    v_membership.valid_until,
    p_reminder_window
  );

  SELECT id
  INTO v_existing
  FROM features.notifications
  WHERE business_key = v_key;

  IF FOUND THEN
    RETURN jsonb_build_object('ok', true, 'status', 'already_inserted', 'notification_id', v_existing);
  END IF;

  INSERT INTO features.notifications (
    scope,
    category,
    title,
    body,
    user_id,
    sort_order,
    is_published,
    published_at,
    kind,
    business_key,
    action_path,
    metadata
  ) VALUES (
    'official',
    'system',
    v_title,
    v_body,
    p_user_id,
    0,
    true,
    pg_catalog.now(),
    'vip_expiry',
    v_key,
    v_path,
    jsonb_build_object(
      'reminder_window', p_reminder_window,
      'observed_valid_until', to_char(v_membership.valid_until AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
    )
  )
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'inserted',
    'notification_id', v_row.id,
    'business_key', v_key
  );
EXCEPTION
  WHEN unique_violation THEN
    SELECT id INTO v_existing
    FROM features.notifications
    WHERE business_key = v_key;
    RETURN jsonb_build_object('ok', true, 'status', 'already_inserted', 'notification_id', v_existing);
END;
$function$;

CREATE OR REPLACE FUNCTION features.insert_due_vip_expiry_reminder(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_membership billing.vip_memberships;
  v_window TEXT;
  v_date TEXT;
  v_title TEXT;
  v_body TEXT;
BEGIN
  PERFORM set_config('statement_timeout', '5s', true);

  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'invalid vip reminder input'
      USING ERRCODE = '22023';
  END IF;

  SELECT *
  INTO v_membership
  FROM billing.vip_memberships
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', true, 'status', 'skipped_missing');
  END IF;

  v_window := features.vip_expiry_reminder_window(v_membership.valid_until, pg_catalog.now());
  IF v_window IS NULL THEN
    RETURN jsonb_build_object('ok', true, 'status', 'skipped_window');
  END IF;

  v_date := to_char(v_membership.valid_until AT TIME ZONE 'Asia/Shanghai', 'YYYY-MM-DD');
  IF v_window = 'expiring_soon' THEN
    v_title := 'VIP 即将到期';
    v_body := format('您的 VIP 将于 %s（北京时间）到期。', v_date);
  ELSE
    v_title := 'VIP 今日到期';
    v_body := format('您的 VIP 于 %s（北京时间）到期。', v_date);
  END IF;

  RETURN features.insert_vip_expiry_reminder(
    p_user_id,
    v_window,
    v_membership.valid_until,
    v_title,
    v_body,
    '/vip'
  );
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
  IF p_user_id IS NULL OR p_prompt NOT IN ('community', 'vip', 'bio_link')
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

REVOKE ALL ON FUNCTION features.list_vip_expiry_reminder_candidates(integer, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION features.insert_vip_expiry_reminder(uuid, text, timestamptz, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION features.insert_due_vip_expiry_reminder(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION features.record_growth_prompt_event(uuid, text, text, integer, integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION features.vip_expiry_reminder_window(timestamptz, timestamptz) FROM PUBLIC;
REVOKE ALL ON FUNCTION features.vip_expiry_reminder_business_key(uuid, timestamptz, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION features.list_vip_expiry_reminder_candidates(integer, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION features.insert_vip_expiry_reminder(uuid, text, timestamptz, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION features.insert_due_vip_expiry_reminder(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION features.record_growth_prompt_event(uuid, text, text, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION features.vip_expiry_reminder_window(timestamptz, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION features.vip_expiry_reminder_business_key(uuid, timestamptz, text) TO service_role;
