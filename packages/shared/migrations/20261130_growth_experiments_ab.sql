-- Domain: analytics / admin / billing / features（通用 A/B 实验底子 + 实验一新用户赠币/签到接入）
-- SOP：docs/ab-experiments-sop.md
--
-- 一、可长期复用的 A/B 实验底子：
--   1. analytics.experiment_assignments：用户级实验分组冻结表（首次命中写入、ON CONFLICT DO NOTHING）。
--      开启 RLS，只授 service_role 读写与 first_token_metrics_reader 只读（Grafana 看板唯一读角色）。
--   2. analytics.resolve_experiment_config(p_user_id, p_experiment_key, p_persist)：
--      从 app_core.runtime_config['growth_experiments'] 读取规则：
--      - enabled != true → 返回 NULL（紧急止损立即可回退默认逻辑）
--      - overrides[user_id] 命中 → 直接返回覆盖组，不写 experiment_assignments（防止测试账号污染看数）
--      - 已有冻结行 → 复用原 variant（中途改比例不串组）
--      - 校验 app_core.users.created_at >= eligible_since（老用户不进实验）
--      - PG17 内置 sha256(key:salt:user_id) 前 4 字节无符号整数 % 10000 < split_bps → treatment / control
--      - p_persist = true 时幂等落库并回读，返回 {experiment_key, variant, params}
--   3. analytics.experiment_user_outcomes：Grafana 通用 A/B 指标视图（含渠道、开聊、核心沉浸、D1/D3/D7 留存、余额、建单、72h/7d/累计付费与收入），
--      所有新实验上线即自动进看板，无需重配 SQL。
--   4. admin.managed_config_keys 登记 growth_experiments + admin.validate_managed_config_value 插入校验分支（锚点守卫）。
--
-- 二、实验一（exp_new_user_bonus）一次性业务钩子（实验结束后可直接移除）：
--   5. billing.grant_new_user_signup_bonus(uuid)：按 exp_new_user_bonus 覆盖新用户注册赠币（默认关闭）。
--   6. features.claim_daily_checkin(uuid)：非 VIP 新手期（age_days <= 14）按 exp_new_user_bonus 覆盖签到星尘（默认关闭）。
--
-- 迁移不写 runtime_config 值（缺省等价关闭），首版由运营平台后台发布开启。
-- 执行：TEST → 生产。无锁大表、无历史数据回填；可安全重跑。
-- 验证：bash scripts/test-growth-experiments-migration.sh
-- 回滚：
--   1) 在运营后台把 growth_experiments 里对应实验 enabled 设为 false 即秒级回滚；
--   2) 如需退役配置键：UPDATE admin.managed_config_keys SET retired_at = now() WHERE config_key = 'growth_experiments';

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ============================================================================
-- 1. 通用实验分组冻结表：analytics.experiment_assignments
-- ============================================================================
CREATE TABLE IF NOT EXISTS analytics.experiment_assignments (
  user_id        uuid NOT NULL REFERENCES app_core.users(id) ON DELETE CASCADE,
  experiment_key text NOT NULL CHECK (experiment_key ~ '^[a-z0-9][a-z0-9_-]{1,63}$'),
  variant        text NOT NULL CHECK (variant IN ('control', 'treatment')),
  assigned_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, experiment_key)
);

COMMENT ON TABLE analytics.experiment_assignments IS
  '通用 A/B 实验用户分组冻结表。首次触发实验点时写入（ON CONFLICT DO NOTHING），中途调比例不串组；overrides 测试白名单不落本表。';

CREATE INDEX IF NOT EXISTS idx_experiment_assignments_key_time
  ON analytics.experiment_assignments (experiment_key, assigned_at DESC);

ALTER TABLE analytics.experiment_assignments ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON analytics.experiment_assignments FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON analytics.experiment_assignments TO service_role;

DO $acl_table$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'first_token_metrics_reader') THEN
    EXECUTE 'GRANT SELECT ON analytics.experiment_assignments TO first_token_metrics_reader';
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
      WHERE schemaname = 'analytics'
        AND tablename = 'experiment_assignments'
        AND policyname = 'experiment_assignments_metrics_read'
    ) THEN
      EXECUTE $p$
        CREATE POLICY experiment_assignments_metrics_read
          ON analytics.experiment_assignments
          FOR SELECT
          TO first_token_metrics_reader
          USING (true)
      $p$;
    END IF;
  END IF;
END
$acl_table$;

-- ============================================================================
-- 2. 通用分桶与参数读取函数：analytics.resolve_experiment_config
-- ============================================================================
CREATE OR REPLACE FUNCTION analytics.resolve_experiment_config(
  p_user_id uuid,
  p_experiment_key text,
  p_persist boolean DEFAULT true
)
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
$function$;

