-- migration domain: app_core
-- Web 登录续期：签发 7 天 → 30 天；打开 App 时距上次顺延超过一天就顺延到 30 天后；同一次登录最长一年。
-- Expand only: 旧后端（签 7 天、不调用续期）照常工作。执行顺序：TEST → 生产 → 发布后端。重跑无变化。
-- Rollback: 回退后端即停止续期与 30 天签发。不要收窄约束（已签发的 30 天会话会违反旧约束）；
--   需要时 DROP FUNCTION app_core.renew_product_session(text,timestamptz)，签发上限用同样的锚点替换改回 7 天。
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

-- 原约束是建表时未命名的 CHECK（auth_sessions_check）：最长 7 天 1 分钟。
ALTER TABLE app_core.auth_sessions DROP CONSTRAINT IF EXISTS auth_sessions_check;
DO $m$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'app_core.auth_sessions'::regclass AND conname = 'auth_sessions_lifetime_check') THEN
    ALTER TABLE app_core.auth_sessions ADD CONSTRAINT auth_sessions_lifetime_check
      CHECK (expires_at > created_at AND expires_at <= created_at + interval '1 year 1 minute');
  END IF;
  -- 旧上限若以别的名字存在，30 天会话会写不进去：整份拒绝，而不是让新后端登录失败。
  IF EXISTS (SELECT 1 FROM pg_constraint
      WHERE conrelid = 'app_core.auth_sessions'::regclass AND contype = 'c'
        AND pg_get_constraintdef(oid) LIKE '%7 days%') THEN
    RAISE EXCEPTION 'auth_sessions still has a 7 day lifetime constraint';
  END IF;
END $m$;

-- 签发上限只换一处锚点，函数其余部分与线上逐字一致；锚点不是恰好一处就整份拒绝。
DO $m$
DECLARE
  f regprocedure;
  v_def text;
  v_hits integer;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'app_core.issue_email_session(uuid,integer,text,timestamptz)'::regprocedure,
    'app_core.issue_telegram_session(text,text,timestamptz)'::regprocedure
  ] LOOP
    v_def := pg_get_functiondef(f);
    IF position('30 days 1 minute' IN v_def) > 0 THEN CONTINUE; END IF;
    v_hits := (length(v_def) - length(replace(v_def, '7 days 1 minute', ''))) / length('7 days 1 minute');
    IF v_hits <> 1 THEN
      RAISE EXCEPTION '% has % session bound anchors, expected 1', f, v_hits;
    END IF;
    EXECUTE replace(v_def, '7 days 1 minute', '30 days 1 minute');
  END LOOP;
END $m$;

CREATE OR REPLACE FUNCTION app_core.renew_product_session(p_digest text, p_expires_at timestamptz)
RETURNS timestamptz
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_expires timestamptz;
BEGIN
  -- NULL 必须显式拒绝：LEAST 会忽略 NULL，否则一个空参数就能把会话顺延到一年封顶。
  IF p_digest IS NULL OR p_expires_at IS NULL OR p_digest !~ '^[a-f0-9]{64}$'
    OR p_expires_at <= now() OR p_expires_at > now() + interval '30 days 1 minute' THEN
    RAISE EXCEPTION 'Invalid session renewal bounds' USING ERRCODE = '22023';
  END IF;
  -- 读不出来的会话（撤销、过期、找回中、凭据变了、管理员）一律续不回来，判断只维护在 read_product_session。
  IF NOT EXISTS (SELECT 1 FROM app_core.read_product_session(p_digest)) THEN RETURN NULL; END IF;
  UPDATE app_core.auth_sessions s
    SET expires_at = LEAST(p_expires_at, s.created_at + interval '1 year')
    WHERE s.digest = p_digest AND s.revoked_at IS NULL AND s.expires_at > now()
      -- 顺延不足一天不写：常用的人一天最多写一次库，同时打开的两个标签页只有一个生效。
      AND s.expires_at < LEAST(p_expires_at, s.created_at + interval '1 year') - interval '1 day'
    RETURNING s.expires_at INTO v_expires;
  RETURN v_expires;
END;
$$;

COMMENT ON FUNCTION app_core.renew_product_session(text, timestamptz) IS
  'Backend product-auth: extend a currently valid product session; at most one write per session per day; capped at one year after sign-in. Returns the new expiry or NULL.';
COMMENT ON TABLE app_core.auth_sessions IS 'S: opaque product cookie SHA256 digest only; 30 day TTL renewed on use (at most daily, capped at one year after sign-in), terminal records retained seven days; bounded on issuance.';

REVOKE ALL ON FUNCTION app_core.renew_product_session(text, timestamptz) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_core.renew_product_session(text, timestamptz) TO service_role;
COMMIT;
