-- domain: features（官方社群入群奖励）
-- 入群奖励由一次性星尘改为免费畅聊（2026-12-02 用户定）：送的天数由后端从 free_zone_config.access.community_days 传入，
-- 有效期接在领奖时对这个用户开放的畅聊之后（顺延叠加，不吞新人体验 / 会员开通礼）：
--   开始 = greatest(now(), 后端算好的当前畅聊结束时间)；结束 = 开始 + 天数 × 24 小时。
-- 起止落在领奖记录上，以后改配置不回溯；畅聊开放判定按 [开始, 结束) 读取。
--
-- 只扩展，不动旧行：
--   1. features.community_reward_claims 加 free_chat_starts_at / free_chat_ends_at（可空，不重写表）；
--   2. reward_credits > 0 的 CHECK 换成「旧：星尘 > 0 且畅聊为空 / 新：星尘 = 0 且结束晚于开始」（现有行都满足前者）；
--   3. 新函数 features.grant_community_join_free_chat：资格校验与幂等照搬 grant_community_join_reward（20260911 版），
--      去掉发星尘（不调 billing.grant_bonus_credits、不写钱包流水），改写畅聊起止与站内通知；只授 service_role。
-- 旧函数与 miniapp_official_community_reward_credits 配置行由 20261202_community_join_free_chat_cleanup.sql 在后端发布后删除。
--
-- 发布：TEST → 生产执行本文件 → 发布调用新函数的后端 → 执行清理迁移。旧后端仍调旧函数发星尘，先执行无影响。
-- 重跑：加列 IF NOT EXISTS、约束已存在即跳过、函数 CREATE OR REPLACE。
-- 验证：bash scripts/test-community-join-free-chat-migration.sh
-- 回滚（后端未发布前）：
--   DROP FUNCTION features.grant_community_join_free_chat(uuid,text,text,integer,timestamptz,bigint);
--   ALTER TABLE features.community_reward_claims DROP CONSTRAINT community_reward_claims_reward_kind_check;
--   ALTER TABLE features.community_reward_claims ADD CONSTRAINT community_reward_claims_reward_credits_check CHECK (reward_credits > 0);
--   ALTER TABLE features.community_reward_claims DROP COLUMN free_chat_starts_at, DROP COLUMN free_chat_ends_at;
-- 已发出的畅聊记录（reward_credits = 0）存在时不回滚约束，forward-fix。

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $guard$
BEGIN
  IF to_regclass('features.community_reward_claims') IS NULL
     OR to_regclass('features.community_update_receipts') IS NULL
     OR to_regclass('features.community_reward_exclusions') IS NULL
     OR to_regclass('features.notifications') IS NULL
     OR to_regclass('app_core.runtime_config') IS NULL THEN
    RAISE EXCEPTION '缺少社群奖励相关表（features.community_* / notifications / app_core.runtime_config），请确认目标库';
  END IF;
END $guard$;

-- 1. 畅聊起止
ALTER TABLE features.community_reward_claims
  ADD COLUMN IF NOT EXISTS free_chat_starts_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS free_chat_ends_at TIMESTAMPTZ;
COMMENT ON COLUMN features.community_reward_claims.free_chat_starts_at IS
  '入群送的免费畅聊开始时间：领奖时刻与当时开放中畅聊结束时间取较晚者（顺延叠加）；旧的星尘奖励为空';
COMMENT ON COLUMN features.community_reward_claims.free_chat_ends_at IS
  '入群送的免费畅聊结束时间（开区间）；旧的星尘奖励为空';
COMMENT ON COLUMN features.community_reward_claims.reward_credits IS
  '2026-12-02 前的入群星尘奖励数；之后改发免费畅聊，新记录为 0';

-- 2. 奖励形态约束：旧记录只有星尘，新记录只有畅聊
ALTER TABLE features.community_reward_claims
  DROP CONSTRAINT IF EXISTS community_reward_claims_reward_credits_check;
DO $check$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'features.community_reward_claims'::regclass
      AND conname = 'community_reward_claims_reward_kind_check'
  ) THEN
    ALTER TABLE features.community_reward_claims
      ADD CONSTRAINT community_reward_claims_reward_kind_check CHECK (
        (reward_credits > 0 AND free_chat_starts_at IS NULL AND free_chat_ends_at IS NULL)
        OR (reward_credits = 0 AND free_chat_starts_at IS NOT NULL
            AND free_chat_ends_at > free_chat_starts_at)
      );
  END IF;
END $check$;

-- 3. 发放入口
CREATE OR REPLACE FUNCTION features.grant_community_join_free_chat(
  p_user_id UUID,
  p_telegram_user_id TEXT,
  p_community_chat_id TEXT,
  p_free_chat_days INTEGER,
  p_extend_from TIMESTAMPTZ,
  p_telegram_update_id BIGINT
)
RETURNS TABLE(status TEXT, starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ, granted_at TIMESTAMPTZ)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
AS $$
DECLARE
  v_claim_id UUID;
  v_granted_at TIMESTAMPTZ;
  v_starts TIMESTAMPTZ;
  v_ends TIMESTAMPTZ;
  v_notification_id UUID;
  v_enabled BOOLEAN := false;
  v_config_chat_id TEXT;
  v_started_at TIMESTAMPTZ;
  v_is_existing_member BOOLEAN;