REVOKE ALL ON FUNCTION analytics.resolve_experiment_config(uuid, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION analytics.resolve_experiment_config(uuid, text, boolean) TO service_role;

-- ============================================================================
-- 3. Grafana 通用 A/B 指标视图：analytics.experiment_user_outcomes
-- ============================================================================
CREATE OR REPLACE VIEW analytics.experiment_user_outcomes AS
SELECT
  ea.experiment_key,
  ea.variant,
  ea.assigned_at,
  (ea.assigned_at AT TIME ZONE 'Asia/Shanghai')::date AS assigned_day_cn,
  ea.user_id,
  u.created_at AS reg_at,
  (u.created_at AT TIME ZONE 'Asia/Shanghai')::date AS reg_day_cn,
  COALESCE(ua.source_id, '(organic)') AS source_id,
  COALESCE(NULLIF(btrim(b.source_name), ''), '(自然/未配置)') AS source_name,
  COALESCE(s.total_round, 0)::bigint AS total_round,
  COALESCE(ch.active_chat_days, 0)::integer AS active_chat_days,
  (COALESCE(s.total_round, 0) >= 1) AS chatted,
  (COALESCE(s.total_round, 0) >= 20 AND COALESCE(ch.active_chat_days, 0) >= 2) AS immersed,
  COALESCE(ch.d1_retained, false) AS d1_retained,
  COALESCE(ch.d3_retained, false) AS d3_retained,
  COALESCE(ch.d7_retained, false) AS d7_retained,
  COALESCE(w.total_credits, 0)::numeric AS wallet_total_credits,
  (COALESCE(w.total_credits, 0) <= 30) AS low_balance,
  COALESCE(po.created_order, false) AS created_order,
  COALESCE(po.paid, false) AS paid,
  COALESCE(po.paid_72h, false) AS paid_72h,
  COALESCE(po.paid_7d, false) AS paid_7d,
  COALESCE(po.bought_vip, false) AS bought_vip,
  COALESCE(po.revenue_cents, 0)::bigint AS revenue_cents,
  COALESCE(po.revenue_72h_cents, 0)::bigint AS revenue_72h_cents,
  COALESCE(po.revenue_7d_cents, 0)::bigint AS revenue_7d_cents
FROM analytics.experiment_assignments ea
JOIN app_core.users u ON u.id = ea.user_id
LEFT JOIN traffic.user_attributions ua ON ua.user_id = ea.user_id
LEFT JOIN traffic.botlinks b ON b.source_id = ua.source_id
LEFT JOIN experience.user_chat_stats s ON s.user_id = ea.user_id
LEFT JOIN billing.user_wallets w ON w.user_id = ea.user_id
LEFT JOIN LATERAL (
  SELECT
    count(DISTINCT (h.created_at AT TIME ZONE 'Asia/Shanghai')::date) AS active_chat_days,
    bool_or((h.created_at AT TIME ZONE 'Asia/Shanghai')::date = (u.created_at AT TIME ZONE 'Asia/Shanghai')::date + 1) AS d1_retained,
    bool_or((h.created_at AT TIME ZONE 'Asia/Shanghai')::date = (u.created_at AT TIME ZONE 'Asia/Shanghai')::date + 3) AS d3_retained,
    bool_or((h.created_at AT TIME ZONE 'Asia/Shanghai')::date = (u.created_at AT TIME ZONE 'Asia/Shanghai')::date + 7) AS d7_retained
  FROM experience.chat_history h
  WHERE h.user_id = ea.user_id
) ch ON true
LEFT JOIN LATERAL (
  SELECT
    count(*) > 0 AS created_order,
    bool_or(o.status = 'completed') AS paid,
    bool_or(o.status = 'completed' AND o.paid_at <= u.created_at + interval '72 hours') AS paid_72h,
    bool_or(o.status = 'completed' AND o.paid_at <= u.created_at + interval '7 days') AS paid_7d,
    bool_or(o.status = 'completed' AND o.product_type = 'vip') AS bought_vip,
    COALESCE(sum(o.amount_cents) FILTER (WHERE o.status = 'completed'), 0) AS revenue_cents,
    COALESCE(sum(o.amount_cents) FILTER (WHERE o.status = 'completed' AND o.paid_at <= u.created_at + interval '72 hours'), 0) AS revenue_72h_cents,
    COALESCE(sum(o.amount_cents) FILTER (WHERE o.status = 'completed' AND o.paid_at <= u.created_at + interval '7 days'), 0) AS revenue_7d_cents
  FROM billing.payment_orders o
  WHERE o.user_id = ea.user_id
) po ON true;

COMMENT ON VIEW analytics.experiment_user_outcomes IS
  'Grafana 通用 A/B 实验看板读视图（每入组用户一行）：含渠道、开聊、核心沉浸、D1/D3/D7 留存、钱包余粮、建单与 72h/7d/累计付费和营收。';

REVOKE ALL ON analytics.experiment_user_outcomes FROM PUBLIC, anon, authenticated;
GRANT SELECT ON analytics.experiment_user_outcomes TO service_role;

DO $acl_view$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'first_token_metrics_reader') THEN
    EXECUTE 'GRANT SELECT ON analytics.experiment_user_outcomes TO first_token_metrics_reader';
  END IF;
