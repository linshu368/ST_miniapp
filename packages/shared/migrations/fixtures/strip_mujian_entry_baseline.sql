-- 20261211_strip_mujian_entry.sql 的本地验证底座：生产 2026-12-11 的表结构（列、默认值、主键/唯一/CHECK/外键）
-- 与迁移前的函数原文（pg_get_functiondef 只读采集，ensure_user 原文里的 CR 已去掉，md5 按去 CR 后比对）。
-- experience.chat_history 只建旧函数读到的列；app_core.users 上的新用户钱包触发器与本迁移无关，不建。
-- 只用于一次性本地库，不连任何远端。
CREATE SCHEMA IF NOT EXISTS app_core;
CREATE SCHEMA IF NOT EXISTS traffic;
CREATE SCHEMA IF NOT EXISTS experience;

CREATE TABLE app_core.users (id uuid DEFAULT gen_random_uuid() NOT NULL, tg_id text, created_at timestamp with time zone DEFAULT now() NOT NULL, updated_at timestamp with time zone DEFAULT now() NOT NULL, tg_username text, tg_first_name text, tg_last_name text, tg_avatar_url text, display_name text, custom_avatar_url text, origin_surface text DEFAULT 'telegram'::text NOT NULL);
ALTER TABLE app_core.users ADD CONSTRAINT users_pkey PRIMARY KEY (id);
ALTER TABLE app_core.users ADD CONSTRAINT users_tg_id_key UNIQUE (tg_id);
ALTER TABLE app_core.users ADD CONSTRAINT users_origin_surface_format_check CHECK ((origin_surface ~ '^[a-z][a-z0-9_]{1,31}$'::text));

CREATE TABLE traffic.botlinks (id bigserial PRIMARY KEY, bot_link text, source_id text UNIQUE, created_at timestamp with time zone DEFAULT now(), source_name text, start_time date, end_time date, purchase_amount integer, procurement_days integer);
CREATE TABLE traffic.traffic_clicks (id bigserial PRIMARY KEY, stat_date date DEFAULT CURRENT_DATE NOT NULL, source_id text NOT NULL, clicks integer DEFAULT 0 NOT NULL, created_at timestamp with time zone DEFAULT now() NOT NULL, updated_at timestamp with time zone DEFAULT now() NOT NULL, UNIQUE (stat_date, source_id));
CREATE TABLE traffic.user_attributions (user_id uuid NOT NULL PRIMARY KEY REFERENCES app_core.users(id) ON DELETE CASCADE, source_id text, bot_entered_at timestamp with time zone, miniapp_entered_at timestamp with time zone, st_initialized_at timestamp with time zone, created_at timestamp with time zone DEFAULT now() NOT NULL, updated_at timestamp with time zone DEFAULT now() NOT NULL);
CREATE INDEX user_attributions_source_idx ON traffic.user_attributions USING btree (source_id) WHERE (source_id IS NOT NULL);
CREATE TABLE traffic.app_entry_facts (
  user_id uuid NOT NULL REFERENCES app_core.users(id) ON DELETE CASCADE,
  surface text NOT NULL CHECK ((surface = ANY (ARRAY['mujian'::text, 'mijing'::text]))),
  source_key text DEFAULT ''::text NOT NULL CHECK (((source_key = ''::text) OR (source_key ~ '^[A-Za-z0-9_-]{3,64}$'::text))),
  launched_at timestamp with time zone NOT NULL,
  received_at timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
  eligibility text NOT NULL CHECK ((eligibility = ANY (ARRAY['new'::text, 'existing'::text, 'unknown'::text]))),
  eligibility_basis jsonb NOT NULL,
  converted_at timestamp with time zone,
  CONSTRAINT app_entry_facts_pk PRIMARY KEY (user_id, surface, source_key),
  CHECK (((converted_at IS NULL) OR ((surface = 'mujian'::text) AND (eligibility = 'new'::text) AND (source_key <> ''::text) AND (converted_at >= launched_at))))
);
CREATE TABLE experience.user_chat_stats (user_id uuid NOT NULL PRIMARY KEY REFERENCES app_core.users(id) ON DELETE CASCADE, total_round bigint DEFAULT 0 NOT NULL CHECK ((total_round >= 0)), updated_at timestamp with time zone DEFAULT now() NOT NULL);
CREATE TABLE experience.chat_history (id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY, user_id uuid, created_at timestamp with time zone DEFAULT now());

