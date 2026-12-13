-- 20261209_merge_bonus_into_main.sql 迁移前的虚构数据（走生产原文函数产生扣费流水）。
-- u1 通用 100 + 专项 50，无进行中对话
-- u2 只有专项 40，其中 30 被进行中的对话 c2 预留
-- u3 只有通用 20（不该被动）
-- u4 迁移前一次扣 35（先扣专项 30、再扣通用 5），迁移后才退款
-- u5 迁移前对话 c5 扣 20（全是专项），迁移后对账只该收 5，返还 15
INSERT INTO app_core.users (id) VALUES
  ('00000000-0000-4000-8000-000000000001'), ('00000000-0000-4000-8000-000000000002'),
  ('00000000-0000-4000-8000-000000000003'), ('00000000-0000-4000-8000-000000000004'),
  ('00000000-0000-4000-8000-000000000005');
INSERT INTO billing.user_wallets (user_id, main_credits, bonus_credits) VALUES
  ('00000000-0000-4000-8000-000000000001', 100, 50),
  ('00000000-0000-4000-8000-000000000002', 0, 40),
  ('00000000-0000-4000-8000-000000000003', 20, 0),
  ('00000000-0000-4000-8000-000000000004', 10, 30),
  ('00000000-0000-4000-8000-000000000005', 0, 100);

INSERT INTO billing.usage_charges (id, user_id, kind, status, reserved_main_credits, reserved_bonus_credits, quote)
VALUES ('c0000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000002',
  'chat_text', 'reserved', 0, 30, '{"snapshot":{"model":"m"}}');

SELECT billing.apply_wallet_debit('00000000-0000-4000-8000-000000000004', 'd4', 'main_then_bonus', 35,
  'image_generation', 'image_generation', 'img4');

INSERT INTO billing.usage_charges (id, user_id, kind, status, charged_credits, quote)
VALUES ('c0000000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-000000000005',
  'chat_text', 'charged', 20, '{"charge":{"model_markup":1}}');
SELECT billing.apply_wallet_debit('00000000-0000-4000-8000-000000000005', 'c0000000-0000-4000-8000-000000000005',
  'main_then_bonus', 20, 'chat_debit', 'llm_usage', 'c0000000-0000-4000-8000-000000000005');

-- 迁移前每人总额，迁移后逐人核对不变。
CREATE TABLE public.pre_merge AS
  SELECT user_id, main_credits, bonus_credits, main_credits + bonus_credits AS total FROM billing.user_wallets;
