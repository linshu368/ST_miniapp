-- 2026-12-11 TG 简介挂链接 v2：容量上限（星尘池）+ 手动点击领取清空 + 每日后台巡检
-- 任务：.trellis/tasks/12-11-bio-link-vault
-- domain: billing, features, admin, analytics
--
-- 1. billing.bio_link_rewards（M）：新增 claimed_at 列，区分「池中待领（reward_ledger_id IS NULL）」与
--    「已领取入账（reward_ledger_id IS NOT NULL 且 claimed_at 非空）」；历史已发行的行回填 claimed_at = granted_at。
--    保留旧 billing.grant_bio_link_reward(uuid,date,integer) 兼容先迁移后部署后端的窗口，并同步回填 claimed_at。
-- 2. 新增两个资金 RPC（同用户共用 advisory xact lock，防止巡检/检测与领取并发竞态）：
--    - billing.accrue_bio_link_reward(uuid, date, integer, integer)：同一北京日只产一次、当日已领空不再重产、
--      达到 cap_credits 停涨；不直接入钱包，只写待领行。
--    - billing.claim_bio_link_rewards(uuid)：把全部未领行合并经 billing.grant_bonus_credits(..., 'bio_link_reward', ...)
--      一次入通用星尘，并回填 reward_ledger_id 与 claimed_at。
--    - billing.get_bio_link_vault_summary(uuid, date)：只读汇总待领余额、最近产出日、今日是否已产/已领。
-- 3. 新表 features.bio_link_states（S）：一人一行记录已登记挂链用户的最新状态（linked/removed/unreadable）与
--    最近检测北京日期，供每日后台巡检筛选候选（只扫 status='linked' 且池未满）；历史领过奖用户自动回填。
--    配套只读 RPC features.list_bio_link_scan_candidates(date, integer, integer)。
-- 4. admin.validate_bio_link_config：兼容新增可选字段 cap_days（整数 1-30），既有未带 cap_days 的线上配置继续合法。
-- 5. analytics.bio_link_daily：保留原 7 列，末尾追加 claimed_users、claimed_credits（按领取北京日汇总）。
--
-- 发布顺序：TEST 单文件 → 核对 → 生产单文件 → 部署后端 → 部署前端/运营台 → 用户确认 diff 后 admin CLI 发布
--           bio_link_config v3（daily_credits=30, cap_days=3, monthly_credits=900）。
-- 兼容：旧后端继续调 grant_bio_link_reward 照常工作；新后端在配置未带 cap_days 时默认按 3 天处理，发布零空窗。
-- 重跑：表/列/索引 IF NOT EXISTS；历史回填带幂等条件/ON CONFLICT；函数 CREATE OR REPLACE；视图 CREATE OR REPLACE。
-- 验证：bash scripts/test-bio-link-vault-migration.sh（PG17 一次性断网容器，在 20261210_bio_link_reward 之后执行）
-- 回滚（先回退前端与后端、恢复配置；已发放星尘不回收）：
--   DROP FUNCTION IF EXISTS features.list_bio_link_scan_candidates(date, integer, integer);
--   DROP FUNCTION IF EXISTS billing.get_bio_link_vault_summary(uuid, date);
--   DROP FUNCTION IF EXISTS billing.claim_bio_link_rewards(uuid);
--   DROP FUNCTION IF EXISTS billing.accrue_bio_link_reward(uuid, date, integer, integer);
--   再用 20261210_bio_link_reward.sql 重建 grant_bio_link_reward、validate_bio_link_config 与 analytics.bio_link_daily；
--   billing.bio_link_rewards.claimed_at 与 features.bio_link_states 可保留。

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $guard$
BEGIN
  IF to_regclass('billing.bio_link_rewards') IS NULL
     OR to_regclass('billing.wallet_ledger') IS NULL
     OR to_regclass('app_core.users') IS NULL
     OR to_regprocedure('billing.grant_bonus_credits(uuid,numeric,text,text,text,jsonb)') IS NULL
     OR to_regprocedure('billing.grant_bio_link_reward(uuid,date,integer)') IS NULL
     OR to_regprocedure('admin.validate_bio_link_config(jsonb,text)') IS NULL THEN
    RAISE EXCEPTION 'bio_link_vault: 缺少前置对象（请先执行 20261210_bio_link_reward.sql）';
  END IF;
