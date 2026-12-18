-- 2026-12-19 心愿墙星尘悬赏
-- 任务：.trellis/tasks/12-18-wish-bounty
-- Domain: billing（托管、退款、发放）+ features（心愿状态、回应规则、通知）
--
-- 做什么、为什么：
--   作者回应心愿不积极。许愿人发布时可挂 300/1000/3000 星尘悬赏，平台托管，到期必定发给回应的作者：
--     1. billing.wish_bounties（M）：每条悬赏一行，托管流水、状态 collecting → allocating → settled / refunded、两个截止时间；
--        billing.wish_bounty_awards（M）：每张卡分到多少，对应一条 wish_bounty_award 流水。
--     2. 发布：apply_wallet_debit（entry_type wish_bounty_hold，debit_key wish_bounty_hold:<wish>）与心愿同一事务，余额不足整条不落。
--        退款：原样复用 refund_wallet_debit（refund_key wish_bounty_refund:<wish>，reason wish_bounty），分成池原路恢复。
--        发放：grant_bonus_credits（entry_type wish_bounty_award），与作者分成一样计入分成池（再花出去不产生 40% 分成）。
--     3. 征集 7 天：无回应可撤回退款，有回应锁定；到期 0 张退款、1 张全给、多张转待分配（3 天）；
--        分配到期按许愿人与每张卡的聊天轮数最大余额法自动分，全 0 平分。pg_cron 每 5 分钟推进。
--     4. 有悬赏的心愿只收心愿发出后首次发布的卡、每位作者一张、不能回应自己的心愿、征集结束不再收。
--     5. character_wishes.is_anonymous（署名可选）；character_wish_responses.review_comment_id（许愿人评价存为卡片评论）。
--     6. 资金函数按 CONTRACT §7.2 原文守卫 + 精确替换：apply_wallet_debit 允许 wish_bounty_hold；
--        grant_bonus_credits 让 wish_bounty_award 计入分成池。各恰好命中一次，替换后核对 md5。
--
-- 前置：20261102_character_wishes.sql、20261216_creator_reward_no_secondary.sql 已执行；
--   前置守卫核对两个资金函数与四个心愿函数的现行原文 md5（2026-12-18 生产与 TEST 一致），形状不符整份回滚。
--
-- 执行：TEST 单文件 → 核对 → 生产单文件 → 后端 → 前端。迁移后旧后端照常（新参数都有默认值，DTO 只加键）。
--   重跑幂等：表/列/约束存在时跳过；资金函数已替换时跳过；心愿函数 CREATE OR REPLACE。
--   wallet_ledger 约束替换需要 ACCESS EXCLUSIVE：守卫后第一个做（等锁时不占其他锁），每次等 800ms、最多重试 8 次；
--   拿到后本事务只剩低流量表 DDL 与建函数，持锁很短（CONTRACT §7.3）。其余对象 lock_timeout 1s，失败整份回滚可重跑。
--   TEST 没有 pg_cron：只建函数，到期推进以本地脚本验证为准。
--
-- 回滚：已执行迁移不改原文件。撤功能用 forward-fix：前端隐藏档位；在途悬赏由到期函数按规则结清；表与流水保留。
--   资金函数可按反向精确替换还原；新流水类型保留在约束里（历史流水需要）。
--   SELECT cron.unschedule('character_wish_bounty_deadlines');
--
-- 验证：bash scripts/test-wish-bounty-migration.sh

BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '60s';

-- ── 0. 前置对象与原文守卫 ─────────────────────────────────────────────────────
DO $guard$
DECLARE
  v_applied boolean := to_regclass('billing.wish_bounties') IS NOT NULL;
  v_src text;
