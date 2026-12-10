-- 2026-12-10 TG 简介挂链接领奖 + 拉新改送畅聊（任务 .trellis/tasks/12-10-bio-link-reward）
-- domain: billing, traffic, features, admin, analytics
--
-- 1. 新表 billing.bio_link_rewards（M）：简介挂链接每日奖励记账，一人一个北京日期一行；
--    billing.grant_bio_link_reward 同事务记账 + 经 grant_bonus_credits 入账（新 entry_type bio_link_reward）。
-- 2. 拉新奖励从星尘改为邀请人免费畅聊：
--    - traffic.invite_reward_logs 加 free_chat_hours，credits 允许 0（星尘 / 畅聊二选一）；
--    - check_invite_chat_rounds_reward / check_invite_first_paid_reward 改为只读判定（返回 eligible）；
--    - grant_invite_reward 改为「锁关系 → 复判 → 记台账 → 顺延畅聊 → 消息」，起点由后端算好传入；
--    - bind_invite 不再在库里补判（后端绑定成功后补调，发畅聊要算顺延起点）；
--    - 规则读 miniapp_invite_reward_rules 的 free_chat_days，缺失即不发（旧形状配置不会误发）；
--      admin.validate_invite_reward_rules 换成新形状；admin.list_invite_records 记录带 free_chat_hours。
-- 3. features.grant_free_chat_manual：同一用户串行，起点再取其未结束 grant 的最大结束时间（两笔同时到账不重叠）。
-- 4. traffic.ensure_invite_code 加 p_mark_center_entered（默认 true 保持原行为）：简介检测拿码时不记「进过邀请中心」。
-- 5. 增长弹窗白名单加 bio_link；托管 key bio_link_config 登记 + 校验（迁移不写值，缺配置时功能关闭）。
-- 6. 看板视图 analytics.bio_link_daily。
--
-- 发布：TEST 单文件 → 核对 → 生产单文件 → 部署后端 → admin CLI 发布 miniapp_invite_reward_rules（新形状）与
--       bio_link_config → 部署前端/运营台。迁移后到配置发布前，拉新奖励因配置缺天数而不发（旧星尘奖励已停）。
--       旧后端兼容：check 的返回不再是 granted（只少一条日志）；ensure_invite_code 默认行为不变；bind 返回不变。
-- 重跑：表/列/约束 IF NOT EXISTS 或先查后建；函数 CREATE OR REPLACE（返回类型变化的先 DROP IF EXISTS）；
--       锚点替换已替换则跳过、锚点对不上整份回滚。
-- 验证：bash scripts/test-bio-link-reward-migration.sh（底座 fixtures/bio_link_reward_baseline.sql，函数原文 md5 与生产一致）
-- 回滚（先回退后端；已发的星尘与畅聊不回收）：
--   DROP VIEW analytics.bio_link_daily; DROP FUNCTION billing.grant_bio_link_reward(uuid,date,integer);
--   DROP FUNCTION traffic.read_invite_reward_rule(text); DROP FUNCTION admin.validate_bio_link_config(jsonb,text);
--   DROP FUNCTION traffic.grant_invite_reward(text,uuid,text,timestamptz);
--   DROP FUNCTION traffic.check_invite_chat_rounds_reward(uuid); DROP FUNCTION traffic.check_invite_first_paid_reward(uuid,text);
--   DROP FUNCTION traffic.ensure_invite_code(uuid,boolean);
--   再用 fixtures/bio_link_reward_baseline.sql 里的原文重建 10 个函数（含三个锚点替换的）并恢复 GRANT；
--   UPDATE admin.managed_config_keys SET retired_at = now() WHERE config_key = 'bio_link_config';
--   billing.bio_link_rewards、invite_reward_logs.free_chat_hours 保留（有钱/有发放记录）。

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $guard$
BEGIN
  IF to_regclass('billing.wallet_ledger') IS NULL
     OR to_regclass('traffic.invite_reward_logs') IS NULL
     OR to_regclass('traffic.invite_relations') IS NULL
     OR to_regclass('features.free_chat_grants') IS NULL
     OR to_regclass('features.notifications') IS NULL
     OR to_regclass('admin.managed_config_keys') IS NULL
     OR to_regprocedure('billing.grant_bonus_credits(uuid,numeric,text,text,text,jsonb)') IS NULL
     OR to_regprocedure('features.grant_free_chat_manual(uuid,integer,timestamptz,text,text)') IS NULL
     OR to_regprocedure('admin.validate_managed_config_value(text,jsonb,text)') IS NULL THEN
    RAISE EXCEPTION 'bio_link_reward: 缺少依赖对象（billing / traffic 邀请 / features 畅聊与消息 / admin 托管配置），请确认目标库';
  END IF;
END
$guard$;

-- ── 1. 简介每日奖励 ─────────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS billing.bio_link_rewards (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  reward_date date NOT NULL,
  credits numeric(14,1) NOT NULL,
  reward_ledger_id uuid,
  granted_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bio_link_rewards_pkey PRIMARY KEY (id),
  CONSTRAINT bio_link_rewards_user_date_key UNIQUE (user_id, reward_date),
  CONSTRAINT bio_link_rewards_credits_check CHECK (credits > 0),
  CONSTRAINT bio_link_rewards_user_id_fkey FOREIGN KEY (user_id)
    REFERENCES app_core.users(id) ON DELETE CASCADE,
  CONSTRAINT bio_link_rewards_reward_ledger_id_fkey FOREIGN KEY (reward_ledger_id)
    REFERENCES billing.wallet_ledger(id)
);
COMMENT ON TABLE billing.bio_link_rewards IS
  'TG 简介挂链接每日奖励记账（2026-12-10）：一人一个北京日期一行；只经 billing.grant_bio_link_reward 写入，同事务记流水';
