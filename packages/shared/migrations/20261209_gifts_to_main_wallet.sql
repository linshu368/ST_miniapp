-- domain: billing
-- 2026-12-09 用户决定不再要专项星尘：之后所有赠送都进通用钱包，数额不变。
-- 覆盖：充值套餐赠送与新人首充加赠、VIP 开通赠送与每日签到、非会员签到、新用户注册赠送、
--       作者分成、邀请奖励、运营赠送、图片/视频分享奖励、问卷奖励。
-- 不改：已有专项余额（扣费仍专项优先，自然花完）；扣费、预留、退款与多扣返还（原路退回）；
--       各表的 bonus_* 列与接口字段（只是不再有新的专项入账）。
--
-- 改动（5 个函数，签名、权限、调用方不变）：
--   1. billing.grant_bonus_credits：赠送统一入口，余额与流水从 bonus 改记 main。
--   2. billing.grant_vip_reward：专项/通用两部分合并，经 grant_bonus_credits 一次记入通用。
--      签到 features.claim_daily_checkin 经它发放，因此不用改。
--   3. billing.complete_payment_order：充值单的 bonus_credits 随本金一起记入通用（订单列仍记赠送数）。
--   4. billing.submit_drama_survey：问卷奖励记入通用。
--   5. billing.reverse_character_creator_reward：撤回作者分成时先扣专项（旧分成在那里）、不够再扣通用；
--      只扣作者进行中对话没预留的部分（否则保护触发器会让付款方退款失败），差额照旧记欠款。
--
-- 执行顺序：TEST → 生产。接口字段不变，已部署的前后端照常工作，可先执行。
-- 可重复执行：1/2/5 为整体替换；3/4 为锚点替换，已替换过则跳过，锚点对不上则整份回滚。
-- 回滚：用 git 历史里 20261209 之前的函数定义（生产原文）重建这 5 个函数；已进通用的赠送不回退。
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- 1. 赠送统一入口：名字保留（bonus = 赠送），从此记入通用钱包。
CREATE OR REPLACE FUNCTION billing.grant_bonus_credits(
  p_user_id uuid,
  p_credits numeric,
  p_entry_type text,
  p_reference_type text,
  p_reference_id text,
  p_metadata jsonb DEFAULT '{}'::jsonb,
  OUT o_ledger_id uuid,
  OUT o_wallet billing.user_wallets
)
 RETURNS record
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_user_id IS NULL OR p_credits IS NULL OR p_credits <= 0 THEN
    RAISE EXCEPTION 'grant_bonus_credits: credits must be positive (user=%, credits=%)', p_user_id, p_credits
      USING ERRCODE = '22023';
  END IF;
  IF p_entry_type IS NULL OR p_reference_type IS NULL THEN
    RAISE EXCEPTION 'grant_bonus_credits: entry_type and reference_type are required'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO billing.user_wallets (user_id)
  VALUES (p_user_id)
  ON CONFLICT (user_id) DO NOTHING;

  -- 2026-12-09 起不再发专项：所有赠送记入通用（main），所有功能都能用。
  UPDATE billing.user_wallets
  SET
    main_credits = billing.user_wallets.main_credits + p_credits,
    updated_at = now()
  WHERE user_id = p_user_id
  RETURNING * INTO o_wallet;

  INSERT INTO billing.wallet_ledger (
    user_id, entry_type, amount, main_delta, bonus_delta,
    balance_main, balance_bonus, reference_type, reference_id, metadata
  ) VALUES (
    p_user_id, p_entry_type, p_credits, p_credits, 0,
    o_wallet.main_credits, o_wallet.bonus_credits, p_reference_type, p_reference_id,
    COALESCE(p_metadata, '{}'::jsonb)
  )
  RETURNING id INTO o_ledger_id;
END;
$function$;

