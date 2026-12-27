-- domain: billing, ops, analytics
-- M: billing.payment_orders 扩展 'superseded' 生命周期状态，并新增 superseded_by_order_id / superseded_at
--    记录续付/换渠道产生的新旧订单替代链，避免支付宝/微信复用同一上游单号报「订单已存在」，同时避免旧单滞留 pending 拉低完成率。
-- O: ops.payment_events 扩展 event_kind ('order_superseded') 与 trigger ('retry_order') 枚举。
-- D: analytics.payment_order_ops 在末尾追加 superseded_by_order_id / superseded_at / is_superseded 供 Grafana 统一口径消费。
-- J: billing.claim_payment_reconcile_jobs / record_payment_reconcile_unpaid 保留 superseded 在安全窗口内的迟到付款追回能力，
--    且确认未付后无需等到原 expires_at 即可累计 3 次停查。
--
-- Release: TEST 单文件验证 -> 生产单文件执行 -> 后端发布 -> 前端发布 -> Grafana 看板同步。
-- Recovery: 保留新增可空列与 superseded 状态约束（不删列）；如需回退应用，保留数据库层 complete_payment_order 对 superseded
--           迟到付款的入账能力，防止用户在旧支付宝/微信账单里补付导致丢单。

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $preflight$
BEGIN
  IF to_regclass('billing.payment_orders') IS NULL
     OR to_regclass('billing.payment_reconcile_jobs') IS NULL
     OR to_regclass('ops.payment_events') IS NULL
     OR to_regclass('app_core.users') IS NULL THEN
    RAISE EXCEPTION '20261227 payment_order_retry_superseded: missing prerequisite tables';
  END IF;
END
$preflight$;

-- 1. billing.payment_orders: 新增 superseded 状态与替代链列 ------------------------------------
ALTER TABLE billing.payment_orders
  ADD COLUMN IF NOT EXISTS superseded_by_order_id text REFERENCES billing.payment_orders(id),
  ADD COLUMN IF NOT EXISTS superseded_at timestamptz;

COMMENT ON COLUMN billing.payment_orders.superseded_by_order_id IS
  '当用户续付或换渠道刷新上游单号时，指向接替本单的新订单 ID；非替代单为 NULL。';
COMMENT ON COLUMN billing.payment_orders.superseded_at IS
  '本单被新订单替代为 superseded 的时刻；非替代单为 NULL。';

CREATE INDEX IF NOT EXISTS idx_payment_orders_superseded_by
  ON billing.payment_orders (superseded_by_order_id)
  WHERE superseded_by_order_id IS NOT NULL;

ALTER TABLE billing.payment_orders
  DROP CONSTRAINT IF EXISTS payment_orders_status_check;

ALTER TABLE billing.payment_orders
  ADD CONSTRAINT payment_orders_status_check
  CHECK (status IN ('creating', 'pending', 'completed', 'expired', 'failed', 'superseded'));

-- 2. ops.payment_events: 扩展 event_kind 与 trigger CHECK ------------------------------------
DO $events_check$
DECLARE
  v_conname text;
BEGIN
  FOR v_conname IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'ops.payment_events'::regclass
      AND contype = 'c'
      AND (
        pg_get_constraintdef(oid) LIKE '%event_kind%'
        OR pg_get_constraintdef(oid) LIKE '%trigger%'
      )
  LOOP
    EXECUTE format('ALTER TABLE ops.payment_events DROP CONSTRAINT IF EXISTS %I', v_conname);
  END LOOP;
END
$events_check$;

ALTER TABLE ops.payment_events
  ADD CONSTRAINT payment_events_event_kind_check
  CHECK (event_kind IN (
    'checkout_confirmation', 'order_creation', 'order_superseded', 'gateway_create', 'webhook',
    'return', 'payment_query', 'settlement', 'fast_reconcile', 'expiry_reconcile'
  )),
  ADD CONSTRAINT payment_events_trigger_check
  CHECK (trigger IN (
    'initial_open', 'reopen', 'retry_order', 'webhook', 'return', 'user_poll', 'fast_reconcile',
    'expiry_reconcile', 'create_order', 'settlement'
  ));