COMMENT ON COLUMN billing.bio_link_rewards.reward_date IS '北京日期；(user_id, reward_date) 唯一即每日幂等键';
COMMENT ON COLUMN billing.bio_link_rewards.reward_ledger_id IS
  '这笔星尘的流水（entry_type = bio_link_reward）；与行同事务回填，提交后恒非空';
ALTER TABLE billing.bio_link_rewards ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON billing.bio_link_rewards FROM PUBLIC, anon, authenticated;
GRANT SELECT ON billing.bio_link_rewards TO service_role;

-- 流水类型：保留现有表达式与注释，只追加 bio_link_reward，仍为 NOT VALID（不扫历史流水）。
DO $ledger_types$
DECLARE
  v_column smallint;
  v_expression text;
  v_comment text;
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
    RAISE EXCEPTION 'bio_link_reward: wallet type constraint differs';
  END IF;
  IF strpos(v_expression, '''bio_link_reward''::text') > 0 THEN
    RETURN;
  END IF;
  IF strpos(v_expression, '''bonus_merge''::text') = 0 THEN
    RAISE EXCEPTION 'bio_link_reward: wallet type constraint lacks bonus_merge (run 20261209_merge_bonus_into_main first)';
  END IF;
  ALTER TABLE billing.wallet_ledger DROP CONSTRAINT wallet_ledger_entry_type_check;
  EXECUTE format(
    'ALTER TABLE billing.wallet_ledger ADD CONSTRAINT wallet_ledger_entry_type_check CHECK ((%s) OR entry_type = %L) NOT VALID',
    v_expression, 'bio_link_reward');
  IF v_comment IS NOT NULL THEN
    EXECUTE format('COMMENT ON CONSTRAINT wallet_ledger_entry_type_check ON billing.wallet_ledger IS %L', v_comment);
  END IF;
END
$ledger_types$;

CREATE OR REPLACE FUNCTION billing.grant_bio_link_reward(
  p_user_id uuid,
  p_reward_date date,
  p_credits integer
)
RETURNS TABLE(status text, credits integer, ledger_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Shanghai')::date;
  v_reward_id uuid;
  v_grant record;
BEGIN
  IF p_user_id IS NULL OR p_reward_date IS NULL OR p_credits IS NULL
     OR p_credits < 1 OR p_credits > 1000 THEN
    RAISE EXCEPTION 'grant_bio_link_reward: invalid arguments' USING ERRCODE = '22023';
  END IF;
  -- 只发「今天」的奖励；前后各留一天，容忍应用与数据库在零点附近的时钟差。
  IF p_reward_date < v_today - 1 OR p_reward_date > v_today + 1 THEN
    RAISE EXCEPTION 'grant_bio_link_reward: reward_date % out of range', p_reward_date USING ERRCODE = '22023';
  END IF;

  INSERT INTO billing.bio_link_rewards (user_id, reward_date, credits)
  VALUES (p_user_id, p_reward_date, p_credits)
  ON CONFLICT ON CONSTRAINT bio_link_rewards_user_date_key DO NOTHING
  RETURNING id INTO v_reward_id;

  IF v_reward_id IS NULL THEN
    RETURN QUERY SELECT 'duplicated'::text, 0, NULL::uuid;
    RETURN;
  END IF;

  SELECT * INTO v_grant
  FROM billing.grant_bonus_credits(
    p_user_id, p_credits, 'bio_link_reward', 'bio_link_reward', v_reward_id::text,
    jsonb_build_object('reward_date', p_reward_date)
  );
  UPDATE billing.bio_link_rewards AS r
  SET reward_ledger_id = v_grant.o_ledger_id
  WHERE r.id = v_reward_id;

  RETURN QUERY SELECT 'granted'::text, p_credits, v_grant.o_ledger_id;
END;
$function$;
COMMENT ON FUNCTION billing.grant_bio_link_reward(uuid, date, integer) IS
  '简介挂链接每日奖励：(用户, 北京日期) 首次才入账，重复调用返回 duplicated';
REVOKE ALL ON FUNCTION billing.grant_bio_link_reward(uuid, date, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION billing.grant_bio_link_reward(uuid, date, integer) TO service_role;

-- ── 2. 拉新奖励改送畅聊 ─────────────────────────────────────────────────────────────────────
ALTER TABLE traffic.invite_reward_logs ADD COLUMN IF NOT EXISTS free_chat_hours integer;
COMMENT ON COLUMN traffic.invite_reward_logs.free_chat_hours IS
  '2026-12-10 起拉新奖励送邀请人的免费畅聊小时数（对应 features.free_chat_grants 里 reason = invite_reward:<本行 id> 的一行）；旧星尘奖励为空';
COMMENT ON COLUMN traffic.invite_reward_logs.credits IS
  '2026-12-10 前的星尘奖励数（流水在 wallet_ledger）；之后的畅聊奖励为 0';

DO $reward_check$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'traffic.invite_reward_logs'::regclass AND conname = 'invite_reward_logs_credits_check'
  ) THEN
    ALTER TABLE traffic.invite_reward_logs DROP CONSTRAINT invite_reward_logs_credits_check;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'traffic.invite_reward_logs'::regclass AND conname = 'invite_reward_logs_reward_check'
  ) THEN
    ALTER TABLE traffic.invite_reward_logs ADD CONSTRAINT invite_reward_logs_reward_check CHECK (
      (credits > 0 AND free_chat_hours IS NULL)
      OR (credits = 0 AND free_chat_hours IS NOT NULL AND free_chat_hours BETWEEN 1 AND 720)
    );
  END IF;
END
$reward_check$;

-- 规则：{ rules: [{ rule_key, enabled, free_chat_days, threshold_rounds? }] }；未启用、缺天数或形状不对都当没有。
CREATE OR REPLACE FUNCTION traffic.read_invite_reward_rule(p_rule_key text)
RETURNS TABLE(free_chat_days integer, threshold_rounds integer)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
  SELECT
    (r.rule ->> 'free_chat_days')::integer,
    CASE WHEN COALESCE(r.rule ->> 'threshold_rounds', '') ~ '^[1-9][0-9]{0,2}$'
      THEN (r.rule ->> 'threshold_rounds')::integer ELSE 3 END
  FROM app_core.runtime_config AS rc
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(rc.value -> 'rules') = 'array' THEN rc.value -> 'rules' ELSE '[]'::jsonb END
  ) AS r(rule)
  WHERE rc.key = 'miniapp_invite_reward_rules'
    AND jsonb_typeof(r.rule) = 'object'
    AND r.rule ->> 'rule_key' = p_rule_key
    AND jsonb_typeof(r.rule -> 'enabled') = 'boolean'
    AND (r.rule ->> 'enabled')::boolean
    AND COALESCE(r.rule ->> 'free_chat_days', '') ~ '^([1-9]|[12][0-9]|30)$'
  LIMIT 1
