-- domain: billing（小说单本解锁扣费）+ admin（novel_paywall_config 托管 key）
-- 小说付费墙：收藏量达到门槛的书，非会员只试读开头；之后开 VIP 或用星尘单本永久解锁（先扣专项再扣通用）。
--
-- 不新建表：一次解锁 = billing.usage_charges 一行（kind = 'novel_unlock'，id = charge id，subject_id = 小说 id，
-- soft ref → app_core.novels，status = 'charged'）。"解锁过没有"就读这一行（走 usage_charges_subject_idx）。
-- 同一事务经 billing.apply_wallet_debit 写 billing.wallet_ledger（entry_type / reference_type = 'novel_unlock'，
-- reference_id = charge id，debit_key = 'novel_unlock:' || charge id）。余额不足不写行（不挡下次购买）。
--
-- 只扩展，不改已有行：
--   1. wallet_ledger_entry_type_check 追加 novel_unlock（保持 NOT VALID，不扫历史流水）；
--   2. usage_charges_kind_check 追加 novel_unlock（先 NOT VALID 提交，再单独 VALIDATE，不拿 ACCESS EXCLUSIVE 扫表）；
--   3. apply_wallet_debit 的类型白名单追加 novel_unlock（只替换已知那一行）；
--   4. 新函数 billing.charge_novel_unlock(uuid,uuid,uuid,numeric)，只授 service_role；
--   5. 托管 key novel_paywall_config：登记 + validate_managed_config_value 原地加一个分支（迁移不写值，后端有默认值）。
-- 2026-12-01 TEST / 生产实测一致：白名单为 ('chat_debit', 'image_generation', 'media_plaza_video_reserve', 'status_refresh')，
-- wallet_ledger_entry_type_check 为 NOT VALID 且含 status_refresh，usage_charges_kind_check 为 validated 的 5 个值，
-- 校验函数已有 novel_feed_config 分支。
--
-- 发布：TEST 单文件 → TEST 验证 → 生产单文件 → 发布调用新函数的后端。旧后端不调新函数、不读新 key，先执行无影响。
-- 重跑：每一步已完成即跳过；VALIDATE 重复执行无害。
-- 验证：bash scripts/test-novel-paywall-migration.sh
-- 回滚（forward-fix 优先）：停止收费 = 运营平台 novel_paywall_config.enabled=false 或回滚后端。确需移除：
--   DROP FUNCTION billing.charge_novel_unlock(uuid,uuid,uuid,numeric);
--   UPDATE admin.managed_config_keys SET retired_at = now() WHERE config_key = 'novel_paywall_config';
-- 约束与白名单的扩展保留：只是多允许一个值；已有的 novel_unlock 流水是资金审计事实，不删。

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 1. 流水类型：保留现有表达式与注释，只追加 novel_unlock，仍为 NOT VALID。
DO $ledger_types$
DECLARE
  v_expression TEXT;
  v_comment TEXT;
  v_column SMALLINT;