-- 3. 原子标记旧单为 superseded（CAS 互斥，防并发双替或覆盖已履约单） ----------------------------
CREATE OR REPLACE FUNCTION billing.supersede_payment_order(
  p_old_order_id text,
  p_new_order_id text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
  v_updated integer;
BEGIN
  IF p_old_order_id IS NULL OR p_new_order_id IS NULL OR p_old_order_id = p_new_order_id THEN
    RAISE EXCEPTION 'invalid supersede payment order arguments' USING ERRCODE = '22023';
  END IF;

  UPDATE billing.payment_orders
  SET
    status = 'superseded',
    superseded_by_order_id = p_new_order_id,
    superseded_at = now()
  WHERE id = p_old_order_id
    AND status = 'pending'
    AND superseded_by_order_id IS NULL
    AND NOT credits_added
    AND NOT fulfillment_applied;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$fn$;

COMMENT ON FUNCTION billing.supersede_payment_order(text, text) IS
  '原子将待付旧单推进为 superseded 并绑定接替新单 ID；仅当旧单仍为 pending 且未履约时返回 true。';
REVOKE ALL ON FUNCTION billing.supersede_payment_order(text, text) FROM PUBLIC;
DO $supersede_acl$
DECLARE v_role text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = v_role) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION billing.supersede_payment_order(text, text) FROM %I', v_role);
    END IF;
  END LOOP;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION billing.supersede_payment_order(text, text) TO service_role;
  END IF;
END;
$supersede_acl$;

-- 4. 对账函数：保留 superseded 旧单在安全窗口内追回迟到付款，确认未付后快速停查 ----------------
CREATE OR REPLACE FUNCTION billing.claim_payment_reconcile_jobs(
  p_now timestamptz,
  p_window_start timestamptz,
  p_limit integer,
  p_base_delay_seconds integer,
  p_max_delay_seconds integer,
  p_merchant_pid text DEFAULT NULL
)
RETURNS SETOF billing.payment_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_window_start timestamptz;
BEGIN
  IF p_now IS NULL OR p_window_start IS NULL OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
     OR p_base_delay_seconds IS NULL OR p_base_delay_seconds < 1
     OR p_max_delay_seconds IS NULL OR p_max_delay_seconds < p_base_delay_seconds THEN
    RAISE EXCEPTION 'invalid payment reconcile claim arguments' USING ERRCODE = '22023';
  END IF;

  v_window_start := greatest(p_window_start, p_now - interval '4 hours');

  UPDATE billing.payment_orders o
  SET status = 'failed'
  WHERE o.status = 'creating'
    AND o.provider_transaction_id IS NULL
    AND NOT o.credits_added
    AND NOT o.fulfillment_applied
    AND o.created_at < v_window_start;

  DELETE FROM billing.payment_reconcile_jobs job USING billing.payment_orders o
  WHERE o.id = job.order_id
    AND (o.status NOT IN ('creating', 'pending', 'expired', 'superseded') OR o.credits_added OR o.fulfillment_applied
      OR o.created_at < v_window_start OR o.id NOT LIKE 'EP%');

  RETURN QUERY
  WITH due AS (
    SELECT job.order_id
    FROM billing.payment_reconcile_jobs job
    JOIN billing.payment_orders o ON o.id = job.order_id
    WHERE job.next_attempt_at <= p_now
      AND job.unpaid_confirmations < 3
      AND (p_merchant_pid IS NULL OR o.merchant_pid IS NULL OR o.merchant_pid = p_merchant_pid)
    ORDER BY job.next_attempt_at, job.order_id
    LIMIT p_limit
    FOR UPDATE OF job SKIP LOCKED
  ), claimed AS (
    UPDATE billing.payment_reconcile_jobs job
    SET attempts = job.attempts + 1,
        last_attempt_at = p_now,
        next_attempt_at = p_now + make_interval(secs => least(
          p_base_delay_seconds * power(2::double precision, least(job.attempts, 30)),
          p_max_delay_seconds::double precision))
    FROM due
    WHERE job.order_id = due.order_id
    RETURNING job.order_id
  )
  SELECT o.*
  FROM billing.payment_orders o
  JOIN claimed ON claimed.order_id = o.id
  ORDER BY o.created_at, o.id;
END;
$function$;