BEGIN
  IF to_regclass('features.character_wishes') IS NULL
     OR to_regclass('features.character_wish_responses') IS NULL
     OR to_regclass('features.character_comments') IS NULL
     OR to_regclass('features.notifications') IS NULL
     OR to_regclass('billing.wallet_ledger') IS NULL
     OR to_regclass('billing.wallet_refunds') IS NULL
     OR to_regclass('app_core.character_versions') IS NULL
     OR to_regclass('experience.chat_sessions') IS NULL THEN
    RAISE EXCEPTION 'wish_bounty: 缺少前置表';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid='billing.wallet_ledger'::regclass
                 AND attname='creator_reward_delta' AND NOT attisdropped) THEN
    RAISE EXCEPTION 'wish_bounty: 先执行 20261216_creator_reward_no_secondary.sql';
  END IF;
  IF to_regprocedure('billing.refund_wallet_debit(text,text,text)') IS NULL
     OR to_regprocedure('app_core.can_discover_character(uuid)') IS NULL THEN
    RAISE EXCEPTION 'wish_bounty: 缺少前置函数';
  END IF;

  -- 资金函数：未替换时必须是 12-18 采集的原文；已替换时由第 4 段自行识别。
  SELECT md5(prosrc) INTO v_src FROM pg_proc
   WHERE oid='billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb)'::regprocedure;
  IF v_src IS DISTINCT FROM 'e10657899b8f333940be51073c85eb05'
     AND strpos((SELECT prosrc FROM pg_proc WHERE oid='billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb)'::regprocedure),
                '''novel_unlock'', ''wish_bounty_hold'')') = 0 THEN
    RAISE EXCEPTION 'wish_bounty: billing.apply_wallet_debit 原文已变化（md5 %），先核对再改', v_src;
  END IF;
  SELECT md5(prosrc) INTO v_src FROM pg_proc
   WHERE oid='billing.grant_bonus_credits(uuid,numeric,text,text,text,jsonb)'::regprocedure;
  IF v_src IS DISTINCT FROM '22f22fe535c4b4879b740c0765562c79'
     AND strpos((SELECT prosrc FROM pg_proc WHERE oid='billing.grant_bonus_credits(uuid,numeric,text,text,text,jsonb)'::regprocedure),
                'IN (''creator_reward'', ''wish_bounty_award'')') = 0 THEN
    RAISE EXCEPTION 'wish_bounty: billing.grant_bonus_credits 原文已变化（md5 %），先核对再改', v_src;
  END IF;

  -- 心愿函数是本功能自己的，整段改写；首次执行前必须仍是 20261102 原文（改名后），以免冲掉别人的改动。
  IF NOT v_applied THEN
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid='features.character_wish_dto(features.character_wishes,uuid)'::regprocedure)
         IS DISTINCT FROM 'c1ca28ef0fdd45d047344f7e3146a796'
       OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='features.list_character_wishes(uuid,text,text,integer,integer)'::regprocedure)
         IS DISTINCT FROM '9d9ca30f20459790972049f40fdb9938'
       OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='features.read_character_wish(uuid,uuid)'::regprocedure)
         IS DISTINCT FROM '16cac84633c0970ce50cf7b31a7ee4a0'
       OR (SELECT md5(prosrc) FROM pg_proc WHERE oid='features.mutate_character_wish(uuid,uuid,text,jsonb)'::regprocedure)
         IS DISTINCT FROM '3f38dbf92f9563948b249a1c4ea96f88' THEN
      RAISE EXCEPTION 'wish_bounty: 心愿函数原文与 20261102 不一致，先核对再改';
    END IF;
  END IF;
END
$guard$;

-- ── 1. 流水类型约束（热表，第一个拿锁：短锁 + 有限重试；拿到后本事务只剩快速 DDL 与建函数） ──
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
    RAISE EXCEPTION 'wish_bounty: wallet type constraint differs';
  END IF;
  IF strpos(v_expression, '''wish_bounty_hold''::text') > 0 THEN
    RETURN;
  END IF;
  IF strpos(v_expression, '''bio_link_reward''::text') = 0 THEN
    RAISE EXCEPTION 'wish_bounty: wallet type constraint lacks bio_link_reward (run 20261210_bio_link_reward first)';
  END IF;
  FOR v_attempt IN 1..8 LOOP
    BEGIN
      PERFORM set_config('lock_timeout', '800ms', true);
      ALTER TABLE billing.wallet_ledger DROP CONSTRAINT wallet_ledger_entry_type_check;
      EXECUTE format(
        'ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_entry_type_check CHECK ((%s) OR entry_type = ANY (ARRAY[%L, %L])) NOT VALID',
        v_expression, 'wish_bounty_hold', 'wish_bounty_award');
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

-- ── 2. 表与列 ────────────────────────────────────────────────────────────────
ALTER TABLE features.character_wishes ADD COLUMN IF NOT EXISTS is_anonymous boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN features.character_wishes.is_anonymous IS
  '发布时选择：true 匿名（默认，存量全部匿名），false 署名显示许愿人名字（display_name → tg_first_name）';

ALTER TABLE features.character_wish_responses ADD COLUMN IF NOT EXISTS review_comment_id uuid;
COMMENT ON COLUMN features.character_wish_responses.review_comment_id IS
  'soft ref → features.character_comments.id：悬赏分配时许愿人写的公开评价（评价正文只存评论表）';
CREATE INDEX IF NOT EXISTS character_wish_responses_review_comment_idx
  ON features.character_wish_responses (review_comment_id) WHERE review_comment_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS billing.wish_bounties (
  wish_id uuid NOT NULL,
  owner_user_id uuid NOT NULL,
  bounty_credits numeric(14,1) NOT NULL,
  status text NOT NULL DEFAULT 'collecting',
  collect_ends_at timestamptz NOT NULL,
  allocate_ends_at timestamptz NOT NULL,
  hold_ledger_id uuid NOT NULL,
  refund_ledger_id uuid,
  settle_source text,
  allocation_request_id uuid,
  closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wish_bounties_pkey PRIMARY KEY (wish_id),
  CONSTRAINT wish_bounties_owner_fkey FOREIGN KEY (owner_user_id) REFERENCES app_core.users(id) ON DELETE CASCADE,
  CONSTRAINT wish_bounties_hold_ledger_fkey FOREIGN KEY (hold_ledger_id) REFERENCES billing.wallet_ledger(id) ON DELETE CASCADE,
  CONSTRAINT wish_bounties_refund_ledger_fkey FOREIGN KEY (refund_ledger_id) REFERENCES billing.wallet_ledger(id) ON DELETE CASCADE,
  CONSTRAINT wish_bounties_hold_ledger_key UNIQUE (hold_ledger_id),
  CONSTRAINT wish_bounties_credits_check CHECK (bounty_credits IN (300, 1000, 3000)),
  CONSTRAINT wish_bounties_window_check CHECK (allocate_ends_at > collect_ends_at),
  CONSTRAINT wish_bounties_status_check CHECK (
    (status IN ('collecting', 'allocating') AND closed_at IS NULL AND refund_ledger_id IS NULL
      AND settle_source IS NULL AND allocation_request_id IS NULL)
    OR (status = 'settled' AND closed_at IS NOT NULL AND refund_ledger_id IS NULL
      AND settle_source IN ('manual', 'auto', 'single')
      AND (allocation_request_id IS NULL OR settle_source = 'manual'))
    OR (status = 'refunded' AND closed_at IS NOT NULL AND refund_ledger_id IS NOT NULL
      AND settle_source IS NULL AND allocation_request_id IS NULL)
  )
);
CREATE INDEX IF NOT EXISTS wish_bounties_collect_due_idx
  ON billing.wish_bounties (collect_ends_at) WHERE status = 'collecting';
CREATE INDEX IF NOT EXISTS wish_bounties_allocate_due_idx
  ON billing.wish_bounties (allocate_ends_at) WHERE status = 'allocating';
CREATE INDEX IF NOT EXISTS wish_bounties_owner_idx ON billing.wish_bounties (owner_user_id);
COMMENT ON TABLE billing.wish_bounties IS
  '心愿悬赏托管（M）：每条有悬赏的心愿一行。只由 billing.hold/refund/open_allocation/award_wish_bounty 写；永久保留。'
  ' wish_id soft ref → features.character_wishes。恒等：托管扣入 = 已发放 + 已退回 + 仍在托管。';
COMMENT ON COLUMN billing.wish_bounties.status IS
  'collecting 征集中（7 天）→ allocating 待许愿人分配（3 天）→ settled 已发放；或 refunded 已退回（无回应/撤回）';
COMMENT ON COLUMN billing.wish_bounties.settle_source IS 'manual 许愿人手动分；auto 分配期到按轮数自动分；single 只有一张回应直接全给';
COMMENT ON COLUMN billing.wish_bounties.allocation_request_id IS '手动分配的请求 id，重复提交按它判定幂等';

CREATE TABLE IF NOT EXISTS billing.wish_bounty_awards (
  wish_id uuid NOT NULL,
  character_id uuid NOT NULL,
  creator_user_id uuid NOT NULL,
  award_credits numeric(14,1) NOT NULL,
  chat_turns integer NOT NULL DEFAULT 0,
  ledger_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wish_bounty_awards_pkey PRIMARY KEY (wish_id, character_id),
  CONSTRAINT wish_bounty_awards_bounty_fkey FOREIGN KEY (wish_id) REFERENCES billing.wish_bounties(wish_id) ON DELETE CASCADE,
  CONSTRAINT wish_bounty_awards_creator_fkey FOREIGN KEY (creator_user_id) REFERENCES app_core.users(id) ON DELETE CASCADE,
  CONSTRAINT wish_bounty_awards_ledger_fkey FOREIGN KEY (ledger_id) REFERENCES billing.wallet_ledger(id) ON DELETE CASCADE,
  CONSTRAINT wish_bounty_awards_ledger_key UNIQUE (ledger_id),
  CONSTRAINT wish_bounty_awards_credits_check CHECK (award_credits > 0 AND award_credits = trunc(award_credits)),
  CONSTRAINT wish_bounty_awards_turns_check CHECK (chat_turns >= 0)
);
CREATE INDEX IF NOT EXISTS wish_bounty_awards_creator_idx ON billing.wish_bounty_awards (creator_user_id, created_at DESC);
COMMENT ON TABLE billing.wish_bounty_awards IS
  '心愿悬赏发放（M）：一张卡分到的悬赏一行（只存 >0），对应一条 wish_bounty_award 流水。只由 billing.award_wish_bounty 写；永久保留。'
  ' character_id soft ref → app_core.characters（卡删了记录也留）。';
COMMENT ON COLUMN billing.wish_bounty_awards.chat_turns IS '发放时许愿人与这张卡的聊天轮数快照（自动分配的依据）';

ALTER TABLE billing.wish_bounties ENABLE ROW LEVEL SECURITY;
ALTER TABLE billing.wish_bounty_awards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.wish_bounties, billing.wish_bounty_awards FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON billing.wish_bounties, billing.wish_bounty_awards TO service_role;

-- ── 3. 通知：新 kind 与形状 ──────────────────────────────────────────────────
DO $notify$
DECLARE
  v_kind text;
  v_shape text;
BEGIN
  SELECT pg_get_constraintdef(oid) INTO v_kind FROM pg_constraint
   WHERE conrelid='features.notifications'::regclass AND conname='notifications_kind_check';
  SELECT pg_get_expr(conbin, conrelid) INTO v_shape FROM pg_constraint
   WHERE conrelid='features.notifications'::regclass AND conname='notifications_vip_expiry_shape_check';
  IF v_kind IS NULL OR v_shape IS NULL THEN
    RAISE EXCEPTION 'wish_bounty: 通知约束缺失';
  END IF;
  IF strpos(v_kind, 'character_wish_bounty') > 0 AND strpos(v_shape, 'character_wish_bounty') > 0 THEN
    RETURN;
  END IF;
  IF strpos(v_kind, '''character_wish_response''::text') = 0 OR strpos(v_shape, 'character_wish_response') = 0 THEN
    RAISE EXCEPTION 'wish_bounty: 通知约束与 20261102 不一致：%', v_kind;
  END IF;
  ALTER TABLE features.notifications DROP CONSTRAINT notifications_kind_check;
  ALTER TABLE features.notifications ADD CONSTRAINT notifications_kind_check CHECK (
    kind IS NULL OR kind IN ('vip_expiry', 'character_wish_response', 'character_wish_bounty'));
  ALTER TABLE features.notifications DROP CONSTRAINT notifications_vip_expiry_shape_check;
  EXECUTE format($sql$
    ALTER TABLE features.notifications ADD CONSTRAINT notifications_vip_expiry_shape_check CHECK ((%s)
      OR (kind = 'character_wish_bounty' AND business_key IS NOT NULL AND user_id IS NOT NULL
        AND scope = 'personal' AND category = 'interaction' AND metadata IS NOT NULL
        AND jsonb_typeof(metadata) = 'object' AND metadata ?& ARRAY['wish_id', 'event']
        AND (metadata - 'wish_id' - 'event') = '{}'::jsonb
        AND coalesce(metadata->>'wish_id', '') ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        AND metadata->>'event' IN ('allocate_due', 'refunded', 'auto_settled', 'awarded', 'not_awarded')
        AND action_path IS NOT NULL
        AND action_path IN ('/wishes/' || (metadata->>'wish_id'), '/wishes/' || (metadata->>'wish_id') || '/allocate')))
  $sql$, v_shape);
END
$notify$;
COMMENT ON COLUMN features.notifications.kind IS
  'vip_expiry、character_wish_response 或 character_wish_bounty（metadata: wish_id + event）；旧通知为 NULL';

-- ── 4. billing：托管、退款、转待分配、发放 ─────────────────────────────────────
CREATE OR REPLACE FUNCTION billing.hold_wish_bounty(p_wish_id uuid, p_user_id uuid, p_credits numeric)
RETURNS billing.wish_bounties
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  b billing.wish_bounties;
  v_debit jsonb;
BEGIN
  -- wish-bounty-v1：调用方（features.mutate_character_wish）已锁心愿行；同 id 重试返回原记录，不重复扣。
  IF p_wish_id IS NULL OR p_user_id IS NULL OR p_credits IS NULL OR p_credits NOT IN (300, 1000, 3000) THEN
    RAISE EXCEPTION 'invalid wish bounty' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO b FROM billing.wish_bounties WHERE wish_id = p_wish_id FOR UPDATE;
  IF FOUND THEN
    IF b.owner_user_id <> p_user_id OR b.bounty_credits <> p_credits THEN
      RAISE EXCEPTION 'wish already exists' USING ERRCODE = 'P0409';
    END IF;
    RETURN b;
  END IF;
  -- 余额不足时 apply_wallet_debit 抛 MAIN_CREDITS_INSUFFICIENT，整个发布事务回滚。
  v_debit := billing.apply_wallet_debit(p_user_id, 'wish_bounty_hold:' || p_wish_id::text, 'main_only', p_credits,
    'wish_bounty_hold', 'wish_bounty', p_wish_id::text, '{}'::jsonb);
  INSERT INTO billing.wish_bounties (wish_id, owner_user_id, bounty_credits, status, collect_ends_at, allocate_ends_at, hold_ledger_id)
  VALUES (p_wish_id, p_user_id, p_credits, 'collecting', now() + interval '7 days', now() + interval '10 days',
    (v_debit->>'ledger_id')::uuid)
  RETURNING * INTO b;
  RETURN b;
END
$function$;

CREATE OR REPLACE FUNCTION billing.refund_wish_bounty(p_wish_id uuid)
RETURNS billing.wish_bounties
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  b billing.wish_bounties;
  v_refund jsonb;
BEGIN
  -- wish-bounty-v1：全额原路退回（含分成池份额），refund_key 唯一保证只退一次。
  SELECT * INTO b FROM billing.wish_bounties WHERE wish_id = p_wish_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'wish bounty unavailable' USING ERRCODE = 'P0404';
  END IF;
  IF b.status = 'refunded' THEN
    RETURN b;
  END IF;
  IF b.status NOT IN ('collecting', 'allocating') THEN
    RAISE EXCEPTION 'wish_bounty_not_allocating' USING ERRCODE = 'P0409';
  END IF;
  v_refund := billing.refund_wallet_debit('wish_bounty_refund:' || p_wish_id::text,
    'wish_bounty_hold:' || p_wish_id::text, 'wish_bounty');
  UPDATE billing.wish_bounties
     SET status = 'refunded', refund_ledger_id = (v_refund->>'ledger_id')::uuid, closed_at = now()
   WHERE wish_id = p_wish_id
  RETURNING * INTO b;
  RETURN b;
END
$function$;

CREATE OR REPLACE FUNCTION billing.open_wish_bounty_allocation(p_wish_id uuid)
RETURNS billing.wish_bounties
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  b billing.wish_bounties;
BEGIN
  -- wish-bounty-v1
  UPDATE billing.wish_bounties SET status = 'allocating'
   WHERE wish_id = p_wish_id AND status = 'collecting'
  RETURNING * INTO b;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'wish_bounty_not_allocating' USING ERRCODE = 'P0409';
  END IF;
  RETURN b;
END
$function$;

CREATE OR REPLACE FUNCTION billing.award_wish_bounty(p_wish_id uuid, p_awards jsonb, p_source text, p_request_id uuid)
RETURNS billing.wish_bounties
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  b billing.wish_bounties;
  r record;
  v_rows integer;
  v_distinct integer;
  v_sum numeric;
  v_valid boolean;
  v_ledger uuid;
BEGIN
  -- wish-bounty-v1：调用方已按规则算好每张卡的金额；这里只守钱的不变量（恰好分完、整数、不重复）。
  IF p_source IS NULL OR p_source NOT IN ('manual', 'auto', 'single')
     OR (p_source = 'manual') <> (p_request_id IS NOT NULL)
     OR p_awards IS NULL OR jsonb_typeof(p_awards) <> 'array' OR jsonb_array_length(p_awards) = 0 THEN
    RAISE EXCEPTION 'invalid wish bounty allocation' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO b FROM billing.wish_bounties WHERE wish_id = p_wish_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'wish bounty unavailable' USING ERRCODE = 'P0404';
  END IF;
  IF b.status = 'settled' AND p_source = 'manual' AND b.allocation_request_id = p_request_id THEN
    RETURN b;
  END IF;
  IF (p_source = 'single' AND b.status <> 'collecting') OR (p_source <> 'single' AND b.status <> 'allocating') THEN
    RAISE EXCEPTION 'wish_bounty_not_allocating' USING ERRCODE = 'P0409';
  END IF;

  SELECT count(*), count(DISTINCT a.character_id), coalesce(sum(a.credits), 0),
         coalesce(bool_and(a.character_id IS NOT NULL AND a.creator_user_id IS NOT NULL
           AND a.credits IS NOT NULL AND a.credits >= 0 AND a.credits = trunc(a.credits)
           AND coalesce(a.chat_turns, 0) >= 0), false)
    INTO v_rows, v_distinct, v_sum, v_valid
    FROM jsonb_to_recordset(p_awards) AS a(character_id uuid, creator_user_id uuid, credits numeric, chat_turns integer);
  IF NOT v_valid OR v_rows <> v_distinct OR v_sum <> b.bounty_credits THEN
    RAISE EXCEPTION 'wish bounty allocation must use the whole bounty' USING ERRCODE = '22023';
  END IF;

  -- 按作者 id 顺序加钱包锁，避免与其他多钱包事务交错死锁。
  FOR r IN
    SELECT a.character_id, a.creator_user_id, a.credits, coalesce(a.chat_turns, 0) AS chat_turns
      FROM jsonb_to_recordset(p_awards) AS a(character_id uuid, creator_user_id uuid, credits numeric, chat_turns integer)
     WHERE a.credits > 0
     ORDER BY a.creator_user_id, a.character_id
  LOOP
    SELECT g.o_ledger_id INTO v_ledger
      FROM billing.grant_bonus_credits(r.creator_user_id, r.credits, 'wish_bounty_award', 'wish_bounty',
        p_wish_id::text, '{}'::jsonb) g;
    INSERT INTO billing.wish_bounty_awards (wish_id, character_id, creator_user_id, award_credits, chat_turns, ledger_id)
    VALUES (p_wish_id, r.character_id, r.creator_user_id, r.credits, r.chat_turns, v_ledger);
  END LOOP;

  UPDATE billing.wish_bounties
     SET status = 'settled', settle_source = p_source, allocation_request_id = p_request_id, closed_at = now()
   WHERE wish_id = p_wish_id
  RETURNING * INTO b;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  IF v_rows <> 1 THEN
    RAISE EXCEPTION 'wish bounty settle lost' USING ERRCODE = 'P0001';
  END IF;
  RETURN b;
END
$function$;

REVOKE ALL ON FUNCTION billing.hold_wish_bounty(uuid, uuid, numeric), billing.refund_wish_bounty(uuid),
  billing.open_wish_bounty_allocation(uuid), billing.award_wish_bounty(uuid, jsonb, text, uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- ── 5. features：心愿读写 ────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION features.wish_bounty_turns(p_wish_id uuid)
RETURNS TABLE (character_id uuid, creator_user_id uuid, responded_at timestamptz, chat_turns integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
  -- wish-bounty-v1：有效回应卡（当前可发现、有作者）及许愿人与每张卡在心愿发出后的聊天轮数。
  -- 轮数口径同创作数据：成功、去掉分支继承轮、按 session × turn 去重。
  SELECT r.character_id, cr.owner_user_id, r.created_at,
    (SELECT count(*)::integer FROM (
       SELECT DISTINCT h.session_id, h.turn_index
         FROM experience.chat_history h
         JOIN experience.chat_sessions s ON s.id = h.session_id
        WHERE h.character_id = r.character_id AND h.user_id = w.owner_user_id AND h.created_at >= w.created_at
          AND h.status = 'success' AND h.session_id IS NOT NULL
          AND h.turn_index > COALESCE(s.branch_inherited_turns, 0) AND h.revision IS NOT NULL) t)
  FROM features.character_wishes w
  JOIN features.character_wish_responses r ON r.wish_id = w.id
  JOIN app_core.character_creations cr ON cr.character_id = r.character_id
  WHERE w.id = p_wish_id AND app_core.can_discover_character(r.character_id)
$function$;

CREATE OR REPLACE FUNCTION features.character_wish_dto(p_wish features.character_wishes, p_user_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
 -- wish-bounty-v1
 SELECT jsonb_build_object('id',p_wish.id,'body',p_wish.body,'visibility',p_wish.visibility,
   'created_at',p_wish.created_at,'is_mine',p_wish.owner_user_id=p_user_id,
   'supported',EXISTS(SELECT 1 FROM features.character_wish_supports s WHERE s.wish_id=p_wish.id AND s.user_id=p_user_id),
   'wanted_count',1+(SELECT count(*) FROM features.character_wish_supports s WHERE s.wish_id=p_wish.id),
   'response_count',(SELECT count(*) FROM features.character_wish_responses r
     WHERE r.wish_id=p_wish.id AND app_core.can_discover_character(r.character_id)),
   'author',CASE WHEN p_wish.is_anonymous THEN NULL ELSE (
     SELECT jsonb_build_object('name',coalesce(nullif(btrim(u.display_name),''),nullif(btrim(u.tg_first_name),''),'玩家'))
       FROM app_core.users u WHERE u.id=p_wish.owner_user_id) END,
   'bounty',(SELECT jsonb_build_object('credits',b.bounty_credits,'status',b.status,
       'collect_ends_at',b.collect_ends_at,'allocate_ends_at',b.allocate_ends_at,'settle_source',b.settle_source)
     FROM billing.wish_bounties b WHERE b.wish_id=p_wish.id))
$function$;

DROP FUNCTION IF EXISTS features.list_character_wishes(uuid, text, text, integer, integer);
CREATE OR REPLACE FUNCTION features.list_character_wishes(p_user_id uuid, p_scope text, p_sort text, p_page integer,
  p_page_size integer, p_filter text DEFAULT 'all')
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE result jsonb;
BEGIN
 -- wish-bounty-v1：悬赏中 = 征集中且未到期；悬赏最高只按征集中的悬赏排，其余按最新。
 IF p_user_id IS NULL OR p_scope NOT IN ('public','mine') OR p_sort NOT IN ('newest','popular','bounty')
   OR p_filter IS NULL OR p_filter NOT IN ('all','bounty')
   OR p_page NOT BETWEEN 1 AND 10000 OR p_page_size NOT BETWEEN 1 AND 20 THEN
   RAISE EXCEPTION 'invalid wish query' USING ERRCODE='22023';
 END IF;
 WITH visible AS MATERIALIZED (
   SELECT w.id, w.created_at, b.bounty_credits AS open_bounty
   FROM features.character_wishes w
   LEFT JOIN billing.wish_bounties b ON b.wish_id=w.id AND b.status='collecting' AND b.collect_ends_at>now()
   WHERE w.withdrawn_at IS NULL
     AND ((p_scope='public' AND w.visibility='public') OR (p_scope='mine' AND w.owner_user_id=p_user_id))
     AND (p_filter='all' OR b.wish_id IS NOT NULL)
 ), ranked AS (
   SELECT v.id, v.created_at,
     CASE WHEN p_sort='popular' THEN (SELECT count(*) FROM features.character_wish_supports s WHERE s.wish_id=v.id)
          WHEN p_sort='bounty' THEN coalesce(v.open_bounty,0) ELSE 0 END AS rank_score
   FROM visible v
 ), page_rows AS (
   SELECT * FROM ranked ORDER BY rank_score DESC,created_at DESC,id DESC LIMIT p_page_size OFFSET (p_page-1)*p_page_size
 ) SELECT jsonb_build_object('items',coalesce((SELECT jsonb_agg(features.character_wish_dto(w,p_user_id)
     ORDER BY p.rank_score DESC,p.created_at DESC,p.id DESC)
     FROM page_rows p JOIN features.character_wishes w ON w.id=p.id),'[]'::jsonb),
   'total',(SELECT count(*) FROM visible),'page',p_page,'page_size',p_page_size,
   'open_bounty_count',(SELECT count(*) FROM features.character_wishes w
     JOIN billing.wish_bounties b ON b.wish_id=w.id
     WHERE w.withdrawn_at IS NULL AND w.visibility='public' AND b.status='collecting' AND b.collect_ends_at>now()),
   'pending_allocation_count',(SELECT count(*) FROM features.character_wishes w
     JOIN billing.wish_bounties b ON b.wish_id=w.id
     WHERE w.owner_user_id=p_user_id AND w.withdrawn_at IS NULL AND b.status='allocating')) INTO result;
 RETURN result;
END
$function$;

CREATE OR REPLACE FUNCTION features.read_character_wish(p_user_id uuid, p_wish_id uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE w features.character_wishes; v_open boolean; cards jsonb;
BEGIN
 -- wish-bounty-v1：轮数只给许愿人看；分到多少与评价在发放后公开。
 SELECT * INTO w FROM features.character_wishes WHERE id=p_wish_id AND withdrawn_at IS NULL
   AND p_user_id IS NOT NULL AND visibility='public';
 IF NOT FOUND THEN RAISE EXCEPTION 'wish unavailable' USING ERRCODE='P0404'; END IF;
 v_open := w.owner_user_id=p_user_id AND EXISTS(SELECT 1 FROM billing.wish_bounties b
   WHERE b.wish_id=w.id AND b.status IN ('collecting','allocating'));
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'description',x.description,
     'cover_url',x.cover_url,'responded_at',x.responded_at,'is_mine',x.is_mine,
     'chat_turns',t.chat_turns,'award_credits',a.award_credits,'review',cm.body)
     ORDER BY x.responded_at DESC,x.id DESC),'[]'::jsonb) INTO cards
 FROM (
   SELECT c.id,c.name,c.description,NULLIF(c.avatar_url,'') AS cover_url,r.created_at AS responded_at,
     r.review_comment_id,coalesce(cr.owner_user_id=p_user_id,false) AS is_mine
   FROM features.character_wish_responses r
   JOIN app_core.characters c ON c.id=r.character_id
   LEFT JOIN app_core.character_creations cr ON cr.character_id=r.character_id
   WHERE r.wish_id=w.id AND app_core.can_discover_character(c.id)
   ORDER BY r.created_at DESC,r.character_id DESC LIMIT 50
 ) x
 LEFT JOIN (SELECT tt.character_id,tt.chat_turns FROM features.wish_bounty_turns(w.id) tt WHERE v_open) t
   ON t.character_id=x.id
 LEFT JOIN billing.wish_bounty_awards a ON a.wish_id=w.id AND a.character_id=x.id
 LEFT JOIN features.character_comments cm ON cm.id=x.review_comment_id AND cm.deleted_at IS NULL;
 RETURN jsonb_build_object('wish',features.character_wish_dto(w,p_user_id),'cards',cards);
END
$function$;

CREATE OR REPLACE FUNCTION features.notify_wish_bounty(p_wish_id uuid, p_user_id uuid, p_event text, p_title text, p_body text)
RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
  -- wish-bounty-v1：business_key 去重，同一事件对同一人只发一次。
  INSERT INTO features.notifications (scope, category, title, body, user_id, is_published, published_at,
    kind, business_key, action_path, metadata)
  VALUES ('personal', 'interaction', p_title, p_body, p_user_id, true, now(), 'character_wish_bounty',
    'wish_bounty:' || p_event || ':' || p_wish_id::text || ':' || p_user_id::text,
    '/wishes/' || p_wish_id::text || CASE WHEN p_event = 'allocate_due' THEN '/allocate' ELSE '' END,
    jsonb_build_object('wish_id', p_wish_id, 'event', p_event))
  ON CONFLICT (business_key) WHERE business_key IS NOT NULL DO NOTHING
$function$;

CREATE OR REPLACE FUNCTION features.notify_wish_bounty_creators(p_wish_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE r record;
BEGIN
  -- wish-bounty-v1：发放后通知每张有效回应卡的作者，分到/没分到各一种。
  FOR r IN
    SELECT t.creator_user_id, c.name, a.award_credits
      FROM features.wish_bounty_turns(p_wish_id) t
      JOIN app_core.characters c ON c.id = t.character_id
      LEFT JOIN billing.wish_bounty_awards a ON a.wish_id = p_wish_id AND a.character_id = t.character_id
  LOOP
    IF r.award_credits IS NOT NULL THEN
      PERFORM features.notify_wish_bounty(p_wish_id, r.creator_user_id, 'awarded', '你获得了心愿悬赏',
        '「' || left(r.name, 100) || '」分到 ✦' || to_char(r.award_credits, 'FM9999990') || ' 星尘，已到账。');
    ELSE
      PERFORM features.notify_wish_bounty(p_wish_id, r.creator_user_id, 'not_awarded', '心愿悬赏已发放',
        '这次没有分到悬赏。「' || left(r.name, 100) || '」照常在大厅展示，玩家聊天的分成照拿。');
    END IF;
  END LOOP;
END
$function$;

CREATE OR REPLACE FUNCTION features.wish_bounty_auto_split(p_wish_id uuid, p_total numeric)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
  -- wish-bounty-v1：按轮数最大余额法取整，恰好分完；全 0 时平分。余数先给小数部分大的，并列给先回应的。
  WITH t AS (SELECT * FROM features.wish_bounty_turns(p_wish_id)),
  tot AS (SELECT sum(t.chat_turns) AS turns, count(*) AS n FROM t),
  floored AS (
    SELECT t.*, e.exact, floor(e.exact) AS fl
      FROM t, tot,
      LATERAL (SELECT CASE WHEN tot.turns > 0 THEN p_total * t.chat_turns / tot.turns ELSE p_total / tot.n END AS exact) e
  ),
  ranked AS (
    SELECT f.*, row_number() OVER (ORDER BY f.exact - f.fl DESC, f.responded_at, f.character_id) AS rn,
      p_total - sum(f.fl) OVER () AS remainder
      FROM floored f
  )
  SELECT jsonb_agg(jsonb_build_object('character_id', character_id, 'creator_user_id', creator_user_id,
           'credits', fl + CASE WHEN rn <= remainder THEN 1 ELSE 0 END, 'chat_turns', chat_turns))
    FROM ranked
$function$;

CREATE OR REPLACE FUNCTION features.allocate_character_wish_bounty(p_user_id uuid, p_wish_id uuid, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  w features.character_wishes;
  b billing.wish_bounties;
  v_request uuid;
  v_awards jsonb;
  v_bad integer;
  r record;
  v_comment uuid;
BEGIN
  -- wish-bounty-v1：许愿人手动分配。心愿行锁与到期任务互斥；同 request_id 重复提交幂等。
  IF jsonb_typeof(p_payload->'awards') IS DISTINCT FROM 'array'
     OR jsonb_typeof(coalesce(p_payload->'reviews', '[]'::jsonb)) <> 'array'
     OR coalesce(p_payload->>'request_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RAISE EXCEPTION 'invalid wish allocation' USING ERRCODE = '22023';
  END IF;
  v_request := (p_payload->>'request_id')::uuid;
  SELECT * INTO w FROM features.character_wishes WHERE id = p_wish_id FOR UPDATE;
  IF NOT FOUND OR w.owner_user_id <> p_user_id OR w.withdrawn_at IS NOT NULL THEN
    RAISE EXCEPTION 'wish unavailable' USING ERRCODE = 'P0404';
  END IF;
  SELECT * INTO b FROM billing.wish_bounties WHERE wish_id = p_wish_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'wish unavailable' USING ERRCODE = 'P0404';
  END IF;
  IF b.status = 'settled' AND b.allocation_request_id = v_request THEN
    RETURN jsonb_build_object('settled', true);
  END IF;
  IF b.status <> 'allocating' THEN
    RAISE EXCEPTION 'wish_bounty_not_allocating' USING ERRCODE = 'P0409';
  END IF;

  -- 每项必须是有效回应卡、金额为非负整数、不重复；没列到的有效卡记 0。
  SELECT count(*) INTO v_bad
    FROM jsonb_array_elements(p_payload->'awards') e
   WHERE jsonb_typeof(e) <> 'object' OR jsonb_typeof(e->'credits') IS DISTINCT FROM 'number'
      OR coalesce(e->>'character_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      OR (e - 'character_id' - 'credits') <> '{}'::jsonb
      OR NOT EXISTS (SELECT 1 FROM features.wish_bounty_turns(p_wish_id) t WHERE t.character_id = (e->>'character_id')::uuid);
  IF v_bad > 0 OR (SELECT count(*) <> count(DISTINCT e->>'character_id') FROM jsonb_array_elements(p_payload->'awards') e) THEN
    RAISE EXCEPTION 'invalid wish allocation' USING ERRCODE = '22023';
  END IF;
  SELECT jsonb_agg(jsonb_build_object('character_id', t.character_id, 'creator_user_id', t.creator_user_id,
           'credits', coalesce((SELECT (e->>'credits')::numeric FROM jsonb_array_elements(p_payload->'awards') e
                                 WHERE (e->>'character_id')::uuid = t.character_id), 0),
           'chat_turns', t.chat_turns))
    INTO v_awards
    FROM features.wish_bounty_turns(p_wish_id) t;

  -- 评价：每张有效卡最多一条，1–60 字，不含控制字符。
  SELECT count(*) INTO v_bad
    FROM jsonb_array_elements(coalesce(p_payload->'reviews', '[]'::jsonb)) e
   WHERE jsonb_typeof(e) <> 'object' OR jsonb_typeof(e->'text') IS DISTINCT FROM 'string'
      OR coalesce(e->>'character_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      OR (e - 'character_id' - 'text') <> '{}'::jsonb
      OR char_length(btrim(e->>'text')) NOT BETWEEN 1 AND 60 OR (e->>'text') ~ '[[:cntrl:]]'
      OR NOT EXISTS (SELECT 1 FROM features.wish_bounty_turns(p_wish_id) t WHERE t.character_id = (e->>'character_id')::uuid);
  IF v_bad > 0 OR (SELECT count(*) <> count(DISTINCT e->>'character_id')
                     FROM jsonb_array_elements(coalesce(p_payload->'reviews', '[]'::jsonb)) e) THEN
    RAISE EXCEPTION 'invalid wish allocation' USING ERRCODE = '22023';
  END IF;

  PERFORM billing.award_wish_bounty(p_wish_id, v_awards, 'manual', v_request);

  FOR r IN
    SELECT (e->>'character_id')::uuid AS character_id, btrim(e->>'text') AS body
      FROM jsonb_array_elements(coalesce(p_payload->'reviews', '[]'::jsonb)) e
  LOOP
    v_comment := gen_random_uuid();
    INSERT INTO features.character_comments (id, character_id, user_id, body) VALUES (v_comment, r.character_id, p_user_id, r.body);
    UPDATE features.character_wish_responses SET review_comment_id = v_comment
     WHERE wish_id = p_wish_id AND character_id = r.character_id;
  END LOOP;

  PERFORM features.notify_wish_bounty_creators(p_wish_id);
  RETURN jsonb_build_object('settled', true);
END
$function$;

CREATE OR REPLACE FUNCTION features.mutate_character_wish(p_user_id uuid, p_wish_id uuid, p_action text, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE w features.character_wishes; b billing.wish_bounties; card_id uuid; card_name text; inserted integer;
  v_bounty numeric; v_anonymous boolean; v_first_published timestamptz;
BEGIN
 -- wish-bounty-v1
 IF p_user_id IS NULL OR p_wish_id IS NULL OR p_action NOT IN ('create','support','withdraw','respond','allocate')
   OR p_payload IS NULL OR jsonb_typeof(p_payload)<>'object' THEN
   RAISE EXCEPTION 'invalid wish operation' USING ERRCODE='22023';
 END IF;
 IF p_action='allocate' THEN
   RETURN features.allocate_character_wish_bounty(p_user_id,p_wish_id,p_payload);
 END IF;
 -- Same character-first lock order as creator mutations. Published runtime is authoritative,
 -- never expose the newer draft name/cover while its owner is still editing it.
 IF p_action='respond' THEN
   card_id:=(p_payload->>'character_id')::uuid;
   SELECT c.name INTO card_name FROM app_core.characters c WHERE c.id=card_id FOR SHARE;
   IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM app_core.character_creations cr
     WHERE cr.character_id=card_id AND cr.owner_user_id=p_user_id AND cr.state='ready' AND cr.visibility='public'
       AND cr.approved_revision IS NOT NULL) OR NOT app_core.can_discover_character(card_id) THEN
     RAISE EXCEPTION 'public owned character required' USING ERRCODE='P0404';
   END IF;
 END IF;
 IF p_action='create' THEN
   IF p_payload->>'visibility' IS DISTINCT FROM 'public' OR NOT (p_payload ?& ARRAY['body','visibility'])
     OR char_length(btrim(p_payload->>'body')) NOT BETWEEN 1 AND 500
     OR jsonb_typeof(coalesce(p_payload->'bounty_credits','0'::jsonb))<>'number'
     OR jsonb_typeof(coalesce(p_payload->'anonymous','true'::jsonb))<>'boolean' THEN
     RAISE EXCEPTION 'invalid wish' USING ERRCODE='22023';
   END IF;
   v_bounty:=coalesce((p_payload->>'bounty_credits')::numeric,0);
   v_anonymous:=coalesce((p_payload->>'anonymous')::boolean,true);
   IF v_bounty NOT IN (0,300,1000,3000) THEN RAISE EXCEPTION 'invalid wish' USING ERRCODE='22023'; END IF;
   INSERT INTO features.character_wishes(id,owner_user_id,body,visibility,is_anonymous)
     VALUES(p_wish_id,p_user_id,btrim(p_payload->>'body'),p_payload->>'visibility',v_anonymous) ON CONFLICT DO NOTHING;
   GET DIAGNOSTICS inserted=ROW_COUNT;
 END IF;
 SELECT * INTO w FROM features.character_wishes WHERE id=p_wish_id FOR UPDATE;
 IF NOT FOUND
   OR (w.withdrawn_at IS NOT NULL AND NOT (p_action='withdraw' AND w.owner_user_id=p_user_id)) THEN
   RAISE EXCEPTION 'wish unavailable' USING ERRCODE='P0404';
 END IF;
 SELECT * INTO b FROM billing.wish_bounties WHERE wish_id=p_wish_id;
 IF p_action='create' THEN
   IF w.owner_user_id<>p_user_id THEN RAISE EXCEPTION 'wish unavailable' USING ERRCODE='P0404'; END IF;
   IF inserted=1 THEN
     -- 余额不足时整条心愿随事务回滚，不会出现"发了心愿没扣钱"。
     IF v_bounty>0 THEN PERFORM billing.hold_wish_bounty(p_wish_id,p_user_id,v_bounty); END IF;
     SELECT * INTO b FROM billing.wish_bounties WHERE wish_id=p_wish_id;
   ELSIF w.body IS DISTINCT FROM btrim(p_payload->>'body') OR w.visibility IS DISTINCT FROM p_payload->>'visibility'
     OR w.is_anonymous IS DISTINCT FROM v_anonymous OR coalesce(b.bounty_credits,0)<>v_bounty THEN
     RAISE EXCEPTION 'wish already exists' USING ERRCODE='P0409';
   END IF;
 ELSIF p_action='support' THEN
   IF w.visibility<>'public' THEN RAISE EXCEPTION 'wish unavailable' USING ERRCODE='P0404'; END IF;
   IF jsonb_typeof(p_payload->'supported') IS DISTINCT FROM 'boolean' OR w.owner_user_id=p_user_id THEN
     RAISE EXCEPTION 'invalid support' USING ERRCODE='22023';
   END IF;
   IF (p_payload->>'supported')::boolean THEN
     INSERT INTO features.character_wish_supports(wish_id,user_id) VALUES(p_wish_id,p_user_id) ON CONFLICT DO NOTHING;
   ELSE DELETE FROM features.character_wish_supports WHERE wish_id=p_wish_id AND user_id=p_user_id;
   END IF;
 ELSIF p_action='withdraw' THEN
   IF w.owner_user_id<>p_user_id THEN RAISE EXCEPTION 'wish unavailable' USING ERRCODE='P0404'; END IF;
   -- 有悬赏：征集中且没有有效回应才能撤回并全额退款；已有回应或待分配时锁定；已结清的可以撤回（只是隐藏）。
   IF w.withdrawn_at IS NULL AND b.wish_id IS NOT NULL AND b.status IN ('collecting','allocating') THEN
     IF b.status='allocating' OR EXISTS(SELECT 1 FROM features.wish_bounty_turns(p_wish_id)) THEN
       RAISE EXCEPTION 'wish_bounty_locked' USING ERRCODE='P0409';
     END IF;
     PERFORM billing.refund_wish_bounty(p_wish_id);
   END IF;
   UPDATE features.character_wishes SET withdrawn_at=coalesce(withdrawn_at,now()) WHERE id=p_wish_id;
   RETURN jsonb_build_object('withdrawn',true);
 ELSIF p_action='respond' THEN
   IF w.visibility<>'public' THEN RAISE EXCEPTION 'wish unavailable' USING ERRCODE='P0404'; END IF;
   IF b.wish_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM features.character_wish_responses r
       WHERE r.wish_id=p_wish_id AND r.character_id=card_id) THEN
     IF w.owner_user_id=p_user_id THEN RAISE EXCEPTION 'wish_own' USING ERRCODE='P0409'; END IF;
     IF b.status<>'collecting' OR now()>=b.collect_ends_at THEN
       RAISE EXCEPTION 'wish_bounty_closed' USING ERRCODE='P0409';
     END IF;
     -- 只收心愿发出之后才首次发布的卡，避免旧卡到处挂着领钱。
     SELECT min(v.created_at) INTO v_first_published FROM app_core.character_versions v
      WHERE v.character_id=card_id AND v.audience='published';
     IF v_first_published IS NULL OR v_first_published<=w.created_at THEN
       RAISE EXCEPTION 'wish_card_not_new' USING ERRCODE='P0409';
     END IF;
     IF EXISTS(SELECT 1 FROM features.character_wish_responses r
         JOIN app_core.character_creations cr ON cr.character_id=r.character_id
        WHERE r.wish_id=p_wish_id AND cr.owner_user_id=p_user_id) THEN
       RAISE EXCEPTION 'wish_creator_already_responded' USING ERRCODE='P0409';
     END IF;
   END IF;
   INSERT INTO features.character_wish_responses(wish_id,character_id) VALUES(p_wish_id,card_id) ON CONFLICT DO NOTHING;
   GET DIAGNOSTICS inserted=ROW_COUNT;
   IF inserted=1 THEN
     INSERT INTO features.notifications(scope,category,title,body,user_id,is_published,published_at,kind,business_key,action_path,metadata)
     SELECT 'personal','interaction','你期待的角色有回应了','「'||left(card_name,100)||'」已经可以体验，去看看吧。',recipient,
       true,now(),'character_wish_response','wish_response:'||p_wish_id::text||':'||card_id::text||':'||recipient::text,
       '/wishes/'||p_wish_id::text,jsonb_build_object('wish_id',p_wish_id,'character_id',card_id)
     FROM (SELECT w.owner_user_id AS recipient UNION SELECT user_id FROM features.character_wish_supports WHERE wish_id=p_wish_id) recipients
     WHERE recipient<>p_user_id
     ON CONFLICT (business_key) WHERE business_key IS NOT NULL DO NOTHING;
   END IF;
   RETURN jsonb_build_object('linked',true);
 END IF;
 RETURN jsonb_build_object('wish',features.character_wish_dto(w,p_user_id));
END
$function$;

CREATE OR REPLACE FUNCTION features.close_wish_bounty(p_wish_id uuid)
RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  w features.character_wishes;
  b billing.wish_bounties;
  v_cards integer;
  v_awards jsonb;
  v_name text;
  v_credits text;
BEGIN
  -- wish-bounty-v1：推进一条到期悬赏。心愿行被手动分配占着就跳过，下一轮再来。
  SELECT * INTO w FROM features.character_wishes WHERE id = p_wish_id FOR UPDATE SKIP LOCKED;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  SELECT * INTO b FROM billing.wish_bounties WHERE wish_id = p_wish_id;
  v_credits := to_char(b.bounty_credits, 'FM9999990');
  SELECT count(*) INTO v_cards FROM features.wish_bounty_turns(p_wish_id);

  IF b.status = 'collecting' AND b.collect_ends_at <= now() THEN
    IF v_cards = 0 THEN
      PERFORM billing.refund_wish_bounty(p_wish_id);
      PERFORM features.notify_wish_bounty(p_wish_id, w.owner_user_id, 'refunded', '心愿悬赏已退回',
        '征集期内没有作品回应，✦' || v_credits || ' 星尘已全部退回你的余额。');
    ELSIF v_cards = 1 THEN
      SELECT jsonb_agg(jsonb_build_object('character_id', t.character_id, 'creator_user_id', t.creator_user_id,
               'credits', b.bounty_credits, 'chat_turns', t.chat_turns)), min(c.name)
        INTO v_awards, v_name
        FROM features.wish_bounty_turns(p_wish_id) t JOIN app_core.characters c ON c.id = t.character_id;
      PERFORM billing.award_wish_bounty(p_wish_id, v_awards, 'single', NULL);
      PERFORM features.notify_wish_bounty(p_wish_id, w.owner_user_id, 'auto_settled', '心愿悬赏已发放',
        '只有「' || left(v_name, 100) || '」回应了你的心愿，✦' || v_credits || ' 星尘已全部发给它。');
      PERFORM features.notify_wish_bounty_creators(p_wish_id);
    ELSE
      b := billing.open_wish_bounty_allocation(p_wish_id);
      PERFORM features.notify_wish_bounty(p_wish_id, w.owner_user_id, 'allocate_due', '征集结束，来分悬赏吧',
        '你的心愿收到 ' || v_cards || ' 部作品回应。请在 '
        || to_char(b.allocate_ends_at AT TIME ZONE 'Asia/Shanghai', 'FMMM"月"FMDD"日" HH24:MI')
        || ' 前分完 ✦' || v_credits || ' 星尘；到时没分，会按你和各作品的聊天轮数自动分。');
    END IF;
    RETURN true;
  ELSIF b.status = 'allocating' AND b.allocate_ends_at <= now() THEN
    IF v_cards = 0 THEN
      -- 待分配期间作品全部下架：没有可发的人，退回许愿人。
      PERFORM billing.refund_wish_bounty(p_wish_id);
      PERFORM features.notify_wish_bounty(p_wish_id, w.owner_user_id, 'refunded', '心愿悬赏已退回',
        '回应的作品都已下架，✦' || v_credits || ' 星尘已全部退回你的余额。');
    ELSE
      PERFORM billing.award_wish_bounty(p_wish_id, features.wish_bounty_auto_split(p_wish_id, b.bounty_credits), 'auto', NULL);
      PERFORM features.notify_wish_bounty(p_wish_id, w.owner_user_id, 'auto_settled', '心愿悬赏已自动发放',
        '分配期已过，✦' || v_credits || ' 星尘已按你和各作品的聊天轮数发给作者。');
      PERFORM features.notify_wish_bounty_creators(p_wish_id);
    END IF;
    RETURN true;
  END IF;
  RETURN false;
END
$function$;

CREATE OR REPLACE FUNCTION features.close_due_character_wish_bounties(p_limit integer DEFAULT 50)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  r record;
  v_done integer := 0;
BEGIN
  -- wish-bounty-v1：pg_cron 每 5 分钟调用。每条在子事务里处理，单条失败只记 WARNING（进 cron.job_run_details），不拖累其他。
  FOR r IN
    SELECT b.wish_id
      FROM billing.wish_bounties b
     WHERE (b.status = 'collecting' AND b.collect_ends_at <= now())
        OR (b.status = 'allocating' AND b.allocate_ends_at <= now())
     ORDER BY CASE WHEN b.status = 'collecting' THEN b.collect_ends_at ELSE b.allocate_ends_at END, b.wish_id
     LIMIT greatest(coalesce(p_limit, 50), 1)
  LOOP
    BEGIN
      IF features.close_wish_bounty(r.wish_id) THEN
        v_done := v_done + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'wish bounty close failed: wish=% sqlstate=% message=%', r.wish_id, SQLSTATE, SQLERRM;
    END;
  END LOOP;
  RETURN v_done;
END
$function$;

REVOKE ALL ON FUNCTION features.wish_bounty_turns(uuid), features.notify_wish_bounty(uuid, uuid, text, text, text),
  features.notify_wish_bounty_creators(uuid), features.wish_bounty_auto_split(uuid, numeric),
  features.allocate_character_wish_bounty(uuid, uuid, jsonb), features.close_wish_bounty(uuid),
  features.close_due_character_wish_bounties(integer), features.character_wish_dto(features.character_wishes, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION features.list_character_wishes(uuid, text, text, integer, integer, text),
  features.read_character_wish(uuid, uuid), features.mutate_character_wish(uuid, uuid, text, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION features.list_character_wishes(uuid, text, text, integer, integer, text),
  features.read_character_wish(uuid, uuid), features.mutate_character_wish(uuid, uuid, text, jsonb) TO service_role;

-- ── 6. 资金函数：原文守卫 + 精确替换（CONTRACT §7.2） ───────────────────────────
DO $money$
DECLARE
  v_fn regprocedure;
  v_def text;
  v_old text;
  v_new text;
  v_hits integer;
  v_expected text;
  i integer;
BEGIN
  FOR i IN 1..2 LOOP
    IF i = 1 THEN
      v_fn := 'billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb)'::regprocedure;
      v_old := $t$'status_refresh', 'novel_unlock')$t$;
      v_new := $t$'status_refresh', 'novel_unlock', 'wish_bounty_hold')$t$;
    ELSE
      v_fn := 'billing.grant_bonus_credits(uuid,numeric,text,text,text,jsonb)'::regprocedure;
      v_old := $t$CASE WHEN p_entry_type = 'creator_reward' THEN$t$;
      v_new := $t$CASE WHEN p_entry_type IN ('creator_reward', 'wish_bounty_award') THEN$t$;
    END IF;
    v_def := replace(pg_get_functiondef(v_fn), E'\r\n', E'\n');
    IF strpos(v_def, v_new) > 0 THEN
      CONTINUE;  -- 重跑：已替换
    END IF;
    v_hits := (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old);
    IF v_hits <> 1 THEN
      RAISE EXCEPTION 'wish_bounty: % 替换锚点命中 % 次（应为 1）', v_fn, v_hits;
    END IF;
    SELECT md5(replace(replace(prosrc, E'\r\n', E'\n'), v_old, v_new)) INTO v_expected FROM pg_proc WHERE oid = v_fn;
    EXECUTE replace(v_def, v_old, v_new);
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = v_fn) IS DISTINCT FROM v_expected THEN
      RAISE EXCEPTION 'wish_bounty: % 替换后原文不符', v_fn;
    END IF;
  END LOOP;
END
$money$;

-- ── 7. 定时推进（TEST 没有 pg_cron：只建函数） ───────────────────────────────────
DO $cron$
BEGIN
  -- 两层 IF：没装 pg_cron 的库不能在同一条件里提到 cron.job。
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'character_wish_bounty_deadlines') THEN
      PERFORM cron.schedule('character_wish_bounty_deadlines', '*/5 * * * *',
        'SELECT features.close_due_character_wish_bounties()');
    END IF;
  END IF;
END
$cron$;

-- ── 8. 自检 ──────────────────────────────────────────────────────────────────
DO $verify$
BEGIN
  IF has_function_privilege('service_role', 'billing.award_wish_bounty(uuid,jsonb,text,uuid)', 'EXECUTE')
     OR has_function_privilege('service_role', 'billing.hold_wish_bounty(uuid,uuid,numeric)', 'EXECUTE')
     OR has_function_privilege('service_role', 'features.close_due_character_wish_bounties(integer)', 'EXECUTE')
     OR has_function_privilege('anon', 'features.mutate_character_wish(uuid,uuid,text,jsonb)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'features.list_character_wishes(uuid,text,text,integer,integer,text)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'features.mutate_character_wish(uuid,uuid,text,jsonb)', 'EXECUTE') THEN
    RAISE EXCEPTION 'wish_bounty: 函数权限不符';
  END IF;
  IF to_regprocedure('features.list_character_wishes(uuid,text,text,integer,integer)') IS NOT NULL THEN
    RAISE EXCEPTION 'wish_bounty: 旧版 list_character_wishes 仍在';
  END IF;
  IF strpos((SELECT prosrc FROM pg_proc WHERE oid = 'billing.apply_wallet_debit(uuid,text,text,numeric,text,text,text,jsonb)'::regprocedure),
            '''wish_bounty_hold''') = 0
     OR strpos((SELECT prosrc FROM pg_proc WHERE oid = 'billing.grant_bonus_credits(uuid,numeric,text,text,text,jsonb)'::regprocedure),
            '''wish_bounty_award''') = 0 THEN
    RAISE EXCEPTION 'wish_bounty: 资金函数未更新';
  END IF;
END
$verify$;

NOTIFY pgrst, 'reload schema';
COMMIT;