END
$guard$;

-- ── 1. billing.bio_link_rewards 扩展 claimed_at 与未领部分索引 ───────────────────────────────
ALTER TABLE billing.bio_link_rewards
  ADD COLUMN IF NOT EXISTS claimed_at timestamptz;

COMMENT ON COLUMN billing.bio_link_rewards.reward_ledger_id IS
  '领取入账后的星尘流水（entry_type = bio_link_reward）；NULL 表示仍在池中待领取';
COMMENT ON COLUMN billing.bio_link_rewards.claimed_at IS
  '用户手动点击领取入钱包的时间（2026-12-11）；历史自动发放行回填为 granted_at；NULL 表示池中待领';

-- 历史 v1 自动发放行回填领取时间（幂等）。
UPDATE billing.bio_link_rewards
SET claimed_at = granted_at
WHERE reward_ledger_id IS NOT NULL
  AND claimed_at IS NULL;

CREATE INDEX IF NOT EXISTS bio_link_rewards_unclaimed_user_idx
  ON billing.bio_link_rewards (user_id)
  WHERE reward_ledger_id IS NULL;

-- 兼容旧后端在迁移到部署间隙仍调用 grant_bio_link_reward：同步记录 claimed_at。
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
  IF p_reward_date < v_today - 1 OR p_reward_date > v_today + 1 THEN
    RAISE EXCEPTION 'grant_bio_link_reward: reward_date % out of range', p_reward_date USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('billing.bio_link_rewards:' || p_user_id::text, 0));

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
  SET reward_ledger_id = v_grant.o_ledger_id,
      claimed_at = now()
  WHERE r.id = v_reward_id;

  RETURN QUERY SELECT 'granted'::text, p_credits, v_grant.o_ledger_id;