CREATE OR REPLACE FUNCTION billing.record_payment_reconcile_unpaid(
  p_order_id text,
  p_claimed_at timestamptz
)
RETURNS TABLE(confirmations integer, stopped boolean, recorded boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_order billing.payment_orders%ROWTYPE;
  v_job billing.payment_reconcile_jobs%ROWTYPE;
  v_count integer;
BEGIN
  IF p_order_id IS NULL OR p_claimed_at IS NULL THEN
    RAISE EXCEPTION 'invalid unpaid reconciliation result' USING ERRCODE = '22023';
  END IF;
  SELECT o.* INTO v_order FROM billing.payment_orders o WHERE o.id = p_order_id FOR UPDATE;
  -- superseded 旧单已被新单替代，无需等到原 expires_at 即可开始累计确认未付次数并尽快停查。
  IF NOT FOUND OR v_order.id NOT LIKE 'EP%' OR v_order.status NOT IN ('pending', 'expired', 'superseded')
    OR v_order.credits_added OR v_order.fulfillment_applied
    OR v_order.created_at < clock_timestamp() - interval '4 hours'
    OR (v_order.status <> 'superseded' AND v_order.expires_at > p_claimed_at) THEN
    RETURN QUERY SELECT 0, false, false;
    RETURN;
  END IF;
  SELECT job.* INTO v_job FROM billing.payment_reconcile_jobs job
  WHERE job.order_id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 0, false, false;
    RETURN;
  END IF;
  IF v_job.last_attempt_at IS DISTINCT FROM p_claimed_at
    OR v_job.last_unpaid_claim_at = p_claimed_at OR v_job.unpaid_confirmations >= 3 THEN
    RETURN QUERY SELECT v_job.unpaid_confirmations, v_job.unpaid_confirmations >= 3, false;
    RETURN;
  END IF;
  UPDATE billing.payment_reconcile_jobs job
  SET unpaid_confirmations = job.unpaid_confirmations + 1, last_unpaid_claim_at = p_claimed_at
  WHERE job.order_id = p_order_id RETURNING job.unpaid_confirmations INTO v_count;
  RETURN QUERY SELECT v_count, v_count >= 3, true;
END;
$function$;

-- 5. 允许 complete_payment_order 直接对 superseded 迟到付款履约入账（保留 superseded_by_order_id 供核查）
CREATE OR REPLACE FUNCTION billing.complete_payment_order(
  p_order_id text,
  p_provider_transaction_id text,
  p_settled_by text DEFAULT NULL::text
)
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

  IF v_order.status NOT IN ('creating', 'pending', 'superseded') THEN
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
      v_order.credits_amount + v_order.bonus_credits,
      0,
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
      v_order.credits_amount + v_order.bonus_credits,
      0,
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

-- 6. analytics.payment_order_ops 末尾追加 superseded 关联列（保持原列序兼容既有看板） --------
CREATE OR REPLACE VIEW analytics.payment_order_ops AS
SELECT
  o.id AS order_id,
  o.user_id,
  o.status,
  o.payment_type,
  o.product_type,
  o.product_id,
  o.amount_cents,
  round(o.amount_cents::numeric / 100, 2) AS amount_yuan,
  o.created_at,
  o.paid_at,
  o.expires_at,
  (o.created_at AT TIME ZONE 'Asia/Shanghai')::date AS day_cn,
  o.merchant_pid,
  u.origin_surface,
  u.tg_id::text AS tg_id,
  u.display_name,
  au.email,
  g.duration_ms AS gateway_create_ms,
  g.outcome AS gateway_create_outcome,
  g.error_class AS gateway_create_error_class,
  g.occurred_at AS gateway_create_at,
  CASE
    WHEN o.paid_at IS NOT NULL THEN
      greatest(0, (extract(epoch FROM (o.paid_at - o.created_at)) * 1000)::integer)
    ELSE NULL
  END AS pay_latency_ms,
  o.superseded_by_order_id,
  o.superseded_at,
  (o.status = 'superseded') AS is_superseded
FROM billing.payment_orders o
LEFT JOIN app_core.users u ON u.id = o.user_id
LEFT JOIN LATERAL (
  SELECT ei.subject
  FROM app_core.email_identities ei
  WHERE ei.user_id = o.user_id
  ORDER BY ei.created_at ASC
  LIMIT 1
) idn ON true
LEFT JOIN auth.users au ON au.id = idn.subject
LEFT JOIN LATERAL (
  SELECT e.duration_ms, e.outcome, e.error_class, e.occurred_at
  FROM ops.payment_events e
  WHERE e.order_id = o.id
    AND e.event_kind = 'gateway_create'
  ORDER BY e.occurred_at DESC
  LIMIT 1
) g ON true;

COMMENT ON VIEW analytics.payment_order_ops IS
  'Grafana 支付运维：每笔订单一行。含注册来源端 origin_surface、tg_id、邮箱、建单网关耗时 gateway_create_ms、支付完成耗时 pay_latency_ms 及续付替代字段 superseded_by_order_id/superseded_at/is_superseded。day_cn 为建单北京日。';

NOTIFY pgrst, 'reload schema';
COMMIT;
