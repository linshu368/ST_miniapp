-- 2026-12-22 续章（三）：分享者 15% 奖励
-- 任务：.trellis/tasks/12-22-chat-save-share
-- Domain: billing（奖励台账、发放、冲回、扣费/退款接入）
--
-- 做什么、为什么：
--   玩家接着别人的续章聊，本轮扣的星尘 15% 奖励给分享者，进分成池（与作者 40% 同口径：只算文字聊天，
--   语音和图片不算；分成池里的星尘花出去不再产生奖励；退款原路冲回，扣不回的记欠款，抵下次奖励）。
--     1. billing.continuation_share_rewards（M）：每笔扣费一行，结构与 character_creator_rewards 相同，费率恒为 0.15。
--        欠款与作者奖励共用 character_creator_reward_balances（同一个分成池，同一笔欠款）。
--     2. 规则在报价时由后端冻结进扣费 metadata.continuation_share_reward
--        {sharer_user_id, character_id, rate: 0.15, policy_version: 1}，之后的扣费/退款只认冻结值。
--        接手者自己发布的续章、分享者账号已注销时后端不写这个键。底卡作者分享自己卡的续章：40% + 15% 各发一笔。
--     3. 资金函数按 CONTRACT §7.2 原文守卫 + 精确替换，各恰好命中一次，替换后核对 md5：
--        charge_llm_usage：冻结键不被后续报价覆盖；扣费前按 user_id 顺序一次锁住付款人、作者、分享者三个钱包；
--                          发完作者 40% 后发 15%。
--        refund_llm_usage_charge：同样先锁三个钱包；冲回作者 40% 后冲回 15%。
--        grant_bonus_credits：continuation_share_reward 计入分成池（再花出去不产生奖励）。
--     4. 流水类型：continuation_share_reward、continuation_share_reward_reversal。
--
-- 前置：20261216_creator_reward_no_secondary.sql、20261219_wish_bounty.sql、20261222_continuations_experience.sql 已执行。
--   守卫核对 6 个资金函数的现行原文 md5（换行统一为 LF 后，2026-12-22 生产），不符整份回滚。
--
-- 执行：app_core、experience 之后；TEST → 核对 → 生产 → 后端。迁移后旧后端照常（不写冻结键就不发 15%）。
--   wallet_ledger 约束替换需要 ACCESS EXCLUSIVE：守卫后第一个做，每次等 800ms、最多重试 8 次；拿到后本事务只剩
--   新表 DDL 与建/换函数，持锁很短（CONTRACT §7.3）。重跑幂等：约束已含新类型跳过；表存在跳过；补丁已打跳过。
--   替换函数会把原文换行统一成 LF（与心愿悬赏迁移相同）。
--
-- 回滚：已执行迁移不改原文件。撤功能先让后端停止写冻结键（关 chat.continuation_share 即可），新扣费不再发 15%；
--   已发奖励照常可被退款冲回。资金函数可按反向精确替换还原；新流水类型保留在约束里（历史流水需要）。
--   碰钱改动：执行前后各跑一次按日对账（scripts/reconcile-wallets 或运营看板）。
--
-- 验证：bash scripts/test-continuations-migration.sh

BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '60s';

-- ── 0. 前置与原文守卫 ─────────────────────────────────────────────────────────
DO $guard$
DECLARE
  r record;
  v_src text;
