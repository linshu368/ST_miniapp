-- migration domain: app_core
-- Requires 20261129_product_email_auth.sql. Apply separately; never retract email/TG roots on rollback.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE app_core.auth_sessions ALTER COLUMN subject DROP NOT NULL;
ALTER TABLE app_core.auth_sessions ADD COLUMN method text NOT NULL DEFAULT 'email'
  CHECK (method IN ('email','telegram'));
ALTER TABLE app_core.auth_sessions ADD CONSTRAINT auth_sessions_method_subject
  CHECK ((method = 'email' AND subject IS NOT NULL) OR (method = 'telegram' AND subject IS NULL));

CREATE TABLE app_core.auth_login_states (
  state_digest text PRIMARY KEY CHECK(state_digest ~ '^[a-f0-9]{64}$'),
  binding_digest text NOT NULL CHECK(binding_digest ~ '^[a-f0-9]{64}$'),
  nonce_digest text NOT NULL CHECK(nonce_digest ~ '^[a-f0-9]{64}$'),
  verifier_ciphertext text NOT NULL CHECK(length(verifier_ciphertext) BETWEEN 30 AND 256),
  return_path text NOT NULL CHECK(length(return_path) <= 2048 AND return_path LIKE '/%' AND return_path NOT LIKE '//%'),
  web_origin text NOT NULL CHECK(length(web_origin) <= 256 AND web_origin LIKE 'https://%'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '5 minutes',
  claimed_at timestamptz
);
COMMENT ON TABLE app_core.auth_login_states IS 'S: short-lived OIDC transaction owned by Backend product-auth; five minute expiry, terminal retention one day. No provider tokens or raw state.';
COMMENT ON COLUMN app_core.auth_login_states.verifier_ciphertext IS 'AES-256-GCM verifier, bound to deployment state key; never emit in logs.';
CREATE INDEX auth_login_states_expiry ON app_core.auth_login_states(expires_at);
ALTER TABLE app_core.auth_login_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_core.auth_login_states FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION app_core.create_auth_login_state(p_state text, p_binding text, p_nonce text,
  p_verifier text, p_return_path text, p_origin text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  INSERT INTO app_core.auth_login_states(state_digest,binding_digest,nonce_digest,verifier_ciphertext,return_path,web_origin)
    VALUES(p_state,p_binding,p_nonce,p_verifier,p_return_path,p_origin)
$$;
CREATE FUNCTION app_core.claim_auth_login_state(p_state text, p_binding text)
RETURNS TABLE(verifier_ciphertext text,nonce_digest text,return_path text,web_origin text)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE app_core.auth_login_states s SET claimed_at = now()
    WHERE s.state_digest=p_state AND s.binding_digest=p_binding AND s.claimed_at IS NULL AND s.expires_at > now()
    RETURNING s.verifier_ciphertext,s.nonce_digest,s.return_path,s.web_origin
$$;

CREATE FUNCTION app_core.issue_telegram_session(p_telegram_id text,p_digest text,p_expires_at timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_user uuid;
BEGIN
  IF p_telegram_id !~ '^[1-9][0-9]{0,15}$' OR p_digest !~ '^[a-f0-9]{64}$'
    OR p_expires_at <= now() OR p_expires_at > now()+interval '7 days 1 minute' THEN
    RAISE EXCEPTION 'Invalid Telegram session bounds' USING ERRCODE='22023'; END IF;
  SELECT e.user_id INTO STRICT v_user FROM app_core.ensure_user(p_telegram_id) e;
  -- Serialize this account's cap with all other Web Telegram sign-ins.
  PERFORM 1 FROM app_core.users u WHERE u.id=v_user FOR UPDATE;
  UPDATE app_core.auth_sessions s SET revoked_at=now() WHERE s.digest IN (
    SELECT x.digest FROM app_core.auth_sessions x WHERE x.user_id=v_user AND x.revoked_at IS NULL
      AND x.expires_at > now() ORDER BY x.created_at DESC OFFSET 9);
  INSERT INTO app_core.auth_sessions(digest,user_id,subject,credential_version,expires_at,method)
    VALUES(p_digest,v_user,NULL,0,p_expires_at,'telegram');
  RETURN v_user;
END;
$$;

-- Return columns expand compatibly for existing Backend readers; grants are restored explicitly.
DROP FUNCTION app_core.read_product_session(text);
CREATE FUNCTION app_core.read_product_session(p_digest text)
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
      AND NOT EXISTS(SELECT 1 FROM admin.admin_users ad WHERE ad.user_id=a.id)))
$$;

CREATE FUNCTION app_core.prune_product_auth()
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE sessions_count integer; states_count integer;
BEGIN
  DELETE FROM app_core.auth_sessions WHERE digest IN (SELECT digest FROM app_core.auth_sessions
    WHERE LEAST(expires_at,COALESCE(revoked_at,expires_at)) < now()-interval '7 days' LIMIT 10000 FOR UPDATE SKIP LOCKED);
  GET DIAGNOSTICS sessions_count = ROW_COUNT;
  DELETE FROM app_core.auth_login_states WHERE state_digest IN (SELECT state_digest FROM app_core.auth_login_states
    WHERE expires_at < now()-interval '1 day' LIMIT 10000 FOR UPDATE SKIP LOCKED);
  GET DIAGNOSTICS states_count = ROW_COUNT;
  RETURN sessions_count+states_count;
END;
$$;

REVOKE ALL ON FUNCTION app_core.create_auth_login_state(text,text,text,text,text,text),
 app_core.claim_auth_login_state(text,text),app_core.issue_telegram_session(text,text,timestamptz),
 app_core.read_product_session(text),app_core.prune_product_auth() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION app_core.create_auth_login_state(text,text,text,text,text,text),
 app_core.claim_auth_login_state(text,text),app_core.issue_telegram_session(text,text,timestamptz),
 app_core.read_product_session(text),app_core.prune_product_auth() TO service_role;
COMMIT;
