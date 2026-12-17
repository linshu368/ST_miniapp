-- 2026-12-16 作者分成星尘不参与二次分成（对外单钱包，对内分成池优先划扣）
-- 任务：.trellis/tasks/12-16-creator-reward-no-secondary
-- Domain: billing
--
-- 做什么、为什么：
--   2026-12-09 合并通用星尘后，作者分成（creator_reward，40%）直接进 user_wallets.main_credits，
--   作者拿分成星尘游玩其他作者角色卡时仍会触发 40% 二次/循环分成。
--   本迁移在不改变对外单一通用星尘（所有模型档位、生图、视频、语音、状态栏、小说均可照常消费，
--   前后端与公开 API 零改动）的前提下，在 billing 账本内维护分成所得池水位：
--     1. billing.user_wallets.creator_reward_credits（0 <= creator_reward_credits <= main_credits）：
--        仅 creator_reward 入账增加该池；任意消费扣款与分成撤回均优先划扣该池；
--     2. billing.wallet_ledger.creator_reward_delta：记录每笔流水对分成池的有符号变动（不向已冻结的
--        wallet_ledger.metadata 加新键），供分成计提读取及消费退款原路恢复（防止扣款再退款洗白）；
--     3. billing.character_creator_rewards.excluded_reward_credits：记录本轮实扣中因属分成池被剔除的星尘，
--        grant_character_creator_reward 仅对（charged_credits - excluded_reward_credits）按 40% 计提，
--        全额为分成池时直接跳过不发二次分成；
--     4. 首次建列时按历史 wallet_ledger 时间序与“优先消耗分成池”规则，使用 O(N) 前缀和极值公式一次性回填存量。
--
-- 前置：
--   20261123_db_reorg_p6b1c_charge_chain.sql、20261209_gifts_to_main_wallet.sql、20261209_merge_bonus_into_main.sql
--   已在目标库执行；前置守卫核对 8 个目标函数的现行锚点，形状不符整份回滚。
--
-- 执行：
--   TEST 单文件 → 核对结构/对账 → 生产单文件。数据库内部收口，与应用发布先后无关（零停机、新旧后端均兼容）。
--   重跑幂等：列/约束/触发器存在时跳过，历史存量回填仅在首次新增 creator_reward_credits 列时执行一次。
--
-- 回滚：
--   已执行迁移不改原文件。若需恢复允许分成星尘参与二次分成，另写 forward-fix 迁移将
--   billing.grant_character_creator_reward 改回按全额 p_charge.charged_credits 计提；新增账本列与事实保留不删。
--
-- 验证：
--   bash scripts/test-creator-reward-no-secondary-migration.sh

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

LOCK TABLE billing.user_wallets, billing.usage_charges, billing.character_creator_rewards IN EXCLUSIVE MODE;

-- ── 0. 前置对象与函数原文锚点守卫 ─────────────────────────────────────────────
DO $guard$
DECLARE
  v_def text;