-- 2. VIP 开通赠送 / 每日签到：参数仍分专项、通用（调用方与订单快照不变），一起记入通用、一条流水。
CREATE OR REPLACE FUNCTION billing.grant_vip_reward(
  p_user_id uuid,
  p_bonus numeric,
  p_main numeric,
  p_entry_type text,
  p_reference_type text,
  p_reference_id text,
  p_metadata jsonb,
  OUT o_ledger_id uuid,
  OUT o_wallet billing.user_wallets
)
 RETURNS record
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_grant record;
BEGIN
  IF p_user_id IS NULL OR p_bonus IS NULL OR p_main IS NULL OR p_bonus < 0 OR p_main < 0
     OR p_bonus + p_main <= 0 OR p_bonus > 1000000 OR p_main > 1000000
     OR trunc(p_bonus) <> p_bonus OR trunc(p_main) <> p_main
     OR p_entry_type IS NULL OR p_entry_type NOT IN ('checkin_bonus', 'vip_bonus')
     OR p_reference_type IS NULL OR p_reference_id IS NULL THEN
    RAISE EXCEPTION 'Invalid VIP reward' USING ERRCODE = '22023';
  END IF;
  -- 调用方各自持有账户/订单锁并负责幂等（订单唯一键、签到北京日边界）。
  SELECT * INTO v_grant
  FROM billing.grant_bonus_credits(p_user_id, p_bonus + p_main, p_entry_type, p_reference_type,
    p_reference_id, p_metadata);
  o_ledger_id := v_grant.o_ledger_id;
  o_wallet := v_grant.o_wallet;
END;
$function$;

-- 3. 充值单：赠送随本金一起记入通用。订单列 bonus_credits 仍记赠送数（页面「含赠送」照旧）。
DO $patch$
DECLARE d text; a text; b text;
BEGIN
  d := replace(pg_get_functiondef('billing.complete_payment_order(text,text,text)'::regprocedure), E'\r\n', E'\n');
  a := $old$      v_order.user_id,
      v_order.credits_amount,
      v_order.bonus_credits,
      v_now,$old$;
  b := $new$      v_order.user_id,
      v_order.credits_amount + v_order.bonus_credits,
      0,
      v_now,$new$;
  IF position(b in d) > 0 AND position(a in d) = 0 THEN
    RAISE NOTICE 'billing.complete_payment_order already patched, skip';
    RETURN;
  END IF;
  IF array_length(string_to_array(d, a), 1) <> 2 THEN
    RAISE EXCEPTION 'Unexpected billing.complete_payment_order(text,text,text) anchor 1';
  END IF;
  d := replace(d, a, b);
  a := $old$      v_order.credits_amount + v_order.bonus_credits,
      v_order.credits_amount,
      v_order.bonus_credits,
      v_wallet.main_credits,$old$;
  b := $new$      v_order.credits_amount + v_order.bonus_credits,
      v_order.credits_amount + v_order.bonus_credits,
      0,
      v_wallet.main_credits,$new$;
  IF array_length(string_to_array(d, a), 1) <> 2 THEN
    RAISE EXCEPTION 'Unexpected billing.complete_payment_order(text,text,text) anchor 2';
  END IF;
  d := replace(d, a, b);
  EXECUTE d;
END;
$patch$;

-- 4. 问卷奖励记入通用。
DO $patch$
DECLARE d text; a text; b text;
BEGIN
  d := replace(pg_get_functiondef(
    'billing.submit_drama_survey(uuid,text,integer,text[],text,text[],text,text,text,integer,integer)'::regprocedure
  ), E'\r\n', E'\n');
  a := $old$SET bonus_credits = w.bonus_credits + p_reward_credits,$old$;
  b := $new$SET main_credits = w.main_credits + p_reward_credits,$new$;
  IF position(b in d) > 0 AND position(a in d) = 0 THEN
    RAISE NOTICE 'billing.submit_drama_survey already patched, skip';
    RETURN;
  END IF;
  IF array_length(string_to_array(d, a), 1) <> 2 THEN
    RAISE EXCEPTION 'Unexpected billing.submit_drama_survey anchor 1';
  END IF;
  d := replace(d, a, b);
  a := $old$'survey_reward', p_reward_credits, 0, p_reward_credits,$old$;
  b := $new$'survey_reward', p_reward_credits, p_reward_credits, 0,$new$;
  IF array_length(string_to_array(d, a), 1) <> 2 THEN
    RAISE EXCEPTION 'Unexpected billing.submit_drama_survey anchor 2';
  END IF;
  d := replace(d, a, b);
  EXECUTE d;
