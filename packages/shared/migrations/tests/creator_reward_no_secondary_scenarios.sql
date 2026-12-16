-- 20261216_creator_reward_no_secondary.sql 迁移后的全链路资金与权限断言。
DO $$
DECLARE
  u1 uuid := '00000000-0000-4000-8000-000000000001'; -- Author A
  u2 uuid := '00000000-0000-4000-8000-000000000002'; -- Author B (owns card_b)
  u3 uuid := '00000000-0000-4000-8000-000000000003'; -- Author C (owns card_c)
  u4 uuid := '00000000-0000-4000-8000-000000000004'; -- Player D
  u5 uuid := '00000000-0000-4000-8000-000000000005'; -- Author E
  card_b uuid := 'b0000000-0000-4000-8000-000000000002';
  card_c uuid := 'c0000000-0000-4000-8000-000000000003';

  chg_full_reward uuid := '11111111-0000-4000-8000-000000000001';
  chg_mixed_pool  uuid := '11111111-0000-4000-8000-000000000002';
  chg_normal_user uuid := '11111111-0000-4000-8000-000000000003';
  chg_reconcile   uuid := '11111111-0000-4000-8000-000000000004';
  chg_after_drain uuid := '11111111-0000-4000-8000-000000000005';
  chg_u1_hold     uuid := '11111111-0000-4000-8000-000000000006';
  chg_u3_hold     uuid := '11111111-0000-4000-8000-000000000007';
  chg_debt_offset uuid := '11111111-0000-4000-8000-000000000008';

  img_conv uuid := '22222222-0000-4000-8000-000000000001';
  img_msg  uuid := '22222222-0000-4000-8000-000000000002';
  img_att  uuid := '22222222-0000-4000-8000-000000000003';
  aud_msg  uuid := '33333333-0000-4000-8000-000000000001';
  aud_id   uuid := '33333333-0000-4000-8000-000000000002';

  w billing.user_wallets;
  l billing.wallet_ledger;
  cr billing.character_creator_rewards;
  r jsonb;
  n int;
