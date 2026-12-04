-- migration domain: app_core（游客临时身份、游客会话、邮箱登录认领） + experience（游客对话搬迁函数）
-- 前置：20261129_product_email_auth.sql、20261129_product_telegram_auth.sql、20261204_product_session_renewal.sql。
-- 只加不删：旧后端照常用四个参数调用 issue_email_session（新参数有默认值）；旧后端读到游客会话按无效处理（401 清 Cookie）。
-- 设计：.trellis/tasks/12-04-web-guest-chat/design.md。可重复执行。
-- 回滚（一般不需要，前后端回退即可）：
--   DROP FUNCTION app_core.issue_guest_session(text,timestamptz,integer);
--   用 20261129_product_email_auth.sql 的 issue_email_session（上限 30 days 1 minute）与
--   20261129_product_telegram_auth.sql 的 read_product_session 原文重建；
--   UPDATE app_core.auth_sessions SET revoked_at = now() WHERE method = 'guest'; 再把两个 method 约束改回。
--   guest_identities 与已搬迁的对话保留（是用户数据）。
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

-- 新定义基于 20261204 之后的线上形态；签发上限不是 30 天说明前置迁移没跑，整份拒绝。
DO $m$
DECLARE f regprocedure := to_regprocedure('app_core.issue_email_session(uuid,integer,text,timestamptz)');
BEGIN
  -- 重复执行时旧签名已不存在，跳过。
  IF f IS NOT NULL AND position('30 days 1 minute' IN pg_get_functiondef(f)) = 0 THEN
    RAISE EXCEPTION '20261204_product_session_renewal.sql must be applied first';
  END IF;
END $m$;

-- 1. 会话方法加 guest（游客没有邮箱 subject）
ALTER TABLE app_core.auth_sessions DROP CONSTRAINT IF EXISTS auth_sessions_method_check;
ALTER TABLE app_core.auth_sessions ADD CONSTRAINT auth_sessions_method_check
  CHECK (method IN ('email', 'telegram', 'guest'));
ALTER TABLE app_core.auth_sessions DROP CONSTRAINT IF EXISTS auth_sessions_method_subject;
ALTER TABLE app_core.auth_sessions ADD CONSTRAINT auth_sessions_method_subject
  CHECK ((method = 'email' AND subject IS NOT NULL) OR (method IN ('telegram', 'guest') AND subject IS NULL));

-- 2. 游客临时身份
CREATE TABLE IF NOT EXISTS app_core.guest_identities (
  user_id uuid PRIMARY KEY REFERENCES app_core.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  claimed_by uuid REFERENCES app_core.users(id) ON DELETE SET NULL,
  CHECK (claimed_by IS NULL OR claimed_at IS NOT NULL)
);
COMMENT ON TABLE app_core.guest_identities IS
  'S: Web 游客临时身份（无邮箱的 users 行）。只经 product-auth RPC 写；认领/搬迁后保留，未认领的暂不清理（2026-12-04 用户确认）。';
COMMENT ON COLUMN app_core.guest_identities.claimed_at IS '游客用邮箱注册（认领）或登录已有账号（对话已搬走）的时刻；非空后游客会话全部失效。';
COMMENT ON COLUMN app_core.guest_identities.claimed_by IS '认领 = 自己；搬迁 = 接收对话的已有账号。';
CREATE INDEX IF NOT EXISTS guest_identities_created ON app_core.guest_identities(created_at);
ALTER TABLE app_core.guest_identities ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_core.guest_identities FROM PUBLIC, anon, authenticated, service_role;

