-- 2026-12-23 定向反馈收集弹窗
-- 任务：.trellis/tasks/12-22-feedback-campaign-popup
-- domain: features
--
-- 做什么、为什么：
--   为运营提供按 tg_id / 邮箱定向投放的一次性文本反馈问卷能力（支持三端选择、按账号跨端去重、
--   可配星尘奖励）。全部业务表与函数落在 features 域，资金发奖统一调用既有的
--   billing.grant_bonus_credits(entry_type='survey_reward', reference_type='feedback_campaign')，
--   不改任何既有热表结构，不向已冻结的 wallet_ledger.metadata 加新键。
--
-- 对象清单（domain: features）：
--   - features.feedback_campaigns (E)：问卷定义与冻结后的投放配置，永久保留（草稿可硬删）。
--   - features.feedback_campaign_deliveries (S)：发布时定格的账号投放名单与最新展示/回答状态。
--   - features.feedback_campaign_responses (E)：用户提交的回答正文与 wallet_ledger_id 引用。
--   - features.guard_feedback_campaign_freeze()：发布后冻结内容/奖励/端/名单的 BEFORE UPDATE 触发器。
--   - features.resolve_feedback_campaign_targets(text[], text[])：发布前预览解析与去重 fingerprint。
--   - features.publish_feedback_campaign(uuid, uuid, text)：锁草稿、校验 fingerprint、落名单、写审计。
--   - features.end_feedback_campaign(uuid, uuid)：手动结束进行中问卷并写审计。
--   - features.respond_feedback_campaigns(uuid, text, jsonb, uuid[])：单事务提交/关闭与幂等发奖。
--
-- 前置与锁：
--   依赖 app_core.users、app_core.email_identities、auth.users、billing.grant_bonus_credits、
--   admin.admin_users、admin.audit_logs、admin.current_environment()。
--   建表段单独放短事务且 lock_timeout = '2s'（deliveries 对 app_core.users 建外键会短暂持锁），
--   低峰执行，失败可直接重跑；整份迁移重跑幂等。
--
-- 回滚：
--   已执行迁移不改原文件。需要停止能力时可：
--     DROP FUNCTION IF EXISTS features.respond_feedback_campaigns(uuid, text, jsonb, uuid[]);
--     DROP FUNCTION IF EXISTS features.end_feedback_campaign(uuid, uuid);
--     DROP FUNCTION IF EXISTS features.publish_feedback_campaign(uuid, uuid, text);
--     DROP FUNCTION IF EXISTS features.resolve_feedback_campaign_targets(text[], text[]);
--   若从未发布过问卷，可再 DROP TABLE features.feedback_campaign_responses,
--   features.feedback_campaign_deliveries, features.feedback_campaigns；
--   一旦有已发布问卷或资金流水，三张表保留以维持流水追溯。
--
-- 验证：
--   bash scripts/test-feedback-campaigns-migration.sh

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '60s';

-- ── 0. 前置依赖守卫 ───────────────────────────────────────────────────────────
DO $guard$
BEGIN
  IF to_regclass('app_core.users') IS NULL
     OR to_regclass('app_core.email_identities') IS NULL
     OR to_regclass('auth.users') IS NULL
     OR to_regclass('admin.admin_users') IS NULL
     OR to_regclass('admin.audit_logs') IS NULL
     OR to_regclass('billing.wallet_ledger') IS NULL THEN
    RAISE EXCEPTION 'feedback_campaigns: 缺少前置核心表';
  END IF;

  IF to_regprocedure('billing.grant_bonus_credits(uuid,numeric,text,text,text,jsonb)') IS NULL
     OR to_regprocedure('admin.current_environment()') IS NULL THEN
    RAISE EXCEPTION 'feedback_campaigns: 缺少前置函数（grant_bonus_credits / current_environment）';
  END IF;
END;
$guard$;

