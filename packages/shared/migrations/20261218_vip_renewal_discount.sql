-- 2026-12-18 VIP 临期续费优惠（任务 .trellis/tasks/12-18-vip-renewal-discount）
-- Domain: billing, features, admin
--
-- 做什么 / 为什么：会员到期前 7 天内续费按续费价成交（¥52.88，省 600 星尘）并多送畅聊（6 天，畅聊日里续费
-- 接在畅聊日之后），提醒从「到期前 3 天」改成「续费窗口开启」，再加最多 3 条 TG 私信。
--   1. billing.payment_orders 加订单快照两列 vip_renewal / vip_free_chat_days（建单时一次写定，履约函数不改）；
--      约束：只有月卡订单能是续费，续费单必须带 1–31 天，非续费单不带天数。
--   2. 新表 features.vip_renewal_dm_deliveries（S）：续费私信占坑与结果，主键 (user_id, valid_until, kind)。
--      权威写入 backend/src/features/vip/renewal-dm.ts（service_role 直连）；每人每个会员周期最多 3 行，随用户级联删除。
--   3. 消息中心提醒窗口：expiring_soon（北京日期 +3）换成 renewal_open（valid_until - 7 天 <= now，且到期日不是今天）；
--      expires_today 加上 now < valid_until（到期后不再发）。候选人函数跟着改，签名不变。
--      insert_vip_expiry_reminder 只认 renewal_open / expires_today；notifications 形状约束加 renewal_open（旧行的 expiring_soon 保留）。
--      删除 insert_due_vip_expiry_reminder（库里拼文案的旧入口；新后端在代码里拼好文案再调 insert_vip_expiry_reminder）。
--   4. 增长弹窗白名单加 vip_renewal。
--   5. 托管 key vip_renewal_config 登记 + admin.validate_vip_renewal_config 校验；迁移不写值，缺配置时整套功能关闭。
--
-- 前置：20260923_vip_expiry_reminder_dispatch.sql、20261210_bio_link_reward.sql（弹窗白名单含 bio_link）、
--       20261210_bot_silence_recall.sql（bot_pm_permissions）、20261211_managed_config_key_validators.sql。
--       $guard$ 核对改写对象的现网原文 md5（2026-12-18 TEST 与生产只读采集，两边一致）。
-- 执行：TEST → 生产，先于后端发布。旧后端兼容：新列有默认值、旧代码不写；弹窗白名单只多一项。
--       唯一不兼容是删了 insert_due_vip_expiry_reminder：迁移到新后端上线之间若碰上整点 :20 的提醒 Cron，
--       那一轮全部失败一次、下一小时由新代码补发，不丢提醒。
-- 重跑：列 / 表 / 约束先查后建；整段替换的函数已含 renewal_open 即跳过；锚点替换已替换则跳过、锚点对不上整份回滚。
-- 验证：bash scripts/test-vip-renewal-discount-migration.sh（底座 fixtures/vip_renewal_discount_baseline.sql，函数原文 md5 与生产一致）
-- 回滚（先把 vip_renewal_config.enabled 设为 false 并回退后端；已按续费价成交的订单不追补差价）：
--   用 fixtures/vip_renewal_discount_baseline.sql 里的原文重建 vip_expiry_reminder_window、list_vip_expiry_reminder_candidates、
--   insert_vip_expiry_reminder、insert_due_vip_expiry_reminder、record_growth_prompt_event 并恢复 GRANT；
--   UPDATE admin.managed_config_keys SET retired_at = now() WHERE config_key = 'vip_renewal_config';
--   DROP FUNCTION admin.validate_vip_renewal_config(jsonb); DROP TABLE features.vip_renewal_dm_deliveries;
--   payment_orders 两列与 notifications 约束保留（有成交记录 / 已写入的 renewal_open 提醒）。

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $guard$
DECLARE
  v_window text;
  v_candidates text;
