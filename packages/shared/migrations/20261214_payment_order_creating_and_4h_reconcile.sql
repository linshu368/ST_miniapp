-- domain: billing
-- M: billing.payment_orders adds 'creating' status and merchant_pid to separate pre-gateway attempts
--    and merchant accounts from accepted pending orders.
-- J: billing.payment_reconcile_jobs only auto-enqueues accepted pending rows (and unknown-outcome
--    creating rows via explicit RPC); automatic reconciliation window tightens from 8 hours to 4 hours,
--    closing expired orphan creating rows to failed instead of leaving zombie pending rows.
-- Release: isolated tests -> TEST -> production migration workflow -> backend services -> frontend.
-- Recovery: keep additive merchant_pid column and 'creating' status constraint; restore previous 8h
--           claim/unpaid bodies and INSERT trigger if rolling back DB behavior.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- 1. payment_orders: add merchant_pid and allow 'creating' status ----------------------------
ALTER TABLE billing.payment_orders
  ADD COLUMN IF NOT EXISTS merchant_pid text;

COMMENT ON COLUMN billing.payment_orders.merchant_pid IS
  '建单时使用的支付商户号（pid）；用于按商户隔离自动对账与核数，历史行为 NULL。';

ALTER TABLE billing.payment_orders
  DROP CONSTRAINT IF EXISTS payment_orders_status_check;

ALTER TABLE billing.payment_orders
  ADD CONSTRAINT payment_orders_status_check
  CHECK (status IN ('creating', 'pending', 'completed', 'expired', 'failed'));

-- 2. Reconcile enqueue trigger & explicit RPC for unknown-outcome creating rows --------------
CREATE OR REPLACE FUNCTION billing.tf_payment_orders_create_reconcile_job()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
BEGIN
  -- Keep INSERT pending enqueue for rolling-deploy compatibility with older backend instances;
  -- new backend inserts 'creating' and only enqueues when accepted to 'pending' (or via explicit RPC on timeout).
  IF (TG_OP = 'INSERT' AND NEW.status = 'pending')
     OR (TG_OP = 'UPDATE' AND OLD.status = 'creating' AND NEW.status = 'pending') THEN
    INSERT INTO billing.payment_reconcile_jobs (order_id)
    VALUES (NEW.id)
    ON CONFLICT (order_id) DO NOTHING;
  END IF;
  RETURN NULL;
END;
$fn$;
REVOKE ALL ON FUNCTION billing.tf_payment_orders_create_reconcile_job() FROM PUBLIC;

DROP TRIGGER IF EXISTS payment_orders_create_reconcile_job ON billing.payment_orders;
CREATE TRIGGER payment_orders_create_reconcile_job
  AFTER INSERT OR UPDATE OF status ON billing.payment_orders
  FOR EACH ROW EXECUTE FUNCTION billing.tf_payment_orders_create_reconcile_job();

CREATE OR REPLACE FUNCTION billing.enqueue_payment_reconcile_job(p_order_id text)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
  v_order billing.payment_orders%ROWTYPE;
BEGIN
  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'invalid payment reconcile order id' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_order FROM billing.payment_orders WHERE id = p_order_id FOR SHARE;
  IF NOT FOUND OR v_order.id NOT LIKE 'EP%'
     OR v_order.status NOT IN ('creating', 'pending', 'expired')
     OR v_order.credits_added OR v_order.fulfillment_applied THEN
    RETURN false;
  END IF;
  INSERT INTO billing.payment_reconcile_jobs (order_id)
  VALUES (p_order_id)
  ON CONFLICT (order_id) DO NOTHING;
  RETURN true;
END;
$fn$;

REVOKE ALL ON FUNCTION billing.enqueue_payment_reconcile_job(text) FROM PUBLIC;
DO $enqueue_acl$
DECLARE v_role text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = v_role) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION billing.enqueue_payment_reconcile_job(text) FROM %I', v_role);
    END IF;
  END LOOP;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION billing.enqueue_payment_reconcile_job(text) TO service_role;
  END IF;
END;
$enqueue_acl$;

COMMENT ON FUNCTION billing.enqueue_payment_reconcile_job(text) IS
  'Explicitly enqueue an unknown-outcome creating/pending/expired Epay order for bounded reconciliation.';

-- 3. Tighten reconciliation window to 4 hours, close stale orphan creating rows, filter merchant_pid
COMMENT ON TABLE billing.payment_reconcile_jobs IS
  'Payment reconciliation jobs (J): automatic queries stop after four hours or three confirmed post-expiry unpaid responses; stopped rows persist until age/settlement cleanup.';

DROP FUNCTION IF EXISTS billing.claim_payment_reconcile_jobs(timestamptz, timestamptz, integer, integer, integer);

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

  -- DB cap enforces the 4-hour reconciliation ceiling even during mixed-version deployments.
  v_window_start := greatest(p_window_start, p_now - interval '4 hours');

  -- Close stale orphan creating orders (no provider_transaction_id) after the 4-hour window so they never linger.
  UPDATE billing.payment_orders o
  SET status = 'failed'
  WHERE o.status = 'creating'
    AND o.provider_transaction_id IS NULL
    AND NOT o.credits_added
    AND NOT o.fulfillment_applied
    AND o.created_at < v_window_start;

  DELETE FROM billing.payment_reconcile_jobs job USING billing.payment_orders o
  WHERE o.id = job.order_id
    AND (o.status NOT IN ('creating', 'pending', 'expired') OR o.credits_added OR o.fulfillment_applied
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

REVOKE ALL ON FUNCTION billing.claim_payment_reconcile_jobs(timestamptz, timestamptz, integer, integer, integer, text) FROM PUBLIC;
DO $claim_acl$
DECLARE v_role text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = v_role) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION billing.claim_payment_reconcile_jobs(timestamptz,timestamptz,integer,integer,integer,text) FROM %I', v_role);
    END IF;
  END LOOP;
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION billing.claim_payment_reconcile_jobs(timestamptz, timestamptz, integer, integer, integer, text) TO service_role;
  END IF;
END;
$claim_acl$;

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
  IF NOT FOUND OR v_order.id NOT LIKE 'EP%' OR v_order.status NOT IN ('pending', 'expired')
    OR v_order.credits_added OR v_order.fulfillment_applied
    OR v_order.created_at < clock_timestamp() - interval '4 hours'
    OR v_order.expires_at > p_claimed_at THEN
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

-- 4. Allow complete_payment_order to settle 'creating' orders directly on concurrent callback/query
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

  IF v_order.status NOT IN ('creating', 'pending') THEN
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

NOTIFY pgrst, 'reload schema';
COMMIT;