END
$acl_view$;

-- ============================================================================
-- 4. 运营托管配置登记 + 校验分支：growth_experiments
-- ============================================================================
INSERT INTO admin.managed_config_keys (config_key, managed_via, note)
VALUES (
  'growth_experiments',
  'operations_config',
  '通用 A/B 实验分流配置（开关、新用户起算时间、万分比、白名单与分组参数）；热启停不发版'
)
ON CONFLICT (config_key) DO NOTHING;

DO $branch$
DECLARE
  v_proc constant regprocedure := 'admin.validate_managed_config_value(text,jsonb,text)'::regprocedure;
  v_anchor constant text := E'\n    WHEN ''status_memory_model_config'' THEN';
  v_error constant text :=
    E'\n        RAISE EXCEPTION ''growth_experiments must be an object of experiment rules with enabled, eligible_since, split_bps(0-10000), salt, overrides, params{control, treatment}'''
    || E'\n          USING ERRCODE = ''22023'';';
  v_branch constant text := E'\n    WHEN ''growth_experiments'' THEN'
    || E'\n      IF p_text_value IS NOT NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> ''object'' THEN'
    || v_error
    || E'\n      END IF;'
    || E'\n      IF (SELECT count(*) FROM jsonb_object_keys(p_value)) > 50 THEN'
    || v_error
    || E'\n      END IF;'
    || E'\n      IF EXISTS ('
    || E'\n        SELECT 1 FROM jsonb_each(p_value) AS e(k, rule)'
    || E'\n        WHERE e.k !~ ''^[a-z0-9][a-z0-9_-]{1,63}$'''
    || E'\n           OR jsonb_typeof(e.rule) <> ''object'''
    || E'\n           OR (SELECT count(*) FROM jsonb_object_keys(e.rule)) <> 6'
    || E'\n           OR jsonb_typeof(e.rule -> ''enabled'') IS DISTINCT FROM ''boolean'''
    || E'\n           OR jsonb_typeof(e.rule -> ''eligible_since'') NOT IN (''null'', ''string'')'
    || E'\n           OR jsonb_typeof(e.rule -> ''split_bps'') IS DISTINCT FROM ''number'''
    || E'\n           OR jsonb_typeof(e.rule -> ''salt'') IS DISTINCT FROM ''string'''
    || E'\n           OR jsonb_typeof(e.rule -> ''overrides'') IS DISTINCT FROM ''object'''
    || E'\n           OR jsonb_typeof(e.rule -> ''params'') IS DISTINCT FROM ''object'''
    || E'\n           OR (SELECT count(*) FROM jsonb_object_keys(e.rule -> ''params'')) <> 2'
    || E'\n           OR jsonb_typeof(e.rule #> ''{params,control}'') IS DISTINCT FROM ''object'''
    || E'\n           OR jsonb_typeof(e.rule #> ''{params,treatment}'') IS DISTINCT FROM ''object'''
    || E'\n      ) THEN'
    || v_error
    || E'\n      END IF;'
    || E'\n      IF EXISTS ('
    || E'\n        SELECT 1 FROM jsonb_each(p_value) AS e(k, rule)'
    || E'\n        WHERE (e.rule ->> ''split_bps'')::numeric < 0'
    || E'\n           OR (e.rule ->> ''split_bps'')::numeric > 10000'
    || E'\n           OR (e.rule ->> ''split_bps'')::numeric <> floor((e.rule ->> ''split_bps'')::numeric)'
    || E'\n           OR length(btrim(e.rule ->> ''salt'')) NOT BETWEEN 1 AND 32'
    || E'\n           OR (SELECT count(*) FROM jsonb_object_keys(e.rule -> ''overrides'')) > 100'
    || E'\n           OR EXISTS ('
    || E'\n             SELECT 1 FROM jsonb_each(e.rule -> ''overrides'') AS ov(uid, val)'
    || E'\n             WHERE jsonb_typeof(ov.val) <> ''string'''
    || E'\n                OR (ov.val #>> ''{}'') NOT IN (''control'', ''treatment'')'
    || E'\n           )'
    || E'\n      ) THEN'
    || v_error
    || E'\n      END IF;';
  v_def text := pg_get_functiondef(v_proc);
  v_hits integer;