CREATE OR REPLACE FUNCTION app_core.ensure_user(p_tg_id text, p_origin_surface text DEFAULT 'telegram'::text)
 RETURNS TABLE(user_id uuid, created boolean)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_id uuid;
  v_surface text := COALESCE(NULLIF(btrim(p_origin_surface), ''), 'telegram');
BEGIN
  IF p_tg_id IS NULL OR p_tg_id !~ '^[0-9]{1,32}$' THEN
    RAISE EXCEPTION 'invalid tg_id' USING ERRCODE = '22023';
  END IF;
  IF v_surface !~ '^[a-z][a-z0-9_]{1,31}$' THEN
    v_surface := 'telegram';
  END IF;
  -- 常规登录只读；只有查不到才尝试插入（新用户钱包奖励触发器是 AFTER INSERT，只对真正插入的行生效）。
  SELECT u.id INTO v_id FROM app_core.users u WHERE u.tg_id = p_tg_id;
  IF v_id IS NOT NULL THEN
    RETURN QUERY SELECT v_id, false;
    RETURN;
  END IF;
  INSERT INTO app_core.users (tg_id, origin_surface)
  VALUES (p_tg_id, v_surface)
  ON CONFLICT (tg_id) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NOT NULL THEN
    RETURN QUERY SELECT v_id, true;
    RETURN;
  END IF;
  SELECT u.id INTO STRICT v_id FROM app_core.users u WHERE u.tg_id = p_tg_id;
  RETURN QUERY SELECT v_id, false;
END;
$function$
;

