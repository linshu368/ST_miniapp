-- migration domain: app_core
-- 为 app_core.users 增加不可变的注册来源端列 origin_surface，记录账号首次创建时的端（telegram / web / android / ios 等）。
-- 采用小写标识符正则格式约束（^[a-z][a-z0-9_]{1,31}$）而非硬编码枚举，未来新增端免改表 DDL。
--
-- 前置：
--   - 20261117_db_reorg_p3a_user_attributions.sql（app_core.ensure_user）
--   - 20261129_product_telegram_auth.sql（app_core.issue_telegram_session）
--   - 20261204_product_session_renewal.sql（30 天会话上限）
--   - 20261205_web_guest_chat.sql（app_core.issue_guest_session、app_core.issue_email_session 5 参签名）
--
-- 兼容性（严格先库后码）：
--   - origin_surface 为 NOT NULL DEFAULT 'telegram'（PG17 常量默认值仅改元数据，无表重写）。
--   - 历史无 tg_id 账号（均为 Web 邮箱/访客）回填为 'web'，其余保持 'telegram'。
--   - 四个建号 RPC 均在末尾追加带 DEFAULT 的可选参数 p_origin_surface，老版本后端调用无需改动即可正常工作。
--   - 传入缺失或非法格式 origin_surface 时回退入口默认值（ensure_user -> 'telegram'，其余 -> 'web'），不阻断建号。
--   - 老账号跨端登录（ON CONFLICT (tg_id) DO NOTHING / 已有 email_identities / 认领游客）绝不覆盖 origin_surface。
--
-- 发布：TEST 单文件 → 生产单文件 → 后端发布。可幂等重跑。
-- 验证：bash scripts/test-surface-attribution-migrations.sh
-- 回滚（仅在后端未传 p_origin_surface 时执行）：
--   1. 在同一事务中 DROP 新签名并用 20261117 / 20261129+20261204 / 20261205 原文重建
--      app_core.ensure_user(text)、app_core.issue_telegram_session(text,text,timestamptz)、
--      app_core.issue_guest_session(text,timestamptz,integer)、
--      app_core.issue_email_session(uuid,integer,text,timestamptz,text) 并恢复 service_role EXECUTE 授权；
--   2. ALTER TABLE app_core.users DROP COLUMN IF EXISTS origin_surface;

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

-- 前置守卫：确认前置迁移均已落库，避免无意回退 30 天上限或游客会话能力。
DO $guard$
DECLARE
  v_tg_fn regprocedure := COALESCE(
    to_regprocedure('app_core.issue_telegram_session(text,text,timestamptz,text)'),
    to_regprocedure('app_core.issue_telegram_session(text,text,timestamptz)')
  );
  v_email_fn regprocedure := COALESCE(
    to_regprocedure('app_core.issue_email_session(uuid,integer,text,timestamptz,text,text)'),
    to_regprocedure('app_core.issue_email_session(uuid,integer,text,timestamptz,text)')
  );
  v_guest_fn regprocedure := COALESCE(
    to_regprocedure('app_core.issue_guest_session(text,timestamptz,integer,text)'),
    to_regprocedure('app_core.issue_guest_session(text,timestamptz,integer)')
  );
BEGIN
  IF to_regclass('app_core.users') IS NULL OR to_regclass('app_core.guest_identities') IS NULL THEN
    RAISE EXCEPTION 'users_origin_surface: app_core.users or app_core.guest_identities missing; apply 20261205_web_guest_chat.sql first';
  END IF;
  IF v_tg_fn IS NULL OR position('30 days 1 minute' IN pg_get_functiondef(v_tg_fn)) = 0 THEN
    RAISE EXCEPTION 'users_origin_surface: app_core.issue_telegram_session must have 30 days 1 minute bound (apply 20261204_product_session_renewal.sql first)';
  END IF;
  IF v_email_fn IS NULL OR v_guest_fn IS NULL THEN
    RAISE EXCEPTION 'users_origin_surface: issue_email_session / issue_guest_session missing (apply 20261205_web_guest_chat.sql first)';
  END IF;