-- ── 1. 核心三表（短事务建表与约束）────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS features.feedback_campaigns (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name            text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 60),
  title           text NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 40),
  body            text NOT NULL CHECK (char_length(trim(body)) BETWEEN 1 AND 2000),
  placeholder     text NOT NULL DEFAULT '' CHECK (char_length(placeholder) <= 60),
  min_chars       integer NOT NULL DEFAULT 2 CHECK (min_chars BETWEEN 1 AND 2000),
  max_chars       integer NOT NULL DEFAULT 500 CHECK (max_chars BETWEEN 1 AND 2000 AND max_chars >= min_chars),
  reward_credits  integer NOT NULL DEFAULT 0 CHECK (reward_credits BETWEEN 0 AND 1000),
  surfaces        text[] NOT NULL CHECK (
    cardinality(surfaces) >= 1
    AND surfaces <@ ARRAY['telegram', 'web', 'android']::text[]
  ),
  target_tg_ids   text[] NOT NULL DEFAULT ARRAY[]::text[],
  target_emails   text[] NOT NULL DEFAULT ARRAY[]::text[],
  starts_at       timestamptz NOT NULL DEFAULT now(),
  ends_at         timestamptz CHECK (ends_at IS NULL OR ends_at > starts_at),
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'ended')),
  created_by      uuid REFERENCES admin.admin_users(user_id) ON DELETE SET NULL,
  published_at    timestamptz,
  published_by    uuid REFERENCES admin.admin_users(user_id) ON DELETE SET NULL,
  ended_at        timestamptz,
  ended_by        uuid REFERENCES admin.admin_users(user_id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CHECK (
    coalesce(cardinality(target_tg_ids), 0) + coalesce(cardinality(target_emails), 0)
    BETWEEN 1 AND 5000
  )
);

COMMENT ON TABLE features.feedback_campaigns IS
  'E: 定向文本反馈问卷定义与发布后冻结配置；owner=backend/src/features/feedback-campaigns；草稿可删，已发布永久保留。';

CREATE TABLE IF NOT EXISTS features.feedback_campaign_deliveries (
  campaign_id    uuid NOT NULL REFERENCES features.feedback_campaigns(id) ON DELETE CASCADE,
  user_id        uuid NOT NULL REFERENCES app_core.users(id) ON DELETE CASCADE,
  matched_by     text NOT NULL CHECK (matched_by IN ('tg_id', 'email')),
  status         text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'shown', 'dismissed', 'submitted')),
  shown_at       timestamptz,
  shown_surface  text CHECK (shown_surface IS NULL OR shown_surface IN ('telegram', 'web', 'android')),
  closed_at      timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (campaign_id, user_id)
);

COMMENT ON TABLE features.feedback_campaign_deliveries IS
  'S: 发布时定格的定向问卷投放名单与账号级最新状态（跨端去重）；owner=backend/src/features/feedback-campaigns。';

CREATE INDEX IF NOT EXISTS idx_feedback_campaign_deliveries_user_pending
  ON features.feedback_campaign_deliveries (user_id)
  WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_feedback_campaign_deliveries_campaign_status
  ON features.feedback_campaign_deliveries (campaign_id, status);

CREATE TABLE IF NOT EXISTS features.feedback_campaign_responses (
  campaign_id       uuid NOT NULL,
  user_id           uuid NOT NULL,
  answer_text       text NOT NULL CHECK (char_length(trim(answer_text)) BETWEEN 1 AND 2000),
  surface           text NOT NULL CHECK (surface IN ('telegram', 'web', 'android')),
  submitted_at      timestamptz NOT NULL DEFAULT now(),
  wallet_ledger_id  uuid,
  PRIMARY KEY (campaign_id, user_id),
  FOREIGN KEY (campaign_id, user_id)
    REFERENCES features.feedback_campaign_deliveries (campaign_id, user_id)
    ON DELETE CASCADE
);

COMMENT ON TABLE features.feedback_campaign_responses IS
  'E: 用户提交的定向问卷文本回答与发奖流水引用（金额以 billing.wallet_ledger 为准）；owner=backend/src/features/feedback-campaigns。';

ALTER TABLE features.feedback_campaigns ENABLE ROW LEVEL SECURITY;
ALTER TABLE features.feedback_campaign_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE features.feedback_campaign_responses ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE
  features.feedback_campaigns,
  features.feedback_campaign_deliveries,
  features.feedback_campaign_responses
  FROM PUBLIC, anon, authenticated;

GRANT ALL ON TABLE
  features.feedback_campaigns,
  features.feedback_campaign_deliveries,
  features.feedback_campaign_responses
  TO service_role;

COMMIT;

-- ── 2. 触发器与核心数据库函数 ─────────────────────────────────────────────────
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