END;
$function$;
REVOKE ALL ON FUNCTION billing.grant_bio_link_reward(uuid, date, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION billing.grant_bio_link_reward(uuid, date, integer) TO service_role;

-- ── 2. 星尘池进池 / 领取 / 汇总 RPC ──────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION billing.accrue_bio_link_reward(
  p_user_id uuid,
  p_reward_date date,
  p_daily_credits integer,
  p_cap_credits integer
)
RETURNS TABLE(status text, added_credits integer, pending_credits numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_today date := (now() AT TIME ZONE 'Asia/Shanghai')::date;
  v_pending numeric(14,1);
  v_room integer;
  v_add integer;
BEGIN
  IF p_user_id IS NULL OR p_reward_date IS NULL
     OR p_daily_credits IS NULL OR p_daily_credits < 1 OR p_daily_credits > 1000
     OR p_cap_credits IS NULL OR p_cap_credits < p_daily_credits OR p_cap_credits > 30000 THEN
    RAISE EXCEPTION 'accrue_bio_link_reward: invalid arguments' USING ERRCODE = '22023';
  END IF;
  -- 只允许北京今天（前后留 1 天容忍零点附近时钟差）。
  IF p_reward_date < v_today - 1 OR p_reward_date > v_today + 1 THEN
    RAISE EXCEPTION 'accrue_bio_link_reward: reward_date % out of range', p_reward_date USING ERRCODE = '22023';
  END IF;

  -- 与 claim 共用同一用户锁：同一用户的进池与领取串行，不会并发突破上限或漏领。
  PERFORM pg_advisory_xact_lock(hashtextextended('billing.bio_link_rewards:' || p_user_id::text, 0));

  SELECT COALESCE(SUM(r.credits), 0)::numeric(14,1) INTO v_pending
  FROM billing.bio_link_rewards AS r
  WHERE r.user_id = p_user_id AND r.reward_ledger_id IS NULL;

  IF EXISTS (
    SELECT 1 FROM billing.bio_link_rewards AS r
    WHERE r.user_id = p_user_id AND r.reward_date = p_reward_date
  ) THEN
    RETURN QUERY SELECT 'already_accrued'::text, 0, v_pending;
    RETURN;
  END IF;

  -- 满仓后在今天清空（例如第 4 天领空 90）：今天不再补涨，明日 00:00 重新开始 +daily。
  IF EXISTS (
    SELECT 1 FROM billing.bio_link_rewards AS r
    WHERE r.user_id = p_user_id
      AND r.claimed_at IS NOT NULL
      AND (r.claimed_at AT TIME ZONE 'Asia/Shanghai')::date = p_reward_date
  ) THEN
    RETURN QUERY SELECT 'claimed_today'::text, 0, v_pending;
    RETURN;
  END IF;

  v_room := FLOOR(GREATEST(0, p_cap_credits - v_pending))::integer;
  v_add := LEAST(p_daily_credits, v_room);
  IF v_add <= 0 THEN
    RETURN QUERY SELECT 'capped'::text, 0, v_pending;
    RETURN;
  END IF;

  INSERT INTO billing.bio_link_rewards (user_id, reward_date, credits)
  VALUES (p_user_id, p_reward_date, v_add);

  RETURN QUERY SELECT 'accrued'::text, v_add, (v_pending + v_add)::numeric(14,1);
END;
$function$;
COMMENT ON FUNCTION billing.accrue_bio_link_reward(uuid, date, integer, integer) IS
  '简介挂链接每日进池（2026-12-11）：同日不重产、当日已领空不重产、满 cap_credits 停涨；不直接入钱包';
REVOKE ALL ON FUNCTION billing.accrue_bio_link_reward(uuid, date, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION billing.accrue_bio_link_reward(uuid, date, integer, integer) TO service_role;

CREATE OR REPLACE FUNCTION billing.claim_bio_link_rewards(
  p_user_id uuid
)
RETURNS TABLE(status text, claimed_credits numeric, claimed_days integer, ledger_id uuid)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_ids uuid[];
  v_dates date[];
  v_total numeric(14,1);
  v_days integer;
  v_claim_id uuid;
  v_grant record;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'claim_bio_link_rewards: invalid arguments' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('billing.bio_link_rewards:' || p_user_id::text, 0));

  SELECT array_agg(r.id ORDER BY r.reward_date),
         array_agg(r.reward_date ORDER BY r.reward_date),
         COALESCE(SUM(r.credits), 0)::numeric(14,1),
         COUNT(*)::integer
    INTO v_ids, v_dates, v_total, v_days
  FROM billing.bio_link_rewards AS r
  WHERE r.user_id = p_user_id AND r.reward_ledger_id IS NULL;

  IF v_days IS NULL OR v_days = 0 OR v_total <= 0 THEN
    RETURN QUERY SELECT 'empty'::text, 0::numeric(14,1), 0, NULL::uuid;
    RETURN;
  END IF;

  v_claim_id := gen_random_uuid();
  SELECT * INTO v_grant
  FROM billing.grant_bonus_credits(
    p_user_id, v_total, 'bio_link_reward', 'bio_link_claim', v_claim_id::text,
    jsonb_build_object('reward_dates', v_dates, 'days', v_days)
  );

  UPDATE billing.bio_link_rewards AS r
  SET reward_ledger_id = v_grant.o_ledger_id,
      claimed_at = now()
  WHERE r.id = ANY(v_ids) AND r.reward_ledger_id IS NULL;

  RETURN QUERY SELECT 'claimed'::text, v_total, v_days, v_grant.o_ledger_id;
END;
$function$;
COMMENT ON FUNCTION billing.claim_bio_link_rewards(uuid) IS
  '简介挂链接手动领取清空（2026-12-11）：把池中全部未领行合并一次经 grant_bonus_credits 入通用星尘';
REVOKE ALL ON FUNCTION billing.claim_bio_link_rewards(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION billing.claim_bio_link_rewards(uuid) TO service_role;

CREATE OR REPLACE FUNCTION billing.get_bio_link_vault_summary(
  p_user_id uuid,
  p_today date
)
RETURNS TABLE(
  pending_credits numeric,
  latest_reward_date date,
  accrued_today boolean,
  claimed_today boolean,
  ever_rewarded boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
  SELECT
    COALESCE(SUM(r.credits) FILTER (WHERE r.reward_ledger_id IS NULL), 0)::numeric(14,1),
    MAX(r.reward_date),
    COALESCE(BOOL_OR(r.reward_date = p_today), false),
    COALESCE(BOOL_OR(r.claimed_at IS NOT NULL AND (r.claimed_at AT TIME ZONE 'Asia/Shanghai')::date = p_today), false),
    COUNT(*) > 0
  FROM billing.bio_link_rewards AS r
  WHERE r.user_id = p_user_id
$function$;
COMMENT ON FUNCTION billing.get_bio_link_vault_summary(uuid, date) IS
  '只读汇总某用户的简介星尘池余额、最近产出日与今日产出/领取状态';
REVOKE ALL ON FUNCTION billing.get_bio_link_vault_summary(uuid, date) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION billing.get_bio_link_vault_summary(uuid, date) TO service_role;

-- ── 3. features.bio_link_states（S）：挂链状态与巡检日期 ────────────────────────────────────
CREATE TABLE IF NOT EXISTS features.bio_link_states (
  user_id uuid NOT NULL,
  status text NOT NULL,
  last_checked_date date NOT NULL,
  last_checked_at timestamptz NOT NULL DEFAULT now(),
  last_linked_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bio_link_states_pkey PRIMARY KEY (user_id),
  CONSTRAINT bio_link_states_status_check CHECK (status IN ('linked', 'removed', 'unreadable')),
  CONSTRAINT bio_link_states_user_id_fkey FOREIGN KEY (user_id)
    REFERENCES app_core.users(id) ON DELETE CASCADE
);
COMMENT ON TABLE features.bio_link_states IS
  'TG 简介挂链接状态表（2026-12-11，S）：只记录已挂过链接用户的最新状态与最近检测北京日期，供每日后台巡检和弹窗屏蔽使用';
COMMENT ON COLUMN features.bio_link_states.last_checked_date IS '最近一次检测到有效结果的北京日期（用于当日去重与巡检筛选）';

CREATE INDEX IF NOT EXISTS bio_link_states_scan_idx
  ON features.bio_link_states (last_checked_date, user_id)
  WHERE status = 'linked';

ALTER TABLE features.bio_link_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON features.bio_link_states FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON features.bio_link_states TO service_role;

-- 历史已在 v1 领过奖的用户自动纳入巡检状态（幂等）。
INSERT INTO features.bio_link_states (user_id, status, last_checked_date, last_checked_at, last_linked_at, updated_at)
SELECT r.user_id, 'linked', max(r.reward_date), max(r.granted_at), max(r.granted_at), now()
FROM billing.bio_link_rewards AS r
GROUP BY r.user_id
ON CONFLICT (user_id) DO NOTHING;

CREATE OR REPLACE FUNCTION features.list_bio_link_scan_candidates(
  p_today date,
  p_cap_credits integer,
  p_limit integer DEFAULT 100
)
RETURNS TABLE(user_id uuid, tg_id text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 100), 1), 500);
BEGIN
  IF p_today IS NULL OR p_cap_credits IS NULL OR p_cap_credits < 1 OR p_cap_credits > 30000 THEN
    RAISE EXCEPTION 'list_bio_link_scan_candidates: invalid arguments' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  SELECT s.user_id, u.tg_id::text
  FROM features.bio_link_states AS s
  JOIN app_core.users AS u ON u.id = s.user_id
  WHERE s.status = 'linked'
    AND s.last_checked_date < p_today
    AND u.tg_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1 FROM billing.bio_link_rewards AS r
      WHERE r.user_id = s.user_id
        AND (
          r.reward_date = p_today
          OR (r.claimed_at IS NOT NULL AND (r.claimed_at AT TIME ZONE 'Asia/Shanghai')::date = p_today)
        )
    )
    AND COALESCE((
      SELECT SUM(r.credits) FROM billing.bio_link_rewards AS r
      WHERE r.user_id = s.user_id AND r.reward_ledger_id IS NULL
    ), 0) < p_cap_credits
  ORDER BY s.last_checked_date ASC, s.user_id ASC
  LIMIT v_limit;
END;
$function$;
COMMENT ON FUNCTION features.list_bio_link_scan_candidates(date, integer, integer) IS
  '每日后台巡检候选：只返回已挂链、今日未查、今日未产/未领、且星尘池未满的用户';
REVOKE ALL ON FUNCTION features.list_bio_link_scan_candidates(date, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION features.list_bio_link_scan_candidates(date, integer, integer) TO service_role;

-- ── 4. 托管配置 bio_link_config 兼容新增可选 cap_days（1-30）────────────────────────────────
CREATE OR REPLACE FUNCTION admin.validate_bio_link_config(p_value jsonb, p_text_value text)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog'
AS $function$
-- 只保证落库形状；字段细则以 shared BioLinkConfigSchema 为准。cap_days 可选（缺省后端按 3 天处理）。
DECLARE
  v_platform text;
  v_url jsonb;
BEGIN
  IF p_text_value IS NOT NULL OR p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
     OR (p_value - 'enabled' - 'daily_credits' - 'cap_days' - 'monthly_credits' - 'intro_text' - 'prompt' - 'tutorial') <> '{}'::jsonb
     OR jsonb_typeof(p_value -> 'enabled') IS DISTINCT FROM 'boolean'
     OR COALESCE(p_value ->> 'daily_credits', '') !~ '^[1-9][0-9]{0,2}$|^1000$'
     OR jsonb_typeof(p_value -> 'daily_credits') IS DISTINCT FROM 'number'
     OR (
       p_value ? 'cap_days' AND (
         jsonb_typeof(p_value -> 'cap_days') IS DISTINCT FROM 'number'
         OR COALESCE(p_value ->> 'cap_days', '') !~ '^([1-9]|[12][0-9]|30)$'
       )
     )
     OR COALESCE(p_value ->> 'monthly_credits', '') !~ '^[1-9][0-9]{0,4}$|^100000$'
     OR jsonb_typeof(p_value -> 'monthly_credits') IS DISTINCT FROM 'number'
     OR jsonb_typeof(p_value -> 'intro_text') IS DISTINCT FROM 'string'
     OR char_length(btrim(p_value ->> 'intro_text')) NOT BETWEEN 1 AND 60 THEN
    RAISE EXCEPTION 'bio_link_config requires enabled, daily_credits 1-1000, optional cap_days 1-30, monthly_credits, intro_text 1-60 chars, prompt, tutorial'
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

-- ── 5. 看板视图追加领取指标（保留原 7 列）───────────────────────────────────────────────────
CREATE OR REPLACE VIEW analytics.bio_link_daily AS
SELECT
  e.day,
  sum(e.linked_users)::integer AS linked_users,
  sum(e.bio_credits)::numeric(14,1) AS bio_credits,
  sum(e.invite_bound)::integer AS invite_bound,
  sum(e.chat_round_rewards)::integer AS chat_round_rewards,
  sum(e.first_paid_rewards)::integer AS first_paid_rewards,
  (sum(e.free_chat_hours) / 24.0)::numeric(10,1) AS free_chat_days,
  sum(e.claimed_users)::integer AS claimed_users,
  sum(e.claimed_credits)::numeric(14,1) AS claimed_credits
FROM (
  SELECT b.reward_date AS day, 1 AS linked_users, b.credits AS bio_credits,
         0 AS invite_bound, 0 AS chat_round_rewards, 0 AS first_paid_rewards, 0 AS free_chat_hours,
         0 AS claimed_users, 0::numeric(14,1) AS claimed_credits
  FROM billing.bio_link_rewards AS b
  UNION ALL
  SELECT (min(b.claimed_at) AT TIME ZONE 'Asia/Shanghai')::date, 0, 0, 0, 0, 0, 0,
         1, sum(b.credits)::numeric(14,1)
  FROM billing.bio_link_rewards AS b
  WHERE b.claimed_at IS NOT NULL AND b.reward_ledger_id IS NOT NULL
  GROUP BY b.user_id, b.reward_ledger_id
  UNION ALL
  SELECT (r.bound_at AT TIME ZONE 'Asia/Shanghai')::date, 0, 0, 1, 0, 0, 0, 0, 0::numeric(14,1)
  FROM traffic.invite_relations AS r
  WHERE r.bound_at >= TIMESTAMPTZ '2026-12-01 00:00:00+08'
  UNION ALL
  SELECT (l.granted_at AT TIME ZONE 'Asia/Shanghai')::date, 0, 0, 0,
         (l.rule_key = 'invitee_chat_rounds')::integer, (l.rule_key = 'invitee_first_paid')::integer,
         l.free_chat_hours, 0, 0::numeric(14,1)
  FROM traffic.invite_reward_logs AS l
  WHERE l.free_chat_hours IS NOT NULL
) AS e
GROUP BY e.day;
COMMENT ON VIEW analytics.bio_link_daily IS
  '简介挂链接与拉新送畅聊按北京日：当日产出人数与星尘、新绑定人数、3 轮/首付奖励次数、送出畅聊天数、当日实际领取人数与星尘';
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