BEGIN
  -- ── 1. 历史存量 O(N) 回填核对，且对外余额 main_credits/total_credits 零变化 ─────
  SELECT count(*) INTO n
  FROM billing.user_wallets x
  JOIN public.pre_migration_wallets p USING (user_id)
  WHERE x.main_credits <> p.main_credits
     OR x.bonus_credits <> p.bonus_credits
     OR x.total_credits <> p.total_credits;
  IF n <> 0 THEN
    RAISE EXCEPTION 'external wallet balances changed during migration (% rows)', n;
  END IF;

  IF (SELECT creator_reward_credits FROM billing.user_wallets WHERE user_id = u1) <> 20.0 THEN
    RAISE EXCEPTION 'u1 backfill wrong: %', (SELECT creator_reward_credits FROM billing.user_wallets WHERE user_id = u1);
  END IF;
  IF (SELECT creator_reward_credits FROM billing.user_wallets WHERE user_id = u2) <> 5.6 THEN
    RAISE EXCEPTION 'u2 O(N) prefix-min backfill wrong (expected 5.6): %',
      (SELECT creator_reward_credits FROM billing.user_wallets WHERE user_id = u2);
  END IF;
  IF (SELECT creator_reward_credits FROM billing.user_wallets WHERE user_id = u3) <> 0.0 THEN
    RAISE EXCEPTION 'u3 spent pool backfill wrong: %', (SELECT creator_reward_credits FROM billing.user_wallets WHERE user_id = u3);
  END IF;
  IF (SELECT creator_reward_credits FROM billing.user_wallets WHERE user_id = u4) <> 0.0 THEN
    RAISE EXCEPTION 'u4 ordinary payer backfill wrong: %', (SELECT creator_reward_credits FROM billing.user_wallets WHERE user_id = u4);
  END IF;

  -- ── 2. 全额分成池对话消费（标准/旗舰 main_only 同样可用） -> 0 二次分成 ────────
  r := billing.charge_llm_usage(
    chg_full_reward, 'gen-full-reward', u1, 'std-model', 'openai/gpt-4.1', 'GPT-4.1',
    1, 1, 0.01, 7.2, 1.0, 15, false,
    jsonb_build_object(
      'billing_mode', 'fixed_tier',
      'chat_status', 'success',
      'finish_reason', 'stop',
      'payable_credits', 15,
      'wallet_policy', 'main_only',
      'model_tier', 'standard',
      'creator_reward', jsonb_build_object(
        'creator_user_id', u3,
        'character_id', card_c,
        'rate', 0.4,
        'wallet', 'bonus',
        'policy_version', 1
      )
    )
  );
  IF r->>'charge_status' <> 'charged' THEN
    RAISE EXCEPTION 'chg_full_reward failed: %', r;
  END IF;
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = u1;
  IF w.main_credits <> 5.0 OR w.creator_reward_credits <> 5.0 THEN
    RAISE EXCEPTION 'u1 wallet after full-reward chat wrong: %', to_jsonb(w);
  END IF;
  SELECT * INTO l FROM billing.wallet_ledger WHERE debit_key = chg_full_reward::text;
  IF l.amount <> -15.0 OR l.main_delta <> -15.0 OR l.creator_reward_delta <> -15.0 THEN
    RAISE EXCEPTION 'chg_full_reward ledger wrong: %', to_jsonb(l);
  END IF;
  IF EXISTS (SELECT 1 FROM billing.character_creator_rewards WHERE charge_key = chg_full_reward) THEN
    RAISE EXCEPTION 'full reward-pool debit must NOT grant secondary creator reward';
  END IF;
  IF (SELECT main_credits FROM billing.user_wallets WHERE user_id = u3) <> 30.0 THEN
    RAISE EXCEPTION 'u3 balance should not change on full reward-pool debit';
  END IF;

  -- ── 3. 混合池对话消费（含 0.1 小数精度：5.6 分成池 + 9.4 普通池 = 15）──────────
  -- 应优先扣空 u2 的 5.6 分成池，仅对普通池 9.4 计提 40% = round(3.76, 1) = 3.8 给 u3。
  r := billing.charge_llm_usage(
    chg_mixed_pool, 'gen-mixed-pool', u2, 'light-model', 'deepseek/deepseek-v3', 'DeepSeek V3',
    1, 1, 0.005, 7.2, 1.0, 15, false,
    jsonb_build_object(
      'billing_mode', 'fixed_tier',
      'chat_status', 'success',
      'finish_reason', 'stop',
      'payable_credits', 15,
      'wallet_policy', 'main_then_bonus',
      'model_tier', 'light',
      'creator_reward', jsonb_build_object(
        'creator_user_id', u3,
        'character_id', card_c,
        'rate', 0.4,
        'wallet', 'bonus',
        'policy_version', 1
      )
    )
  );
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = u2;
  IF w.main_credits <> 12.6 OR w.creator_reward_credits <> 0.0 THEN
    RAISE EXCEPTION 'u2 wallet after mixed debit wrong: %', to_jsonb(w);
  END IF;
  SELECT * INTO l FROM billing.wallet_ledger WHERE debit_key = chg_mixed_pool::text;
  IF l.creator_reward_delta <> -5.6 OR l.main_delta <> -15.0 THEN
    RAISE EXCEPTION 'chg_mixed_pool ledger wrong: %', to_jsonb(l);
  END IF;
  SELECT * INTO cr FROM billing.character_creator_rewards WHERE charge_key = chg_mixed_pool;
  IF NOT FOUND
     OR cr.charged_amount <> 15.0
     OR cr.excluded_reward_credits <> 5.6
     OR cr.reward_amount <> 3.8
     OR cr.credited_amount <> 3.8 THEN
    RAISE EXCEPTION 'chg_mixed_pool reward row wrong: %', to_jsonb(cr);
  END IF;
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = u3;
  IF w.main_credits <> 33.8 OR w.creator_reward_credits <> 3.8 THEN
    RAISE EXCEPTION 'u3 wallet after receiving mixed reward wrong: %', to_jsonb(w);
  END IF;
  SELECT * INTO l FROM billing.wallet_ledger WHERE id = cr.grant_ledger_id;
  IF l.entry_type <> 'creator_reward' OR l.amount <> 3.8 OR l.creator_reward_delta <> 3.8 THEN
    RAISE EXCEPTION 'u3 grant ledger creator_reward_delta wrong: %', to_jsonb(l);
  END IF;

  -- ── 4. 普通充值玩家对话消费 -> 全额 40% 分成不受影响 ────────────────────────────
  r := billing.charge_llm_usage(
    chg_normal_user, 'gen-normal-user', u4, 'std-model', 'openai/gpt-4.1', 'GPT-4.1',
    1, 1, 0.01, 7.2, 1.0, 15, false,
    jsonb_build_object(
      'billing_mode', 'fixed_tier',
      'chat_status', 'success',
      'finish_reason', 'stop',
      'payable_credits', 15,
      'wallet_policy', 'main_only',
      'model_tier', 'standard',
      'creator_reward', jsonb_build_object(
        'creator_user_id', u2,
        'character_id', card_b,
        'rate', 0.4,
        'wallet', 'bonus',
        'policy_version', 1
      )
    )
  );
  SELECT * INTO cr FROM billing.character_creator_rewards WHERE charge_key = chg_normal_user;
  IF cr.charged_amount <> 15.0 OR cr.excluded_reward_credits <> 0.0 OR cr.reward_amount <> 6.0 THEN
    RAISE EXCEPTION 'ordinary player creator reward wrong: %', to_jsonb(cr);
  END IF;
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = u2;
  IF w.main_credits <> 18.6 OR w.creator_reward_credits <> 6.0 THEN
    RAISE EXCEPTION 'u2 wallet after normal reward wrong: %', to_jsonb(w);
  END IF;

  -- ── 5. 非对话全路径消费（生图、生图广场、语音、对账补扣、直写触发器）均优先划扣分成池 ──
  PERFORM billing.grant_bonus_credits(u5, 50.0, 'creator_reward', 'llm_creator_reward', 'u5_cr1');
  PERFORM billing.grant_bonus_credits(u5, 20.0, 'checkin_bonus', 'daily_checkin', 'u5_ck1');
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = u5;
  IF w.main_credits <> 70.0 OR w.creator_reward_credits <> 50.0 THEN
    RAISE EXCEPTION 'u5 initial grants wrong (non-creator bonus must not enter reward pool): %', to_jsonb(w);
  END IF;

  -- 5a. apply_wallet_debit (main_only 生图扣 12 -> main=58, reward=38)
  PERFORM billing.apply_wallet_debit(u5, 'u5_img_debit', 'main_only', 12, 'image_generation', 'image_generation', 'u5_img1');
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = u5;
  IF w.main_credits <> 58.0 OR w.creator_reward_credits <> 38.0 THEN
    RAISE EXCEPTION 'u5 apply_wallet_debit wrong: %', to_jsonb(w);
  END IF;

  -- 5b. settle_image_plaza_generation (扣 10 -> main=48, reward=28)
  INSERT INTO media_plaza.image_plaza_conversations (id) VALUES (img_conv);
  INSERT INTO media_plaza.image_plaza_messages (id, content) VALUES (img_msg, 'pending');
  INSERT INTO media_plaza.image_plaza_attempts (
    id, user_id, conversation_id, assistant_message_id, quote_credits, status
  ) VALUES (img_att, u5, img_conv, img_msg, 10.0, 'leased');
  r := billing.settle_image_plaza_generation(
    img_att, u5,
    '[{"position":0,"storage_path":"p/1.png","mime_type":"image/png","byte_size":123,"width":512,"height":512}]'::jsonb
  );
  IF r->>'status' <> 'settled' THEN RAISE EXCEPTION 'u5 image plaza settle failed: %', r; END IF;
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = u5;
  IF w.main_credits <> 48.0 OR w.creator_reward_credits <> 28.0 THEN
    RAISE EXCEPTION 'u5 settle_image_plaza_generation wrong: %', to_jsonb(w);
  END IF;
  IF (SELECT creator_reward_delta FROM billing.wallet_ledger WHERE id = (r->>'ledger_id')::uuid) <> -10.0 THEN
    RAISE EXCEPTION 'u5 image plaza ledger creator_reward_delta wrong';
  END IF;

  -- 5c. charge_voice_usage (扣 8 -> main=40, reward=20)
  INSERT INTO experience.chat_message_audio (id, message_id, user_id, status)
  VALUES (aud_id, aud_msg, u5, 'pending');
  r := billing.charge_voice_usage(aud_id, u5, aud_id, 8.0, '{"spoken_text":"hi"}'::jsonb);
  IF r->>'charge_status' <> 'charged' THEN RAISE EXCEPTION 'u5 voice charge failed: %', r; END IF;
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = u5;
  IF w.main_credits <> 40.0 OR w.creator_reward_credits <> 20.0 THEN
    RAISE EXCEPTION 'u5 charge_voice_usage wrong: %', to_jsonb(w);
  END IF;
  IF (SELECT creator_reward_delta FROM billing.wallet_ledger WHERE id = (r->>'ledger_id')::uuid) <> -8.0 THEN
    RAISE EXCEPTION 'u5 voice ledger creator_reward_delta wrong';
  END IF;

  -- 5d. reconcile_llm_usage 补扣（先按 5 入账 -> main=35, reward=15；对账目标 11 补扣 6 -> main=29, reward=9）
  PERFORM billing.apply_wallet_debit(u5, chg_reconcile::text, 'main_only', 5, 'chat_debit', 'llm_usage', chg_reconcile::text);
  INSERT INTO billing.usage_charges (id, user_id, kind, status, charged_credits, quote)
  VALUES (chg_reconcile, u5, 'chat_text', 'charged', 5.0, '{"charge":{"model_markup":1}}'::jsonb);
  r := billing.reconcile_llm_usage(chg_reconcile, 0.01, 11.0, '{}'::jsonb);
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = u5;
  IF r->>'reconcile_status' <> 'reconciled' OR w.main_credits <> 29.0 OR w.creator_reward_credits <> 9.0 THEN
    RAISE EXCEPTION 'u5 reconcile undercharge wrong: % %', r, to_jsonb(w);
  END IF;

  -- 5e. reconcile_llm_usage 多扣返还（从 11 调回 7，返还 4，因净分成池扣额为 11，原路退回 +4 至分成池 -> main=33, reward=13）
  r := billing.reconcile_llm_usage(chg_reconcile, 0.005, 7.0, '{}'::jsonb);
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = u5;
  IF r->>'reconcile_status' <> 'reconciled' OR w.main_credits <> 33.0 OR w.creator_reward_credits <> 13.0 THEN
    RAISE EXCEPTION 'u5 reconcile overcharge restore wrong: % %', r, to_jsonb(w);
  END IF;

  -- 5f. 未显式传 creator_reward_credits 的直写扣减由 clamp_creator_reward_credits 触发器按优先划扣夹紧 (扣 13 -> main=20, reward=0)
  UPDATE billing.user_wallets SET main_credits = main_credits - 13.0 WHERE user_id = u5;
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = u5;
  IF w.main_credits <> 20.0 OR w.creator_reward_credits <> 0.0 THEN
    RAISE EXCEPTION 'u5 clamp_creator_reward_credits trigger wrong: %', to_jsonb(w);
  END IF;

  -- 5g. 分成池已耗尽的 u5 之后用剩余 20 普通星尘聊 card_c（15 星尘）-> u3 正常拿满 40% = 6.0 分成
  r := billing.charge_llm_usage(
    chg_after_drain, 'gen-after-drain', u5, 'std-model', 'openai/gpt-4.1', 'GPT-4.1',
    1, 1, 0.01, 7.2, 1.0, 15, false,
    jsonb_build_object(
      'billing_mode', 'fixed_tier',
      'chat_status', 'success',
      'finish_reason', 'stop',
      'payable_credits', 15,
      'wallet_policy', 'main_only',
      'model_tier', 'standard',
      'creator_reward', jsonb_build_object(
        'creator_user_id', u3,
        'character_id', card_c,
        'rate', 0.4,
        'wallet', 'bonus',
        'policy_version', 1
      )
    )
  );
  SELECT * INTO cr FROM billing.character_creator_rewards WHERE charge_key = chg_after_drain;
  IF cr.excluded_reward_credits <> 0.0 OR cr.reward_amount <> 6.0 THEN
    RAISE EXCEPTION 'u5 post-drain chat should grant full 6.0 reward: %', to_jsonb(cr);
  END IF;
  -- 此时 u3: main = 33.8 + 6.0 = 39.8, creator_reward_credits = 3.8 + 6.0 = 9.8

  -- ── 6. 并发对话预留 (reserved_main_credits) 期间扣费，不污染分成池水位计算 ───────
  -- u1 当前 main=5.0, reward=5.0；模拟充值 +30 -> main=35.0, reward=5.0；挂一笔 20.0 对话预留（可用 15.0）
  UPDATE billing.user_wallets SET main_credits = main_credits + 30.0 WHERE user_id = u1;
  INSERT INTO billing.usage_charges (id, user_id, kind, status, reserved_main_credits, quote)
  VALUES (chg_u1_hold, u1, 'chat_text', 'reserved', 20.0, '{"snapshot":{"model":"m"}}'::jsonb);

  PERFORM billing.apply_wallet_debit(u1, 'u1_sr_under_hold', 'main_only', 10, 'status_refresh', 'status_refresh', 'u1_sr1');
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = u1;
  IF w.main_credits <> 25.0 OR w.creator_reward_credits <> 0.0 THEN
    RAISE EXCEPTION 'u1 debit under active reservation wrong: %', to_jsonb(w);
  END IF;
  IF (SELECT creator_reward_delta FROM billing.wallet_ledger WHERE debit_key = 'u1_sr_under_hold') <> -5.0 THEN
    RAISE EXCEPTION 'u1 debit under hold ledger creator_reward_delta wrong';
  END IF;
  UPDATE billing.usage_charges SET status = 'failed', settled_at = now() WHERE id = chg_u1_hold;

  -- ── 7. 防洗白退款 + 作者分成撤回（含作者侧进行中预留保护与欠账后续冲抵）─────────
  -- 7a. 退掉场景 2 的全额分成池对话单 chg_full_reward（15 星尘全退回 u1 的分成池，不能变成可二次分成的普通池！）
  r := billing.refund_llm_usage_charge(chg_full_reward, 'upstream_compensation');
  IF r->>'status' <> 'refunded' THEN RAISE EXCEPTION 'refund chg_full_reward failed: %', r; END IF;
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = u1;
  IF w.main_credits <> 40.0 OR w.creator_reward_credits <> 15.0 THEN
    RAISE EXCEPTION 'u1 anti-laundering refund wrong (expected main=40, reward=15): %', to_jsonb(w);
  END IF;

  -- 7b. 退掉场景 3 的混合池对话单 chg_mixed_pool（u2 曾扣 5.6 分成池 + 9.4 普通池；u3 曾拿 3.8 分成）
  -- 先给 u3（当前 main=39.8, reward=9.8）挂 38.0 的进行中对话预留，使其仅剩 1.8 未预留余额可被当场扣回，剩余 2.0 记欠账
  INSERT INTO billing.usage_charges (id, user_id, kind, status, reserved_main_credits, quote)
  VALUES (chg_u3_hold, u3, 'chat_text', 'reserved', 38.0, '{"snapshot":{"model":"m"}}'::jsonb);

  r := billing.refund_llm_usage_charge(chg_mixed_pool, 'upstream_compensation');
  IF r->>'status' <> 'refunded' THEN RAISE EXCEPTION 'refund chg_mixed_pool failed: %', r; END IF;

  -- 付款方 u2（此前 main=18.6, reward=6.0）原路恢复 +15 main 与精确 +5.6 creator_reward_credits -> main=33.6, reward=11.6
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = u2;
  IF w.main_credits <> 33.6 OR w.creator_reward_credits <> 11.6 THEN
    RAISE EXCEPTION 'u2 mixed refund restore wrong (expected main=33.6, reward=11.6): %', to_jsonb(w);
  END IF;

  -- 作者 u3 被优先从分成池扣回未预留的 1.8（main: 39.8->38.0, reward: 9.8->8.0），欠账 2.0
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = u3;
  IF w.main_credits <> 38.0 OR w.creator_reward_credits <> 8.0 THEN
    RAISE EXCEPTION 'u3 reversal under active reservation wrong (expected main=38.0, reward=8.0): %', to_jsonb(w);
  END IF;
  IF (SELECT outstanding_debt FROM billing.character_creator_reward_balances WHERE creator_user_id = u3) <> 2.0 THEN
    RAISE EXCEPTION 'u3 outstanding_debt after partial reversal wrong';
  END IF;
  SELECT * INTO cr FROM billing.character_creator_rewards WHERE charge_key = chg_mixed_pool;
  IF cr.reversed_at IS NULL OR cr.reversal_recovered_amount <> 1.8 OR cr.reversal_debt_amount <> 2.0 THEN
    RAISE EXCEPTION 'chg_mixed_pool reversal record wrong: %', to_jsonb(cr);
  END IF;
  IF (SELECT creator_reward_delta FROM billing.wallet_ledger WHERE id = cr.reversal_ledger_id) <> -1.8 THEN
    RAISE EXCEPTION 'u3 reversal ledger creator_reward_delta wrong';
  END IF;

  -- 释放 u3 预留后，普通玩家 u4 再聊 card_c 15 星尘（毛分成 6.0）-> 先冲抵 2.0 欠账，实发 4.0 进 u3 的 main 与分成池
  UPDATE billing.usage_charges SET status = 'failed', settled_at = now() WHERE id = chg_u3_hold;
  PERFORM billing.charge_llm_usage(
    chg_debt_offset, 'gen-debt-offset', u4, 'std-model', 'openai/gpt-4.1', 'GPT-4.1',
    1, 1, 0.01, 7.2, 1.0, 15, false,
    jsonb_build_object(
      'billing_mode', 'fixed_tier',
      'chat_status', 'success',
      'finish_reason', 'stop',
      'payable_credits', 15,
      'wallet_policy', 'main_only',
      'model_tier', 'standard',
      'creator_reward', jsonb_build_object(
        'creator_user_id', u3,
        'character_id', card_c,
        'rate', 0.4,
        'wallet', 'bonus',
        'policy_version', 1
      )
    )
  );
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = u3;
  IF w.main_credits <> 42.0 OR w.creator_reward_credits <> 12.0
     OR (SELECT outstanding_debt FROM billing.character_creator_reward_balances WHERE creator_user_id = u3) <> 0.0 THEN
    RAISE EXCEPTION 'u3 debt offset grant wrong: %', to_jsonb(w);
  END IF;

  -- ── 8. CHECK 约束、最小权限与全局不变量断言 ────────────────────────────────────
  -- 显式写坏 creator_reward_credits（不走直写夹紧分支）必须被 CHECK 拦截，绝不静默掩盖 RPC 计算错误
  BEGIN
    UPDATE billing.user_wallets
    SET creator_reward_credits = main_credits + 1
    WHERE user_id = u4;
    RAISE EXCEPTION 'bounds check failed to reject creator_reward_credits > main_credits';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  IF has_function_privilege('service_role', 'billing.grant_character_creator_reward(billing.usage_charges)', 'EXECUTE')
     OR has_function_privilege('service_role', 'billing.reverse_character_creator_reward(uuid)', 'EXECUTE')
     OR has_function_privilege('service_role', 'billing.clamp_creator_reward_credits()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb)', 'EXECUTE')
     OR has_function_privilege('anon', 'billing.grant_bonus_credits(uuid,numeric,text,text,text,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'unexpected excessive function privileges';
  END IF;

  IF NOT has_function_privilege('service_role', 'billing.grant_bonus_credits(uuid,numeric,text,text,text,jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'billing.refund_wallet_debit(text,text,text)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'billing.reconcile_llm_usage(uuid,numeric,numeric,jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'billing.settle_image_plaza_generation(uuid,uuid,jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'billing.charge_voice_usage(uuid,uuid,uuid,numeric,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role missing expected billing RPC privileges';
  END IF;

  IF EXISTS (
    SELECT 1 FROM billing.user_wallets
    WHERE bonus_credits <> 0
       OR creator_reward_credits < 0
       OR creator_reward_credits > main_credits
  ) THEN
    RAISE EXCEPTION 'global wallet invariant violated';
  END IF;

  -- 不向已冻结的 wallet_ledger.metadata 注入任何新键
  IF EXISTS (
    SELECT 1 FROM billing.wallet_ledger
    WHERE metadata ? 'creator_reward_delta'
       OR metadata ? 'creator_reward_credits'
       OR metadata ? 'excluded_reward_credits'
  ) THEN
    RAISE EXCEPTION 'frozen wallet_ledger.metadata must not receive new creator reward keys';
  END IF;

  RAISE NOTICE 'scenarios ok';
END $$;
