-- domain: billing
-- 2026-12-09 用户决定：老用户手里的专项星尘也全部转成通用，产品里不再有「专项」。
-- 接 20261209_gifts_to_main_wallet.sql（赠送已全部进通用）。本迁移之后没有任何路径再给专项入账，
-- 专项余额恒为 0；扣费函数里「专项优先」的分支自然不再生效，不改。
--
-- 改动：
--   1. wallet_ledger_entry_type_check 追加 bonus_merge（保持 NOT VALID，不扫历史流水）。
--   2. billing.refund_wallet_debit：退款一律退回通用（流水、wallet_refunds 都记 main），不再按原扣款拆分退回专项。
--      对话退款 refund_llm_usage_charge、视频退款 refund_media_plaza_video 都经它，不用改。
--   3. billing.reconcile_llm_usage：多扣返还一律退回通用。
--   4. 进行中对话的专项预留转为通用预留（数额不变）。
--   5. 专项余额 > 0 的钱包：专项全部转入通用，每人记一条 bonus_merge 流水
--      （amount = 转入数，main_delta = +转入数，bonus_delta = −转入数，reference_type = bonus_merge）。
--      不改 user_wallets.updated_at；总额 total_credits 不变。
--
-- 锁：先以 EXCLUSIVE 锁住 user_wallets 与 usage_charges（普通读不受影响，扣费/预留排队等几秒），
--     保证预留和余额一起转换，中间插不进新的专项预留。拿不到锁（5s）整份回滚，重跑即可。
-- 执行顺序：TEST → 生产。接口字段不变，已部署的前后端照常工作，可先执行。
-- 可重复执行：1 已含 bonus_merge 则跳过；2/3 锚点替换，已替换则跳过、锚点对不上整份回滚；4/5 只处理仍 > 0 的行。
-- 回滚：2/3 用 fixtures/merge_bonus_into_main_baseline.sql 里的原文重建；已转入通用的余额不转回
--       （确需时按 bonus_merge 流水逐人反向）。
-- 验证：bash scripts/test-merge-bonus-into-main-migration.sh
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '120s';

LOCK TABLE billing.user_wallets, billing.usage_charges IN EXCLUSIVE MODE;

-- 1. 流水类型：保留现有表达式与注释，只追加 bonus_merge，仍为 NOT VALID。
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
    RAISE EXCEPTION 'merge_bonus: wallet type constraint differs';
  END IF;
  IF strpos(v_expression, '''bonus_merge''::text') > 0 THEN
    RETURN;
  END IF;
  IF strpos(v_expression, '''novel_unlock''::text') = 0 THEN
    RAISE EXCEPTION 'merge_bonus: wallet type constraint lacks novel_unlock (run 20261201 first)';
  END IF;
  ALTER TABLE billing.wallet_ledger DROP CONSTRAINT wallet_ledger_entry_type_check;
  EXECUTE format(
    'ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_entry_type_check CHECK ((%s) OR entry_type = %L) NOT VALID',
    v_expression, 'bonus_merge');
  IF v_comment IS NOT NULL THEN
    EXECUTE format('COMMENT ON CONSTRAINT wallet_ledger_entry_type_check ON billing.wallet_ledger IS %L', v_comment);
  END IF;
END;
$ledger_types$;

-- 2. 退款一律退回通用：校验完原扣款拆分后，把退回额全部记到 main。
DO $patch_refund$
DECLARE d text; a text; b text;
BEGIN
  d := replace(pg_get_functiondef('billing.refund_wallet_debit(text,text,text)'::regprocedure), E'\r\n', E'\n');
  b := $new$  -- 2026-12-09 起不再有专项：退款一律退回通用（流水与退款记录都记 main）。
  v_main := v_total;
  v_bonus := 0;
$new$;
  IF position(b in d) > 0 THEN
    RAISE NOTICE 'billing.refund_wallet_debit already patched, skip';
    RETURN;
  END IF;
  a := $old$  INSERT INTO billing.user_wallets (user_id)
  VALUES (v_debit.user_id)
  ON CONFLICT (user_id) DO NOTHING;
$old$;
  IF array_length(string_to_array(d, a), 1) <> 2 THEN
    RAISE EXCEPTION 'Unexpected billing.refund_wallet_debit anchor';
  END IF;
  d := replace(d, a, b || E'\n' || a);
  EXECUTE d;
END;
$patch_refund$;

-- 3. 多扣返还一律退回通用。
DO $patch_reconcile$
DECLARE d text; a text; b text;
BEGIN
  d := replace(pg_get_functiondef('billing.reconcile_llm_usage(uuid,numeric,numeric,jsonb)'::regprocedure), E'\r\n', E'\n');
  a := $old$    v_bonus := LEAST(v_applied, v_net_bonus_debit);$old$;
  b := $new$    v_bonus := 0; -- 2026-12-09 起不再有专项：多扣返还一律退回通用。$new$;
  IF position(b in d) > 0 AND position(a in d) = 0 THEN
    RAISE NOTICE 'billing.reconcile_llm_usage already patched, skip';
    RETURN;
  END IF;
  IF array_length(string_to_array(d, a), 1) <> 2 THEN
    RAISE EXCEPTION 'Unexpected billing.reconcile_llm_usage anchor';
  END IF;
  d := replace(d, a, b);
  EXECUTE d;
END;
$patch_reconcile$;

-- 4. 进行中对话的专项预留转成通用预留，先于余额转换（保护触发器按两类预留分别核对）。
UPDATE billing.usage_charges
SET reserved_main_credits = reserved_main_credits + reserved_bonus_credits,
    reserved_bonus_credits = 0
WHERE reserved_bonus_credits > 0;

-- 5. 专项余额全部转入通用，每人一条 bonus_merge 流水。
WITH src AS (
  SELECT user_id, bonus_credits AS moved
  FROM billing.user_wallets
  WHERE bonus_credits > 0
), merged AS (
  UPDATE billing.user_wallets w
  SET main_credits = w.main_credits + src.moved,
      bonus_credits = w.bonus_credits - src.moved
  FROM src
  WHERE w.user_id = src.user_id
  RETURNING w.user_id, src.moved, w.main_credits, w.bonus_credits
)
INSERT INTO billing.wallet_ledger (
  user_id, entry_type, amount, main_delta, bonus_delta,
  balance_main, balance_bonus, reference_type, reference_id, metadata
)
SELECT user_id, 'bonus_merge', moved, moved, -moved,
  main_credits, bonus_credits, 'bonus_merge', '20261209_merge_bonus_into_main',
  jsonb_build_object('reason', '专项星尘并入通用')
FROM merged;

DO $verify$
DECLARE v_wallets bigint; v_reserved bigint; v_merged bigint; v_total numeric;
BEGIN
  SELECT count(*) INTO v_wallets FROM billing.user_wallets WHERE bonus_credits <> 0;
  SELECT count(*) INTO v_reserved FROM billing.usage_charges WHERE reserved_bonus_credits <> 0;
  IF v_wallets > 0 OR v_reserved > 0 THEN
    RAISE EXCEPTION 'merge_bonus: % wallets / % reservations still hold bonus', v_wallets, v_reserved;
  END IF;
  SELECT count(*), COALESCE(sum(amount), 0) INTO v_merged, v_total
    FROM billing.wallet_ledger WHERE entry_type = 'bonus_merge';
  RAISE NOTICE 'merge_bonus: % bonus_merge ledger rows, % credits moved in total', v_merged, v_total;
END;
$verify$;

COMMIT;