BEGIN
  -- 起点由后端按畅聊开放判定算出；离谱的值（超过两个月后）多半是 bug，直接拒绝而不是照发。
  IF trim(COALESCE(p_community_chat_id, '')) = ''
     OR p_free_chat_days IS NULL OR p_free_chat_days NOT BETWEEN 1 AND 31
     OR (p_extend_from IS NOT NULL AND p_extend_from > now() + INTERVAL '62 days') THEN
    RAISE EXCEPTION 'invalid community reward input' USING ERRCODE = '22023';
  END IF;

  PERFORM 1 FROM app_core.runtime_config
  WHERE key IN (
    'miniapp_official_community_enabled',
    'miniapp_official_community_chat_id',
    'miniapp_official_community_reward_started_at'
  )
  ORDER BY key
  FOR SHARE;
  SELECT COALESCE((value #>> '{}')::BOOLEAN, false) INTO v_enabled
  FROM app_core.runtime_config WHERE key = 'miniapp_official_community_enabled';
  SELECT NULLIF(value #>> '{}', '') INTO v_config_chat_id
  FROM app_core.runtime_config WHERE key = 'miniapp_official_community_chat_id';
  SELECT NULLIF(value #>> '{}', '')::TIMESTAMPTZ INTO v_started_at
  FROM app_core.runtime_config WHERE key = 'miniapp_official_community_reward_started_at';

  IF NOT COALESCE(v_enabled, false) OR v_config_chat_id IS NULL OR v_started_at IS NULL THEN
    RETURN QUERY SELECT 'disabled'::TEXT, NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ;
    RETURN;
  END IF;
  IF v_config_chat_id <> p_community_chat_id THEN
    RETURN QUERY SELECT 'ineligible'::TEXT, NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ;
    RETURN;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::TEXT || ':' || p_community_chat_id, 0));

  -- 领过（含 12-02 前领的星尘）就不再发
  SELECT c.free_chat_starts_at, c.free_chat_ends_at, c.granted_at INTO v_starts, v_ends, v_granted_at
  FROM features.community_reward_claims c
  WHERE c.user_id = p_user_id AND c.community_chat_id = p_community_chat_id;
  IF FOUND THEN
    RETURN QUERY SELECT 'already_rewarded'::TEXT, v_starts, v_ends, v_granted_at;
    RETURN;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM features.community_reward_exclusions e
    WHERE e.community_chat_id = p_community_chat_id AND e.telegram_user_id = p_telegram_user_id
  ) INTO v_is_existing_member;

  -- 没有收据 = 活动前老成员手动验证；有收据 = webhook 新入群，收据必须是本人、本群、活动开始后的有效入群。
  IF p_telegram_update_id IS NULL THEN
    IF NOT v_is_existing_member THEN
      RETURN QUERY SELECT 'ineligible'::TEXT, NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ;
      RETURN;
    END IF;
  ELSE
    IF v_is_existing_member OR NOT EXISTS (
      SELECT 1 FROM features.community_update_receipts r
      WHERE r.update_id = p_telegram_update_id AND r.eligible
        AND r.telegram_user_id = p_telegram_user_id
        AND r.community_chat_id = p_community_chat_id
        AND r.occurred_at >= v_started_at
    ) THEN
      RETURN QUERY SELECT 'ineligible'::TEXT, NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ;
      RETURN;
    END IF;
  END IF;

  v_starts := GREATEST(now(), COALESCE(p_extend_from, now()));
  v_ends := v_starts + make_interval(hours => p_free_chat_days * 24);

  INSERT INTO features.community_reward_claims
    (user_id, community_chat_id, telegram_user_id, reward_credits, telegram_update_id,
     free_chat_starts_at, free_chat_ends_at)
  VALUES (p_user_id, p_community_chat_id, p_telegram_user_id, 0, p_telegram_update_id, v_starts, v_ends)
  ON CONFLICT DO NOTHING
  RETURNING id, community_reward_claims.granted_at INTO v_claim_id, v_granted_at;

  IF v_claim_id IS NULL THEN
    SELECT c.free_chat_starts_at, c.free_chat_ends_at, c.granted_at INTO v_starts, v_ends, v_granted_at
    FROM features.community_reward_claims c
    WHERE c.user_id = p_user_id AND c.community_chat_id = p_community_chat_id;
    IF NOT FOUND THEN
      -- 撞的是 telegram_update_id 唯一约束（同一收据已给别的账号用过）
      RETURN QUERY SELECT 'ineligible'::TEXT, NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ, NULL::TIMESTAMPTZ;
      RETURN;
    END IF;
    RETURN QUERY SELECT 'already_rewarded'::TEXT, v_starts, v_ends, v_granted_at;
    RETURN;
  END IF;

  INSERT INTO features.notifications
    (scope, category, title, body, user_id, is_published, published_at)
  VALUES ('official', 'system', p_free_chat_days || ' 天免费畅聊已到账',
    '欢迎加入秘境大家庭！免费畅聊已延长到 '
      || to_char(v_ends AT TIME ZONE 'Asia/Shanghai', 'FMMM"月"FMDD"日" HH24:MI') || '。',
    p_user_id, true, now())
  RETURNING id INTO v_notification_id;

  UPDATE features.community_reward_claims
  SET notification_id = v_notification_id
  WHERE id = v_claim_id;
  RETURN QUERY SELECT 'rewarded'::TEXT, v_starts, v_ends, v_granted_at;
END $$;

COMMENT ON FUNCTION features.grant_community_join_free_chat(UUID,TEXT,TEXT,INTEGER,TIMESTAMPTZ,BIGINT) IS
  '官方社群入群奖励：发免费畅聊（接在 p_extend_from 之后），每人每群一次；webhook 传收据号，活动前老成员手动验证传 NULL';
REVOKE ALL ON FUNCTION features.grant_community_join_free_chat(UUID,TEXT,TEXT,INTEGER,TIMESTAMPTZ,BIGINT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION features.grant_community_join_free_chat(UUID,TEXT,TEXT,INTEGER,TIMESTAMPTZ,BIGINT)
  TO service_role;

COMMIT;