BEGIN
  IF to_regclass('experience.continuation_seed_sessions') IS NULL
     OR to_regclass('billing.character_creator_rewards') IS NULL
     OR to_regclass('billing.character_creator_reward_balances') IS NULL THEN
    RAISE EXCEPTION 'continuations_billing: 先执行 20261222_continuations_experience.sql 与作者分成迁移';
  END IF;
  -- mark 非空的是要打补丁的：已含 mark 视为已打（重跑），否则必须是原文。
  FOR r IN SELECT * FROM (VALUES
      ('billing.charge_llm_usage(uuid,text,uuid,text,text,text,integer,integer,numeric,numeric,numeric,numeric,boolean,jsonb)',
       'acc0aa11edb5360eaf1a250d9a7ba9de', 'continuation_share_reward'),
      ('billing.refund_llm_usage_charge(uuid,text)', 'b1b153d59a17b7dab85fd725573eb563', 'continuation_share_reward'),
      ('billing.grant_bonus_credits(uuid,numeric,text,text,text,jsonb)', '4d2060a84ed47c24042f96c32f72e2f9',
       'continuation_share_reward'),
      ('billing.grant_character_creator_reward(billing.usage_charges)', 'b40fa0a9dfaa1236c31cb4e12cecb753', NULL),
      ('billing.reverse_character_creator_reward(uuid)', '538487780f9e9fcba970d73a46edbc23', NULL),
      ('billing.lock_character_creator_wallets(uuid,jsonb)', '6f2f6db328dcefeeafa83fbee2f249ca', NULL)
    ) AS t(sig, md5, mark)
  LOOP
    IF to_regprocedure(r.sig) IS NULL THEN
      RAISE EXCEPTION 'continuations_billing: 缺少 %', r.sig;
    END IF;
    SELECT replace(prosrc, E'\r\n', E'\n') INTO v_src FROM pg_proc WHERE oid = to_regprocedure(r.sig);
    IF md5(v_src) IS DISTINCT FROM r.md5 AND (r.mark IS NULL OR strpos(v_src, r.mark) = 0) THEN
      RAISE EXCEPTION 'continuations_billing: % 原文已变化（md5 %），先核对再改', r.sig, md5(v_src);
    END IF;
  END LOOP;
END
$guard$;