BEGIN
  IF position('''growth_experiments''' IN v_def) > 0 THEN
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor);
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'growth_experiments: expected exactly one status_memory_model_config branch, found %; refusing to rewrite', v_hits;
  END IF;
  EXECUTE replace(v_def, v_anchor, v_branch || v_anchor);
END
$branch$;

-- 校验分支自检
DO $check_validator$
DECLARE
  v_ok jsonb := jsonb_build_object(
    'exp_new_user_bonus', jsonb_build_object(
      'enabled', false,
      'eligible_since', '2026-12-01T00:00:00+08:00',
      'split_bps', 5000,
      'salt', 'v1',
      'overrides', jsonb_build_object('00000000-0000-0000-0000-000000000001', 'treatment'),
      'params', jsonb_build_object(
        'control', jsonb_build_object('signup_bonus_credits', 200, 'checkin_new_user_credits', 60),
        'treatment', jsonb_build_object('signup_bonus_credits', 60, 'checkin_new_user_credits', 20)
      )
    )
  );
  v_bad jsonb[] := ARRAY[
    '[]'::jsonb,
    '{"BAD KEY": {"enabled": true, "eligible_since": null, "split_bps": 5000, "salt": "v1", "overrides": {}, "params": {"control": {}, "treatment": {}}}}'::jsonb,
    '{"exp_a": {"enabled": "yes", "eligible_since": null, "split_bps": 5000, "salt": "v1", "overrides": {}, "params": {"control": {}, "treatment": {}}}}'::jsonb,
    '{"exp_a": {"enabled": true, "eligible_since": null, "split_bps": 10001, "salt": "v1", "overrides": {}, "params": {"control": {}, "treatment": {}}}}'::jsonb,
    '{"exp_a": {"enabled": true, "eligible_since": null, "split_bps": 500.5, "salt": "v1", "overrides": {}, "params": {"control": {}, "treatment": {}}}}'::jsonb,
    '{"exp_a": {"enabled": true, "eligible_since": null, "split_bps": 5000, "salt": "  ", "overrides": {}, "params": {"control": {}, "treatment": {}}}}'::jsonb,
    '{"exp_a": {"enabled": true, "eligible_since": null, "split_bps": 5000, "salt": "v1", "overrides": {"u1": "other"}, "params": {"control": {}, "treatment": {}}}}'::jsonb,
    '{"exp_a": {"enabled": true, "eligible_since": null, "split_bps": 5000, "salt": "v1", "overrides": {}, "params": {"control": {}}}}'::jsonb
  ];
  v_item jsonb;
BEGIN
  PERFORM admin.validate_managed_config_value('growth_experiments', '{}'::jsonb, NULL);
  PERFORM admin.validate_managed_config_value('growth_experiments', v_ok, NULL);
  BEGIN
    PERFORM admin.validate_managed_config_value('growth_experiments', NULL, 'text');
    RAISE EXCEPTION 'growth_experiments: text value accepted';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  FOREACH v_item IN ARRAY v_bad LOOP
    BEGIN
      PERFORM admin.validate_managed_config_value('growth_experiments', v_item, NULL);
      RAISE EXCEPTION 'growth_experiments: invalid value accepted: %', v_item;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;
END
$check_validator$;

-- ============================================================================
-- 5. 实验一业务钩子 A：billing.grant_new_user_signup_bonus（按 exp_new_user_bonus 覆盖注册赠币）
-- ============================================================================
DO $guard_signup$
DECLARE
  v_def text := pg_get_functiondef('billing.grant_new_user_signup_bonus(uuid)'::regprocedure);
  v_md5 text := md5(v_def);
BEGIN
  IF position('exp_new_user_bonus' IN v_def) = 0
     AND v_md5 <> 'c5972acfe886913038b51d9cf540765e' THEN
    RAISE EXCEPTION 'billing.grant_new_user_signup_bonus md5 mismatch (got %); refusing to overwrite', v_md5;
  END IF;
END
$guard_signup$;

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
$function$;

-- ============================================================================
-- 6. 实验一业务钩子 B：features.claim_daily_checkin（按 exp_new_user_bonus 覆盖新手签到星尘）
-- ============================================================================
DO $guard_checkin$
DECLARE
  v_def text := pg_get_functiondef('features.claim_daily_checkin(uuid)'::regprocedure);
  v_md5 text := md5(v_def);
BEGIN
  IF position('exp_new_user_bonus' IN v_def) = 0
     AND v_md5 <> '368cb219b413e6ec0564415fa7642b7c' THEN
    RAISE EXCEPTION 'features.claim_daily_checkin md5 mismatch (got %); refusing to overwrite', v_md5;
  END IF;
END
$guard_checkin$;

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

COMMIT;