CREATE OR REPLACE FUNCTION features.guard_feedback_campaign_freeze()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
BEGIN
  NEW.updated_at := now();

  IF OLD.status = 'draft' THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'ended' AND NEW.status <> 'ended' THEN
    RAISE EXCEPTION 'feedback_campaign_ended: 已结束的问卷不可重新打开'
      USING ERRCODE = 'P0001';
  END IF;

  IF OLD.status = 'published' AND NEW.status NOT IN ('published', 'ended') THEN
    RAISE EXCEPTION 'feedback_campaign_frozen: 发布后状态只允许转为 ended'
      USING ERRCODE = 'P0001';
  END IF;

  IF NEW.title IS DISTINCT FROM OLD.title
     OR NEW.body IS DISTINCT FROM OLD.body
     OR NEW.placeholder IS DISTINCT FROM OLD.placeholder
     OR NEW.min_chars IS DISTINCT FROM OLD.min_chars
     OR NEW.max_chars IS DISTINCT FROM OLD.max_chars
     OR NEW.reward_credits IS DISTINCT FROM OLD.reward_credits
     OR NEW.surfaces IS DISTINCT FROM OLD.surfaces
     OR NEW.target_tg_ids IS DISTINCT FROM OLD.target_tg_ids
     OR NEW.target_emails IS DISTINCT FROM OLD.target_emails
     OR NEW.starts_at IS DISTINCT FROM OLD.starts_at
     OR NEW.published_at IS DISTINCT FROM OLD.published_at
     OR NEW.published_by IS DISTINCT FROM OLD.published_by
     OR NEW.created_by IS DISTINCT FROM OLD.created_by
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'feedback_campaign_frozen: 发布后不可修改标题、正文、字数限制、奖励、投放端或名单'
      USING ERRCODE = 'P0001';
  END IF;

  RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS trg_guard_feedback_campaign_freeze ON features.feedback_campaigns;
CREATE TRIGGER trg_guard_feedback_campaign_freeze
  BEFORE UPDATE ON features.feedback_campaigns
  FOR EACH ROW
  EXECUTE FUNCTION features.guard_feedback_campaign_freeze();