BEGIN
  SELECT attnum INTO v_column FROM pg_attribute
    WHERE attrelid = 'billing.wallet_ledger'::regclass AND attname = 'entry_type' AND NOT attisdropped;
  SELECT pg_get_expr(conbin, conrelid), obj_description(oid, 'pg_constraint')
    INTO v_expression, v_comment
    FROM pg_constraint
    WHERE conrelid = 'billing.wallet_ledger'::regclass
      AND conname = 'wallet_ledger_entry_type_check' AND contype = 'c'
      AND conkey = ARRAY[v_column] AND NOT convalidated AND conislocal AND NOT connoinherit;
  IF v_expression IS NULL THEN
    RAISE EXCEPTION 'novel_paywall: wallet type constraint differs';
  END IF;
  IF strpos(v_expression, '''novel_unlock''::text') > 0 THEN
    RETURN;
  END IF;
  IF strpos(v_expression, '''status_refresh''::text') = 0 THEN
    RAISE EXCEPTION 'novel_paywall: wallet type constraint lacks status_refresh (run 20261126 first)';
  END IF;
  ALTER TABLE billing.wallet_ledger DROP CONSTRAINT wallet_ledger_entry_type_check;
  EXECUTE format(
    'ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_entry_type_check CHECK ((%s) OR entry_type = %L) NOT VALID',
    v_expression, 'novel_unlock');
  IF v_comment IS NOT NULL THEN
    EXECUTE format('COMMENT ON CONSTRAINT wallet_ledger_entry_type_check ON billing.wallet_ledger IS %L', v_comment);
  END IF;
END;
$ledger_types$;

-- 2. 计费记录类型：只接受已知的 5 值原形；先 NOT VALID，事务提交后再 VALIDATE。
DO $charge_kinds$
DECLARE
  v_def TEXT;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_def
    FROM pg_constraint
    WHERE conrelid = 'billing.usage_charges'::regclass AND conname = 'usage_charges_kind_check' AND contype = 'c';
  IF v_def IS NULL THEN
    RAISE EXCEPTION 'novel_paywall: usage charge kind constraint missing';
  END IF;
  IF strpos(v_def, '''novel_unlock''::text') > 0 THEN
    RETURN;
  END IF;
  IF v_def <> 'CHECK ((kind = ANY (ARRAY[''chat_text''::text, ''chat_voice''::text, ''plaza_image''::text, ''plaza_video''::text, ''status_refresh''::text])))' THEN
    RAISE EXCEPTION 'novel_paywall: usage charge kind constraint differs: %', v_def;
  END IF;
  ALTER TABLE billing.usage_charges DROP CONSTRAINT usage_charges_kind_check;
  ALTER TABLE billing.usage_charges ADD CONSTRAINT usage_charges_kind_check
    CHECK (kind IN ('chat_text', 'chat_voice', 'plaza_image', 'plaza_video', 'status_refresh', 'novel_unlock')) NOT VALID;
END;
$charge_kinds$;

-- 3. 扣费函数白名单：只替换已知那一行，不用旧的完整定义覆盖现行函数。
DO $guard$
DECLARE
  v_oid OID := to_regprocedure('billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb)');
  v_before RECORD;
  v_after RECORD;
  v_definition TEXT;
  v_expected_body TEXT;
  v_old CONSTANT TEXT := $old$IF p_entry_type IS NULL OR p_entry_type NOT IN ('chat_debit', 'image_generation', 'media_plaza_video_reserve', 'status_refresh') THEN$old$;
  v_new CONSTANT TEXT := $new$IF p_entry_type IS NULL OR p_entry_type NOT IN ('chat_debit', 'image_generation', 'media_plaza_video_reserve', 'status_refresh', 'novel_unlock') THEN$new$;
BEGIN
  IF v_oid IS NULL THEN
    RAISE EXCEPTION 'novel_paywall: wallet debit function missing';
  END IF;
  SELECT proowner, proacl, proconfig, prosecdef, provolatile, proparallel,
    proisstrict, proleakproof, procost, prorows, prosrc
  INTO v_before FROM pg_proc WHERE oid = v_oid;
  IF NOT v_before.prosecdef OR v_before.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog'] THEN
    RAISE EXCEPTION 'novel_paywall: unexpected wallet security';
  END IF;

  v_definition := pg_get_functiondef(v_oid);
  IF length(v_definition) - length(replace(v_definition, v_old, '')) = length(v_old)
     AND strpos(v_definition, v_new) = 0 THEN
    v_expected_body := replace(v_before.prosrc, v_old, v_new);
    EXECUTE replace(v_definition, v_old, v_new);
  ELSIF length(v_definition) - length(replace(v_definition, v_new, '')) = length(v_new)
     AND strpos(v_definition, v_old) = 0 THEN
    v_expected_body := v_before.prosrc;
  ELSE
    RAISE EXCEPTION 'novel_paywall: unknown or duplicate entry guard';
  END IF;

  IF to_regprocedure('billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb)')::OID IS DISTINCT FROM v_oid THEN
    RAISE EXCEPTION 'novel_paywall: function identity changed';
  END IF;
  SELECT proowner, proacl, proconfig, prosecdef, provolatile, proparallel,
    proisstrict, proleakproof, procost, prorows, prosrc
  INTO v_after FROM pg_proc WHERE oid = v_oid;
  IF v_after.prosrc IS DISTINCT FROM v_expected_body
     OR (to_jsonb(v_after) - 'prosrc') IS DISTINCT FROM (to_jsonb(v_before) - 'prosrc') THEN
    RAISE EXCEPTION 'novel_paywall: wallet body or attributes changed';
  END IF;
END;
$guard$;

-- 4. 单本解锁扣费。charge id 由后端每次请求新生成；"一人一本只扣一次"由咨询锁 + 已解锁检查保证
--    （连点、网络重试、多副本并发都会排队到这里，第二个看到已有 charged 行直接返回）。
--    余额不足（含被聊天预留占住）→ 返回 insufficient，不写行、不扣钱。
CREATE OR REPLACE FUNCTION billing.charge_novel_unlock(
  p_charge_id UUID,
  p_user_id UUID,
  p_novel_id UUID,
  p_amount NUMERIC
) RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
DECLARE
  v_existing billing.usage_charges%ROWTYPE;
  v_amount NUMERIC(14,1);
  v_debit JSONB;
  v_main NUMERIC(14,1);
  v_bonus NUMERIC(14,1);
BEGIN
  v_amount := round(COALESCE(p_amount, 0), 1);
  IF p_charge_id IS NULL OR p_user_id IS NULL OR p_novel_id IS NULL
     OR v_amount <= 0 OR v_amount <> trunc(v_amount) THEN
    RAISE EXCEPTION 'INVALID_AMOUNT' USING ERRCODE = 'P0001';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('novel_unlock:' || p_user_id::text || ':' || p_novel_id::text, 0));

  SELECT * INTO v_existing FROM billing.usage_charges
    WHERE kind = 'novel_unlock' AND subject_id = p_novel_id AND user_id = p_user_id AND status = 'charged'
    ORDER BY created_at
    LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'status', 'already_charged',
      'charge_id', v_existing.id,
      'split', v_existing.quote -> 'charge'
    );
  END IF;
  IF EXISTS (SELECT 1 FROM billing.usage_charges WHERE id = p_charge_id) THEN
    RAISE EXCEPTION 'CHARGE_ID_CONFLICT' USING ERRCODE = 'P0001';
  END IF;

  BEGIN
    v_debit := billing.apply_wallet_debit(
      p_user_id,
      'novel_unlock:' || p_charge_id::text,
      'main_then_bonus',
      v_amount,
      'novel_unlock',
      'novel_unlock',
      p_charge_id::text,
      '{}'::jsonb
    );
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'TOTAL_CREDITS_INSUFFICIENT' THEN
      RAISE;
    END IF;
    RETURN jsonb_build_object('status', 'insufficient');
  END;

  v_main := COALESCE((v_debit #>> '{split,main_credits}')::NUMERIC, 0);
  v_bonus := COALESCE((v_debit #>> '{split,bonus_credits}')::NUMERIC, 0);
  INSERT INTO billing.usage_charges (
    id, user_id, kind, subject_id, status, billing_mode, wallet_policy,
    quoted_credits, charged_credits, debit_ledger_id, quote, settled_at
  ) VALUES (
    p_charge_id, p_user_id, 'novel_unlock', p_novel_id, 'charged', 'paid', 'main_then_bonus',
    v_amount, v_amount, (v_debit ->> 'ledger_id')::UUID,
    jsonb_build_object('charge', jsonb_build_object('main_credits', v_main, 'bonus_credits', v_bonus)),
    now()
  );

  RETURN jsonb_build_object(
    'status', 'charged',
    'charge_id', p_charge_id,
    'split', jsonb_build_object('main_credits', v_main, 'bonus_credits', v_bonus)
  );
END;
$$;

REVOKE ALL ON FUNCTION billing.charge_novel_unlock(UUID, UUID, UUID, NUMERIC) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION billing.charge_novel_unlock(UUID, UUID, UUID, NUMERIC) TO service_role;
COMMENT ON FUNCTION billing.charge_novel_unlock(UUID, UUID, UUID, NUMERIC) IS
  '小说单本永久解锁扣费：usage_charges 一行（kind=novel_unlock，subject_id=小说）+ apply_wallet_debit（专项优先）。一人一本只扣一次（咨询锁 + 已解锁检查）；余额不足不写行不扣。';

-- 5. 托管 key：门槛、试读字数、单价、总开关。
INSERT INTO admin.managed_config_keys (config_key, managed_via, note)
VALUES ('novel_paywall_config', 'operations_config', '小说付费墙：收藏量门槛、非会员试读字数、星尘单本解锁价、总开关（关掉即全部免费）')
ON CONFLICT (config_key) DO NOTHING;

DO $branch$
DECLARE
  v_proc constant regprocedure := 'admin.validate_managed_config_value(text,jsonb,text)'::regprocedure;
  v_anchor constant text := E'\n    WHEN ''novel_feed_config'' THEN';
  v_error constant text :=
    E'\n        RAISE EXCEPTION ''novel_paywall_config requires enabled (boolean), min_likes 1-1000000, trial_chars 100-10000, unlock_credits 1-100000 (integers)'''
    || E'\n          USING ERRCODE = ''22023'';';
  v_branch constant text := E'\n    WHEN ''novel_paywall_config'' THEN'
    || E'\n      IF p_text_value IS NOT NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> ''object'''
    || E'\n         OR (SELECT count(*) FROM jsonb_object_keys(p_value)) <> 4'
    || E'\n         OR jsonb_typeof(p_value -> ''enabled'') IS DISTINCT FROM ''boolean'''
    || E'\n         OR EXISTS (SELECT 1 FROM unnest(ARRAY[''min_likes'',''trial_chars'',''unlock_credits'']) AS k(name)'
    || E'\n                    WHERE jsonb_typeof(p_value -> name) IS DISTINCT FROM ''number'''
    || E'\n                       OR (p_value ->> name)::numeric <> trunc((p_value ->> name)::numeric)) THEN'
    || v_error
    || E'\n      END IF;'
    || E'\n      IF (p_value ->> ''min_likes'')::numeric NOT BETWEEN 1 AND 1000000'
    || E'\n         OR (p_value ->> ''trial_chars'')::numeric NOT BETWEEN 100 AND 10000'
    || E'\n         OR (p_value ->> ''unlock_credits'')::numeric NOT BETWEEN 1 AND 100000 THEN'
    || v_error
    || E'\n      END IF;'
    || E'\n';
  v_def text;
  v_hits integer;
BEGIN
  v_def := replace(pg_get_functiondef(v_proc), E'\r', '');
  IF position('''novel_paywall_config''' IN v_def) > 0 THEN
    RETURN;  -- 已加过（重跑）
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor);
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'novel_paywall_config: expected exactly one novel_feed_config branch, found %; refusing to rewrite', v_hits;
  END IF;
  EXECUTE replace(v_def, v_anchor, v_branch || substr(v_anchor, 2));
END
$branch$;

-- 核对：合法值通过；文本、缺字段、多字段、类型不对、小数、越界都拒绝（22023）
DO $verify$
DECLARE
  v_ok constant jsonb := '{"enabled":true,"min_likes":999,"trial_chars":1500,"unlock_credits":180}';
  v_bad jsonb[] := ARRAY[
    '{"min_likes":999,"trial_chars":1500,"unlock_credits":180}',
    '{"enabled":true,"min_likes":999,"trial_chars":1500,"unlock_credits":180,"extra":1}',
    '{"enabled":"true","min_likes":999,"trial_chars":1500,"unlock_credits":180}',
    '{"enabled":true,"min_likes":"999","trial_chars":1500,"unlock_credits":180}',
    '{"enabled":true,"min_likes":999.5,"trial_chars":1500,"unlock_credits":180}',
    '{"enabled":true,"min_likes":0,"trial_chars":1500,"unlock_credits":180}',
    '{"enabled":true,"min_likes":999,"trial_chars":50,"unlock_credits":180}',
    '{"enabled":true,"min_likes":999,"trial_chars":1500,"unlock_credits":0}',
    '[]'
  ]::jsonb[];
  v_item jsonb;
BEGIN
  PERFORM admin.validate_managed_config_value('novel_paywall_config', v_ok, NULL);
  PERFORM admin.validate_managed_config_value('novel_paywall_config', jsonb_set(v_ok, '{enabled}', 'false'), NULL);
  BEGIN
    PERFORM admin.validate_managed_config_value('novel_paywall_config', NULL, 'text');
    RAISE EXCEPTION 'novel_paywall_config: text value accepted';
  EXCEPTION WHEN sqlstate '22023' THEN NULL;
  END;
  FOREACH v_item IN ARRAY v_bad LOOP
    BEGIN
      PERFORM admin.validate_managed_config_value('novel_paywall_config', v_item, NULL);
      RAISE EXCEPTION 'novel_paywall_config: invalid value accepted: %', v_item;
    EXCEPTION WHEN sqlstate '22023' THEN NULL;
    END;
  END LOOP;
  -- 旁边的 novel_feed_config 分支仍在、仍可用
  PERFORM admin.validate_managed_config_value('novel_feed_config',
    '{"alpha":3,"platform_like_weight":30,"base_weight":50,"seen_factor":0.3,"hot_min_stars":999,"hot_size":20,"hot_rotation_days":3}', NULL);
END
$verify$;

COMMIT;

-- 2b. 校验计费记录类型约束（SHARE UPDATE EXCLUSIVE，不挡读写）。
SET lock_timeout = '5s';
SET statement_timeout = '300s';
ALTER TABLE billing.usage_charges VALIDATE CONSTRAINT usage_charges_kind_check;

-- 6. 尾检
DO $postflight$
DECLARE
  v_fn OID := to_regprocedure('billing.charge_novel_unlock(uuid,uuid,uuid,numeric)');
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'billing.wallet_ledger'::regclass AND conname = 'wallet_ledger_entry_type_check'
      AND strpos(pg_get_constraintdef(oid), '''novel_unlock''::text') > 0
  ) THEN
    RAISE EXCEPTION 'postflight: wallet_ledger_entry_type_check lacks novel_unlock';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'billing.usage_charges'::regclass AND conname = 'usage_charges_kind_check'
      AND convalidated AND strpos(pg_get_constraintdef(oid), '''novel_unlock''::text') > 0
  ) THEN
    RAISE EXCEPTION 'postflight: usage_charges_kind_check lacks novel_unlock or is not validated';
  END IF;
  IF strpos(
       pg_get_functiondef('billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb)'::regprocedure),
       $guard$NOT IN ('chat_debit', 'image_generation', 'media_plaza_video_reserve', 'status_refresh', 'novel_unlock')$guard$) = 0 THEN
    RAISE EXCEPTION 'postflight: apply_wallet_debit does not allow novel_unlock';
  END IF;
  IF strpos(
       pg_get_functiondef('billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb)'::regprocedure),
       'v_bonus := LEAST(v_wallet.bonus_credits, v_amount);') = 0 THEN
    RAISE EXCEPTION 'postflight: apply_wallet_debit lost the bonus-first split';
  END IF;
  IF v_fn IS NULL THEN
    RAISE EXCEPTION 'postflight: charge_novel_unlock missing';
  END IF;
  IF NOT (SELECT prosecdef AND proconfig = ARRAY['search_path=pg_catalog'] FROM pg_proc WHERE oid = v_fn) THEN
    RAISE EXCEPTION 'postflight: charge_novel_unlock security differs';
  END IF;
  IF has_function_privilege('anon', v_fn, 'EXECUTE')
     OR has_function_privilege('authenticated', v_fn, 'EXECUTE')
     OR NOT has_function_privilege('service_role', v_fn, 'EXECUTE') THEN
    RAISE EXCEPTION 'postflight: charge_novel_unlock privileges differ';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM admin.managed_config_keys WHERE config_key = 'novel_paywall_config' AND retired_at IS NULL) THEN
    RAISE EXCEPTION 'postflight: novel_paywall_config not registered';
  END IF;
END;
$postflight$;

NOTIFY pgrst, 'reload schema';