$function$;
COMMENT ON FUNCTION traffic.read_invite_reward_rule(text) IS
  '读拉新奖励规则（免费畅聊天数、3 轮门槛）；规则停用或没配天数时无行';
REVOKE ALL ON FUNCTION traffic.read_invite_reward_rule(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION traffic.read_invite_reward_rule(text) TO service_role;

DROP FUNCTION IF EXISTS traffic.check_invite_chat_rounds_reward(uuid);
CREATE FUNCTION traffic.check_invite_chat_rounds_reward(p_invitee_user_id uuid)
RETURNS TABLE(
  status text,
  relation_id uuid,
  inviter_user_id uuid,
  free_chat_days integer,
  total_round bigint,
  threshold_rounds integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_relation traffic.invite_relations%ROWTYPE;
  v_days integer;
  v_threshold integer;
  v_total bigint;
BEGIN
  SELECT r.* INTO v_relation
  FROM traffic.invite_relations AS r
  WHERE r.invitee_user_id = p_invitee_user_id;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'no_relation'::text, NULL::uuid, NULL::uuid, 0, 0::bigint, NULL::integer;
    RETURN;
  END IF;

  -- 每个新人只算一次：按旧规则（注册 200、3 轮 200 星尘）发过的关系也算领过。
  IF EXISTS (
    SELECT 1 FROM traffic.invite_reward_logs AS l
    WHERE l.relation_id = v_relation.id
      AND l.rule_key IN ('invitee_registered', 'invitee_chat_rounds')
      AND l.event_ref = p_invitee_user_id::text
  ) THEN
    RETURN QUERY SELECT 'duplicated'::text, v_relation.id, v_relation.inviter_user_id, 0, 0::bigint, NULL::integer;
    RETURN;
  END IF;

  SELECT rr.free_chat_days, rr.threshold_rounds INTO v_days, v_threshold
  FROM traffic.read_invite_reward_rule('invitee_chat_rounds') AS rr;
  IF v_days IS NULL THEN
    RETURN QUERY SELECT 'skipped'::text, v_relation.id, v_relation.inviter_user_id, 0, 0::bigint, NULL::integer;
    RETURN;
  END IF;

  v_total := experience.user_total_round(p_invitee_user_id);
  IF v_total < v_threshold THEN
    RETURN QUERY SELECT 'below_threshold'::text, v_relation.id, v_relation.inviter_user_id, v_days, v_total, v_threshold;
    RETURN;
  END IF;

  RETURN QUERY SELECT 'eligible'::text, v_relation.id, v_relation.inviter_user_id, v_days, v_total, v_threshold;
END;
$function$;
COMMENT ON FUNCTION traffic.check_invite_chat_rounds_reward(uuid) IS
  '拉新 3 轮奖励只读判定：eligible 时由后端算邀请人畅聊顺延起点，再调 grant_invite_reward 发放';
REVOKE ALL ON FUNCTION traffic.check_invite_chat_rounds_reward(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION traffic.check_invite_chat_rounds_reward(uuid) TO service_role;

DROP FUNCTION IF EXISTS traffic.check_invite_first_paid_reward(uuid, text);
CREATE FUNCTION traffic.check_invite_first_paid_reward(p_invitee_user_id uuid, p_order_id text)
RETURNS TABLE(status text, relation_id uuid, inviter_user_id uuid, free_chat_days integer)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_relation traffic.invite_relations%ROWTYPE;
  v_order billing.payment_orders%ROWTYPE;
  v_settled_orders bigint;
  v_days integer;
BEGIN
  SELECT r.* INTO v_relation
  FROM traffic.invite_relations AS r
  WHERE r.invitee_user_id = p_invitee_user_id;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'no_relation'::text, NULL::uuid, NULL::uuid, 0;
    RETURN;
  END IF;

  SELECT o.* INTO v_order FROM billing.payment_orders AS o WHERE o.id = p_order_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'check_invite_first_paid_reward: 支付订单 % 不存在', p_order_id USING ERRCODE = '22023';
  END IF;
  IF v_order.user_id IS DISTINCT FROM p_invitee_user_id THEN
    RAISE EXCEPTION 'check_invite_first_paid_reward: 订单 % 不属于用户 %', p_order_id, p_invitee_user_id
      USING ERRCODE = '22023';
  END IF;

  -- VIP 履约后 credits_added 仍为 false。已履约现金支付认 fulfillment_applied；
  -- 非 VIP 的历史行在 fulfillment 回填前仍认 credits_added。
  IF v_order.status <> 'completed'
     OR NOT (
       COALESCE(v_order.fulfillment_applied, false)
       OR (COALESCE(v_order.product_type, 'credits') <> 'vip' AND v_order.credits_added IS TRUE)
     ) THEN
    RETURN QUERY SELECT 'not_settled'::text, v_relation.id, v_relation.inviter_user_id, 0;
    RETURN;
  END IF;

  -- 本笔自己也在计数里，所以 >1 才不是首笔。不读 first_paid_at，履约后它已经非空。
  SELECT count(*) INTO v_settled_orders
  FROM billing.payment_orders AS o
  WHERE o.user_id = p_invitee_user_id
    AND o.status = 'completed'
    AND (
      COALESCE(o.fulfillment_applied, false)
      OR (COALESCE(o.product_type, 'credits') <> 'vip' AND o.credits_added IS TRUE)
    );
  IF v_settled_orders > 1 THEN
    RETURN QUERY SELECT 'not_first_paid'::text, v_relation.id, v_relation.inviter_user_id, 0;
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM traffic.invite_reward_logs AS l
    WHERE l.relation_id = v_relation.id AND l.rule_key = 'invitee_first_paid'
  ) THEN
    RETURN QUERY SELECT 'duplicated'::text, v_relation.id, v_relation.inviter_user_id, 0;
    RETURN;
  END IF;

  SELECT rr.free_chat_days INTO v_days FROM traffic.read_invite_reward_rule('invitee_first_paid') AS rr;
  IF v_days IS NULL THEN
    RETURN QUERY SELECT 'skipped'::text, v_relation.id, v_relation.inviter_user_id, 0;
    RETURN;
  END IF;

  RETURN QUERY SELECT 'eligible'::text, v_relation.id, v_relation.inviter_user_id, v_days;
END;
$function$;
COMMENT ON FUNCTION traffic.check_invite_first_paid_reward(uuid, text) IS
  '拉新首付奖励只读判定：eligible 时由后端算邀请人畅聊顺延起点，再调 grant_invite_reward 发放';
REVOKE ALL ON FUNCTION traffic.check_invite_first_paid_reward(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION traffic.check_invite_first_paid_reward(uuid, text) TO service_role;

DROP FUNCTION IF EXISTS traffic.grant_invite_reward(uuid, text, text);
DROP FUNCTION IF EXISTS traffic.grant_invite_reward(text, uuid, text, timestamptz);
CREATE FUNCTION traffic.grant_invite_reward(
  p_rule_key text,
  p_invitee_user_id uuid,
  p_order_id text,
  p_extend_from timestamptz
)
RETURNS TABLE(
  status text,
  inviter_user_id uuid,
  free_chat_hours integer,
  starts_at timestamptz,
  ends_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_relation_id uuid;
  v_inviter uuid;
  v_status text;
  v_days integer;
  v_hours integer;
  v_event_ref text;
  v_log_id uuid;
  v_starts timestamptz;
  v_ends timestamptz;
BEGIN
  IF p_rule_key IS NULL OR p_rule_key NOT IN ('invitee_chat_rounds', 'invitee_first_paid')
     OR p_invitee_user_id IS NULL
     OR (p_rule_key = 'invitee_first_paid' AND COALESCE(btrim(p_order_id), '') = '') THEN
    RAISE EXCEPTION 'grant_invite_reward: invalid arguments' USING ERRCODE = '22023';
  END IF;

  -- 锁关系行：同一新人的并发发奖串行，下面复判时能看到先到那笔的台账。
  SELECT r.id, r.inviter_user_id INTO v_relation_id, v_inviter
  FROM traffic.invite_relations AS r
  WHERE r.invitee_user_id = p_invitee_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'no_relation'::text, NULL::uuid, 0, NULL::timestamptz, NULL::timestamptz;
    RETURN;
  END IF;

  -- 复判：调用方传进来的结论不作数，发不发以此刻的判定为准。
  IF p_rule_key = 'invitee_chat_rounds' THEN
    SELECT c.status, c.free_chat_days INTO v_status, v_days
    FROM traffic.check_invite_chat_rounds_reward(p_invitee_user_id) AS c;
    v_event_ref := p_invitee_user_id::text;
  ELSE
    SELECT c.status, c.free_chat_days INTO v_status, v_days
    FROM traffic.check_invite_first_paid_reward(p_invitee_user_id, p_order_id) AS c;
    v_event_ref := p_order_id;
  END IF;
  IF v_status IS DISTINCT FROM 'eligible' THEN
    RETURN QUERY SELECT COALESCE(v_status, 'skipped'), v_inviter, 0, NULL::timestamptz, NULL::timestamptz;
    RETURN;
  END IF;

  v_hours := v_days * 24;
  INSERT INTO traffic.invite_reward_logs (
    relation_id, inviter_user_id, rule_key, event_ref, credits, free_chat_hours
  ) VALUES (
    v_relation_id, v_inviter, p_rule_key, v_event_ref, 0, v_hours
  )
  ON CONFLICT ON CONSTRAINT invite_reward_dedup DO NOTHING
  RETURNING id INTO v_log_id;
  IF v_log_id IS NULL THEN
    RETURN QUERY SELECT 'duplicated'::text, v_inviter, 0, NULL::timestamptz, NULL::timestamptz;
    RETURN;
  END IF;

  SELECT g.starts_at, g.ends_at INTO v_starts, v_ends
  FROM features.grant_free_chat_manual(
    v_inviter, v_hours, p_extend_from, 'invite', 'invite_reward:' || v_log_id::text
  ) AS g;

  INSERT INTO features.notifications
    (scope, category, title, body, user_id, is_published, published_at)
  VALUES (
    'official', 'system', '免费畅聊 +' || v_days || ' 天',
    CASE WHEN p_rule_key = 'invitee_first_paid'
      THEN '你带来的新人充值了，送你 ' || v_days || ' 天免费畅聊，已延长到 '
      ELSE '有新人通过你的链接进来了，送你 ' || v_days || ' 天免费畅聊，已延长到 '
    END || to_char(v_ends AT TIME ZONE 'Asia/Shanghai', 'FMMM"月"FMDD"日" HH24:MI') || '。',
    v_inviter, true, now()
  );

  RETURN QUERY SELECT 'granted'::text, v_inviter, v_hours, v_starts, v_ends;
END;
$function$;
COMMENT ON FUNCTION traffic.grant_invite_reward(text, uuid, text, timestamptz) IS
  '拉新送邀请人免费畅聊：锁关系 → 复判 → 记台账（invite_reward_dedup 去重）→ 顺延畅聊 → 消息；p_extend_from 为后端算的畅聊连续开放终点';
REVOKE ALL ON FUNCTION traffic.grant_invite_reward(text, uuid, text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION traffic.grant_invite_reward(text, uuid, text, timestamptz) TO service_role;

-- bind_invite：去掉末尾的库内补判（后端绑定成功后补调发奖助手）。
DO $bind$
DECLARE
  v_proc constant regprocedure := 'traffic.bind_invite(uuid,text)'::regprocedure;
  v_anchor constant text :=
    E'\n  -- 绑定只建立归因关系；若用户在绑定补报前已满足轮次阈值，这里补做一次达标检查。'
    || E'\n  PERFORM traffic.check_invite_chat_rounds_reward(p_invitee_user_id);\n';
  v_replacement constant text :=
    E'\n  -- 绑定只建立归因关系；绑定前已满 3 轮的，由后端在 bound 之后补判并发畅聊（要算邀请人的顺延起点）。\n';
  v_def text;
  v_hits integer;
BEGIN
  v_def := replace(pg_get_functiondef(v_proc), E'\r', '');
  IF position('PERFORM traffic.check_invite_chat_rounds_reward' IN v_def) = 0 THEN
    RETURN;  -- 已改过（重跑）
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor);
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'bio_link_reward: bind_invite anchor found % times; refusing to rewrite', v_hits;
  END IF;
  EXECUTE replace(v_def, v_anchor, v_replacement);
END
$bind$;

-- 简介检测要拿码，但不能把用户记成「进过邀请中心」（那会去掉「邀请有礼」的提醒角标）。
DROP FUNCTION IF EXISTS traffic.ensure_invite_code(uuid);
CREATE OR REPLACE FUNCTION traffic.ensure_invite_code(
  p_user_id uuid,
  p_mark_center_entered boolean DEFAULT true
)
RETURNS TABLE(code text, first_visit boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_existing traffic.invite_codes%ROWTYPE;
  v_code TEXT;
  v_attempt INTEGER := 0;
  v_mark BOOLEAN := COALESCE(p_mark_center_entered, true);
BEGIN
  LOOP
    v_attempt := v_attempt + 1;
    IF v_attempt > 5 THEN
      RAISE EXCEPTION 'ensure_invite_code: 分配邀请码重试超限（user %）', p_user_id;
    END IF;

    -- 8 位大写十六进制短码，与 Telegram startapp 允许字符集兼容。
    v_code := upper(substr(md5(gen_random_uuid()::text), 1, 8));
    BEGIN
      INSERT INTO traffic.invite_codes (user_id, code, center_first_entered_at)
      VALUES (p_user_id, v_code, CASE WHEN v_mark THEN now() END);
      RETURN QUERY SELECT v_code, v_mark;
      RETURN;
    EXCEPTION WHEN unique_violation THEN
      SELECT * INTO v_existing
      FROM traffic.invite_codes
      WHERE user_id = p_user_id;

      IF FOUND THEN
        -- 用户已有码：必要时补记首次进入时间（并发下由 IS NULL 守卫保证只记一次）。
        IF v_mark AND v_existing.center_first_entered_at IS NULL THEN
          UPDATE traffic.invite_codes
          SET center_first_entered_at = now()
          WHERE user_id = p_user_id
            AND center_first_entered_at IS NULL;
          RETURN QUERY SELECT v_existing.code, TRUE;
        ELSE
          RETURN QUERY SELECT v_existing.code, FALSE;
        END IF;
        RETURN;
      END IF;
      -- 码撞车（非 user_id 冲突）：换码重试。
    END;
  END LOOP;
END;
$function$;
COMMENT ON FUNCTION traffic.ensure_invite_code(uuid, boolean) IS
  '取/建本人邀请码；p_mark_center_entered = false 时不记首次进入邀请中心（简介挂链接检测用）';
REVOKE ALL ON FUNCTION traffic.ensure_invite_code(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION traffic.ensure_invite_code(uuid, boolean) TO service_role;

-- 运营查询：每条奖励记录带上畅聊小时数（签名不变）。
DO $list$
DECLARE
  v_proc constant regprocedure :=
    'admin.list_invite_records(text,text,timestamptz,timestamptz,text,integer,integer)'::regprocedure;
  v_anchor constant text := E'\n          ''credits'', l.credits,\n';
  v_replacement constant text :=
    E'\n          ''credits'', l.credits,\n          ''free_chat_hours'', l.free_chat_hours,\n';
  v_def text;
  v_hits integer;
BEGIN
  v_def := replace(pg_get_functiondef(v_proc), E'\r', '');
  IF position('''free_chat_hours''' IN v_def) > 0 THEN
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor);
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'bio_link_reward: list_invite_records anchor found % times; refusing to rewrite', v_hits;
  END IF;
  EXECUTE replace(v_def, v_anchor, v_replacement);
END
$list$;

CREATE OR REPLACE FUNCTION admin.validate_invite_reward_rules(p_value jsonb)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog'
AS $function$
-- 2026-12-10 起拉新送邀请人免费畅聊：{ rules: [{ rule_key, enabled, free_chat_days, threshold_rounds? }] }。
DECLARE
  v_rule jsonb;
  v_key text;
  v_seen text[] := ARRAY[]::text[];
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value) IS DISTINCT FROM 'object'
     OR (p_value - 'rules') <> '{}'::jsonb THEN
    RAISE EXCEPTION 'miniapp_invite_reward_rules must be an object with only rules' USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_value -> 'rules') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_value -> 'rules') NOT BETWEEN 1 AND 2 THEN
    RAISE EXCEPTION 'rules must be an array of 1-2 rules' USING ERRCODE = '22023';
  END IF;

  FOR v_rule IN SELECT jsonb_array_elements(p_value -> 'rules') LOOP
    IF jsonb_typeof(v_rule) IS DISTINCT FROM 'object'
       OR (v_rule - 'rule_key' - 'enabled' - 'free_chat_days' - 'threshold_rounds') <> '{}'::jsonb THEN
      RAISE EXCEPTION 'each rule only allows rule_key, enabled, free_chat_days, threshold_rounds' USING ERRCODE = '22023';
    END IF;
    v_key := v_rule ->> 'rule_key';
    IF v_key IS NULL OR v_key NOT IN ('invitee_chat_rounds', 'invitee_first_paid') THEN
      RAISE EXCEPTION 'rule_key must be invitee_chat_rounds or invitee_first_paid' USING ERRCODE = '22023';
    END IF;
    IF v_key = ANY (v_seen) THEN
      RAISE EXCEPTION 'duplicated rule_key: %', v_key USING ERRCODE = '22023';
    END IF;
    v_seen := v_seen || v_key;
    IF jsonb_typeof(v_rule -> 'enabled') IS DISTINCT FROM 'boolean' THEN
      RAISE EXCEPTION 'rule % enabled must be a boolean', v_key USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(v_rule -> 'free_chat_days') IS DISTINCT FROM 'number'
       OR (v_rule ->> 'free_chat_days') !~ '^([1-9]|[12][0-9]|30)$' THEN
      RAISE EXCEPTION 'rule % free_chat_days must be an integer 1-30', v_key USING ERRCODE = '22023';
    END IF;
    IF v_rule ? 'threshold_rounds' AND (
         v_key <> 'invitee_chat_rounds'
         OR jsonb_typeof(v_rule -> 'threshold_rounds') IS DISTINCT FROM 'number'
         OR (v_rule ->> 'threshold_rounds') !~ '^[1-9][0-9]?$'
       ) THEN
      RAISE EXCEPTION 'threshold_rounds must be an integer 1-99 on invitee_chat_rounds' USING ERRCODE = '22023';
    END IF;
  END LOOP;
END;
$function$;
REVOKE ALL ON FUNCTION admin.validate_invite_reward_rules(jsonb) FROM PUBLIC, anon, authenticated;

-- ── 3. 免费畅聊顺延：同一用户串行、接在已有 grant 之后 ─────────────────────────────────────────
CREATE OR REPLACE FUNCTION features.grant_free_chat_manual(
  p_user_id uuid,
  p_hours integer,
  p_extend_from timestamp with time zone,
  p_operator text,
  p_reason text
)
RETURNS TABLE(starts_at timestamp with time zone, ends_at timestamp with time zone)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_starts TIMESTAMPTZ;
  v_ends TIMESTAMPTZ;
  v_latest TIMESTAMPTZ;
BEGIN
  IF p_hours IS NULL OR p_hours < 1 OR p_hours > 720 THEN
    RAISE EXCEPTION 'p_hours 必须在 1..720' USING ERRCODE = '22023';
  END IF;
  IF p_extend_from IS NOT NULL AND p_extend_from > now() + INTERVAL '62 days' THEN
    RAISE EXCEPTION 'p_extend_from 过远' USING ERRCODE = '22023';
  END IF;
  IF coalesce(btrim(p_operator), '') = '' THEN
    RAISE EXCEPTION 'p_operator 不能为空' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app_core.users u WHERE u.id = p_user_id) THEN
    RAISE EXCEPTION '用户不存在' USING ERRCODE = 'P0002';
  END IF;

  -- 同一用户的两笔（运营连点、两个拉新奖励同时到账）串行：后一笔看得到前一笔，接在它后面，不重叠。
  PERFORM pg_advisory_xact_lock(hashtextextended('features.free_chat_grants:' || p_user_id::text, 0));
  SELECT max(g.ends_at) INTO v_latest
  FROM features.free_chat_grants AS g
  WHERE g.user_id = p_user_id AND g.ends_at > now();

  v_starts := GREATEST(now(), COALESCE(p_extend_from, now()), COALESCE(v_latest, now()));
  v_ends := v_starts + make_interval(hours => p_hours);
  INSERT INTO features.free_chat_grants (user_id, starts_at, ends_at, hours, operator, reason)
  VALUES (p_user_id, v_starts, v_ends, p_hours, btrim(p_operator), NULLIF(btrim(coalesce(p_reason, '')), ''));
  RETURN QUERY SELECT v_starts, v_ends;
END;
$function$;

-- ── 4. 增长弹窗白名单加 bio_link ─────────────────────────────────────────────────────────────
DO $prompt$
DECLARE
  v_proc constant regprocedure :=
    'features.record_growth_prompt_event(uuid,text,text,integer,integer)'::regprocedure;
  v_anchor constant text := 'p_prompt NOT IN (''community'', ''vip'')';
  v_replacement constant text := 'p_prompt NOT IN (''community'', ''vip'', ''bio_link'')';
  v_def text;
  v_hits integer;
BEGIN
  v_def := replace(pg_get_functiondef(v_proc), E'\r', '');
  IF position(v_replacement IN v_def) > 0 THEN
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor);
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'bio_link_reward: record_growth_prompt_event anchor found % times; refusing to rewrite', v_hits;
  END IF;
  EXECUTE replace(v_def, v_anchor, v_replacement);