CREATE OR REPLACE FUNCTION features.resolve_feedback_campaign_targets(
  p_tg_ids text[],
  p_emails text[]
)
RETURNS TABLE(
  matched_count integer,
  unmatched_tg_ids text[],
  unmatched_emails text[],
  sample jsonb,
  fingerprint text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
  WITH norm_tg AS (
    SELECT DISTINCT btrim(val) AS tg_id
    FROM unnest(coalesce(p_tg_ids, ARRAY[]::text[])) AS val
    WHERE btrim(val) <> ''
  ),
  norm_email AS (
    SELECT DISTINCT lower(btrim(val)) AS email
    FROM unnest(coalesce(p_emails, ARRAY[]::text[])) AS val
    WHERE btrim(val) <> ''
  ),
  tg_hits AS (
    SELECT u.id AS user_id, u.tg_id, NULL::text AS email, 'tg_id'::text AS matched_by, 1 AS prio
    FROM norm_tg nt
    JOIN app_core.users u ON u.tg_id = nt.tg_id
  ),
  email_hits AS (
    SELECT ei.user_id, u.tg_id, lower(au.email) AS email, 'email'::text AS matched_by, 2 AS prio
    FROM norm_email ne
    JOIN auth.users au ON lower(au.email) = ne.email
    JOIN app_core.email_identities ei ON ei.subject = au.id
    JOIN app_core.users u ON u.id = ei.user_id
  ),
  dedup AS (
    SELECT DISTINCT ON (h.user_id)
      h.user_id,
      h.tg_id,
      h.email,
      h.matched_by
    FROM (
      SELECT * FROM tg_hits
      UNION ALL
      SELECT * FROM email_hits
    ) h
    ORDER BY h.user_id, h.prio ASC
  ),
  unmatched_tg AS (
    SELECT coalesce(array_agg(nt.tg_id ORDER BY nt.tg_id), ARRAY[]::text[]) AS items
    FROM norm_tg nt
    WHERE NOT EXISTS (
      SELECT 1 FROM app_core.users u WHERE u.tg_id = nt.tg_id
    )
  ),
  unmatched_em AS (
    SELECT coalesce(array_agg(ne.email ORDER BY ne.email), ARRAY[]::text[]) AS items
    FROM norm_email ne
    WHERE NOT EXISTS (
      SELECT 1
      FROM auth.users au
      JOIN app_core.email_identities ei ON ei.subject = au.id
      WHERE lower(au.email) = ne.email
    )
  ),
  sample_rows AS (
    SELECT jsonb_build_object(
      'user_id', d.user_id,
      'tg_id', d.tg_id,
      'masked_email', CASE
        WHEN d.email IS NULL THEN NULL
        WHEN position('@' IN d.email) <= 2 THEN '***' || substring(d.email FROM position('@' IN d.email))
        ELSE left(d.email, 2) || '***' || substring(d.email FROM position('@' IN d.email))
      END,
      'matched_by', d.matched_by
    ) AS item
    FROM dedup d
    ORDER BY d.user_id
    LIMIT 10
  )
  SELECT
    (SELECT count(*)::integer FROM dedup) AS matched_count,
    (SELECT items FROM unmatched_tg) AS unmatched_tg_ids,
    (SELECT items FROM unmatched_em) AS unmatched_emails,
    coalesce((SELECT jsonb_agg(item) FROM sample_rows), '[]'::jsonb) AS sample,
    md5(coalesce((SELECT string_agg(d.user_id::text, ',' ORDER BY d.user_id::text) FROM dedup d), '')) AS fingerprint;
$fn$;

CREATE OR REPLACE FUNCTION features.publish_feedback_campaign(
  p_id uuid,
  p_actor uuid,
  p_expected_fingerprint text
)
RETURNS TABLE(
  campaign_id uuid,
  matched_count integer,
  fingerprint text,
  published_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
#variable_conflict use_column
DECLARE
  v_campaign features.feedback_campaigns;
  v_matched_count integer;
  v_fingerprint text;
  v_published_at timestamptz := now();
  v_actor_email text;
  v_env text;
BEGIN
  SELECT * INTO v_campaign
  FROM features.feedback_campaigns
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'feedback_campaign_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_campaign.status <> 'draft' THEN
    RAISE EXCEPTION 'feedback_campaign_already_published' USING ERRCODE = 'P0001';
  END IF;

  SELECT r.matched_count, r.fingerprint
  INTO v_matched_count, v_fingerprint
  FROM features.resolve_feedback_campaign_targets(v_campaign.target_tg_ids, v_campaign.target_emails) r;

  IF v_matched_count <= 0 THEN
    RAISE EXCEPTION 'feedback_campaign_no_targets' USING ERRCODE = 'P0001';
  END IF;

  IF p_expected_fingerprint IS NULL OR p_expected_fingerprint <> v_fingerprint THEN
    RAISE EXCEPTION 'target_changed' USING ERRCODE = 'P0001';
  END IF;

  WITH norm_tg AS (
    SELECT DISTINCT btrim(val) AS tg_id
    FROM unnest(coalesce(v_campaign.target_tg_ids, ARRAY[]::text[])) AS val
    WHERE btrim(val) <> ''
  ),
  norm_email AS (
    SELECT DISTINCT lower(btrim(val)) AS email
    FROM unnest(coalesce(v_campaign.target_emails, ARRAY[]::text[])) AS val
    WHERE btrim(val) <> ''
  ),
  tg_hits AS (
    SELECT u.id AS user_id, 'tg_id'::text AS matched_by, 1 AS prio
    FROM norm_tg nt
    JOIN app_core.users u ON u.tg_id = nt.tg_id
  ),
  email_hits AS (
    SELECT ei.user_id, 'email'::text AS matched_by, 2 AS prio
    FROM norm_email ne
    JOIN auth.users au ON lower(au.email) = ne.email
    JOIN app_core.email_identities ei ON ei.subject = au.id
    JOIN app_core.users u ON u.id = ei.user_id
  ),
  dedup AS (
    SELECT DISTINCT ON (h.user_id) h.user_id, h.matched_by
    FROM (
      SELECT * FROM tg_hits
      UNION ALL
      SELECT * FROM email_hits
    ) h
    ORDER BY h.user_id, h.prio ASC
  )
  INSERT INTO features.feedback_campaign_deliveries (campaign_id, user_id, matched_by)
  SELECT p_id, d.user_id, d.matched_by
  FROM dedup d
  ON CONFLICT ON CONSTRAINT feedback_campaign_deliveries_pkey DO NOTHING;

  UPDATE features.feedback_campaigns
  SET status = 'published',
      published_at = v_published_at,
      published_by = p_actor,
      updated_at = v_published_at
  WHERE id = p_id;

  SELECT au.email INTO v_actor_email FROM admin.admin_users au WHERE au.user_id = p_actor;
  v_env := coalesce(admin.current_environment(), 'test');

  INSERT INTO admin.audit_logs (
    actor_user_id, actor_email, environment, action, schema_name, table_name, record_id, before_value, after_value
  ) VALUES (
    CASE WHEN v_actor_email IS NOT NULL THEN p_actor ELSE NULL END,
    coalesce(v_actor_email, 'system'),
    v_env,
    'feedback_campaign.publish',
    'features',
    'feedback_campaigns',
    p_id::text,
    jsonb_build_object('status', 'draft'),
    jsonb_build_object(
      'status', 'published',
      'matched_count', v_matched_count,
      'fingerprint', v_fingerprint,
      'reward_credits', v_campaign.reward_credits,
      'surfaces', v_campaign.surfaces
    )
  );

  RETURN QUERY SELECT p_id, v_matched_count, v_fingerprint, v_published_at;
END;
$fn$;

CREATE OR REPLACE FUNCTION features.end_feedback_campaign(
  p_id uuid,
  p_actor uuid
)
RETURNS TABLE(
  campaign_id uuid,
  status text,
  ended_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
#variable_conflict use_column
DECLARE
  v_campaign features.feedback_campaigns;
  v_ended_at timestamptz := now();
  v_actor_email text;
  v_env text;
BEGIN
  SELECT * INTO v_campaign
  FROM features.feedback_campaigns
  WHERE id = p_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'feedback_campaign_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF v_campaign.status <> 'published' THEN
    RAISE EXCEPTION 'feedback_campaign_not_published' USING ERRCODE = 'P0001';
  END IF;

  UPDATE features.feedback_campaigns
  SET status = 'ended',
      ended_at = v_ended_at,
      ended_by = p_actor,
      updated_at = v_ended_at
  WHERE id = p_id;

  SELECT au.email INTO v_actor_email FROM admin.admin_users au WHERE au.user_id = p_actor;
  v_env := coalesce(admin.current_environment(), 'test');

  INSERT INTO admin.audit_logs (
    actor_user_id, actor_email, environment, action, schema_name, table_name, record_id, before_value, after_value
  ) VALUES (
    CASE WHEN v_actor_email IS NOT NULL THEN p_actor ELSE NULL END,
    coalesce(v_actor_email, 'system'),
    v_env,
    'feedback_campaign.end',
    'features',
    'feedback_campaigns',
    p_id::text,
    jsonb_build_object('status', 'published'),
    jsonb_build_object('status', 'ended', 'ended_at', v_ended_at)
  );

  RETURN QUERY SELECT p_id, 'ended'::text, v_ended_at;
END;
$fn$;

CREATE OR REPLACE FUNCTION features.respond_feedback_campaigns(
  p_user_id uuid,
  p_surface text,
  p_answers jsonb,
  p_dismiss uuid[]
)
RETURNS TABLE(
  results jsonb,
  total_credits integer
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
  v_item record;
  v_delivery features.feedback_campaign_deliveries;
  v_campaign features.feedback_campaigns;
  v_trimmed text;
  v_len integer;
  v_ledger_id uuid;
  v_results jsonb := '[]'::jsonb;
  v_total_credits integer := 0;
  v_answered_ids uuid[] := ARRAY[]::uuid[];
  v_dismiss_ids uuid[];
  v_now timestamptz := now();
BEGIN
  IF p_user_id IS NULL OR p_surface IS NULL OR p_surface NOT IN ('telegram', 'web', 'android') THEN
    RAISE EXCEPTION 'invalid_respond_params' USING ERRCODE = '22023';
  END IF;

  IF p_answers IS NOT NULL AND jsonb_typeof(p_answers) <> 'array' THEN
    RAISE EXCEPTION 'invalid_answers_payload' USING ERRCODE = '22023';
  END IF;

  FOR v_item IN
    SELECT
      (elem->>'campaign_id')::uuid AS cid,
      coalesce(elem->>'answer', '') AS answer_raw
    FROM jsonb_array_elements(coalesce(p_answers, '[]'::jsonb)) AS elem
    ORDER BY (elem->>'campaign_id')::uuid ASC
  LOOP
    v_answered_ids := array_append(v_answered_ids, v_item.cid);

    SELECT * INTO v_delivery
    FROM features.feedback_campaign_deliveries
    WHERE campaign_id = v_item.cid AND user_id = p_user_id
    FOR UPDATE;

    IF NOT FOUND THEN
      v_results := v_results || jsonb_build_array(
        jsonb_build_object('campaign_id', v_item.cid, 'status', 'closed', 'credits', 0)
      );
      CONTINUE;
    END IF;

    IF v_delivery.status = 'submitted' THEN
      v_results := v_results || jsonb_build_array(
        jsonb_build_object('campaign_id', v_item.cid, 'status', 'already_submitted', 'credits', 0)
      );
      CONTINUE;
    END IF;

    SELECT * INTO v_campaign
    FROM features.feedback_campaigns
    WHERE id = v_item.cid;

    IF v_delivery.status <> 'shown'
       OR NOT FOUND
       OR v_campaign.status <> 'published'
       OR v_campaign.starts_at > v_now
       OR (v_campaign.ends_at IS NOT NULL AND v_campaign.ends_at <= v_now) THEN
      v_results := v_results || jsonb_build_array(
        jsonb_build_object('campaign_id', v_item.cid, 'status', 'closed', 'credits', 0)
      );
      CONTINUE;
    END IF;

    v_trimmed := btrim(v_item.answer_raw);
    v_len := char_length(v_trimmed);
    IF v_len < v_campaign.min_chars OR v_len > v_campaign.max_chars THEN
      RAISE EXCEPTION 'answer_length_invalid: campaign=% len=% range=[%,%]',
        v_item.cid, v_len, v_campaign.min_chars, v_campaign.max_chars
        USING ERRCODE = '22023';
    END IF;

    v_ledger_id := NULL;
    IF v_campaign.reward_credits > 0 THEN
      SELECT g.o_ledger_id INTO v_ledger_id
      FROM billing.grant_bonus_credits(
        p_user_id,
        v_campaign.reward_credits::numeric,
        'survey_reward',
        'feedback_campaign',
        v_item.cid::text || ':' || p_user_id::text,
        '{}'::jsonb
      ) g;
    END IF;

    INSERT INTO features.feedback_campaign_responses (
      campaign_id, user_id, answer_text, surface, submitted_at, wallet_ledger_id
    ) VALUES (
      v_item.cid, p_user_id, v_trimmed, p_surface, v_now, v_ledger_id
    );

    UPDATE features.feedback_campaign_deliveries
    SET status = 'submitted',
        closed_at = v_now
    WHERE campaign_id = v_item.cid AND user_id = p_user_id;

    v_total_credits := v_total_credits + v_campaign.reward_credits;
    v_results := v_results || jsonb_build_array(
      jsonb_build_object(
        'campaign_id', v_item.cid,
        'status', 'submitted',
        'credits', v_campaign.reward_credits,
        'ledger_id', v_ledger_id
      )
    );
  END LOOP;

  SELECT coalesce(array_agg(d_id), ARRAY[]::uuid[])
  INTO v_dismiss_ids
  FROM unnest(coalesce(p_dismiss, ARRAY[]::uuid[])) AS d_id
  WHERE NOT (d_id = ANY(v_answered_ids));

  IF cardinality(v_dismiss_ids) > 0 THEN
    UPDATE features.feedback_campaign_deliveries
    SET status = 'dismissed',
        closed_at = v_now
    WHERE user_id = p_user_id
      AND campaign_id = ANY(v_dismiss_ids)
      AND status IN ('pending', 'shown');
  END IF;

  RETURN QUERY SELECT v_results, v_total_credits;
END;
$fn$;

REVOKE ALL ON FUNCTION
  features.guard_feedback_campaign_freeze(),
  features.resolve_feedback_campaign_targets(text[], text[]),
  features.publish_feedback_campaign(uuid, uuid, text),
  features.end_feedback_campaign(uuid, uuid),
  features.respond_feedback_campaigns(uuid, text, jsonb, uuid[])
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  features.resolve_feedback_campaign_targets(text[], text[]),
  features.publish_feedback_campaign(uuid, uuid, text),
  features.end_feedback_campaign(uuid, uuid),
  features.respond_feedback_campaigns(uuid, text, jsonb, uuid[])
  TO service_role;

COMMIT;