-- 3. 对话域的搬迁函数：只由 issue_email_session 在同一事务里调用，不授给任何角色。
--    钱（billing.usage_charges）、统计（user_chat_stats）、偏好留在游客行上。
CREATE OR REPLACE FUNCTION experience.move_guest_conversations(p_from uuid, p_to uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_ids uuid[];
BEGIN
  IF p_from IS NULL OR p_to IS NULL OR p_from = p_to THEN RETURN 0; END IF;
  SELECT COALESCE(array_agg(s.id), '{}') INTO v_ids FROM experience.chat_sessions s WHERE s.user_id = p_from;
  UPDATE experience.chat_sessions s SET user_id = p_to WHERE s.id = ANY(v_ids);
  UPDATE experience.chat_history h SET user_id = p_to WHERE h.user_id = p_from;
  -- 两张快照表没有 user_id 索引，按会话定位（唯一索引以 session_id 开头）。
  UPDATE experience.chat_memory_snapshots m SET user_id = p_to WHERE m.session_id = ANY(v_ids) AND m.user_id = p_from;
  UPDATE experience.chat_status_snapshots t SET user_id = p_to WHERE t.session_id = ANY(v_ids) AND t.user_id = p_from;
  RETURN cardinality(v_ids);
END;
$$;
REVOKE ALL ON FUNCTION experience.move_guest_conversations(uuid, uuid) FROM PUBLIC, anon, authenticated, service_role;

-- 4. 签发游客会话：当天（北京时间）游客名额满了返回空。
CREATE OR REPLACE FUNCTION app_core.issue_guest_session(p_digest text, p_expires_at timestamptz, p_daily_cap integer)
RETURNS TABLE(user_id uuid, created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_user uuid; v_created timestamptz;
BEGIN
  IF p_digest !~ '^[a-f0-9]{64}$' OR p_expires_at <= now() OR p_expires_at > now() + interval '30 days 1 minute'
     OR p_daily_cap IS NULL OR p_daily_cap < 0 THEN
    RAISE EXCEPTION 'Invalid guest session bounds' USING ERRCODE = '22023';
  END IF;
  -- 名额是成本保险，不加锁：并发时略超几个可以接受。
  IF (SELECT count(*) FROM app_core.guest_identities g
      WHERE g.created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai')
     >= p_daily_cap THEN
    RETURN;
  END IF;
  INSERT INTO app_core.users AS u (tg_id) VALUES (NULL) RETURNING u.id, u.created_at INTO v_user, v_created;
  INSERT INTO app_core.guest_identities(user_id) VALUES (v_user);
  INSERT INTO app_core.auth_sessions(digest, user_id, subject, credential_version, expires_at, method)
    VALUES (p_digest, v_user, NULL, 0, p_expires_at, 'guest');
  RETURN QUERY SELECT v_user, v_created;
END;
$$;

-- 5. 读会话：加游客分支（身份未认领）。其余分支与 20261129_product_telegram_auth.sql 一致。
CREATE OR REPLACE FUNCTION app_core.read_product_session(p_digest text)
RETURNS TABLE(user_id uuid,subject uuid,created_at timestamptz,method text,tg_id text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT s.user_id,s.subject,u.created_at,s.method,u.tg_id FROM app_core.auth_sessions s
  JOIN app_core.users u ON u.id=s.user_id
  LEFT JOIN app_core.email_credential_states c ON c.subject=s.subject
  LEFT JOIN auth.users a ON a.id=s.subject
  WHERE s.digest=p_digest AND s.revoked_at IS NULL AND s.expires_at > now() AND (
    (s.method='telegram' AND u.tg_id IS NOT NULL AND s.subject IS NULL) OR
    (s.method='email' AND u.tg_id IS NULL AND NOT c.recovery_active AND c.credential_version=s.credential_version
      AND a.email_confirmed_at IS NOT NULL AND a.raw_app_meta_data ->> 'product_realm'='web'
      AND NOT EXISTS(SELECT 1 FROM admin.admin_users ad WHERE ad.user_id=a.id)) OR
    (s.method='guest' AND u.tg_id IS NULL AND s.subject IS NULL
      AND EXISTS(SELECT 1 FROM app_core.guest_identities g WHERE g.user_id=s.user_id AND g.claimed_at IS NULL)))
$$;

-- 6. 邮箱签发：可选带上当前游客会话的摘要。
--    新邮箱 → 游客身份直接成为这个账号（注册时间改为现在）；已有账号 → 游客对话搬过去。
--    两种情况都撤销游客会话。无游客或游客无效时与原函数行为完全一致。
DROP FUNCTION IF EXISTS app_core.issue_email_session(uuid, integer, text, timestamptz);
CREATE OR REPLACE FUNCTION app_core.issue_email_session(p_subject uuid, p_version integer, p_digest text,
  p_expires_at timestamptz, p_guest_digest text DEFAULT NULL)
RETURNS TABLE(user_id uuid, created_at timestamptz, guest_outcome text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_user uuid; v_state app_core.email_credential_states; v_created timestamptz;
  v_guest uuid; v_outcome text;
BEGIN
  IF p_digest !~ '^[a-f0-9]{64}$' OR p_expires_at <= now() OR p_expires_at > now() + interval '30 days 1 minute' THEN
    RAISE EXCEPTION 'Invalid session bounds' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_subject AND u.email_confirmed_at IS NOT NULL
      AND u.raw_app_meta_data ->> 'product_realm' = 'web')
    OR EXISTS (SELECT 1 FROM admin.admin_users a WHERE a.user_id = p_subject) THEN RETURN; END IF;
  INSERT INTO app_core.email_credential_states(subject) VALUES(p_subject) ON CONFLICT DO NOTHING;
  SELECT * INTO STRICT v_state FROM app_core.email_credential_states c WHERE c.subject = p_subject FOR UPDATE;
  IF v_state.recovery_active OR v_state.credential_version <> p_version THEN RETURN; END IF;
  -- 只认有效、未认领的游客；锁住身份，两个标签页同时登录只有一个能认领。
  IF p_guest_digest IS NOT NULL AND p_guest_digest ~ '^[a-f0-9]{64}$' THEN
    SELECT g.user_id INTO v_guest FROM app_core.auth_sessions s
      JOIN app_core.guest_identities g ON g.user_id = s.user_id
      WHERE s.digest = p_guest_digest AND s.method = 'guest' AND s.revoked_at IS NULL
        AND s.expires_at > now() AND g.claimed_at IS NULL
      FOR UPDATE OF g;
  END IF;
  SELECT e.user_id INTO v_user FROM app_core.email_identities e WHERE e.subject = p_subject;
  IF v_user IS NULL THEN
    IF v_guest IS NOT NULL THEN
      v_user := v_guest;
      v_outcome := 'claimed';
      -- 新人畅聊、注册统计都按 users.created_at 算：从注册这一刻起，不从游客开口时起。
      UPDATE app_core.users u SET created_at = now(), updated_at = now() WHERE u.id = v_user;
    ELSE
      INSERT INTO app_core.users(tg_id) VALUES (NULL) RETURNING id INTO v_user;
    END IF;
    INSERT INTO app_core.email_identities(subject, user_id) VALUES(p_subject, v_user);
  ELSIF v_guest IS NOT NULL THEN
    PERFORM experience.move_guest_conversations(v_guest, v_user);
    v_outcome := 'merged';
  END IF;
  IF v_guest IS NOT NULL THEN
    UPDATE app_core.guest_identities g SET claimed_at = now(), claimed_by = v_user WHERE g.user_id = v_guest;
    UPDATE app_core.auth_sessions s SET revoked_at = now()
      WHERE s.user_id = v_guest AND s.method = 'guest' AND s.revoked_at IS NULL;
  END IF;
  SELECT u.created_at INTO STRICT v_created FROM app_core.users u WHERE u.id = v_user AND u.tg_id IS NULL;
  -- Bound one account's live sessions without retaining cookie values.
  UPDATE app_core.auth_sessions s SET revoked_at = now()
    WHERE s.digest IN (SELECT x.digest FROM app_core.auth_sessions x WHERE x.user_id = v_user
      AND x.revoked_at IS NULL AND x.expires_at > now() ORDER BY x.created_at DESC OFFSET 9);
  INSERT INTO app_core.auth_sessions(digest, user_id, subject, credential_version, expires_at)
    VALUES(p_digest, v_user, p_subject, p_version, p_expires_at);
  DELETE FROM app_core.auth_sessions s WHERE s.user_id = v_user
    AND LEAST(s.expires_at, COALESCE(s.revoked_at, s.expires_at)) < now() - interval '7 days';
  RETURN QUERY SELECT v_user, v_created, v_outcome;
END;
$$;

REVOKE ALL ON FUNCTION app_core.issue_guest_session(text, timestamptz, integer),
  app_core.issue_email_session(uuid, integer, text, timestamptz, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_core.issue_guest_session(text, timestamptz, integer),
  app_core.issue_email_session(uuid, integer, text, timestamptz, text) TO service_role;
COMMIT;