-- ── 1. 流水类型约束（热表，第一个拿锁：短锁 + 有限重试） ─────────────────────────
DO $ledger_types$
DECLARE
  v_column smallint;
  v_expression text;
  v_comment text;
  v_attempt integer;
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
    RAISE EXCEPTION 'continuations_billing: wallet type constraint differs';
  END IF;
  IF strpos(v_expression, '''continuation_share_reward''::text') > 0 THEN
    RETURN;
  END IF;
  IF strpos(v_expression, '''wish_bounty_award''::text') = 0 THEN
    RAISE EXCEPTION 'continuations_billing: wallet type constraint lacks wish_bounty_award (run 20261219_wish_bounty first)';
  END IF;
  FOR v_attempt IN 1..8 LOOP
    BEGIN
      PERFORM set_config('lock_timeout', '800ms', true);
      ALTER TABLE billing.wallet_ledger DROP CONSTRAINT wallet_ledger_entry_type_check;
      EXECUTE format(
        'ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_entry_type_check CHECK ((%s) OR entry_type = ANY (ARRAY[%L, %L])) NOT VALID',
        v_expression, 'continuation_share_reward', 'continuation_share_reward_reversal');
      EXIT;
    EXCEPTION WHEN lock_not_available THEN
      IF v_attempt = 8 THEN
        RAISE;
      END IF;
      PERFORM pg_sleep(0.5 * v_attempt);
    END;
  END LOOP;
  IF v_comment IS NOT NULL THEN
    EXECUTE format('COMMENT ON CONSTRAINT wallet_ledger_entry_type_check ON billing.wallet_ledger IS %L', v_comment);
  END IF;
END
$ledger_types$;
SET LOCAL lock_timeout = '1s';

-- ── 2. 奖励台账 ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS billing.continuation_share_rewards (
  charge_key uuid NOT NULL,
  character_id uuid NOT NULL,
  sharer_user_id uuid NOT NULL,
  payer_user_id uuid NOT NULL,
  charged_amount numeric(14,1) NOT NULL,
  excluded_reward_credits numeric(14,1) NOT NULL DEFAULT 0,
  reward_rate numeric(4,2) NOT NULL,
  reward_amount numeric(14,1) NOT NULL,
  debt_offset_amount numeric(14,1) NOT NULL DEFAULT 0,
  credited_amount numeric(14,1) NOT NULL,
  grant_ledger_id uuid,
  reversal_recovered_amount numeric(14,1) NOT NULL DEFAULT 0,
  reversal_debt_amount numeric(14,1) NOT NULL DEFAULT 0,
  reversal_ledger_id uuid,
  reversed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT continuation_share_rewards_pkey PRIMARY KEY (charge_key),
  CONSTRAINT continuation_share_rewards_character_fkey FOREIGN KEY (character_id) REFERENCES app_core.characters(id),
  CONSTRAINT continuation_share_rewards_sharer_fkey FOREIGN KEY (sharer_user_id) REFERENCES app_core.users(id),
  CONSTRAINT continuation_share_rewards_payer_fkey FOREIGN KEY (payer_user_id) REFERENCES app_core.users(id),
  CONSTRAINT continuation_share_rewards_grant_ledger_fkey FOREIGN KEY (grant_ledger_id) REFERENCES billing.wallet_ledger(id),
  CONSTRAINT continuation_share_rewards_reversal_ledger_fkey FOREIGN KEY (reversal_ledger_id) REFERENCES billing.wallet_ledger(id),
  CONSTRAINT continuation_share_rewards_not_self_check CHECK (sharer_user_id <> payer_user_id),
  CONSTRAINT continuation_share_rewards_charged_check CHECK (charged_amount > 0),
  CONSTRAINT continuation_share_rewards_excluded_check CHECK (excluded_reward_credits >= 0 AND excluded_reward_credits < charged_amount),
  CONSTRAINT continuation_share_rewards_rate_check CHECK (reward_rate = 0.15),
  CONSTRAINT continuation_share_rewards_amount_check CHECK (
    reward_amount > 0 AND reward_amount = round((charged_amount - excluded_reward_credits) * reward_rate, 1)),
  CONSTRAINT continuation_share_rewards_split_check CHECK (
    credited_amount >= 0 AND debt_offset_amount >= 0 AND credited_amount + debt_offset_amount = reward_amount),
  CONSTRAINT continuation_share_rewards_reversal_check CHECK (
    reversal_recovered_amount >= 0 AND reversal_debt_amount >= 0
    AND ((reversed_at IS NULL AND reversal_recovered_amount = 0 AND reversal_debt_amount = 0)
         OR (reversed_at IS NOT NULL AND reversal_recovered_amount + reversal_debt_amount = reward_amount)))
);
CREATE INDEX IF NOT EXISTS continuation_share_rewards_sharer_idx
  ON billing.continuation_share_rewards (sharer_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS continuation_share_rewards_character_idx
  ON billing.continuation_share_rewards (character_id);
COMMENT ON TABLE billing.continuation_share_rewards IS
  '续章分享者 15% 奖励台账（M）：每笔文字聊天扣费一行；reward_amount 按 (charged_amount − excluded_reward_credits) × 0.15 '
  '四舍五入到 0.1；退款冲回写 reversal_*。只由 billing.grant/reverse_continuation_share_reward 写。欠款与作者奖励共用 '
  'character_creator_reward_balances。';
COMMENT ON COLUMN billing.continuation_share_rewards.charge_key IS 'soft ref → billing.usage_charges.id（扣费明细会归档）';
COMMENT ON COLUMN billing.continuation_share_rewards.character_id IS '续章卡 id（app_core.character_continuations.character_id）';
COMMENT ON COLUMN billing.continuation_share_rewards.excluded_reward_credits IS
  '本轮实扣中来自付款人分成池、不计奖励的星尘（与作者 40% 同口径）';
ALTER TABLE billing.continuation_share_rewards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.continuation_share_rewards FROM PUBLIC, anon, authenticated, service_role;

-- ── 3. 加锁、发放、冲回 ─────────────────────────────────────────────────────────
-- 付款人、作者、分享者的钱包按 user_id 顺序一次锁住：A 接 B 的续章、B 接 A 的续章同时扣费时不会反序等锁。
-- 之后原有的 lock_character_creator_wallets 再锁一遍是同事务重入，不会再等。
CREATE OR REPLACE FUNCTION billing.lock_continuation_share_wallets(p_payer uuid, p_creator_reward jsonb, p_share_reward jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_creator uuid;
  v_sharer uuid;
BEGIN
  IF p_share_reward IS NULL THEN
    RETURN;
  END IF;
  IF jsonb_typeof(p_share_reward) <> 'object'
     OR p_share_reward->>'policy_version' IS DISTINCT FROM '1'
     OR (p_share_reward->>'rate')::numeric IS DISTINCT FROM 0.15 THEN
    RAISE EXCEPTION 'Invalid frozen continuation share reward policy' USING ERRCODE = '22023';
  END IF;
  v_sharer := (p_share_reward->>'sharer_user_id')::uuid;
  IF p_payer IS NULL OR v_sharer IS NULL OR (p_share_reward->>'character_id')::uuid IS NULL THEN
    RAISE EXCEPTION 'Incomplete frozen continuation share reward identity' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_creator_reward) = 'object' THEN
    v_creator := (p_creator_reward->>'creator_user_id')::uuid;
  END IF;
  INSERT INTO billing.user_wallets (user_id)
    SELECT DISTINCT u FROM unnest(ARRAY[p_payer, v_creator, v_sharer]) AS ids(u) WHERE u IS NOT NULL ORDER BY u
    ON CONFLICT (user_id) DO NOTHING;
  PERFORM w.user_id FROM billing.user_wallets AS w
    WHERE w.user_id IN (p_payer, v_creator, v_sharer) ORDER BY w.user_id FOR UPDATE;
END
$function$;

-- 与 grant_character_creator_reward 同口径；只由 charge_llm_usage 的最终扣费分支调用，钱包已按顺序锁住。
CREATE OR REPLACE FUNCTION billing.grant_continuation_share_reward(p_charge billing.usage_charges)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_metadata jsonb;
  v_rule jsonb;
  v_sharer uuid;
  v_debit_reward_delta numeric(14,1);
  v_excluded numeric(14,1);
  v_eligible numeric(14,1);
  v_reward numeric(14,1);
  v_offset numeric(14,1);
  v_credit numeric(14,1);
  v_debt numeric(14,1);
  v_ledger uuid;
BEGIN
  v_metadata := p_charge.quote->'charge'->'metadata';
  v_rule := v_metadata->'continuation_share_reward';
  IF v_rule IS NULL OR jsonb_typeof(v_rule) <> 'object' OR p_charge.charged_credits <= 0
     OR p_charge.status IN ('pending', 'free', 'failed')
     OR v_metadata->>'business_status' = 'refunded' THEN
    RETURN;
  END IF;
  v_sharer := (v_rule->>'sharer_user_id')::uuid;
  IF v_sharer = p_charge.user_id THEN
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM billing.continuation_share_rewards WHERE charge_key = p_charge.id) THEN
    RETURN;
  END IF;

  -- 本轮实扣中来自付款人分成池的部分不计奖励（防止奖励再生奖励）。
  v_excluded := 0;
  IF p_charge.debit_ledger_id IS NOT NULL THEN
    SELECT LEAST(p_charge.charged_credits, GREATEST(-COALESCE(wl.creator_reward_delta, 0), 0))
      INTO v_debit_reward_delta
    FROM billing.wallet_ledger AS wl WHERE wl.id = p_charge.debit_ledger_id;
    v_excluded := COALESCE(v_debit_reward_delta, 0);
  END IF;
  v_eligible := p_charge.charged_credits - v_excluded;
  IF v_eligible <= 0 THEN
    RETURN;
  END IF;
  v_reward := round(v_eligible * 0.15, 1);
  IF v_reward <= 0 THEN
    RETURN;
  END IF;

  INSERT INTO billing.character_creator_reward_balances (creator_user_id)
    VALUES (v_sharer) ON CONFLICT (creator_user_id) DO NOTHING;
  SELECT outstanding_debt INTO v_debt FROM billing.character_creator_reward_balances
    WHERE creator_user_id = v_sharer FOR UPDATE;
  v_offset := least(v_debt, v_reward);
  v_credit := v_reward - v_offset;
  UPDATE billing.character_creator_reward_balances
    SET outstanding_debt = outstanding_debt - v_offset, updated_at = now()
    WHERE creator_user_id = v_sharer;
  IF v_credit > 0 THEN
    SELECT o_ledger_id INTO v_ledger FROM billing.grant_bonus_credits(
      v_sharer, v_credit, 'continuation_share_reward', 'continuation_share_reward', p_charge.id::text,
      jsonb_build_object('charge_key', p_charge.id, 'character_id', v_rule->>'character_id',
        'charged_amount', p_charge.charged_credits, 'reward_amount', v_reward,
        'debt_offset_amount', v_offset, 'policy_version', 1));
  END IF;
  INSERT INTO billing.continuation_share_rewards (charge_key, character_id, sharer_user_id, payer_user_id,
    charged_amount, excluded_reward_credits, reward_rate, reward_amount, debt_offset_amount, credited_amount,
    grant_ledger_id)
  VALUES (p_charge.id, (v_rule->>'character_id')::uuid, v_sharer, p_charge.user_id, p_charge.charged_credits,
    v_excluded, 0.15, v_reward, v_offset, v_credit, v_ledger);
END
$function$;

-- 与 reverse_character_creator_reward 同口径：不因分享者已花掉奖励而挡住付款人退款，扣不回的记欠款。
CREATE OR REPLACE FUNCTION billing.reverse_continuation_share_reward(p_charge_key uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  r billing.continuation_share_rewards;
  w billing.user_wallets;
  v_reserved_main numeric;
  v_reserved_bonus numeric;
  v_from_bonus numeric(14,1);
  v_from_main numeric(14,1);
  v_from_reward numeric(14,1);
  v_recovered numeric(14,1);
  v_debt numeric(14,1);
  v_ledger uuid;
BEGIN
  SELECT * INTO r FROM billing.continuation_share_rewards WHERE charge_key = p_charge_key FOR UPDATE;
  IF NOT FOUND OR r.reversed_at IS NOT NULL THEN
    RETURN;
  END IF;
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = r.sharer_user_id FOR UPDATE;
  -- 只扣没被分享者自己进行中对话预留的部分，否则 protect_chat_reserved_balance 会让付款人退款失败。
  SELECT COALESCE(sum(reserved_main_credits), 0), COALESCE(sum(reserved_bonus_credits), 0)
    INTO v_reserved_main, v_reserved_bonus FROM billing.usage_charges
    WHERE user_id = r.sharer_user_id AND (reserved_main_credits > 0 OR reserved_bonus_credits > 0);
  v_from_bonus := greatest(0, least(w.bonus_credits - v_reserved_bonus, r.reward_amount));
  v_from_main := greatest(0, least(w.main_credits - v_reserved_main, r.reward_amount - v_from_bonus));
  v_recovered := v_from_bonus + v_from_main;
  v_debt := r.reward_amount - v_recovered;
  IF v_recovered > 0 THEN
    v_from_reward := least(w.creator_reward_credits, v_from_main);
    UPDATE billing.user_wallets SET bonus_credits = bonus_credits - v_from_bonus,
      main_credits = main_credits - v_from_main,
      creator_reward_credits = creator_reward_credits - v_from_reward,
      updated_at = now()
      WHERE user_id = r.sharer_user_id RETURNING * INTO w;
    INSERT INTO billing.wallet_ledger (user_id, entry_type, amount, main_delta, bonus_delta,
      creator_reward_delta, balance_main, balance_bonus, reference_type, reference_id, metadata)
    VALUES (r.sharer_user_id, 'continuation_share_reward_reversal', -v_recovered, -v_from_main, -v_from_bonus,
      -v_from_reward, w.main_credits, w.bonus_credits, 'continuation_share_reward', p_charge_key::text,
      jsonb_build_object('charge_key', p_charge_key, 'reward_amount', r.reward_amount, 'outstanding_debt', v_debt))
    RETURNING id INTO v_ledger;
  END IF;
  INSERT INTO billing.character_creator_reward_balances (creator_user_id, outstanding_debt)
    VALUES (r.sharer_user_id, v_debt)
    ON CONFLICT (creator_user_id) DO UPDATE SET
      outstanding_debt = billing.character_creator_reward_balances.outstanding_debt + EXCLUDED.outstanding_debt,
      updated_at = now();
  UPDATE billing.continuation_share_rewards SET reversed_at = now(),
    reversal_recovered_amount = v_recovered, reversal_debt_amount = v_debt, reversal_ledger_id = v_ledger
    WHERE charge_key = p_charge_key;
END
$function$;

REVOKE ALL ON FUNCTION
  billing.lock_continuation_share_wallets(uuid, jsonb, jsonb),
  billing.grant_continuation_share_reward(billing.usage_charges),
  billing.reverse_continuation_share_reward(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- ── 4. 资金函数：原文守卫 + 精确替换（CONTRACT §7.2） ───────────────────────────
-- 每条锚点都在单行内；同一函数的多处替换依次做，每处恰好命中一次；整函数换完核对 md5。
DO $money$
DECLARE
  r record;
  v_def text;
  v_src text;
  v_hits integer;
  i integer;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('billing.grant_bonus_credits(uuid,numeric,text,text,text,jsonb)'::regprocedure,
       ARRAY[$t$p_entry_type IN ('creator_reward', 'wish_bounty_award') THEN$t$],
       ARRAY[$t$p_entry_type IN ('creator_reward', 'wish_bounty_award', 'continuation_share_reward') THEN$t$],
       '36de910fc74da4469a7f20cc6d89370a'),
      ('billing.charge_llm_usage(uuid,text,uuid,text,text,text,integer,integer,numeric,numeric,numeric,numeric,boolean,jsonb)'::regprocedure,
       ARRAY[$t$        - 'creator_reward'$t$,
             $t$    PERFORM billing.lock_character_creator_wallets(p_user_id, v_stored->'creator_reward');$t$,
             $t$  PERFORM billing.grant_character_creator_reward(v_charge);$t$],
       ARRAY[$t$        - 'creator_reward' - 'continuation_share_reward'$t$,
             $t$    PERFORM billing.lock_continuation_share_wallets(p_user_id, v_stored->'creator_reward',$t$
               || E'\n' || $t$      v_stored->'continuation_share_reward');$t$
               || E'\n' || $t$    PERFORM billing.lock_character_creator_wallets(p_user_id, v_stored->'creator_reward');$t$,
             $t$  PERFORM billing.grant_character_creator_reward(v_charge);$t$
               || E'\n' || $t$  PERFORM billing.grant_continuation_share_reward(v_charge);$t$],
       '4a7325bcb950e6ca63ea456892794b88'),
      ('billing.refund_llm_usage_charge(uuid,text)'::regprocedure,
       ARRAY[$t$  PERFORM billing.lock_character_creator_wallets(v_charge.user_id, v_charge.quote->'charge'->'metadata'->'creator_reward');$t$,
             $t$  PERFORM billing.reverse_character_creator_reward(p_charge_key);$t$],
       ARRAY[$t$  PERFORM billing.lock_continuation_share_wallets(v_charge.user_id, v_charge.quote->'charge'->'metadata'->'creator_reward',$t$
               || E'\n' || $t$    v_charge.quote->'charge'->'metadata'->'continuation_share_reward');$t$
               || E'\n' || $t$  PERFORM billing.lock_character_creator_wallets(v_charge.user_id, v_charge.quote->'charge'->'metadata'->'creator_reward');$t$,
             $t$  PERFORM billing.reverse_character_creator_reward(p_charge_key);$t$
               || E'\n' || $t$  PERFORM billing.reverse_continuation_share_reward(p_charge_key);$t$],
       '185e15743f7f3a24751f964ff732f19a')
    ) AS t(fn, anchors, replacements, new_md5)
  LOOP
    SELECT replace(prosrc, E'\r\n', E'\n') INTO v_src FROM pg_proc WHERE oid = r.fn;
    IF strpos(v_src, 'continuation_share_reward') > 0 THEN
      CONTINUE;  -- 重跑：已替换
    END IF;
    v_def := replace(pg_get_functiondef(r.fn), E'\r\n', E'\n');
    FOR i IN 1..array_length(r.anchors, 1) LOOP
      v_hits := (length(v_def) - length(replace(v_def, r.anchors[i], ''))) / length(r.anchors[i]);
      IF v_hits <> 1 THEN
        RAISE EXCEPTION 'continuations_billing: % 第 % 个锚点命中 % 次（应为 1）', r.fn, i, v_hits;
      END IF;
      v_def := replace(v_def, r.anchors[i], r.replacements[i]);
    END LOOP;
    EXECUTE v_def;
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = r.fn) IS DISTINCT FROM r.new_md5 THEN
      RAISE EXCEPTION 'continuations_billing: % 替换后 md5 为 %，与预期不符', r.fn,
        (SELECT md5(prosrc) FROM pg_proc WHERE oid = r.fn);
    END IF;
  END LOOP;
END
$money$;

-- ── 5. 自检 ──────────────────────────────────────────────────────────────────
DO $verify$
BEGIN
  IF has_function_privilege('service_role', 'billing.grant_continuation_share_reward(billing.usage_charges)', 'EXECUTE')
     OR has_function_privilege('service_role', 'billing.reverse_continuation_share_reward(uuid)', 'EXECUTE')
     OR has_function_privilege('service_role', 'billing.lock_continuation_share_wallets(uuid,jsonb,jsonb)', 'EXECUTE')
     OR has_table_privilege('service_role', 'billing.continuation_share_rewards', 'SELECT') THEN
    RAISE EXCEPTION 'continuations_billing: 权限不符';
  END IF;
END
$verify$;

COMMIT;