BEGIN
  IF to_regclass('billing.payment_orders') IS NULL
     OR to_regclass('billing.vip_memberships') IS NULL
     OR to_regclass('features.notifications') IS NULL
     OR to_regclass('features.bot_pm_permissions') IS NULL
     OR to_regclass('admin.managed_config_keys') IS NULL
     OR to_regprocedure('features.vip_expiry_reminder_business_key(uuid,timestamptz,text)') IS NULL
     OR to_regprocedure('features.insert_vip_expiry_reminder(uuid,text,timestamptz,text,text,text)') IS NULL
     OR to_regprocedure('features.record_growth_prompt_event(uuid,text,text,integer,integer)') IS NULL
     OR to_regprocedure('admin.validate_managed_config_value(text,jsonb,text)') IS NULL THEN
    RAISE EXCEPTION 'vip_renewal_discount: 缺少依赖对象（会员 / 订单 / 消息 / 私信授权 / 托管配置），请确认目标库';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'admin' AND table_name = 'managed_config_keys' AND column_name = 'validator'
  ) THEN
    RAISE EXCEPTION 'vip_renewal_discount: missing prerequisite migration 20261211_managed_config_key_validators.sql';
  END IF;

  v_window := replace(pg_get_functiondef(
    'features.vip_expiry_reminder_window(timestamptz,timestamptz)'::regprocedure), chr(13), '');
  v_candidates := replace(pg_get_functiondef(
    'features.list_vip_expiry_reminder_candidates(integer,uuid)'::regprocedure), chr(13), '');
  IF position('renewal_open' IN v_window) = 0 AND md5(v_window) <> 'a24f190837d2b49c12ebcddfb495c798' THEN
    RAISE EXCEPTION 'vip_expiry_reminder_window differs from reviewed production text (md5 %)', md5(v_window);
  END IF;
  IF position('renewal_open' IN v_candidates) = 0 AND md5(v_candidates) <> 'fe9709b24aeffc6458cc098dcd1f47e1' THEN
    RAISE EXCEPTION 'list_vip_expiry_reminder_candidates differs from reviewed production text (md5 %)', md5(v_candidates);
  END IF;
END
$guard$;

-- ── 1. 订单快照两列 ──────────────────────────────────────────────────────────────────────────
-- 带常量默认值的 NOT NULL 列在 PG11+ 只改元数据，不重写表。
ALTER TABLE billing.payment_orders
  ADD COLUMN IF NOT EXISTS vip_renewal boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS vip_free_chat_days smallint;

-- CHECK 遇到 NULL 算通过，所以续费分支要显式写 IS NOT NULL。
DO $order_constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'billing.payment_orders'::regclass
      AND conname = 'payment_orders_vip_renewal_check'
  ) THEN
    ALTER TABLE billing.payment_orders
      ADD CONSTRAINT payment_orders_vip_renewal_check CHECK (
        (vip_renewal = false AND vip_free_chat_days IS NULL)
        OR (vip_renewal = true AND product_type = 'vip' AND product_id = 'month'
            AND vip_free_chat_days IS NOT NULL AND vip_free_chat_days BETWEEN 1 AND 31)
      );
  END IF;
END
$order_constraint$;

COMMENT ON COLUMN billing.payment_orders.vip_renewal IS
  '下单时在会员到期前 7 天窗口内、按 vip_renewal_config 的续费价成交（2026-12-18）';
COMMENT ON COLUMN billing.payment_orders.vip_free_chat_days IS
  '续费单送几天免费畅聊的快照；非续费单为 NULL（按当时 free_zone_config.access.vip_welcome_days）';

-- ── 2. 续费私信投递表 ────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS features.vip_renewal_dm_deliveries (
  user_id             uuid NOT NULL REFERENCES app_core.users(id) ON DELETE CASCADE,
  valid_until         timestamptz NOT NULL,
  kind                text NOT NULL,
  status              text NOT NULL DEFAULT 'pending',
  telegram_message_id bigint,
  error_detail        text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  sent_at             timestamptz,
  PRIMARY KEY (user_id, valid_until, kind)
);