END;
$patch$;

-- 5. 撤回作者分成：旧分成在专项、新分成在通用，按扣费同一顺序先专项后通用；不够的记欠款（规则不变）。
CREATE OR REPLACE FUNCTION billing.reverse_character_creator_reward(p_charge_key uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE r billing.character_creator_rewards; w billing.user_wallets;
  v_reserved_main numeric; v_reserved_bonus numeric;
  v_from_bonus numeric(14,1); v_from_main numeric(14,1);
  v_recovered numeric(14,1); v_debt numeric(14,1); v_ledger uuid;
BEGIN
  SELECT * INTO r FROM billing.character_creator_rewards WHERE charge_key=p_charge_key FOR UPDATE;
  IF NOT FOUND OR r.reversed_at IS NOT NULL THEN RETURN; END IF;
  SELECT * INTO w FROM billing.user_wallets WHERE user_id=r.creator_user_id FOR UPDATE;
  -- Never block the payer's refund because the creator already spent a reward.
  -- Reversing a reward that had offset older debt reinstates the same gross debt.
  -- 只扣没被作者自己进行中对话预留的部分，否则 protect_chat_reserved_balance 会让付款方退款失败。
  SELECT COALESCE(sum(reserved_main_credits),0), COALESCE(sum(reserved_bonus_credits),0)
    INTO v_reserved_main, v_reserved_bonus FROM billing.usage_charges
    WHERE user_id=r.creator_user_id AND (reserved_main_credits>0 OR reserved_bonus_credits>0);
  v_from_bonus := greatest(0, least(w.bonus_credits-v_reserved_bonus, r.reward_amount));
  v_from_main := greatest(0, least(w.main_credits-v_reserved_main, r.reward_amount-v_from_bonus));
  v_recovered := v_from_bonus+v_from_main;
  v_debt := r.reward_amount-v_recovered;
  IF v_recovered > 0 THEN
    UPDATE billing.user_wallets SET bonus_credits=bonus_credits-v_from_bonus,
      main_credits=main_credits-v_from_main, updated_at=now()
      WHERE user_id=r.creator_user_id RETURNING * INTO w;
    INSERT INTO billing.wallet_ledger(user_id,entry_type,amount,main_delta,bonus_delta,
      balance_main,balance_bonus,reference_type,reference_id,metadata)
    VALUES(r.creator_user_id,'creator_reward_reversal',-v_recovered,-v_from_main,-v_from_bonus,
      w.main_credits,w.bonus_credits,'llm_creator_reward',p_charge_key::text,
      jsonb_build_object('charge_key',p_charge_key,'reward_amount',r.reward_amount,
        'outstanding_debt',v_debt)) RETURNING id INTO v_ledger;
  END IF;
  INSERT INTO billing.character_creator_reward_balances(creator_user_id,outstanding_debt)
    VALUES(r.creator_user_id,v_debt)
    ON CONFLICT(creator_user_id) DO UPDATE SET
      outstanding_debt=billing.character_creator_reward_balances.outstanding_debt+EXCLUDED.outstanding_debt,
      updated_at=now();
  UPDATE billing.character_creator_rewards SET reversed_at=now(),
    reversal_recovered_amount=v_recovered,reversal_debt_amount=v_debt,reversal_ledger_id=v_ledger
    WHERE charge_key=p_charge_key;
END $function$;

COMMIT;