BEGIN
  IF to_regclass('billing.user_wallets') IS NULL
     OR to_regclass('billing.wallet_ledger') IS NULL
     OR to_regclass('billing.usage_charges') IS NULL
     OR to_regclass('billing.character_creator_rewards') IS NULL
     OR to_regclass('billing.character_creator_reward_balances') IS NULL THEN
    RAISE EXCEPTION 'creator_reward_no_secondary: 缺少 billing 核心表';
  END IF;

  IF to_regprocedure('billing.grant_bonus_credits(uuid,numeric,text,text,text,jsonb)') IS NULL
     OR to_regprocedure('billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb)') IS NULL
     OR to_regprocedure('billing.refund_wallet_debit(text,text,text)') IS NULL
     OR to_regprocedure('billing.reconcile_llm_usage(uuid,numeric,numeric,jsonb)') IS NULL
     OR to_regprocedure('billing.settle_image_plaza_generation(uuid,uuid,jsonb)') IS NULL
     OR to_regprocedure('billing.charge_voice_usage(uuid,uuid,uuid,numeric,jsonb)') IS NULL
     OR to_regprocedure('billing.grant_character_creator_reward(billing.usage_charges)') IS NULL
     OR to_regprocedure('billing.reverse_character_creator_reward(uuid)') IS NULL THEN
    RAISE EXCEPTION 'creator_reward_no_secondary: 缺少目标计费函数';
  END IF;

  v_def := replace(pg_get_functiondef('billing.grant_bonus_credits(uuid,numeric,text,text,text,jsonb)'::regprocedure), E'\r\n', E'\n');
  IF position('creator-reward-no-secondary-v1' IN v_def) = 0
     AND position('main_credits = billing.user_wallets.main_credits + p_credits,' IN v_def) = 0 THEN
    RAISE EXCEPTION 'creator_reward_no_secondary: unexpected billing.grant_bonus_credits definition';
  END IF;

  v_def := replace(pg_get_functiondef('billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb)'::regprocedure), E'\r\n', E'\n');
  IF position('creator-reward-no-secondary-v1' IN v_def) = 0
     AND (position('chat-wallet-reservation-v1' IN v_def) = 0
          OR position('main_credits = billing.user_wallets.main_credits - v_main,' IN v_def) = 0) THEN
    RAISE EXCEPTION 'creator_reward_no_secondary: unexpected billing.apply_wallet_debit definition';
  END IF;

  v_def := replace(pg_get_functiondef('billing.refund_wallet_debit(text,text,text)'::regprocedure), E'\r\n', E'\n');
  IF position('creator-reward-no-secondary-v1' IN v_def) = 0
     AND (position('v_main := v_total;' IN v_def) = 0
          OR position('main_credits = v_main + billing.user_wallets.main_credits,' IN v_def) = 0) THEN
    RAISE EXCEPTION 'creator_reward_no_secondary: unexpected billing.refund_wallet_debit definition';
  END IF;

  v_def := replace(pg_get_functiondef('billing.reconcile_llm_usage(uuid,numeric,numeric,jsonb)'::regprocedure), E'\r\n', E'\n');
  IF position('creator-reward-no-secondary-v1' IN v_def) = 0
     AND (position('chat-balance-terminal-v1' IN v_def) = 0
          OR position('v_bonus := 0; -- 2026-12-09' IN v_def) = 0) THEN
    RAISE EXCEPTION 'creator_reward_no_secondary: unexpected billing.reconcile_llm_usage definition';
  END IF;

  v_def := replace(pg_get_functiondef('billing.settle_image_plaza_generation(uuid,uuid,jsonb)'::regprocedure), E'\r\n', E'\n');
  IF position('creator-reward-no-secondary-v1' IN v_def) = 0
     AND position('''image_plaza_generation'', -v_attempt.quote_credits' IN v_def) = 0 THEN
    RAISE EXCEPTION 'creator_reward_no_secondary: unexpected billing.settle_image_plaza_generation definition';
  END IF;

  v_def := replace(pg_get_functiondef('billing.charge_voice_usage(uuid,uuid,uuid,numeric,jsonb)'::regprocedure), E'\r\n', E'\n');
  IF position('creator-reward-no-secondary-v1' IN v_def) = 0
     AND position('''voice_usage'',p_audio_id::TEXT' IN v_def) = 0 THEN
    RAISE EXCEPTION 'creator_reward_no_secondary: unexpected billing.charge_voice_usage definition';
  END IF;

  v_def := replace(pg_get_functiondef('billing.grant_character_creator_reward(billing.usage_charges)'::regprocedure), E'\r\n', E'\n');
  IF position('creator-reward-no-secondary-v1' IN v_def) = 0
     AND position('v_reward := round(p_charge.charged_credits * (v_rule->>''rate'')::numeric, 1);' IN v_def) = 0 THEN
    RAISE EXCEPTION 'creator_reward_no_secondary: unexpected billing.grant_character_creator_reward definition';
  END IF;

  v_def := replace(pg_get_functiondef('billing.reverse_character_creator_reward(uuid)'::regprocedure), E'\r\n', E'\n');
  IF position('creator-reward-no-secondary-v1' IN v_def) = 0
     AND position('''creator_reward_reversal'',-v_recovered' IN v_def) = 0 THEN
    RAISE EXCEPTION 'creator_reward_no_secondary: unexpected billing.reverse_character_creator_reward definition';
  END IF;
END;
$guard$;

-- ── 1. 账本列扩展、一次性 O(N) 存量回填与约束 ──────────────────────────────────
DO $schema_and_backfill$
DECLARE
  v_is_initial boolean;
BEGIN
  v_is_initial := NOT EXISTS (
    SELECT 1
    FROM pg_attribute
    WHERE attrelid = 'billing.user_wallets'::regclass
      AND attname = 'creator_reward_credits'
      AND NOT attisdropped
  );

  ALTER TABLE billing.user_wallets
    ADD COLUMN IF NOT EXISTS creator_reward_credits numeric(14,1) NOT NULL DEFAULT 0;

  ALTER TABLE billing.wallet_ledger
    ADD COLUMN IF NOT EXISTS creator_reward_delta numeric(14,1) NOT NULL DEFAULT 0;

  ALTER TABLE billing.character_creator_rewards
    ADD COLUMN IF NOT EXISTS excluded_reward_credits numeric(14,1) NOT NULL DEFAULT 0;

  COMMENT ON COLUMN billing.user_wallets.creator_reward_credits IS
    'main_credits 中来自作者分成（creator_reward）且尚未消耗的水位；消费优先划扣该池，且该池扣费不参与二次作者分成（2026-12-16）';
  COMMENT ON COLUMN billing.wallet_ledger.creator_reward_delta IS
    '本笔流水对 user_wallets.creator_reward_credits 的有符号变动；供分成计提剔除与退款原路恢复（历史存量流水保持 0，已通过迁移一次性回填至钱包水位）';
  COMMENT ON COLUMN billing.character_creator_rewards.excluded_reward_credits IS
    '本轮玩家实扣 charged_amount 中因来自作者分成池而被剔除、不参与二次分成计提的星尘数';

  -- 仅在首次建列时按历史 wallet_ledger 时间序与“优先消耗分成池”规则做一次性 O(N) 回填；
  -- 重跑迁移不得再次回填以免覆盖迁移后新发生的消费。
  IF v_is_initial THEN
    WITH creators AS (
      SELECT DISTINCT user_id
      FROM billing.wallet_ledger
      WHERE entry_type = 'creator_reward' AND amount > 0
    ),
    tx AS (
      SELECT
        wl.user_id,
        wl.created_at,
        wl.id,
        CASE
          WHEN wl.entry_type = 'creator_reward' AND wl.amount > 0 THEN wl.amount
          WHEN wl.amount < 0 AND wl.entry_type <> 'bonus_merge' THEN wl.amount
          ELSE 0::numeric
        END AS d
      FROM billing.wallet_ledger wl
      JOIN creators c ON c.user_id = wl.user_id
      WHERE wl.entry_type <> 'bonus_merge'
    ),
    pref AS (
      SELECT
        user_id,
        created_at,
        id,
        SUM(d) OVER (
          PARTITION BY user_id
          ORDER BY created_at, id
          ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW
        ) AS p
      FROM tx
      WHERE d <> 0
    ),
    final_pool AS (
      SELECT
        user_id,
        GREATEST(
          0::numeric,
          (ARRAY_AGG(p ORDER BY created_at DESC, id DESC))[1] - LEAST(0::numeric, MIN(p))
        ) AS pool_credits
      FROM pref
      GROUP BY user_id
    )
    UPDATE billing.user_wallets w
    SET creator_reward_credits = LEAST(w.main_credits, round(fp.pool_credits, 1))
    FROM final_pool fp
    WHERE w.user_id = fp.user_id
      AND LEAST(w.main_credits, round(fp.pool_credits, 1)) > 0;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'billing.user_wallets'::regclass
      AND conname = 'user_wallets_creator_reward_credits_bounds_check'
  ) THEN
    ALTER TABLE billing.user_wallets
      ADD CONSTRAINT user_wallets_creator_reward_credits_bounds_check
      CHECK (creator_reward_credits >= (0)::numeric AND creator_reward_credits <= main_credits);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'billing.character_creator_rewards'::regclass
      AND conname = 'character_creator_rewards_excluded_credits_check'
  ) THEN
    ALTER TABLE billing.character_creator_rewards
      ADD CONSTRAINT character_creator_rewards_excluded_credits_check
      CHECK (excluded_reward_credits >= (0)::numeric AND excluded_reward_credits < charged_amount);
  END IF;

  ALTER TABLE billing.character_creator_rewards
    DROP CONSTRAINT IF EXISTS character_creator_rewards_check1;
  ALTER TABLE billing.character_creator_rewards
    ADD CONSTRAINT character_creator_rewards_check1
    CHECK (reward_amount = round(((charged_amount - excluded_reward_credits) * reward_rate), 1));
END;
$schema_and_backfill$;

-- ── 2. 钱包纵深防御触发器：未适配的直写扣费自动按优先划扣分成池夹紧 ────────────
CREATE OR REPLACE FUNCTION billing.clamp_creator_reward_credits()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  -- creator-reward-no-secondary-v1:
  -- 已适配的计费 RPC 显式更新 creator_reward_credits，由 CHECK 严格校验，不静默掩盖计算错误；
  -- 若未来有直写钱包只扣减了 main_credits（creator_reward_credits 未动），按“优先消耗分成池”同步扣减。
  IF TG_OP = 'UPDATE'
     AND NEW.main_credits < OLD.main_credits
     AND NEW.creator_reward_credits = OLD.creator_reward_credits
     AND OLD.creator_reward_credits > 0 THEN
    NEW.creator_reward_credits := GREATEST(
      0::numeric,
      OLD.creator_reward_credits - (OLD.main_credits - NEW.main_credits)
    );
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION billing.clamp_creator_reward_credits() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION billing.clamp_creator_reward_credits() TO postgres;

DROP TRIGGER IF EXISTS clamp_creator_reward_credits ON billing.user_wallets;
CREATE TRIGGER clamp_creator_reward_credits
  BEFORE UPDATE OF main_credits, creator_reward_credits ON billing.user_wallets
  FOR EACH ROW EXECUTE FUNCTION billing.clamp_creator_reward_credits();

-- ── 3. 赠送统一入口：仅 creator_reward 同步记入分成所得池 ─────────────────────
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
DECLARE
  v_reward_delta NUMERIC(14,1);
BEGIN
  -- creator-reward-no-secondary-v1
  IF p_user_id IS NULL OR p_credits IS NULL OR p_credits <= 0 THEN
    RAISE EXCEPTION 'grant_bonus_credits: credits must be positive (user=%, credits=%)', p_user_id, p_credits
      USING ERRCODE = '22023';
  END IF;
  IF p_entry_type IS NULL OR p_reference_type IS NULL THEN
    RAISE EXCEPTION 'grant_bonus_credits: entry_type and reference_type are required'
      USING ERRCODE = '22023';
  END IF;

  v_reward_delta := CASE WHEN p_entry_type = 'creator_reward' THEN round(p_credits, 1) ELSE 0 END;

  INSERT INTO billing.user_wallets (user_id)
  VALUES (p_user_id)
  ON CONFLICT (user_id) DO NOTHING;

  -- 2026-12-09 起不再发专项：所有赠送记入通用（main），所有功能都能用；
  -- 2026-12-16 起作者分成同步累加内部 creator_reward_credits 水位，消费优先划扣且不参与二次分成。
  UPDATE billing.user_wallets
  SET
    main_credits = billing.user_wallets.main_credits + p_credits,
    creator_reward_credits = billing.user_wallets.creator_reward_credits + v_reward_delta,
    updated_at = now()
  WHERE user_id = p_user_id
  RETURNING * INTO o_wallet;

  INSERT INTO billing.wallet_ledger (
    user_id, entry_type, amount, main_delta, bonus_delta, creator_reward_delta,
    balance_main, balance_bonus, reference_type, reference_id, metadata
  ) VALUES (
    p_user_id, p_entry_type, p_credits, p_credits, 0, v_reward_delta,
    o_wallet.main_credits, o_wallet.bonus_credits, p_reference_type, p_reference_id,
    COALESCE(p_metadata, '{}'::jsonb)
  )
  RETURNING id INTO o_ledger_id;
END;
$function$;

-- ── 4. 通用扣款入口：优先划扣分成所得池并记入流水 creator_reward_delta ─────────
CREATE OR REPLACE FUNCTION billing.apply_wallet_debit(
  p_user_id uuid,
  p_debit_key text,
  p_policy text,
  p_amount numeric,
  p_entry_type text,
  p_reference_type text,
  p_reference_id text,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_wallet billing.user_wallets;
  v_existing billing.wallet_ledger;
  v_amount NUMERIC(14,1);
  v_main NUMERIC(14,1);
  v_bonus NUMERIC(14,1);
  v_reward_pool NUMERIC(14,1);
  v_from_reward NUMERIC(14,1);
  v_ledger_id UUID;
  v_debit_key TEXT;
  v_reference_id TEXT;
BEGIN
  -- creator-reward-no-secondary-v1
  v_debit_key := btrim(COALESCE(p_debit_key, ''));
  v_reference_id := btrim(COALESCE(p_reference_id, v_debit_key));
  v_amount := round(COALESCE(p_amount, 0), 1);

  IF p_user_id IS NULL OR v_debit_key = '' OR v_reference_id = '' THEN
    RAISE EXCEPTION 'INVALID_AMOUNT'
      USING ERRCODE = 'P0001';
  END IF;
  IF v_amount <= 0 OR v_amount <> trunc(v_amount) THEN
    RAISE EXCEPTION 'INVALID_AMOUNT'
      USING ERRCODE = 'P0001';
  END IF;
  IF p_policy IS NULL OR p_policy NOT IN ('main_only', 'main_then_bonus') THEN
    RAISE EXCEPTION 'UNSUPPORTED_WALLET_POLICY'
      USING ERRCODE = 'P0001';
  END IF;
  IF p_entry_type IS NULL OR p_entry_type NOT IN ('chat_debit', 'image_generation', 'media_plaza_video_reserve', 'status_refresh', 'novel_unlock') THEN
    RAISE EXCEPTION 'INVALID_AMOUNT'
      USING ERRCODE = 'P0001';
  END IF;
  IF p_reference_type IS NULL OR btrim(p_reference_type) = '' THEN
    RAISE EXCEPTION 'INVALID_AMOUNT'
      USING ERRCODE = 'P0001';
  END IF;

  INSERT INTO billing.user_wallets (user_id)
  VALUES (p_user_id)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT *
  INTO v_wallet
  FROM billing.user_wallets
  WHERE user_id = p_user_id
  FOR UPDATE;

  -- 在扣除并发对话预留前保存真实表上的分成池水位。
  v_reward_pool := v_wallet.creator_reward_credits;

  SELECT *
  INTO v_existing
  FROM billing.wallet_ledger
  WHERE debit_key = v_debit_key;

  IF FOUND THEN
    IF v_existing.user_id IS DISTINCT FROM p_user_id THEN
      RAISE EXCEPTION 'INVALID_AMOUNT'
        USING ERRCODE = 'P0001';
    END IF;
    RETURN jsonb_build_object(
      'ok', true,
      'status', 'already_debited',
      'debit_key', v_debit_key,
      'ledger_id', v_existing.id,
      'wallet', to_jsonb(v_wallet),
      'split', jsonb_build_object(
        'policy', p_policy,
        'main_credits', abs(v_existing.main_delta),
        'bonus_credits', abs(v_existing.bonus_delta),
        'total_credits', abs(v_existing.amount)
      )
    );
  END IF;

  -- chat-wallet-reservation-v1: other consumers cannot spend this round's hold.
  SELECT v_wallet.main_credits-COALESCE(sum(u.reserved_main_credits),0),
    v_wallet.bonus_credits-COALESCE(sum(u.reserved_bonus_credits),0)
    INTO v_wallet.main_credits,v_wallet.bonus_credits
    FROM billing.usage_charges u WHERE u.user_id=p_user_id
      AND (u.reserved_main_credits>0 OR u.reserved_bonus_credits>0)
      AND NOT (p_entry_type='chat_debit' AND u.id::text=v_debit_key);
  UPDATE billing.usage_charges SET reserved_main_credits=0,reserved_bonus_credits=0
    WHERE user_id=p_user_id AND id::text=v_debit_key AND p_entry_type='chat_debit'
      AND (reserved_main_credits>0 OR reserved_bonus_credits>0);
  IF p_policy = 'main_only' THEN
    IF v_wallet.main_credits < v_amount THEN
      RAISE EXCEPTION 'MAIN_CREDITS_INSUFFICIENT'
        USING ERRCODE = 'P0001';
    END IF;
    v_main := v_amount;
    v_bonus := 0;
  ELSE
    IF (v_wallet.main_credits + v_wallet.bonus_credits) < v_amount THEN
      RAISE EXCEPTION 'TOTAL_CREDITS_INSUFFICIENT'
        USING ERRCODE = 'P0001';
    END IF;
    v_bonus := LEAST(v_wallet.bonus_credits, v_amount);
    v_main := v_amount - v_bonus;
  END IF;

  IF v_main + v_bonus <> v_amount THEN
    RAISE EXCEPTION 'INVALID_WALLET_SPLIT'
      USING ERRCODE = 'P0001';
  END IF;

  -- 优先消耗分成所得池：因 0 <= v_reward_pool <= 原 main_credits 且 v_main <= 原 main_credits，
  -- 更新后 0 <= creator_reward_credits <= 新 main_credits 恒成立。
  v_from_reward := LEAST(v_reward_pool, v_main);

  BEGIN
    UPDATE billing.user_wallets
    SET
      main_credits = billing.user_wallets.main_credits - v_main,
      bonus_credits = billing.user_wallets.bonus_credits - v_bonus,
      creator_reward_credits = billing.user_wallets.creator_reward_credits - v_from_reward,
      updated_at = now()
    WHERE user_id = p_user_id
    RETURNING * INTO v_wallet;

    INSERT INTO billing.wallet_ledger (
      user_id,
      entry_type,
      amount,
      main_delta,
      bonus_delta,
      creator_reward_delta,
      balance_main,
      balance_bonus,
      reference_type,
      reference_id,
      metadata,
      debit_key
    ) VALUES (
      p_user_id,
      p_entry_type,
      -v_amount,
      -v_main,
      -v_bonus,
      -v_from_reward,
      v_wallet.main_credits,
      v_wallet.bonus_credits,
      btrim(p_reference_type),
      v_reference_id,
      COALESCE(p_metadata, '{}'::jsonb) || jsonb_build_object(
        'policy', p_policy,
        'debit_key', v_debit_key
      ),
      v_debit_key
    )
    RETURNING id INTO v_ledger_id;
  EXCEPTION
    WHEN unique_violation THEN
      SELECT *
      INTO v_existing
      FROM billing.wallet_ledger
      WHERE debit_key = v_debit_key;
      IF NOT FOUND OR v_existing.user_id IS DISTINCT FROM p_user_id THEN
        RAISE EXCEPTION 'INVALID_AMOUNT'
          USING ERRCODE = 'P0001';
      END IF;
      SELECT * INTO v_wallet FROM billing.user_wallets WHERE user_id = p_user_id;
      RETURN jsonb_build_object(
        'ok', true,
        'status', 'already_debited',
        'debit_key', v_debit_key,
        'ledger_id', v_existing.id,
        'wallet', to_jsonb(v_wallet),
        'split', jsonb_build_object(
          'policy', p_policy,
          'main_credits', abs(v_existing.main_delta),
          'bonus_credits', abs(v_existing.bonus_delta),
          'total_credits', abs(v_existing.amount)
        )
      );
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'debited',
    'debit_key', v_debit_key,
    'ledger_id', v_ledger_id,
    'wallet', to_jsonb(v_wallet),
    'split', jsonb_build_object(
      'policy', p_policy,
      'main_credits', v_main,
      'bonus_credits', v_bonus,
      'total_credits', v_amount
    )
  );
END;
$function$;

-- ── 5. 通用退款入口：按原扣款流水的 creator_reward_delta 原路恢复分成池 ───────
CREATE OR REPLACE FUNCTION billing.refund_wallet_debit(
  p_refund_key text,
  p_debit_key text,
  p_reason text DEFAULT NULL::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_refund_key TEXT;
  v_debit_key TEXT;
  v_debit billing.wallet_ledger;
  v_existing billing.wallet_refunds;
  v_wallet billing.user_wallets;
  v_main NUMERIC(14,1);
  v_bonus NUMERIC(14,1);
  v_total NUMERIC(14,1);
  v_reward_restore NUMERIC(14,1);
  v_refund_ledger_id UUID;
BEGIN
  -- creator-reward-no-secondary-v1
  v_refund_key := btrim(COALESCE(p_refund_key, ''));
  v_debit_key := btrim(COALESCE(p_debit_key, ''));
  IF v_refund_key = '' OR v_debit_key = '' THEN
    RAISE EXCEPTION 'INVALID_AMOUNT'
      USING ERRCODE = 'P0001';
  END IF;

  SELECT *
  INTO v_existing
  FROM billing.wallet_refunds
  WHERE refund_key = v_refund_key;

  IF FOUND THEN
    SELECT *
    INTO v_debit
    FROM billing.wallet_ledger
    WHERE id = v_existing.debit_ledger_id;
    IF NOT FOUND OR v_debit.debit_key IS DISTINCT FROM v_debit_key THEN
      RAISE EXCEPTION 'INVALID_AMOUNT'
        USING ERRCODE = 'P0001';
    END IF;
    SELECT * INTO v_wallet FROM billing.user_wallets WHERE user_id = v_existing.user_id;
    RETURN jsonb_build_object(
      'ok', true,
      'status', 'already_refunded',
      'refund_key', v_refund_key,
      'debit_key', v_debit_key,
      'refund_id', v_existing.refund_key,
      'ledger_id', v_existing.refund_ledger_id,
      'wallet', to_jsonb(v_wallet),
      'split', jsonb_build_object(
        'main_credits', v_existing.main_amount,
        'bonus_credits', v_existing.bonus_amount,
        'total_credits', v_existing.total_amount
      )
    );
  END IF;

  SELECT *
  INTO v_debit
  FROM billing.wallet_ledger
  WHERE debit_key = v_debit_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_AMOUNT'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT *
  INTO v_existing
  FROM billing.wallet_refunds
  WHERE debit_ledger_id = v_debit.id;

  IF FOUND THEN
    SELECT * INTO v_wallet FROM billing.user_wallets WHERE user_id = v_existing.user_id;
    RETURN jsonb_build_object(
      'ok', true,
      'status', 'already_refunded',
      'refund_key', v_refund_key,
      'debit_key', v_debit_key,
      'refund_id', v_existing.refund_key,
      'ledger_id', v_existing.refund_ledger_id,
      'wallet', to_jsonb(v_wallet),
      'split', jsonb_build_object(
        'main_credits', v_existing.main_amount,
        'bonus_credits', v_existing.bonus_amount,
        'total_credits', v_existing.total_amount
      )
    );
  END IF;

  IF v_debit.amount >= 0 OR v_debit.main_delta > 0 OR v_debit.bonus_delta > 0 THEN
    RAISE EXCEPTION 'INVALID_WALLET_SPLIT'
      USING ERRCODE = 'P0001';
  END IF;
  IF v_debit.main_delta + v_debit.bonus_delta <> v_debit.amount THEN
    RAISE EXCEPTION 'INVALID_WALLET_SPLIT'
      USING ERRCODE = 'P0001';
  END IF;

  v_main := abs(v_debit.main_delta);
  v_bonus := abs(v_debit.bonus_delta);
  v_total := v_main + v_bonus;
  IF v_total <= 0 OR v_total <> abs(v_debit.amount) THEN
    RAISE EXCEPTION 'INVALID_AMOUNT'
      USING ERRCODE = 'P0001';
  END IF;

  -- 2026-12-09 起不再有专项：退款一律退回通用（main）；
  -- 2026-12-16 起原扣款划扣的分成池份额原路退回 creator_reward_credits，防止扣款再退款洗白。
  v_main := v_total;
  v_bonus := 0;
  v_reward_restore := LEAST(v_main, GREATEST(-COALESCE(v_debit.creator_reward_delta, 0), 0));

  INSERT INTO billing.user_wallets (user_id)
  VALUES (v_debit.user_id)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT *
  INTO v_wallet
  FROM billing.user_wallets
  WHERE user_id = v_debit.user_id
  FOR UPDATE;

  BEGIN
    UPDATE billing.user_wallets
    SET
      main_credits = v_main + billing.user_wallets.main_credits,
      bonus_credits = v_bonus + billing.user_wallets.bonus_credits,
      creator_reward_credits = v_reward_restore + billing.user_wallets.creator_reward_credits,
      updated_at = now()
    WHERE user_id = v_debit.user_id
    RETURNING * INTO v_wallet;

    INSERT INTO billing.wallet_ledger (
      user_id,
      entry_type,
      amount,
      main_delta,
      bonus_delta,
      creator_reward_delta,
      balance_main,
      balance_bonus,
      reference_type,
      reference_id,
      metadata
    ) VALUES (
      v_debit.user_id,
      'refund',
      v_total,
      v_main,
      v_bonus,
      v_reward_restore,
      v_wallet.main_credits,
      v_wallet.bonus_credits,
      'wallet_refund',
      v_refund_key,
      jsonb_build_object(
        'debit_key', v_debit_key,
        'refund_of', v_debit.id,
        'reason', p_reason
      )
    )
    RETURNING id INTO v_refund_ledger_id;

    INSERT INTO billing.wallet_refunds (
      refund_key,
      debit_ledger_id,
      refund_ledger_id,
      user_id,
      main_amount,
      bonus_amount,
      total_amount,
      reason
    ) VALUES (
      v_refund_key,
      v_debit.id,
      v_refund_ledger_id,
      v_debit.user_id,
      v_main,
      v_bonus,
      v_total,
      p_reason
    );
  EXCEPTION
    WHEN unique_violation THEN
      SELECT *
      INTO v_existing
      FROM billing.wallet_refunds
      WHERE debit_ledger_id = v_debit.id OR refund_key = v_refund_key
      LIMIT 1;
      IF NOT FOUND THEN
        RAISE;
      END IF;
      SELECT * INTO v_wallet FROM billing.user_wallets WHERE user_id = v_existing.user_id;
      RETURN jsonb_build_object(
        'ok', true,
        'status', 'already_refunded',
        'refund_key', v_existing.refund_key,
        'debit_key', v_debit_key,
        'refund_id', v_existing.refund_key,
        'ledger_id', v_existing.refund_ledger_id,
        'wallet', to_jsonb(v_wallet),
        'split', jsonb_build_object(
          'main_credits', v_existing.main_amount,
          'bonus_credits', v_existing.bonus_amount,
          'total_credits', v_existing.total_amount
        )
      );
  END;

  RETURN jsonb_build_object(
    'ok', true,
    'status', 'refunded',
    'refund_key', v_refund_key,
    'debit_key', v_debit_key,
    'ledger_id', v_refund_ledger_id,
    'wallet', to_jsonb(v_wallet),
    'split', jsonb_build_object(
      'main_credits', v_main,
      'bonus_credits', v_bonus,
      'total_credits', v_total
    )
  );
END;
$function$;

-- ── 6. 历史 usage 对账补扣/多扣返还：同步维护分成池 ──────────────────────────
CREATE OR REPLACE FUNCTION billing.reconcile_llm_usage(
  p_charge_key uuid,
  p_usage_cost_usd numeric,
  p_calculated_amount numeric,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  -- creator-reward-no-secondary-v1
  -- db reorg 6b-1c: reads and writes billing.usage_charges; only rows with a charge detail can be reconciled.
  v_charge billing.usage_charges;
  v_wallet billing.user_wallets;
  v_markup NUMERIC;
  v_target NUMERIC(14,1);
  v_delta NUMERIC(14,1);
  v_applied NUMERIC(14,1) := 0;
  v_bonus NUMERIC(14,1) := 0;
  v_main NUMERIC(14,1) := 0;
  v_from_reward NUMERIC(14,1) := 0;
  v_reward_restore NUMERIC(14,1) := 0;
  v_net_bonus_debit NUMERIC(14,1);
  v_net_main_debit NUMERIC(14,1);
  v_net_reward_debit NUMERIC(14,1);
  v_metadata JSONB;
BEGIN
  -- chat-balance-terminal-v1
  PERFORM 1 FROM billing.usage_charges WHERE id=p_charge_key FOR UPDATE;
  BEGIN
  SELECT * INTO v_charge
  FROM billing.usage_charges
  WHERE id = p_charge_key AND kind = 'chat_text' AND quote ? 'charge'
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'LLM usage charge not found: %', p_charge_key
      USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_wallet
  FROM billing.user_wallets
  WHERE user_id = v_charge.user_id
  FOR UPDATE;

  IF v_charge.status='failed' AND v_charge.settled_at IS NOT NULL THEN
    RETURN jsonb_build_object('reconcile_status','failed','wallet',to_jsonb(v_wallet),
      'charge',billing.chat_charge_json(v_charge));
  END IF;
  v_markup := (v_charge.quote -> 'charge' ->> 'model_markup')::NUMERIC;
  v_target := CASE
    WHEN v_markup = 0 THEN 0
    ELSE round(GREATEST(COALESCE(p_calculated_amount, 0), 0), 1)
  END;
  v_delta := v_target - v_charge.charged_credits;

  IF v_delta>0 AND v_wallet.main_credits+v_wallet.bonus_credits<v_delta THEN
    RAISE EXCEPTION 'TOTAL_CREDITS_INSUFFICIENT' USING ERRCODE='P0001';
  END IF;
  IF v_delta > 0 THEN
    v_applied := LEAST(v_delta, v_wallet.main_credits + v_wallet.bonus_credits);
    v_bonus := LEAST(v_wallet.bonus_credits, v_applied);
    v_main := v_applied - v_bonus;
    v_from_reward := LEAST(v_wallet.creator_reward_credits, v_main);
    IF v_applied > 0 THEN
      UPDATE billing.user_wallets
      SET bonus_credits = bonus_credits - v_bonus,
          main_credits = main_credits - v_main,
          creator_reward_credits = creator_reward_credits - v_from_reward,
          updated_at = now()
      WHERE user_id = v_charge.user_id
      RETURNING * INTO v_wallet;

      INSERT INTO billing.wallet_ledger(
        user_id, entry_type, amount, main_delta, bonus_delta, creator_reward_delta,
        balance_main, balance_bonus, reference_type, reference_id, metadata
      ) VALUES (
        v_charge.user_id, 'adjustment', -v_applied, -v_main, -v_bonus, -v_from_reward,
        v_wallet.main_credits, v_wallet.bonus_credits,
        'llm_usage', v_charge.id::TEXT,
        COALESCE(p_metadata, '{}'::JSONB) || jsonb_build_object(
          'reason', 'late_usage_reconcile', 'target_amount', v_target
        )
      );
    END IF;
  ELSIF v_delta < 0 THEN
    v_applied := -v_delta;
    SELECT
      GREATEST(-COALESCE(sum(main_delta), 0), 0),
      GREATEST(-COALESCE(sum(bonus_delta), 0), 0),
      GREATEST(-COALESCE(sum(creator_reward_delta), 0), 0)
    INTO v_net_main_debit, v_net_bonus_debit, v_net_reward_debit
    FROM billing.wallet_ledger
    WHERE reference_type = 'llm_usage'
      AND reference_id = v_charge.id::TEXT;

    v_bonus := 0; -- 2026-12-09 起不再有专项：多扣返还一律退回通用。
    v_main := v_applied - v_bonus;
    v_reward_restore := LEAST(v_main, v_net_reward_debit);
    UPDATE billing.user_wallets
    SET bonus_credits = v_bonus + billing.user_wallets.bonus_credits,
        main_credits = v_main + billing.user_wallets.main_credits,
        creator_reward_credits = v_reward_restore + billing.user_wallets.creator_reward_credits,
        updated_at = now()
    WHERE user_id = v_charge.user_id
    RETURNING * INTO v_wallet;

    INSERT INTO billing.wallet_ledger(
      user_id, entry_type, amount, main_delta, bonus_delta, creator_reward_delta,
      balance_main, balance_bonus, reference_type, reference_id, metadata
    ) VALUES (
      v_charge.user_id, 'refund', v_applied, v_main, v_bonus, v_reward_restore,
      v_wallet.main_credits, v_wallet.bonus_credits,
      'llm_usage', v_charge.id::TEXT,
      COALESCE(p_metadata, '{}'::JSONB) || jsonb_build_object(
        'reason', 'late_usage_reconcile', 'target_amount', v_target
      )
    );
    v_applied := -v_applied;
  END IF;

  v_metadata := COALESCE(v_charge.quote -> 'charge' -> 'metadata', '{}'::JSONB) || COALESCE(p_metadata, '{}'::JSONB);
  UPDATE billing.usage_charges
  SET charged_credits = charged_credits + v_applied,
      status = CASE
        WHEN v_markup = 0 THEN 'free'
        WHEN charged_credits + v_applied = v_target THEN 'reconciled'
        ELSE 'partial'
      END,
      billing_mode = COALESCE(v_metadata ->> 'billing_mode', billing_mode),
      quote = quote || jsonb_build_object('charge', (quote -> 'charge') || jsonb_build_object(
        'calculated_amount', v_target,
        'fallback_used', false,
        'metadata', v_metadata,
        'reconciled_at', now())),
      updated_at = now()
  WHERE id = v_charge.id
  RETURNING * INTO v_charge;

  RETURN jsonb_build_object(
    'reconcile_status', v_charge.status,
    'wallet', to_jsonb(v_wallet),
    'charge', billing.chat_charge_json(v_charge)
  );
  EXCEPTION WHEN SQLSTATE 'P0001' THEN
    IF SQLERRM NOT IN ('MAIN_CREDITS_INSUFFICIENT','TOTAL_CREDITS_INSUFFICIENT') THEN RAISE; END IF;
    PERFORM billing.fail_chat_charge_for_balance(p_charge_key,SQLERRM);
    RETURN jsonb_build_object('charge_status','insufficient_balance','error_code',SQLERRM);
  END;
END
$function$;

-- ── 7. 生图广场与旧语音直扣钱包路径：同步优先划扣分成所得池 ───────────────────
CREATE OR REPLACE FUNCTION billing.settle_image_plaza_generation(
  p_attempt_id uuid,
  p_user_id uuid,
  p_artifacts jsonb
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  -- creator-reward-no-secondary-v1
  v_attempt media_plaza.image_plaza_attempts%ROWTYPE;
  v_wallet billing.user_wallets%ROWTYPE;
  v_item JSONB;
  v_bonus NUMERIC(14,1);
  v_main NUMERIC(14,1);
  v_from_reward NUMERIC(14,1);
  v_ledger UUID;
BEGIN
  SELECT * INTO v_attempt
  FROM media_plaza.image_plaza_attempts
  WHERE id = p_attempt_id
  FOR UPDATE;
  IF NOT FOUND OR v_attempt.user_id <> p_user_id THEN
    RAISE EXCEPTION 'attempt not found or owner mismatch' USING ERRCODE = '42501';
  END IF;
  IF v_attempt.debit_ledger_id IS NOT NULL THEN
    RETURN jsonb_build_object('status', 'already_settled', 'ledger_id', v_attempt.debit_ledger_id);
  END IF;
  IF v_attempt.status NOT IN ('leased', 'generating', 'storing') THEN
    RAISE EXCEPTION 'attempt is not settleable' USING ERRCODE = '55000';
  END IF;
  IF jsonb_typeof(p_artifacts) <> 'array' OR jsonb_array_length(p_artifacts) NOT BETWEEN 1 AND 3 THEN
    RAISE EXCEPTION 'one to three stored artifacts are required' USING ERRCODE = '22023';
  END IF;

  INSERT INTO billing.user_wallets(user_id) VALUES (p_user_id) ON CONFLICT(user_id) DO NOTHING;
  SELECT * INTO v_wallet FROM billing.user_wallets WHERE user_id = p_user_id FOR UPDATE;
  IF v_wallet.main_credits + v_wallet.bonus_credits < v_attempt.quote_credits THEN
    UPDATE media_plaza.image_plaza_attempts
    SET status = 'failed', error_code = 'image_plaza_insufficient_balance', completed_at = now(), updated_at = now()
    WHERE id = p_attempt_id;
    RETURN jsonb_build_object('status', 'insufficient_balance');
  END IF;

  v_bonus := LEAST(v_wallet.bonus_credits, v_attempt.quote_credits);
  v_main := v_attempt.quote_credits - v_bonus;
  v_from_reward := LEAST(v_wallet.creator_reward_credits, v_main);
  UPDATE billing.user_wallets
  SET bonus_credits = bonus_credits - v_bonus,
      main_credits = main_credits - v_main,
      creator_reward_credits = creator_reward_credits - v_from_reward,
      updated_at = now()
  WHERE user_id = p_user_id
  RETURNING * INTO v_wallet;

  INSERT INTO billing.wallet_ledger(
    user_id, entry_type, amount, main_delta, bonus_delta, creator_reward_delta, balance_main, balance_bonus,
    reference_type, reference_id, metadata
  ) VALUES (
    p_user_id, 'image_plaza_generation', -v_attempt.quote_credits, -v_main, -v_bonus, -v_from_reward,
    v_wallet.main_credits, v_wallet.bonus_credits,
    'image_plaza_generation', p_attempt_id::TEXT,
    jsonb_build_object('conversation_id', v_attempt.conversation_id, 'model_id', v_attempt.model_id,
      'mode', v_attempt.mode, 'aspect_ratio', v_attempt.aspect_ratio,
      'resolution', v_attempt.resolution, 'reasoning', v_attempt.reasoning,
      'auto_optimize', v_attempt.auto_optimize)
  ) RETURNING id INTO v_ledger;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_artifacts)
  LOOP
    INSERT INTO media_plaza.image_plaza_artifacts(
      attempt_id, position, storage_path, mime_type, byte_size, width, height
    ) VALUES (
      p_attempt_id, (v_item->>'position')::SMALLINT, v_item->>'storage_path',
      v_item->>'mime_type', (v_item->>'byte_size')::INTEGER,
      (v_item->>'width')::INTEGER, (v_item->>'height')::INTEGER
    );
  END LOOP;

  UPDATE media_plaza.image_plaza_attempts
  SET status = 'ready', debit_ledger_id = v_ledger, credits_charged = quote_credits,
      charged_at = now(), completed_at = now(), lease_owner = NULL, lease_expires_at = NULL,
      error_code = NULL, updated_at = now()
  WHERE id = p_attempt_id;

  UPDATE media_plaza.image_plaza_messages
  SET content = '生成完成'
  WHERE id = v_attempt.assistant_message_id;
  UPDATE media_plaza.image_plaza_conversations
  SET updated_at = now() WHERE id = v_attempt.conversation_id;
  RETURN jsonb_build_object('status', 'settled', 'ledger_id', v_ledger);
END;
$function$;

CREATE OR REPLACE FUNCTION billing.charge_voice_usage(
  p_charge_key uuid,
  p_user_id uuid,
  p_audio_id uuid,
  p_amount numeric,
  p_metadata jsonb DEFAULT '{}'::jsonb
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  -- creator-reward-no-secondary-v1
  v_audio experience.chat_message_audio;
  v_wallet billing.user_wallets;
  v_amount NUMERIC(14,1) := round(GREATEST(COALESCE(p_amount, 0), 0), 1);
  v_available NUMERIC(14,1);
  v_bonus NUMERIC(14,1);
  v_main NUMERIC(14,1);
  v_from_reward NUMERIC(14,1);
  v_ledger UUID;
BEGIN
  IF p_charge_key IS NULL OR p_audio_id IS NULL OR p_charge_key <> p_audio_id
     OR p_user_id IS NULL OR v_amount <= 0 THEN
    RAISE EXCEPTION 'invalid voice usage charge input' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_audio FROM experience.chat_message_audio
  WHERE id = p_audio_id FOR UPDATE;
  IF NOT FOUND OR v_audio.user_id <> p_user_id THEN
    RAISE EXCEPTION 'voice attempt not found or owner mismatch' USING ERRCODE = '42501';
  END IF;
  IF v_audio.debit_ledger_id IS NOT NULL THEN
    SELECT * INTO v_wallet FROM billing.user_wallets WHERE user_id = p_user_id;
    RETURN jsonb_build_object('charge_status','already_charged','wallet',to_jsonb(v_wallet),
      'ledger_id',v_audio.debit_ledger_id);
  END IF;
  IF v_audio.status <> 'pending' THEN
    RAISE EXCEPTION 'voice attempt is not pending' USING ERRCODE = '55000';
  END IF;

  INSERT INTO billing.user_wallets(user_id) VALUES(p_user_id) ON CONFLICT(user_id) DO NOTHING;
  SELECT * INTO v_wallet FROM billing.user_wallets WHERE user_id = p_user_id FOR UPDATE;
  v_available := v_wallet.main_credits + v_wallet.bonus_credits;
  IF v_available < v_amount THEN
    RETURN jsonb_build_object('charge_status','insufficient_balance','wallet',to_jsonb(v_wallet),
      'required',v_amount,'available',v_available);
  END IF;

  v_bonus := LEAST(v_wallet.bonus_credits, v_amount);
  v_main := v_amount - v_bonus;
  v_from_reward := LEAST(v_wallet.creator_reward_credits, v_main);
  UPDATE billing.user_wallets SET bonus_credits=bonus_credits-v_bonus,
    main_credits=main_credits-v_main,
    creator_reward_credits=creator_reward_credits-v_from_reward,
    updated_at=now()
  WHERE user_id=p_user_id RETURNING * INTO v_wallet;

  INSERT INTO billing.wallet_ledger(user_id,entry_type,amount,main_delta,bonus_delta,creator_reward_delta,
    balance_main,balance_bonus,reference_type,reference_id,metadata)
  VALUES(p_user_id,'chat_debit',-v_amount,-v_main,-v_bonus,-v_from_reward,v_wallet.main_credits,
    v_wallet.bonus_credits,'voice_usage',p_audio_id::TEXT,COALESCE(p_metadata,'{}'::JSONB))
  RETURNING id INTO v_ledger;

  UPDATE experience.chat_message_audio SET is_active=false, updated_at=now()
  WHERE message_id=v_audio.message_id AND is_active=true AND id<>p_audio_id;

  UPDATE experience.chat_message_audio SET status='ready', is_active=true,
    spoken_text=COALESCE(p_metadata->>'spoken_text', spoken_text),
    spoken_chars=char_length(COALESCE(p_metadata->>'spoken_text', spoken_text, '')),
    storage_path=COALESCE(p_metadata->>'storage_path', storage_path),
    audio_url=COALESCE(p_metadata->>'audio_url', audio_url),
    duration_ms=COALESCE(NULLIF(p_metadata->>'duration_ms','')::INTEGER, duration_ms),
    error_code=NULL,
    credits_charged=v_amount, debit_ledger_id=v_ledger, charged_at=now(), updated_at=now()
  WHERE id=p_audio_id;

  RETURN jsonb_build_object('charge_status','charged','wallet',to_jsonb(v_wallet),'ledger_id',v_ledger);
END;
$function$;

-- ── 8. 作者分成发放与撤回：剔除分成池扣额，撤回时优先扣减作者分成池 ───────────
CREATE OR REPLACE FUNCTION billing.grant_character_creator_reward(p_charge billing.usage_charges)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  -- creator-reward-no-secondary-v1
  v_rule jsonb;
  v_creator uuid;
  v_debit_reward_delta numeric(14,1);
  v_excluded numeric(14,1);
  v_eligible numeric(14,1);
  v_reward numeric(14,1);
  v_offset numeric(14,1);
  v_credit numeric(14,1);
  v_debt numeric(14,1);
  v_ledger uuid;
  v_metadata jsonb;
BEGIN
  -- db reorg 6b-1c: the charge detail lives in usage_charges.quote.charge; same rules as the llm_usage_charges overload.
  v_metadata := p_charge.quote->'charge'->'metadata';
  v_rule := v_metadata->'creator_reward';
  IF v_rule IS NULL OR p_charge.charged_credits <= 0
    OR p_charge.status IN ('pending','free','failed')
    OR v_metadata->>'business_status' = 'refunded' THEN RETURN; END IF;
  v_creator := (v_rule->>'creator_user_id')::uuid;
  IF v_creator = p_charge.user_id THEN RETURN; END IF;
  -- Called only by the final charge branch; an archived or duplicate charge
  -- returns earlier and cannot recreate grants after detail retention.
  IF EXISTS(SELECT 1 FROM billing.character_creator_rewards WHERE charge_key=p_charge.id) THEN RETURN; END IF;

  -- 剔除本轮扣费中来自作者分成所得池的部分，防止分成星尘二次/循环套娃分成。
  v_excluded := 0;
  IF p_charge.debit_ledger_id IS NOT NULL THEN
    SELECT LEAST(p_charge.charged_credits, GREATEST(-COALESCE(wl.creator_reward_delta, 0), 0))
      INTO v_debit_reward_delta
    FROM billing.wallet_ledger wl
    WHERE wl.id = p_charge.debit_ledger_id;
    v_excluded := COALESCE(v_debit_reward_delta, 0);
  END IF;

  v_eligible := p_charge.charged_credits - v_excluded;
  IF v_eligible <= 0 THEN RETURN; END IF;

  v_reward := round(v_eligible * (v_rule->>'rate')::numeric, 1);
  IF v_reward <= 0 THEN RETURN; END IF;

  INSERT INTO billing.character_creator_reward_balances(creator_user_id)
    VALUES(v_creator) ON CONFLICT(creator_user_id) DO NOTHING;
  SELECT outstanding_debt INTO v_debt FROM billing.character_creator_reward_balances
    WHERE creator_user_id=v_creator FOR UPDATE;
  v_offset := least(v_debt, v_reward);
  v_credit := v_reward-v_offset;
  UPDATE billing.character_creator_reward_balances
    SET outstanding_debt=outstanding_debt-v_offset, updated_at=now()
    WHERE creator_user_id=v_creator;
  IF v_credit > 0 THEN
    SELECT o_ledger_id INTO v_ledger FROM billing.grant_bonus_credits(
      v_creator, v_credit, 'creator_reward', 'llm_creator_reward', p_charge.id::text,
      jsonb_build_object('charge_key',p_charge.id,'character_id',v_rule->>'character_id',
        'charged_amount',p_charge.charged_credits,'reward_amount',v_reward,
        'debt_offset_amount',v_offset,'policy_version',1));
  END IF;
  INSERT INTO billing.character_creator_rewards(charge_key, character_id, creator_user_id,
    payer_user_id, charged_amount, excluded_reward_credits, reward_rate, reward_amount,
    debt_offset_amount, credited_amount, grant_ledger_id)
  VALUES(p_charge.id,(v_rule->>'character_id')::uuid,v_creator,p_charge.user_id,
    p_charge.charged_credits,v_excluded,0.4,v_reward,v_offset,v_credit,v_ledger);
END
$function$;

CREATE OR REPLACE FUNCTION billing.reverse_character_creator_reward(p_charge_key uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  -- creator-reward-no-secondary-v1
  r billing.character_creator_rewards;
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
    v_from_reward := least(w.creator_reward_credits, v_from_main);
    UPDATE billing.user_wallets SET bonus_credits=bonus_credits-v_from_bonus,
      main_credits=main_credits-v_from_main,
      creator_reward_credits=creator_reward_credits-v_from_reward,
      updated_at=now()
      WHERE user_id=r.creator_user_id RETURNING * INTO w;
    INSERT INTO billing.wallet_ledger(user_id,entry_type,amount,main_delta,bonus_delta,
      creator_reward_delta,balance_main,balance_bonus,reference_type,reference_id,metadata)
    VALUES(r.creator_user_id,'creator_reward_reversal',-v_recovered,-v_from_main,-v_from_bonus,
      -v_from_reward,w.main_credits,w.bonus_credits,'llm_creator_reward',p_charge_key::text,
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

-- ── 9. 函数权限保持与生产一致 ─────────────────────────────────────────────────
REVOKE ALL ON FUNCTION billing.grant_bonus_credits(uuid,numeric,text,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION billing.grant_bonus_credits(uuid,numeric,text,text,text,jsonb) TO service_role;

REVOKE ALL ON FUNCTION billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb) TO service_role;

REVOKE ALL ON FUNCTION billing.refund_wallet_debit(text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION billing.refund_wallet_debit(text,text,text) TO service_role;

REVOKE ALL ON FUNCTION billing.reconcile_llm_usage(uuid,numeric,numeric,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION billing.reconcile_llm_usage(uuid,numeric,numeric,jsonb) TO service_role;

REVOKE ALL ON FUNCTION billing.settle_image_plaza_generation(uuid,uuid,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION billing.settle_image_plaza_generation(uuid,uuid,jsonb) TO service_role;

REVOKE ALL ON FUNCTION billing.charge_voice_usage(uuid,uuid,uuid,numeric,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION billing.charge_voice_usage(uuid,uuid,uuid,numeric,jsonb) TO service_role;

REVOKE ALL ON FUNCTION billing.grant_character_creator_reward(billing.usage_charges) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION billing.grant_character_creator_reward(billing.usage_charges) TO postgres;

REVOKE ALL ON FUNCTION billing.reverse_character_creator_reward(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION billing.reverse_character_creator_reward(uuid) TO postgres;

-- ── 10. 末尾自检（不变量与最小权限断言） ──────────────────────────────────────
DO $verify$
DECLARE
  v_bad_wallets bigint;
BEGIN
  SELECT count(*) INTO v_bad_wallets
  FROM billing.user_wallets
  WHERE creator_reward_credits < 0
     OR creator_reward_credits > main_credits;
  IF v_bad_wallets > 0 THEN
    RAISE EXCEPTION 'creator_reward_no_secondary: % wallet(s) violate creator_reward_credits bounds', v_bad_wallets;
  END IF;

  IF has_function_privilege('service_role', 'billing.grant_character_creator_reward(billing.usage_charges)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'billing.grant_character_creator_reward(billing.usage_charges)', 'EXECUTE')
     OR has_function_privilege('anon', 'billing.grant_character_creator_reward(billing.usage_charges)', 'EXECUTE')
     OR has_function_privilege('service_role', 'billing.reverse_character_creator_reward(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'creator_reward_no_secondary: internal creator reward helpers must remain postgres-only';
  END IF;
END;
$verify$;

COMMIT;