DO $dm_constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'features.vip_renewal_dm_deliveries'::regclass
      AND conname = 'vip_renewal_dm_deliveries_kind_check'
  ) THEN
    ALTER TABLE features.vip_renewal_dm_deliveries
      ADD CONSTRAINT vip_renewal_dm_deliveries_kind_check
      CHECK (kind IN ('renewal_open', 'vip_day', 'last48'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'features.vip_renewal_dm_deliveries'::regclass
      AND conname = 'vip_renewal_dm_deliveries_status_check'
  ) THEN
    ALTER TABLE features.vip_renewal_dm_deliveries
      ADD CONSTRAINT vip_renewal_dm_deliveries_status_check
      CHECK (status IN ('pending', 'sent', 'forbidden', 'failed'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'features.vip_renewal_dm_deliveries'::regclass
      AND conname = 'vip_renewal_dm_deliveries_error_detail_check'
  ) THEN
    ALTER TABLE features.vip_renewal_dm_deliveries
      ADD CONSTRAINT vip_renewal_dm_deliveries_error_detail_check
      CHECK (error_detail IS NULL OR char_length(error_detail) <= 500);
  END IF;
END
$dm_constraints$;

ALTER TABLE features.vip_renewal_dm_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON features.vip_renewal_dm_deliveries FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON features.vip_renewal_dm_deliveries TO service_role;

COMMENT ON TABLE features.vip_renewal_dm_deliveries IS
  'VIP 临期续费 TG 私信：(user_id, valid_until, kind) 主键先占坑再发，多副本下同一会员周期每种最多一条（2026-12-18）';

-- ── 3. 消息中心提醒窗口 ──────────────────────────────────────────────────────────────────────
-- 168 小时 = 后端 VIP_RENEWAL_WINDOW_DAYS（7 天）；写成小时数，不受会话时区的夏令时影响。
CREATE OR REPLACE FUNCTION features.vip_expiry_reminder_window(p_valid_until timestamp with time zone, p_now timestamp with time zone)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT CASE
    WHEN p_valid_until IS NULL OR p_now IS NULL OR p_valid_until <= p_now THEN NULL
    WHEN (p_valid_until AT TIME ZONE 'Asia/Shanghai')::date
      = (p_now AT TIME ZONE 'Asia/Shanghai')::date THEN 'expires_today'
    WHEN p_valid_until - interval '168 hours' <= p_now THEN 'renewal_open'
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
  v_tomorrow_start TIMESTAMPTZ;
  v_window_end TIMESTAMPTZ;
BEGIN
  PERFORM set_config('statement_timeout', '5s', true);

  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 100 THEN
    RAISE EXCEPTION 'vip reminder batch limit must be 1..100'
      USING ERRCODE = '22023';
  END IF;

  -- 与 vip_expiry_reminder_window 同口径：今天（北京）到期且还没到期 → expires_today；
  -- 明天起、7 天内到期 → renewal_open。
  v_local_midnight := date_trunc('day', v_now AT TIME ZONE 'Asia/Shanghai');
  v_tomorrow_start := (v_local_midnight + interval '1 day') AT TIME ZONE 'Asia/Shanghai';
  v_window_end := v_now + interval '168 hours';

  RETURN QUERY
  SELECT picked.user_id
  FROM (
    (
      SELECT m.user_id
      FROM billing.vip_memberships m
      WHERE m.valid_until > v_now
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
      WHERE m.valid_until >= v_tomorrow_start
        AND m.valid_until <= v_window_end
        AND (p_after_user_id IS NULL OR m.user_id > p_after_user_id)
        AND NOT EXISTS (
          SELECT 1
          FROM features.notifications n
          WHERE n.business_key = features.vip_expiry_reminder_business_key(
            m.user_id, m.valid_until, 'renewal_open'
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

DO $insert_reminder$
DECLARE
  v_proc constant regprocedure :=
    'features.insert_vip_expiry_reminder(uuid,text,timestamptz,text,text,text)'::regprocedure;
  v_anchor constant text := 'p_reminder_window NOT IN (''expiring_soon'', ''expires_today'')';
  v_replacement constant text := 'p_reminder_window NOT IN (''renewal_open'', ''expires_today'')';
  v_def text;
  v_hits integer;
BEGIN
  v_def := replace(pg_get_functiondef(v_proc), chr(13), '');
  IF position(v_replacement IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF md5(v_def) <> 'e4777ded6a3b7ffd418be5edaa0fe727' THEN
    RAISE EXCEPTION 'insert_vip_expiry_reminder differs from reviewed production text (md5 %)', md5(v_def);
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor);
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'vip_renewal_discount: insert_vip_expiry_reminder anchor found % times; refusing to rewrite', v_hits;
  END IF;
  EXECUTE replace(v_def, v_anchor, v_replacement);
END
$insert_reminder$;

DROP FUNCTION IF EXISTS features.insert_due_vip_expiry_reminder(uuid);

DO $shape$
DECLARE
  v_anchor constant text := 'ARRAY[''expiring_soon''::text, ''expires_today''::text]';
  v_replacement constant text := 'ARRAY[''expiring_soon''::text, ''renewal_open''::text, ''expires_today''::text]';
  v_def text;
  v_hits integer;
BEGIN
  SELECT pg_get_constraintdef(c.oid) INTO v_def
  FROM pg_constraint c
  WHERE c.conrelid = 'features.notifications'::regclass
    AND c.conname = 'notifications_vip_expiry_shape_check';
  IF v_def IS NULL THEN
    RAISE EXCEPTION 'vip_renewal_discount: notifications_vip_expiry_shape_check missing';
  END IF;
  IF position(v_replacement IN v_def) > 0 THEN
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor);
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'vip_renewal_discount: notifications shape anchor found % times; refusing to rewrite', v_hits;
  END IF;
  -- 表约 1.7k 行，同事务内删旧约束、加新约束并全表校验，锁持有时间很短。
  ALTER TABLE features.notifications DROP CONSTRAINT notifications_vip_expiry_shape_check;
  EXECUTE format(
    'ALTER TABLE features.notifications ADD CONSTRAINT notifications_vip_expiry_shape_check %s',
    replace(v_def, v_anchor, v_replacement)
  );
END
$shape$;

-- ── 4. 增长弹窗白名单加 vip_renewal ─────────────────────────────────────────────────────────
DO $prompt$
DECLARE
  v_proc constant regprocedure :=
    'features.record_growth_prompt_event(uuid,text,text,integer,integer)'::regprocedure;
  v_anchor constant text := 'p_prompt NOT IN (''community'', ''vip'', ''bio_link'')';
  v_replacement constant text := 'p_prompt NOT IN (''community'', ''vip'', ''bio_link'', ''vip_renewal'')';
  v_def text;
  v_hits integer;
BEGIN
  v_def := replace(pg_get_functiondef(v_proc), chr(13), '');
  IF position(v_replacement IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF md5(v_def) <> '5dafdd31c7f4b38c12050c34227b0677' THEN
    RAISE EXCEPTION 'record_growth_prompt_event differs from reviewed production text (md5 %)', md5(v_def);
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor);
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'vip_renewal_discount: record_growth_prompt_event anchor found % times; refusing to rewrite', v_hits;
  END IF;
  EXECUTE replace(v_def, v_anchor, v_replacement);
END
$prompt$;

-- ── 5. 托管配置 vip_renewal_config ──────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION admin.validate_vip_renewal_config(p_value jsonb)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog'
AS $function$
-- 只保证落库形状；字段细则以 shared VipRenewalConfigSchema 为准。正则先挡住非整数，避免类型转换报别的错误码。
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
     OR (p_value - 'enabled' - 'price_cents' - 'free_chat_days') <> '{}'::jsonb
     OR jsonb_typeof(p_value -> 'enabled') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_value -> 'price_cents') IS DISTINCT FROM 'number'
     OR COALESCE(p_value ->> 'price_cents', '') !~ '^([1-9][0-9]{0,5}|1000000)$'
     OR jsonb_typeof(p_value -> 'free_chat_days') IS DISTINCT FROM 'number'
     OR COALESCE(p_value ->> 'free_chat_days', '') !~ '^([1-9]|[12][0-9]|3[01])$' THEN
    RAISE EXCEPTION 'vip_renewal_config requires enabled, price_cents 1-1000000, free_chat_days 1-31'
      USING ERRCODE = '22023';
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION admin.validate_vip_renewal_config(jsonb) FROM PUBLIC, anon, authenticated;

INSERT INTO admin.managed_config_keys (
  config_key,
  managed_via,
  value_kind,
  max_text_chars,
  validator,
  note
)
VALUES (
  'vip_renewal_config',
  'operations_config',
  'json',
  NULL,
  'admin.validate_vip_renewal_config(jsonb)',
  'VIP 临期续费优惠（2026-12-18）：到期前 7 天内续费价与送的畅聊天数；enabled=false 即整套关闭'
)
ON CONFLICT (config_key) DO UPDATE
SET managed_via = EXCLUDED.managed_via,
    retired_at = NULL,
    value_kind = EXCLUDED.value_kind,
    max_text_chars = EXCLUDED.max_text_chars,
    validator = EXCLUDED.validator,
    note = EXCLUDED.note;

-- ── 6. 事务内自检 ───────────────────────────────────────────────────────────────────────────
DO $verify$
DECLARE
  v_now constant timestamptz := TIMESTAMPTZ '2026-12-22 10:00:00+08';
  v_bad jsonb;
BEGIN
  IF features.vip_expiry_reminder_window(TIMESTAMPTZ '2026-12-29 10:00:00+08', v_now) IS DISTINCT FROM 'renewal_open'
     OR features.vip_expiry_reminder_window(TIMESTAMPTZ '2026-12-29 10:00:01+08', v_now) IS NOT NULL
     OR features.vip_expiry_reminder_window(TIMESTAMPTZ '2026-12-22 23:59:00+08', v_now) IS DISTINCT FROM 'expires_today'
     OR features.vip_expiry_reminder_window(TIMESTAMPTZ '2026-12-22 09:59:00+08', v_now) IS NOT NULL
     OR features.vip_expiry_reminder_window(v_now, v_now) IS NOT NULL THEN
    RAISE EXCEPTION 'vip_renewal_discount: reminder window self-check failed';
  END IF;

  PERFORM admin.validate_managed_config_value(
    'vip_renewal_config', '{"enabled":true,"price_cents":5288,"free_chat_days":6}'::jsonb, NULL);
  PERFORM admin.validate_managed_config_value(
    'vip_renewal_config', '{"enabled":false,"price_cents":1,"free_chat_days":31}'::jsonb, NULL);
  FOREACH v_bad IN ARRAY ARRAY[
    '{"enabled":true,"price_cents":5288}'::jsonb,
    '{"enabled":"true","price_cents":5288,"free_chat_days":6}',
    '{"enabled":true,"price_cents":0,"free_chat_days":6}',
    '{"enabled":true,"price_cents":52.88,"free_chat_days":6}',
    '{"enabled":true,"price_cents":5288,"free_chat_days":32}',
    '{"enabled":true,"price_cents":5288,"free_chat_days":6,"window_days":7}',
    '[]'
  ] LOOP
    BEGIN
      PERFORM admin.validate_managed_config_value('vip_renewal_config', v_bad, NULL);
      RAISE EXCEPTION 'vip_renewal_discount: bad config accepted: %', v_bad;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;
END
$verify$;

NOTIFY pgrst, 'reload schema';

COMMIT;