END
$guard$;

-- 1. 加列与格式约束（PG17 常量默认值不重写表；CHECK 先 NOT VALID 再 VALIDATE）
ALTER TABLE app_core.users
  ADD COLUMN IF NOT EXISTS origin_surface TEXT NOT NULL DEFAULT 'telegram';

COMMENT ON COLUMN app_core.users.origin_surface IS
  '账号首次注册来源端（不可变，仅建号时写入一次，如 telegram / web / android / ios）；采用格式约束，未来新端免改表 DDL。';

DO $chk$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'app_core.users'::regclass
       AND conname = 'users_origin_surface_format_check'
  ) THEN
    ALTER TABLE app_core.users
      ADD CONSTRAINT users_origin_surface_format_check
      CHECK (origin_surface ~ '^[a-z][a-z0-9_]{1,31}$') NOT VALID;
  END IF;
END
$chk$;

ALTER TABLE app_core.users VALIDATE CONSTRAINT users_origin_surface_format_check;

-- 2. 回填历史非 TG 账号（tg_id IS NULL 均为 Web 邮箱或游客账号；幂等）
UPDATE app_core.users
   SET origin_surface = 'web'
 WHERE tg_id IS NULL
   AND origin_surface = 'telegram';

-- 3. 更新 app_core.ensure_user（同事务删旧单参签名，避免重载歧义）
DROP FUNCTION IF EXISTS app_core.ensure_user(text);
CREATE OR REPLACE FUNCTION app_core.ensure_user(p_tg_id text, p_origin_surface text DEFAULT 'telegram')
RETURNS TABLE(user_id uuid, created boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_id uuid;
  v_surface text := COALESCE(NULLIF(btrim(p_origin_surface), ''), 'telegram');
BEGIN
  IF p_tg_id IS NULL OR p_tg_id !~ '^[0-9]{1,32}$' THEN
    RAISE EXCEPTION 'invalid tg_id' USING ERRCODE = '22023';
  END IF;
  IF v_surface !~ '^[a-z][a-z0-9_]{1,31}$' THEN
    v_surface := 'telegram';
  END IF;
  -- 常规登录只读；只有查不到才尝试插入（新用户钱包奖励触发器是 AFTER INSERT，只对真正插入的行生效）。
  SELECT u.id INTO v_id FROM app_core.users u WHERE u.tg_id = p_tg_id;
  IF v_id IS NOT NULL THEN
    RETURN QUERY SELECT v_id, false;
    RETURN;
  END IF;
  INSERT INTO app_core.users (tg_id, origin_surface)
  VALUES (p_tg_id, v_surface)
  ON CONFLICT (tg_id) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NOT NULL THEN
    RETURN QUERY SELECT v_id, true;
    RETURN;
  END IF;
  SELECT u.id INTO STRICT v_id FROM app_core.users u WHERE u.tg_id = p_tg_id;
  RETURN QUERY SELECT v_id, false;
END;
$$;

-- 4. 更新 app_core.issue_telegram_session（保持 30 天上限；仅首次建号写入 origin_surface）
DROP FUNCTION IF EXISTS app_core.issue_telegram_session(text, text, timestamptz);
CREATE OR REPLACE FUNCTION app_core.issue_telegram_session(
  p_telegram_id text,
  p_digest text,
  p_expires_at timestamptz,
  p_origin_surface text DEFAULT 'web'
)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_user uuid;
  v_surface text := COALESCE(NULLIF(btrim(p_origin_surface), ''), 'web');
BEGIN
  IF p_telegram_id !~ '^[1-9][0-9]{0,15}$' OR p_digest !~ '^[a-f0-9]{64}$'
    OR p_expires_at <= now() OR p_expires_at > now() + interval '30 days 1 minute' THEN
    RAISE EXCEPTION 'Invalid Telegram session bounds' USING ERRCODE = '22023';
  END IF;
  IF v_surface !~ '^[a-z][a-z0-9_]{1,31}$' THEN
    v_surface := 'web';
  END IF;
  SELECT e.user_id INTO STRICT v_user FROM app_core.ensure_user(p_telegram_id, v_surface) e;
  -- Serialize this account's cap with all other Web Telegram sign-ins.
  PERFORM 1 FROM app_core.users u WHERE u.id = v_user FOR UPDATE;
  UPDATE app_core.auth_sessions s SET revoked_at = now() WHERE s.digest IN (
    SELECT x.digest FROM app_core.auth_sessions x WHERE x.user_id = v_user AND x.revoked_at IS NULL
      AND x.expires_at > now() ORDER BY x.created_at DESC OFFSET 9);
  INSERT INTO app_core.auth_sessions(digest, user_id, subject, credential_version, expires_at, method)
    VALUES(p_digest, v_user, NULL, 0, p_expires_at, 'telegram');
  RETURN v_user;
END;
$$;

-- 5. 更新 app_core.issue_guest_session（新游客写入 origin_surface）
DROP FUNCTION IF EXISTS app_core.issue_guest_session(text, timestamptz, integer);
CREATE OR REPLACE FUNCTION app_core.issue_guest_session(
  p_digest text,
  p_expires_at timestamptz,
  p_daily_cap integer,
  p_origin_surface text DEFAULT 'web'
)
RETURNS TABLE(user_id uuid, created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_user uuid;
  v_created timestamptz;
  v_surface text := COALESCE(NULLIF(btrim(p_origin_surface), ''), 'web');
BEGIN
  IF p_digest !~ '^[a-f0-9]{64}$' OR p_expires_at <= now() OR p_expires_at > now() + interval '30 days 1 minute'
     OR p_daily_cap IS NULL OR p_daily_cap < 0 THEN
    RAISE EXCEPTION 'Invalid guest session bounds' USING ERRCODE = '22023';
  END IF;
  IF v_surface !~ '^[a-z][a-z0-9_]{1,31}$' THEN
    v_surface := 'web';
  END IF;
  -- 名额是成本保险，不加锁：并发时略超几个可以接受。
  IF (SELECT count(*) FROM app_core.guest_identities g
      WHERE g.created_at >= date_trunc('day', now() AT TIME ZONE 'Asia/Shanghai') AT TIME ZONE 'Asia/Shanghai')
     >= p_daily_cap THEN
    RETURN;
  END IF;
  INSERT INTO app_core.users AS u (tg_id, origin_surface)
  VALUES (NULL, v_surface)
  RETURNING u.id, u.created_at INTO v_user, v_created;
  INSERT INTO app_core.guest_identities(user_id) VALUES (v_user);
  INSERT INTO app_core.auth_sessions(digest, user_id, subject, credential_version, expires_at, method)
    VALUES (p_digest, v_user, NULL, 0, p_expires_at, 'guest');
  RETURN QUERY SELECT v_user, v_created;
END;
$$;

-- 6. 更新 app_core.issue_email_session（仅新邮箱建号写入 origin_surface；认领游客/已有账号不覆盖）
DROP FUNCTION IF EXISTS app_core.issue_email_session(uuid, integer, text, timestamptz, text);
CREATE OR REPLACE FUNCTION app_core.issue_email_session(
  p_subject uuid,
  p_version integer,
  p_digest text,
  p_expires_at timestamptz,
  p_guest_digest text DEFAULT NULL,
  p_origin_surface text DEFAULT 'web'
)
RETURNS TABLE(user_id uuid, created_at timestamptz, guest_outcome text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  v_user uuid;
  v_state app_core.email_credential_states;
  v_created timestamptz;
  v_guest uuid;
  v_outcome text;
  v_surface text := COALESCE(NULLIF(btrim(p_origin_surface), ''), 'web');
BEGIN
  IF p_digest !~ '^[a-f0-9]{64}$' OR p_expires_at <= now() OR p_expires_at > now() + interval '30 days 1 minute' THEN
    RAISE EXCEPTION 'Invalid session bounds' USING ERRCODE = '22023';
  END IF;
  IF v_surface !~ '^[a-z][a-z0-9_]{1,31}$' THEN
    v_surface := 'web';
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
      INSERT INTO app_core.users(tg_id, origin_surface) VALUES (NULL, v_surface) RETURNING id INTO v_user;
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

-- 7. 权限锁定（仅 service_role 可执行）
REVOKE ALL ON FUNCTION
  app_core.ensure_user(text, text),
  app_core.issue_telegram_session(text, text, timestamptz, text),
  app_core.issue_guest_session(text, timestamptz, integer, text),
  app_core.issue_email_session(uuid, integer, text, timestamptz, text, text)
  FROM PUBLIC;

DO $fn_acl$
DECLARE
  v_role text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role) THEN
      EXECUTE format(
        'REVOKE ALL ON FUNCTION app_core.ensure_user(text, text), app_core.issue_telegram_session(text, text, timestamptz, text), app_core.issue_guest_session(text, timestamptz, integer, text), app_core.issue_email_session(uuid, integer, text, timestamptz, text, text) FROM %I',
        v_role
      );
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION
      app_core.ensure_user(text, text),
      app_core.issue_telegram_session(text, text, timestamptz, text),
      app_core.issue_guest_session(text, timestamptz, integer, text),
      app_core.issue_email_session(uuid, integer, text, timestamptz, text, text)
      TO service_role;
  END IF;
END
$fn_acl$;

-- 8. Postflight 断言
DO $postflight$
DECLARE
  v_fn text;
BEGIN
  IF (SELECT is_nullable FROM information_schema.columns
       WHERE table_schema = 'app_core' AND table_name = 'users' AND column_name = 'origin_surface')
     IS DISTINCT FROM 'NO' THEN
    RAISE EXCEPTION 'postflight: app_core.users.origin_surface missing or nullable';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'app_core.users'::regclass
       AND conname = 'users_origin_surface_format_check'
       AND convalidated = true
  ) THEN
    RAISE EXCEPTION 'postflight: users_origin_surface_format_check missing or not validated';
  END IF;
  IF EXISTS (SELECT 1 FROM app_core.users WHERE tg_id IS NULL AND origin_surface = 'telegram') THEN
    RAISE EXCEPTION 'postflight: tg_id IS NULL still has origin_surface = telegram';
  END IF;
  IF to_regprocedure('app_core.ensure_user(text)') IS NOT NULL
     OR to_regprocedure('app_core.issue_telegram_session(text,text,timestamptz)') IS NOT NULL
     OR to_regprocedure('app_core.issue_guest_session(text,timestamptz,integer)') IS NOT NULL
     OR to_regprocedure('app_core.issue_email_session(uuid,integer,text,timestamptz,text)') IS NOT NULL THEN
    RAISE EXCEPTION 'postflight: legacy overload still exists';
  END IF;
  FOREACH v_fn IN ARRAY ARRAY[
    'app_core.ensure_user(text,text)',
    'app_core.issue_telegram_session(text,text,timestamptz,text)',
    'app_core.issue_guest_session(text,timestamptz,integer,text)',
    'app_core.issue_email_session(uuid,integer,text,timestamptz,text,text)'
  ] LOOP
    IF to_regprocedure(v_fn) IS NULL THEN
      RAISE EXCEPTION 'postflight: % missing', v_fn;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
       AND has_function_privilege('anon', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'postflight: anon can execute %', v_fn;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated')
       AND has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'postflight: authenticated can execute %', v_fn;
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role')
       AND NOT has_function_privilege('service_role', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION 'postflight: service_role lost execute on %', v_fn;
    END IF;
  END LOOP;
END
$postflight$;

NOTIFY pgrst, 'reload schema';
COMMIT;
