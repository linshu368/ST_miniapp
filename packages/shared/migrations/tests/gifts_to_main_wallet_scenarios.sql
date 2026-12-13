-- 20261209_gifts_to_main_wallet.sql 迁移后的资金链路断言（本地一次性库）。任何一条不符即抛错退出。
\set ON_ERROR_STOP on

CREATE OR REPLACE FUNCTION pg_temp.expect(p_ok boolean, p_label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_ok IS NOT TRUE THEN RAISE EXCEPTION 'ASSERT FAILED: %', p_label; END IF;
END $$;

INSERT INTO app_core.users (id, created_at) VALUES
  ('00000000-0000-4000-8000-000000000001', now() - interval '30 days'), -- 充值 / 老用户
  ('00000000-0000-4000-8000-000000000002', now() - interval '30 days'), -- VIP
  ('00000000-0000-4000-8000-000000000003', now() - interval '1 day'),   -- 新用户签到
  ('00000000-0000-4000-8000-000000000004', now() - interval '30 days'), -- 作者
  ('00000000-0000-4000-8000-000000000005', now() - interval '30 days'), -- 付款方
  ('00000000-0000-4000-8000-000000000006', now() - interval '30 days'); -- 作者（有预留）
INSERT INTO app_core.runtime_config (key, value, version) VALUES
  ('vip_checkin_bonus_config', '{"bonus_credits":0,"main_credits":150}', 7),
  ('miniapp_checkin_new_user_credits', '60', 1),
  ('miniapp_checkin_veteran_credits', '15', 1);
-- 已有专项余额：迁移后不动
INSERT INTO billing.user_wallets (user_id, main_credits, bonus_credits) VALUES
  ('00000000-0000-4000-8000-000000000001', 100, 500);

-- 1. 充值单（11800 + 赠 2000）：全部进通用，订单仍记赠送数；重复回调不重复发
INSERT INTO billing.payment_orders (id, user_id, payment_type, amount_cents, credits_amount, bonus_credits, expires_at, product_type)
VALUES ('EP_RECHARGE', '00000000-0000-4000-8000-000000000001', 'alipay', 11800, 11800, 2000, now() + interval '1 hour', 'credits');
SELECT billing.complete_payment_order('EP_RECHARGE', 'tx1', 'webhook');
SELECT billing.complete_payment_order('EP_RECHARGE', 'tx1', 'query');
SELECT pg_temp.expect(main_credits = 100 + 13800 AND bonus_credits = 500, 'recharge -> main, old bonus untouched')
FROM billing.user_wallets WHERE user_id = '00000000-0000-4000-8000-000000000001';
SELECT pg_temp.expect(count(*) = 1 AND min(amount) = 13800 AND min(main_delta) = 13800 AND max(bonus_delta) = 0
  AND min(balance_main) = 13900 AND min(balance_bonus) = 500, 'recharge ledger single row, main only')
FROM billing.wallet_ledger WHERE reference_id = 'EP_RECHARGE' AND entry_type = 'recharge';
SELECT pg_temp.expect(bonus_credits = 2000 AND status = 'completed', 'order keeps gift amount')
FROM billing.payment_orders WHERE id = 'EP_RECHARGE';

-- 2. 月卡：新快照 0 + 3000，以及迁移前下单的旧快照 4000 + 1000（付款在迁移后）都进通用
INSERT INTO billing.payment_orders (id, user_id, payment_type, amount_cents, credits_amount, bonus_credits, expires_at,
  product_type, product_id, vip_duration_days, vip_bonus_credits, vip_bonus_main_credits) VALUES
  ('EP_VIP_NEW', '00000000-0000-4000-8000-000000000002', 'alipay', 5888, 0, 0, now() + interval '1 hour', 'vip', 'month', 31, 0, 3000),
  ('EP_VIP_OLD', '00000000-0000-4000-8000-000000000002', 'alipay', 5888, 0, 0, now() + interval '1 hour', 'vip', 'month', 31, 4000, 1000);
SELECT billing.complete_payment_order('EP_VIP_NEW', 'tx2', 'webhook');
SELECT billing.complete_payment_order('EP_VIP_NEW', 'tx2', 'cron');
SELECT billing.complete_payment_order('EP_VIP_OLD', 'tx3', 'webhook');
SELECT pg_temp.expect(main_credits = 3000 + 5000 AND bonus_credits = 0, 'vip gifts -> main')
FROM billing.user_wallets WHERE user_id = '00000000-0000-4000-8000-000000000002';
SELECT pg_temp.expect(count(*) = 2 AND sum(main_delta) = 8000 AND max(bonus_delta) = 0 AND sum(amount) = 8000,
  'vip ledgers: one row per order, main only')
FROM billing.wallet_ledger WHERE entry_type = 'vip_bonus' AND user_id = '00000000-0000-4000-8000-000000000002';
SELECT pg_temp.expect(valid_until > now() + interval '61 days', 'membership extended twice')
FROM billing.vip_memberships WHERE user_id = '00000000-0000-4000-8000-000000000002';

-- 3. 签到：VIP 150 通用；新用户 60 也进通用；同一天第二次被拒
SELECT pg_temp.expect((features.claim_daily_checkin('00000000-0000-4000-8000-000000000002') #>> '{checkin,main_reward_credits}')::int = 150,
  'vip checkin reports 150 main');
SELECT pg_temp.expect(main_credits = 8150 AND bonus_credits = 0, 'vip checkin -> main')
FROM billing.user_wallets WHERE user_id = '00000000-0000-4000-8000-000000000002';
SELECT features.claim_daily_checkin('00000000-0000-4000-8000-000000000003');
SELECT pg_temp.expect(main_credits = 60 AND bonus_credits = 0, 'new-user checkin -> main')
FROM billing.user_wallets WHERE user_id = '00000000-0000-4000-8000-000000000003';
SELECT pg_temp.expect(main_delta = 60 AND bonus_delta = 0 AND amount = 60, 'checkin ledger main only')
FROM billing.wallet_ledger WHERE entry_type = 'checkin_bonus' AND user_id = '00000000-0000-4000-8000-000000000003';
DO $$
BEGIN
  PERFORM features.claim_daily_checkin('00000000-0000-4000-8000-000000000003');
  RAISE EXCEPTION 'ASSERT FAILED: second checkin same day should be rejected';
EXCEPTION WHEN raise_exception THEN
  IF SQLERRM LIKE 'ASSERT FAILED%' THEN RAISE; END IF;
END $$;
SELECT pg_temp.expect(count(*) = 1, 'checkin granted once') FROM billing.wallet_ledger
WHERE entry_type = 'checkin_bonus' AND user_id = '00000000-0000-4000-8000-000000000003';

-- 4. 其他赠送（注册、邀请、运营、分享、作者分成都走 grant_bonus_credits）
SELECT billing.grant_bonus_credits('00000000-0000-4000-8000-000000000004', 30, 'creator_reward', 'llm_creator_reward', 'ck1', '{}');
SELECT pg_temp.expect(main_credits = 30 AND bonus_credits = 0, 'generic gift -> main')
FROM billing.user_wallets WHERE user_id = '00000000-0000-4000-8000-000000000004';
SELECT pg_temp.expect(main_delta = 30 AND bonus_delta = 0 AND balance_main = 30, 'generic gift ledger')
FROM billing.wallet_ledger WHERE reference_id = 'ck1';

-- 5. 问卷奖励进通用，重复提交不重复发
SELECT billing.submit_drama_survey('00000000-0000-4000-8000-000000000005', 'drama_v1', 200, ARRAY['a'], NULL, ARRAY['b'], NULL, NULL, 'ios', 3, 10);
SELECT pg_temp.expect(result_status = 'already_rewarded', 'survey resubmit not rewarded')
FROM billing.submit_drama_survey('00000000-0000-4000-8000-000000000005', 'drama_v1', 200, ARRAY['a'], NULL, ARRAY['b'], NULL, NULL, 'ios', 3, 10);
SELECT pg_temp.expect(main_credits = 200 AND bonus_credits = 0, 'survey -> main')
FROM billing.user_wallets WHERE user_id = '00000000-0000-4000-8000-000000000005';
SELECT pg_temp.expect(count(*) = 1 AND min(main_delta) = 200 AND max(bonus_delta) = 0, 'survey ledger main only')
FROM billing.wallet_ledger WHERE entry_type = 'survey_reward';

-- 6. 撤回作者分成：先专项（旧分成）后通用；被进行中对话预留的部分不动、记欠款，不拦付款方退款
UPDATE billing.user_wallets SET bonus_credits = 10 WHERE user_id = '00000000-0000-4000-8000-000000000004'; -- 30 main + 10 bonus
INSERT INTO billing.character_creator_rewards (charge_key, character_id, creator_user_id, payer_user_id, charged_amount, reward_rate, reward_amount, credited_amount)
VALUES ('00000000-0000-4000-9000-000000000001', gen_random_uuid(), '00000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000005', 75, 0.4, 30, 30);
SELECT billing.reverse_character_creator_reward('00000000-0000-4000-9000-000000000001');
SELECT billing.reverse_character_creator_reward('00000000-0000-4000-9000-000000000001');
SELECT pg_temp.expect(main_credits = 10 AND bonus_credits = 0, 'reversal takes bonus first then main')
FROM billing.user_wallets WHERE user_id = '00000000-0000-4000-8000-000000000004';
SELECT pg_temp.expect(count(*) = 1 AND min(main_delta) = -20 AND min(bonus_delta) = -10 AND min(amount) = -30, 'reversal ledger split')
FROM billing.wallet_ledger WHERE entry_type = 'creator_reward_reversal' AND user_id = '00000000-0000-4000-8000-000000000004';

INSERT INTO billing.user_wallets (user_id, main_credits, bonus_credits) VALUES ('00000000-0000-4000-8000-000000000006', 50, 0);
INSERT INTO billing.usage_charges (id, user_id, kind, status, reserved_main_credits)
VALUES (gen_random_uuid(), '00000000-0000-4000-8000-000000000006', 'chat_text', 'reserved', 40);
INSERT INTO billing.character_creator_rewards (charge_key, character_id, creator_user_id, payer_user_id, charged_amount, reward_rate, reward_amount, credited_amount)
VALUES ('00000000-0000-4000-9000-000000000002', gen_random_uuid(), '00000000-0000-4000-8000-000000000006', '00000000-0000-4000-8000-000000000005', 75, 0.4, 30, 30);
SELECT billing.reverse_character_creator_reward('00000000-0000-4000-9000-000000000002');
SELECT pg_temp.expect(main_credits = 40, 'reservation kept intact')
FROM billing.user_wallets WHERE user_id = '00000000-0000-4000-8000-000000000006';
SELECT pg_temp.expect(reversal_recovered_amount = 10 AND reversal_debt_amount = 20, 'shortfall becomes debt')
FROM billing.character_creator_rewards WHERE charge_key = '00000000-0000-4000-9000-000000000002';
SELECT pg_temp.expect(outstanding_debt = 20, 'debt recorded')
FROM billing.character_creator_reward_balances WHERE creator_user_id = '00000000-0000-4000-8000-000000000006';

-- 7. 全局：迁移后没有任何正向专项入账
SELECT pg_temp.expect(count(*) = 0, 'no positive bonus_delta after migration')
FROM billing.wallet_ledger WHERE bonus_delta > 0;

SELECT 'all gift-to-main scenarios passed' AS result;
