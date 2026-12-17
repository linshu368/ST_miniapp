-- 20261216_creator_reward_no_secondary.sql 迁移前的虚构种子数据（走迁移前生产函数原文产生流水）。
-- u1 (Author A): 纯历史作者分成 20.0 未消费 -> 迁移回填后 main=20.0, creator_reward_credits=20.0
-- u2 (Author B, 拥有 card_b): 签到+消费+分成+消费+充值+耗尽分成池+再获小数分成 5.6
--   验证 O(N) 前缀和公式 P_n - min(0, min P_j)：若误用朴素 sum(reward)-sum(debit) 会错算为 0，正确应回填 5.6（main=27.6）
-- u3 (Author C, 拥有 card_c): 曾获分成 10.0 但已全额消费完，后签到 30.0 -> 回填后 main=30.0, creator_reward_credits=0.0
-- u4 (Player D): 从未获作者分成的普通充值玩家 100.0 -> 回填后 main=100.0, creator_reward_credits=0.0
-- u5 (Author E): 空钱包，用于迁移后全路径非对话扣费、对账与触发器验证

INSERT INTO app_core.users (id) VALUES
  ('00000000-0000-4000-8000-000000000001'),
  ('00000000-0000-4000-8000-000000000002'),
  ('00000000-0000-4000-8000-000000000003'),
  ('00000000-0000-4000-8000-000000000004'),
  ('00000000-0000-4000-8000-000000000005');

INSERT INTO app_core.characters (id, name) VALUES
  ('b0000000-0000-4000-8000-000000000002', 'Card B'),
  ('c0000000-0000-4000-8000-000000000003', 'Card C');

-- u1: 纯历史作者分成 +20.0
SELECT billing.grant_bonus_credits(
  '00000000-0000-4000-8000-000000000001', 20.0,
  'creator_reward', 'llm_creator_reward', 'seed_u1_cr1', '{}'::jsonb
);

-- u2: 7 步交错历史流水（用严格递增的 created_at 固定时间序）
DO $$
DECLARE
  u2 uuid := '00000000-0000-4000-8000-000000000002';
  v_id uuid;
  v_t0 timestamptz := '2026-12-10 00:00:00+00';
BEGIN
  -- Step 1: 签到 +30 (main=30, pool=0)
  SELECT o_ledger_id INTO v_id FROM billing.grant_bonus_credits(u2, 30, 'checkin_bonus', 'daily_checkin', 'u2_ck1');
  UPDATE billing.wallet_ledger SET created_at = v_t0 + interval '1 minute' WHERE id = v_id;

  -- Step 2: 扣费 -15 (main=15, pool=0)
  v_id := ((billing.apply_wallet_debit(u2, 'u2_d1', 'main_only', 15, 'status_refresh', 'status_refresh', 'u2_d1'))->>'ledger_id')::uuid;
  UPDATE billing.wallet_ledger SET created_at = v_t0 + interval '2 minutes' WHERE id = v_id;

  -- Step 3: 作者分成 +12 (main=27, pool=12)
  SELECT o_ledger_id INTO v_id FROM billing.grant_bonus_credits(u2, 12, 'creator_reward', 'llm_creator_reward', 'u2_cr1');
  UPDATE billing.wallet_ledger SET created_at = v_t0 + interval '3 minutes' WHERE id = v_id;

  -- Step 4: 扣费 -5 (main=22, pool=7)
  v_id := ((billing.apply_wallet_debit(u2, 'u2_d2', 'main_only', 5, 'status_refresh', 'status_refresh', 'u2_d2'))->>'ledger_id')::uuid;
  UPDATE billing.wallet_ledger SET created_at = v_t0 + interval '4 minutes' WHERE id = v_id;

  -- Step 5: 充值 +20 (main=42, pool=7)
  UPDATE billing.user_wallets SET main_credits = main_credits + 20 WHERE user_id = u2;
  INSERT INTO billing.wallet_ledger (
    user_id, entry_type, amount, main_delta, bonus_delta, balance_main, balance_bonus,
    reference_type, reference_id, created_at
  ) VALUES (
    u2, 'recharge', 20, 20, 0, 42, 0, 'payment_order', 'u2_pay1', v_t0 + interval '5 minutes'
  );

  -- Step 6: 扣费 -20，将剩余 7 分成池全部耗尽并扣掉 13 普通余额 (main=22, pool=0)
  v_id := ((billing.apply_wallet_debit(u2, 'u2_d3', 'main_only', 20, 'image_generation', 'image_generation', 'u2_d3'))->>'ledger_id')::uuid;
  UPDATE billing.wallet_ledger SET created_at = v_t0 + interval '6 minutes' WHERE id = v_id;

  -- Step 7: 耗尽后再获一笔带 0.1 精度的作者分成 +5.6 (main=27.6, pool=5.6)
  SELECT o_ledger_id INTO v_id FROM billing.grant_bonus_credits(u2, 5.6, 'creator_reward', 'llm_creator_reward', 'u2_cr2');
  UPDATE billing.wallet_ledger SET created_at = v_t0 + interval '7 minutes' WHERE id = v_id;
END $$;

-- u3: 曾获分成 +10，随后消费 -10 耗尽，之后签到 +30 (main=30, pool=0)
DO $$
DECLARE
  u3 uuid := '00000000-0000-4000-8000-000000000003';
  v_id uuid;
  v_t0 timestamptz := '2026-12-11 00:00:00+00';
BEGIN
  SELECT o_ledger_id INTO v_id FROM billing.grant_bonus_credits(u3, 10, 'creator_reward', 'llm_creator_reward', 'u3_cr1');
  UPDATE billing.wallet_ledger SET created_at = v_t0 + interval '1 minute' WHERE id = v_id;

  v_id := ((billing.apply_wallet_debit(u3, 'u3_d1', 'main_only', 10, 'novel_unlock', 'novel_unlock', 'u3_d1'))->>'ledger_id')::uuid;
  UPDATE billing.wallet_ledger SET created_at = v_t0 + interval '2 minutes' WHERE id = v_id;

  SELECT o_ledger_id INTO v_id FROM billing.grant_bonus_credits(u3, 30, 'checkin_bonus', 'daily_checkin', 'u3_ck1');
  UPDATE billing.wallet_ledger SET created_at = v_t0 + interval '3 minutes' WHERE id = v_id;
END $$;

-- u4: 普通充值玩家 +100
INSERT INTO billing.user_wallets (user_id, main_credits, bonus_credits)
VALUES ('00000000-0000-4000-8000-000000000004', 100.0, 0.0);
INSERT INTO billing.wallet_ledger (
  user_id, entry_type, amount, main_delta, bonus_delta, balance_main, balance_bonus,
  reference_type, reference_id
) VALUES (
  '00000000-0000-4000-8000-000000000004', 'recharge', 100.0, 100.0, 0.0, 100.0, 0.0,
  'payment_order', 'u4_pay1'
);

-- u5: 初始空钱包
INSERT INTO billing.user_wallets (user_id, main_credits, bonus_credits)
VALUES ('00000000-0000-4000-8000-000000000005', 0.0, 0.0);

-- 记录迁移前每人总余额快照，迁移后断言对外余额零变化
CREATE TABLE public.pre_migration_wallets AS
  SELECT user_id, main_credits, bonus_credits, total_credits
  FROM billing.user_wallets;