CREATE OR REPLACE FUNCTION traffic.increment_click(p_source_id text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'traffic', 'public'
AS $function$
  insert into traffic.traffic_clicks (stat_date, source_id, clicks)
  values (current_date, p_source_id, 1)
  on conflict (stat_date, source_id)
  do update set clicks = traffic.traffic_clicks.clicks + 1,
                updated_at = now();
$function$
;

CREATE OR REPLACE FUNCTION experience.user_total_round(p_user_id uuid)
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT COALESCE((SELECT s.total_round FROM experience.user_chat_stats s WHERE s.user_id = p_user_id), 0::bigint)
$function$
;

CREATE OR REPLACE FUNCTION traffic.record_app_entry(p_tg_id text, p_surface text, p_source text, p_launch timestamp with time zone)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_user_id uuid;
  a traffic.user_attributions%ROWTYPE;
  prior traffic.app_entry_facts%ROWTYPE;
  v_new boolean;
  v_eligibility text;
  v_reason text;
  v_history timestamptz;
  v_entered timestamptz;
  v_bot timestamptz;
  v_initialized timestamptz;
  v_rounds bigint;
  v_reordered boolean := false;
  v_prior_entry boolean := false;
  v_basis jsonb;
  v_source text := COALESCE(p_source, '');
  v_changed integer;
  v_converted boolean;
BEGIN
  IF p_tg_id !~ '^[1-9][0-9]*$' OR p_surface NOT IN ('mujian','mijing') OR p_launch IS NULL
    OR p_launch > clock_timestamp() + interval '30 seconds'
    OR p_launch < clock_timestamp() - interval '24 hours'
    OR (v_source <> '' AND v_source !~ '^[A-Za-z0-9_-]{3,64}$') THEN
    RAISE EXCEPTION 'invalid verified entry';
  END IF;
  -- Serialize both apps, including first-account creation. Existing user writers also respect the row lock.
  PERFORM pg_advisory_xact_lock(hashtextextended('app-entry:' || p_tg_id, 0));
  SELECT e.user_id, e.created INTO v_user_id, v_new FROM app_core.ensure_user(p_tg_id) e;
  PERFORM 1 FROM app_core.users WHERE id = v_user_id FOR UPDATE;
  INSERT INTO traffic.user_attributions (user_id) VALUES (v_user_id) ON CONFLICT (user_id) DO NOTHING;
  SELECT * INTO STRICT a FROM traffic.user_attributions WHERE user_id = v_user_id FOR UPDATE;

  SELECT * INTO prior FROM traffic.app_entry_facts
    WHERE user_id = v_user_id AND surface = 'mujian' ORDER BY received_at LIMIT 1;
  IF FOUND THEN
    v_eligibility := prior.eligibility;
    v_basis := prior.eligibility_basis;
  ELSE
    SELECT min(created_at) INTO v_history FROM experience.chat_history WHERE user_id = v_user_id;
    v_entered := a.miniapp_entered_at; v_bot := a.bot_entered_at; v_rounds := experience.user_total_round(v_user_id);
    v_initialized := a.st_initialized_at;
    -- Reconstruct a delayed Mujian report using the snapshot taken BEFORE the first Mijing entry.
    -- Compare the snapshot's evidence to Mujian's launch, not Mijing's later launch.
    SELECT * INTO prior FROM traffic.app_entry_facts
      WHERE user_id = v_user_id AND surface = 'mijing' ORDER BY launched_at, received_at LIMIT 1;
    v_prior_entry := FOUND AND prior.launched_at <= p_launch;
    IF p_surface = 'mujian' AND FOUND AND prior.launched_at > p_launch THEN
      v_entered := (prior.eligibility_basis->>'miniapp_entered_at')::timestamptz;
      v_bot := (prior.eligibility_basis->>'bot_entered_at')::timestamptz;
      v_initialized := (prior.eligibility_basis->>'st_initialized_at')::timestamptz;
      v_history := (prior.eligibility_basis->>'first_chat_at')::timestamptz;
      v_rounds := (prior.eligibility_basis->>'total_round')::bigint;
      v_new := (prior.eligibility_basis->>'created_by_entry')::boolean;
      v_reordered := true;
    END IF;
    IF v_prior_entry OR (v_entered IS NOT NULL AND v_entered < p_launch)
      OR (v_initialized IS NOT NULL AND v_initialized < p_launch)
      OR (v_history IS NOT NULL AND v_history < p_launch) THEN
      v_eligibility := 'existing'; v_reason := 'prior_entry_or_usage';
    ELSIF COALESCE(v_rounds, 0) > 0 OR v_history IS NOT NULL OR v_initialized IS NOT NULL THEN
      v_eligibility := 'unknown'; v_reason := 'usage_order_uncertain';
    ELSIF v_new THEN
      v_eligibility := 'new'; v_reason := 'created_without_mijing_entry';
    ELSIF v_entered IS NULL AND v_bot IS NOT NULL THEN
      v_eligibility := 'new'; v_reason := 'bot_only_no_mijing_entry_or_usage';
    ELSIF v_entered >= p_launch + interval '1 second' THEN
      -- Other authenticated Mijing APIs may already have set the first-entry marker for this launch.
      v_eligibility := 'new'; v_reason := 'first_entry_after_signed_launch';
    ELSE
      v_eligibility := 'unknown'; v_reason := 'history_not_proven';
    END IF;
    v_basis := jsonb_build_object('version',1,'reason',v_reason,'miniapp_entered_at',v_entered,
      'bot_entered_at',v_bot,'st_initialized_at',v_initialized,'total_round',v_rounds,'first_chat_at',v_history,
      'created_by_entry',v_new,'reordered',v_reordered);
  END IF;

  INSERT INTO traffic.app_entry_facts(user_id,surface,source_key,launched_at,eligibility,eligibility_basis)
    VALUES(v_user_id,p_surface,v_source,p_launch,v_eligibility,v_basis)
    ON CONFLICT (user_id,surface,source_key) DO UPDATE
      SET launched_at = LEAST(traffic.app_entry_facts.launched_at, EXCLUDED.launched_at);

  IF p_surface = 'mijing' THEN
    UPDATE traffic.user_attributions SET miniapp_entered_at = COALESCE(miniapp_entered_at,clock_timestamp()), updated_at = clock_timestamp()
      WHERE user_id = v_user_id AND miniapp_entered_at IS NULL;
  END IF;
  IF v_source <> '' AND EXISTS(SELECT 1 FROM traffic.botlinks WHERE source_id = v_source) THEN
    UPDATE traffic.user_attributions SET source_id = v_source, updated_at = clock_timestamp() WHERE user_id = v_user_id AND source_id IS NULL;
    GET DIAGNOSTICS v_changed = ROW_COUNT;
    IF v_changed > 0 THEN PERFORM traffic.increment_click(v_source); END IF;
  END IF;

  -- A late report of an actual PRE-Mujian entry is historical evidence, not a subsequent conversion.
  -- Preserve the original decision snapshot; never invalidate because of an entry after first Mujian.
  UPDATE traffic.app_entry_facts m
    SET eligibility_basis = m.eligibility_basis || jsonb_build_object(
      'initial_eligibility',m.eligibility,'historical_entry_before_mujian',e.launched_at), eligibility='existing', converted_at=NULL
    FROM (SELECT min(launched_at) AS launched_at FROM traffic.app_entry_facts
      WHERE user_id=v_user_id AND surface='mijing') e
    WHERE m.user_id=v_user_id AND m.surface='mujian' AND m.eligibility <> 'existing'
      AND e.launched_at < (SELECT min(launched_at) FROM traffic.app_entry_facts WHERE user_id=v_user_id AND surface='mujian');
  SELECT eligibility INTO v_eligibility FROM traffic.app_entry_facts
    WHERE user_id=v_user_id AND surface=p_surface AND source_key=v_source;

  -- Reconcile on either arrival. Only the user's first Mijing launch can convert, and it must share source.
  -- Same-second launches count only if Mujian had already persisted before Mijing arrived.
  -- A delayed earlier Mijing launch can invalidate a tentative attribution from a later launch.
  UPDATE traffic.app_entry_facts SET converted_at = NULL WHERE user_id=v_user_id AND surface='mujian';
  UPDATE traffic.app_entry_facts m SET converted_at = e.launched_at
    FROM traffic.app_entry_facts e
    WHERE m.user_id = v_user_id AND m.surface = 'mujian' AND m.eligibility = 'new'
      AND m.source_key <> '' AND m.converted_at IS NULL
      AND e.user_id = m.user_id AND e.surface = 'mijing' AND e.source_key = m.source_key
      AND (e.launched_at > m.launched_at OR (e.launched_at = m.launched_at AND e.received_at > m.received_at))
      AND NOT EXISTS (SELECT 1 FROM traffic.app_entry_facts earlier
        WHERE earlier.user_id = v_user_id AND earlier.surface = 'mijing'
          AND (earlier.launched_at,earlier.received_at) < (e.launched_at,e.received_at));
  SELECT EXISTS(SELECT 1 FROM traffic.app_entry_facts WHERE user_id=v_user_id AND surface='mujian'
    AND source_key=v_source AND converted_at IS NOT NULL) INTO v_converted;
  RETURN jsonb_build_object('recorded',true,'source_id',NULLIF(v_source,''),'eligibility',v_eligibility,'converted',v_converted);
END;
$function$
;

-- 生产权限：record_app_entry 只给 service_role 执行；表 service_role 可读写
REVOKE ALL ON FUNCTION traffic.record_app_entry(text, text, text, timestamp with time zone) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION traffic.record_app_entry(text, text, text, timestamp with time zone) TO service_role;
REVOKE ALL ON traffic.app_entry_facts FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON traffic.app_entry_facts TO service_role;
