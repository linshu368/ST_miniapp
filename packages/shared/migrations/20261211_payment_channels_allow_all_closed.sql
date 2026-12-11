-- Domain: admin（运营托管配置校验）
--
-- miniapp_payment_plans.payment_channels 允许支付宝和微信同时关闭，用来临时停掉新订单。
-- 仍有通道开启时，默认通道必须指向已开启的那个。全关时保留原来的 default_payment_type，重新打开任一通道后再校正。
-- 只改 admin.validate_payment_plans_config 的这一段判断：读现行定义，锚点必须恰好一处，对不上就拒绝执行；已改过的跳过。
-- 应用侧 zod 同步放宽。旧后端读到全关配置会把套餐接口判为无效（503），所以先发后端，再在运营平台发布全关配置。
--
-- 执行：TEST → 生产（需确认）。无锁表、无数据变更。
-- 回滚：把下面的新判断换回「两个都关则拒绝，且默认通道必须开启」后重跑同样的替换；不要改历史 migration。
BEGIN;
SET LOCAL lock_timeout = '5s';

DO $patch$
DECLARE
  v_proc constant regprocedure := 'admin.validate_payment_plans_config(jsonb,text)'::regprocedure;
  v_old constant text :=
    E'  IF NOT v_alipay_enabled AND NOT v_wxpay_enabled THEN\n'
    || E'    RAISE EXCEPTION ''at least one payment channel must be enabled'' USING ERRCODE = ''22023'';\n'
    || E'  END IF;\n'
    || E'  IF (v_default = ''alipay'' AND NOT v_alipay_enabled)\n'
    || E'     OR (v_default = ''wxpay'' AND NOT v_wxpay_enabled) THEN\n'
    || E'    RAISE EXCEPTION ''default payment channel must be enabled'' USING ERRCODE = ''22023'';\n'
    || E'  END IF;';
  v_new constant text :=
    E'  IF (v_alipay_enabled OR v_wxpay_enabled)\n'
    || E'     AND (\n'
    || E'       (v_default = ''alipay'' AND NOT v_alipay_enabled)\n'
    || E'       OR (v_default = ''wxpay'' AND NOT v_wxpay_enabled)\n'
    || E'     ) THEN\n'
    || E'    RAISE EXCEPTION ''default payment channel must be enabled'' USING ERRCODE = ''22023'';\n'
    || E'  END IF;';
  v_def text;
  v_hits integer;
BEGIN
  v_def := replace(pg_get_functiondef(v_proc), E'\r', '');
  IF position(v_new IN v_def) > 0 AND position(v_old IN v_def) = 0 THEN
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
  IF v_hits <> 1 THEN
    RAISE EXCEPTION
      'payment channels: expected exactly one "at least one payment channel" guard, found %; refusing to rewrite',
      v_hits;
  END IF;
  EXECUTE replace(v_def, v_old, v_new);
END
$patch$;

DO $verify$
DECLARE
  v_plans constant jsonb := '[{"id":"p1","price_cents":100,"credits_amount":10,"bonus_credits":0,"variant":"entry"}]'::jsonb;
  v_closed jsonb;
  v_mismatch jsonb;
BEGIN
  v_closed := jsonb_build_object(
    'plans', v_plans,
    'payment_channels', jsonb_build_object(
      'alipay_enabled', false,
      'wxpay_enabled', false,
      'default_payment_type', 'alipay'
    )
  );
  PERFORM admin.validate_payment_plans_config(v_closed, NULL);

  v_mismatch := jsonb_build_object(
    'plans', v_plans,
    'payment_channels', jsonb_build_object(
      'alipay_enabled', true,
      'wxpay_enabled', false,
      'default_payment_type', 'wxpay'
    )
  );
  BEGIN
    PERFORM admin.validate_payment_plans_config(v_mismatch, NULL);
    RAISE EXCEPTION 'payment channels: disabled default was accepted';
  EXCEPTION WHEN sqlstate '22023' THEN NULL;
  END;
END
$verify$;

COMMIT;