END
$prompt$;

-- ── 5. 托管配置 bio_link_config ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION admin.validate_bio_link_config(p_value jsonb, p_text_value text)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog'
AS $function$
-- 只保证落库形状；字段细则以 shared BioLinkConfigSchema 为准。
DECLARE
  v_platform text;
  v_url jsonb;
BEGIN
  IF p_text_value IS NOT NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
     OR (p_value - 'enabled' - 'daily_credits' - 'monthly_credits' - 'intro_text' - 'prompt' - 'tutorial') <> '{}'::jsonb
     OR jsonb_typeof(p_value -> 'enabled') IS DISTINCT FROM 'boolean'
     OR COALESCE(p_value ->> 'daily_credits', '') !~ '^[1-9][0-9]{0,2}$|^1000$'
     OR jsonb_typeof(p_value -> 'daily_credits') IS DISTINCT FROM 'number'
     OR COALESCE(p_value ->> 'monthly_credits', '') !~ '^[1-9][0-9]{0,4}$|^100000$'
     OR jsonb_typeof(p_value -> 'monthly_credits') IS DISTINCT FROM 'number'
     OR jsonb_typeof(p_value -> 'intro_text') IS DISTINCT FROM 'string'
     OR char_length(btrim(p_value ->> 'intro_text')) NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'bio_link_config requires enabled, daily_credits 1-1000, monthly_credits, intro_text 1-60 chars, prompt, tutorial'
      USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_value -> 'prompt') IS DISTINCT FROM 'object'
     OR ((p_value -> 'prompt') - 'enabled' - 'min_account_age_days' - 'max_shows' - 'min_interval_hours') <> '{}'::jsonb
     OR jsonb_typeof(p_value #> '{prompt,enabled}') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_value #> '{prompt,min_account_age_days}') IS DISTINCT FROM 'number'
     OR (p_value #>> '{prompt,min_account_age_days}') !~ '^([0-9]|[1-9][0-9]|[12][0-9][0-9]|3[0-5][0-9]|36[0-5])$'
     OR jsonb_typeof(p_value #> '{prompt,max_shows}') IS DISTINCT FROM 'number'
     OR (p_value #>> '{prompt,max_shows}') !~ '^([1-9]|10)$'
     OR jsonb_typeof(p_value #> '{prompt,min_interval_hours}') IS DISTINCT FROM 'number'
     OR (p_value #>> '{prompt,min_interval_hours}') !~ '^[1-9][0-9]{0,2}$'
     OR (p_value #>> '{prompt,min_interval_hours}')::integer > 720 THEN
    RAISE EXCEPTION 'bio_link_config.prompt requires enabled, min_account_age_days 0-365, max_shows 1-10, min_interval_hours 1-720'
      USING ERRCODE = '22023';
  END IF;
  IF jsonb_typeof(p_value -> 'tutorial') IS DISTINCT FROM 'object'
     OR ((p_value -> 'tutorial') - 'ios' - 'android') <> '{}'::jsonb THEN
    RAISE EXCEPTION 'bio_link_config.tutorial requires ios and android image lists' USING ERRCODE = '22023';
  END IF;
  FOREACH v_platform IN ARRAY ARRAY['ios', 'android'] LOOP
    IF jsonb_typeof(p_value -> 'tutorial' -> v_platform) IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_value -> 'tutorial' -> v_platform) > 6 THEN
      RAISE EXCEPTION 'bio_link_config.tutorial.% must be an array of at most 6 image URLs', v_platform
        USING ERRCODE = '22023';
    END IF;
    FOR v_url IN SELECT jsonb_array_elements(p_value -> 'tutorial' -> v_platform) LOOP
      IF jsonb_typeof(v_url) IS DISTINCT FROM 'string' OR (v_url #>> '{}') !~ '^https://\S+$'
         OR char_length(v_url #>> '{}') > 500 THEN
        RAISE EXCEPTION 'bio_link_config.tutorial.% items must be https URLs', v_platform USING ERRCODE = '22023';
      END IF;
    END LOOP;
  END LOOP;
END;
$function$;
REVOKE ALL ON FUNCTION admin.validate_bio_link_config(jsonb, text) FROM PUBLIC, anon, authenticated;

INSERT INTO admin.managed_config_keys (config_key, managed_via, note)
VALUES ('bio_link_config', 'operations_config', 'TG 简介挂链接领奖（2026-12-10）')
ON CONFLICT (config_key) DO NOTHING;

DO $branch$
DECLARE
  v_proc constant regprocedure := 'admin.validate_managed_config_value(text,jsonb,text)'::regprocedure;
  v_anchor constant text := E'\n    WHEN ''miniapp_invite_reward_rules'' THEN';
  v_branch constant text := E'\n    WHEN ''bio_link_config'' THEN'
    || E'\n      PERFORM admin.validate_bio_link_config(p_value, p_text_value);'
    || E'\n';
  v_def text;
  v_hits integer;
BEGIN
  v_def := replace(pg_get_functiondef(v_proc), E'\r', '');
  IF position('''bio_link_config''' IN v_def) > 0 THEN
    RETURN;
  END IF;
  v_hits := (length(v_def) - length(replace(v_def, v_anchor, ''))) / length(v_anchor);
  IF v_hits <> 1 THEN
    RAISE EXCEPTION 'bio_link_reward: expected exactly one miniapp_invite_reward_rules branch, found %; refusing to rewrite', v_hits;
  END IF;
  EXECUTE replace(v_def, v_anchor, v_branch || substr(v_anchor, 2));
END
$branch$;

-- ── 6. 看板视图 ───────────────────────────────────────────────────────────────────────────
CREATE OR REPLACE VIEW analytics.bio_link_daily AS
SELECT
  e.day,
  sum(e.linked_users)::integer AS linked_users,
  sum(e.bio_credits)::numeric(14,1) AS bio_credits,
  sum(e.invite_bound)::integer AS invite_bound,
  sum(e.chat_round_rewards)::integer AS chat_round_rewards,
  sum(e.first_paid_rewards)::integer AS first_paid_rewards,
  (sum(e.free_chat_hours) / 24.0)::numeric(10,1) AS free_chat_days
FROM (
  SELECT b.reward_date AS day, 1 AS linked_users, b.credits AS bio_credits,
         0 AS invite_bound, 0 AS chat_round_rewards, 0 AS first_paid_rewards, 0 AS free_chat_hours
  FROM billing.bio_link_rewards AS b
  UNION ALL
  SELECT (r.bound_at AT TIME ZONE 'Asia/Shanghai')::date, 0, 0, 1, 0, 0, 0
  FROM traffic.invite_relations AS r
  WHERE r.bound_at >= TIMESTAMPTZ '2026-12-01 00:00:00+08'
  UNION ALL
  SELECT (l.granted_at AT TIME ZONE 'Asia/Shanghai')::date, 0, 0, 0,
         (l.rule_key = 'invitee_chat_rounds')::integer, (l.rule_key = 'invitee_first_paid')::integer,
         l.free_chat_hours
  FROM traffic.invite_reward_logs AS l
  WHERE l.free_chat_hours IS NOT NULL
) AS e
GROUP BY e.day;
COMMENT ON VIEW analytics.bio_link_daily IS
  '简介挂链接与拉新送畅聊按北京日：挂着领奖人数、发出星尘、新绑定人数、3 轮/首付奖励次数、送出畅聊天数';
REVOKE ALL ON analytics.bio_link_daily FROM PUBLIC, anon, authenticated;
GRANT SELECT ON analytics.bio_link_daily TO service_role;
DO $reader$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'first_token_metrics_reader') THEN
    GRANT SELECT ON analytics.bio_link_daily TO first_token_metrics_reader;
  END IF;
END
$reader$;

COMMIT;
