-- 20261209_merge_bonus_into_main.sql 迁移后的断言（先跑 merge_bonus_into_main_seed.sql 与迁移）。
DO $$
DECLARE
  u1 uuid := '00000000-0000-4000-8000-000000000001';
  u2 uuid := '00000000-0000-4000-8000-000000000002';
  u3 uuid := '00000000-0000-4000-8000-000000000003';
  u4 uuid := '00000000-0000-4000-8000-000000000004';
  u5 uuid := '00000000-0000-4000-8000-000000000005';
  w billing.user_wallets;
  l billing.wallet_ledger;
  r jsonb;
  n int;
BEGIN
  -- 1. 每人总额不变，专项清零，通用 = 原通用 + 原专项。
  SELECT count(*) INTO n FROM billing.user_wallets x JOIN public.pre_merge p USING (user_id)
    WHERE x.bonus_credits <> 0 OR x.main_credits <> p.total OR x.total_credits <> p.total;
  IF n <> 0 THEN RAISE EXCEPTION 'balances not merged correctly (% wallets)', n; END IF;

  -- 2. 只给原专项 > 0 的人记一条 bonus_merge，数额和余额快照对得上。
  SELECT count(*) INTO n FROM billing.wallet_ledger WHERE entry_type = 'bonus_merge';
  IF n <> (SELECT count(*) FROM public.pre_merge WHERE bonus_credits > 0) THEN
    RAISE EXCEPTION 'expected one bonus_merge row per bonus holder, got %', n;
  END IF;
  SELECT * INTO l FROM billing.wallet_ledger WHERE entry_type = 'bonus_merge' AND user_id = u1;
  IF l.amount <> 50 OR l.main_delta <> 50 OR l.bonus_delta <> -50 OR l.balance_main <> 150 OR l.balance_bonus <> 0
     OR l.reference_type <> 'bonus_merge' THEN
    RAISE EXCEPTION 'u1 bonus_merge row wrong: %', to_jsonb(l);
  END IF;
  IF EXISTS (SELECT 1 FROM billing.wallet_ledger WHERE entry_type = 'bonus_merge' AND user_id = u3) THEN
    RAISE EXCEPTION 'u3 had no bonus and must not get a merge row';
  END IF;

  -- 3. 进行中对话的专项预留转成通用预留，仍然护住：别的扣费只能动未预留的 10。
  IF (SELECT reserved_main_credits FROM billing.usage_charges WHERE id = 'c0000000-0000-4000-8000-000000000002') <> 30
     OR (SELECT reserved_bonus_credits FROM billing.usage_charges WHERE id = 'c0000000-0000-4000-8000-000000000002') <> 0 THEN
    RAISE EXCEPTION 'u2 reservation not moved to main';
  END IF;
  BEGIN
    PERFORM billing.apply_wallet_debit(u2, 'other2', 'main_only', 15, 'status_refresh', 'status_refresh', 'sr2');
    RAISE EXCEPTION 'u2 reserved credits were spendable by another consumer';
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM <> 'MAIN_CREDITS_INSUFFICIENT' THEN RAISE; END IF;
  END;
  -- 对话结算时用掉自己的预留，从通用扣。
  r := billing.apply_wallet_debit(u2, 'c0000000-0000-4000-8000-000000000002', 'main_then_bonus', 30,
    'chat_debit', 'llm_usage', 'c0000000-0000-4000-8000-000000000002');
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = u2;
  IF w.main_credits <> 10 OR w.bonus_credits <> 0 OR (r->'split'->>'bonus_credits')::numeric <> 0 THEN
    RAISE EXCEPTION 'u2 settle wrong: % %', to_jsonb(w), r;
  END IF;

  -- 4. 迁移前扣了专项的单子，迁移后退款全部退回通用。
  r := billing.refund_wallet_debit('refund4', 'd4', 'image_failed');
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = u4;
  IF w.main_credits <> 40 OR w.bonus_credits <> 0 THEN RAISE EXCEPTION 'u4 refund wallet wrong: %', to_jsonb(w); END IF;
  SELECT * INTO l FROM billing.wallet_ledger WHERE reference_type = 'wallet_refund' AND reference_id = 'refund4';
  IF l.amount <> 35 OR l.main_delta <> 35 OR l.bonus_delta <> 0 THEN RAISE EXCEPTION 'u4 refund ledger wrong: %', to_jsonb(l); END IF;
  IF NOT EXISTS (SELECT 1 FROM billing.wallet_refunds WHERE refund_key = 'refund4' AND main_amount = 35 AND bonus_amount = 0 AND total_amount = 35) THEN
    RAISE EXCEPTION 'u4 wallet_refunds row wrong';
  END IF;
  -- 重复退款幂等。
  r := billing.refund_wallet_debit('refund4', 'd4', 'image_failed');
  IF r->>'status' <> 'already_refunded' OR (SELECT main_credits FROM billing.user_wallets WHERE user_id = u4) <> 40 THEN
    RAISE EXCEPTION 'u4 refund not idempotent: %', r;
  END IF;

  -- 5. 对账多扣返还退回通用。
  r := billing.reconcile_llm_usage('c0000000-0000-4000-8000-000000000005', 0, 5, '{}');
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = u5;
  IF w.main_credits <> 95 OR w.bonus_credits <> 0 OR r->>'reconcile_status' <> 'reconciled' THEN
    RAISE EXCEPTION 'u5 reconcile wrong: % %', to_jsonb(w), r;
  END IF;
  SELECT * INTO l FROM billing.wallet_ledger WHERE reference_type = 'llm_usage' AND entry_type = 'refund'
    AND reference_id = 'c0000000-0000-4000-8000-000000000005';
  IF l.main_delta <> 15 OR l.bonus_delta <> 0 THEN RAISE EXCEPTION 'u5 reconcile ledger wrong: %', to_jsonb(l); END IF;

  -- 6. 原来的专项现在标准/旗舰（main_only）也能用。
  r := billing.apply_wallet_debit(u1, 'd1', 'main_only', 150, 'image_generation', 'image_generation', 'img1');
  IF (SELECT main_credits FROM billing.user_wallets WHERE user_id = u1) <> 0 THEN
    RAISE EXCEPTION 'u1 main_only debit wrong: %', r;
  END IF;

  -- 7. 任何操作之后专项都还是 0。
  IF EXISTS (SELECT 1 FROM billing.user_wallets WHERE bonus_credits <> 0) THEN
    RAISE EXCEPTION 'bonus reappeared';
  END IF;
  RAISE NOTICE 'scenarios ok';
END $$;
