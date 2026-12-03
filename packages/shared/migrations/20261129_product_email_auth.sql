-- migration domain: app_core, billing
-- Expand only. Apply through the repository single-file workflow after TEST preflight.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE app_core.users ALTER COLUMN tg_id DROP NOT NULL;

CREATE TABLE app_core.email_identities (
  subject uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL UNIQUE REFERENCES app_core.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE app_core.email_identities IS 'E: Backend product-auth owns verified email subject to independent business account mapping; account lifetime.';
COMMENT ON COLUMN app_core.email_identities.subject IS 'Trusted platform Auth subject; never a client supplied identity.';

CREATE TABLE app_core.email_credential_states (
  subject uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  credential_version integer NOT NULL DEFAULT 0 CHECK (credential_version >= 0),
  recovery_active boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE app_core.email_credential_states IS 'S: Backend credential version and recovery exclusion; account lifetime. Unknown recovery stays fenced for reviewed support recovery.';

CREATE TABLE app_core.auth_sessions (
  digest text PRIMARY KEY CHECK (digest ~ '^[a-f0-9]{64}$'),
  user_id uuid NOT NULL REFERENCES app_core.users(id) ON DELETE CASCADE,
  subject uuid NOT NULL REFERENCES app_core.email_identities(subject) ON DELETE CASCADE,
  credential_version integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '7 days 1 minute')
);
COMMENT ON TABLE app_core.auth_sessions IS 'S: opaque product cookie SHA256 digest only; seven day TTL, terminal records retained seven days; bounded on issuance.';
COMMENT ON COLUMN app_core.auth_sessions.digest IS 'SHA256 of 256-bit random cookie. Never store or log raw cookies.';
CREATE INDEX auth_sessions_user_created ON app_core.auth_sessions(user_id, created_at DESC);
CREATE INDEX auth_sessions_expiry ON app_core.auth_sessions(expires_at);

ALTER TABLE app_core.email_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_core.email_credential_states ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_core.auth_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_core.email_identities, app_core.email_credential_states, app_core.auth_sessions FROM PUBLIC, anon, authenticated, service_role;

-- Preserve TG signup behavior; an email account must not receive a Telegram signup grant.
CREATE OR REPLACE FUNCTION billing.grant_wallet_on_user_insert()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF NEW.tg_id IS NOT NULL THEN
    PERFORM billing.grant_new_user_signup_bonus(NEW.id);
  ELSE
    INSERT INTO billing.user_wallets(user_id) VALUES (NEW.id) ON CONFLICT (user_id) DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;

CREATE FUNCTION app_core.find_product_email(p_email text)
RETURNS TABLE(subject uuid, credential_version integer, recovery_active boolean)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT u.id, COALESCE(c.credential_version, 0), COALESCE(c.recovery_active, false)
  FROM auth.users u LEFT JOIN app_core.email_credential_states c ON c.subject = u.id
  WHERE lower(u.email) = lower(p_email) AND u.raw_app_meta_data ->> 'product_realm' = 'web'
    AND NOT EXISTS (SELECT 1 FROM admin.admin_users a WHERE a.user_id = u.id)
  LIMIT 1
$$;

CREATE FUNCTION app_core.issue_email_session(p_subject uuid, p_version integer, p_digest text, p_expires_at timestamptz)
RETURNS TABLE(user_id uuid, created_at timestamptz)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_user uuid; v_state app_core.email_credential_states; v_created timestamptz;
BEGIN
  IF p_digest !~ '^[a-f0-9]{64}$' OR p_expires_at <= now() OR p_expires_at > now() + interval '7 days 1 minute' THEN
    RAISE EXCEPTION 'Invalid session bounds' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_subject AND u.email_confirmed_at IS NOT NULL
      AND u.raw_app_meta_data ->> 'product_realm' = 'web')
    OR EXISTS (SELECT 1 FROM admin.admin_users a WHERE a.user_id = p_subject) THEN RETURN; END IF;
  INSERT INTO app_core.email_credential_states(subject) VALUES(p_subject) ON CONFLICT DO NOTHING;
  SELECT * INTO STRICT v_state FROM app_core.email_credential_states c WHERE c.subject = p_subject FOR UPDATE;
  IF v_state.recovery_active OR v_state.credential_version <> p_version THEN RETURN; END IF;
  SELECT e.user_id INTO v_user FROM app_core.email_identities e WHERE e.subject = p_subject;
  IF v_user IS NULL THEN
    INSERT INTO app_core.users(tg_id) VALUES (NULL) RETURNING id INTO v_user;
    INSERT INTO app_core.email_identities(subject, user_id) VALUES(p_subject, v_user);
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
  RETURN QUERY SELECT v_user, v_created;
END;
$$;

CREATE FUNCTION app_core.read_product_session(p_digest text)
RETURNS TABLE(user_id uuid, subject uuid, created_at timestamptz)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT s.user_id, s.subject, u.created_at FROM app_core.auth_sessions s
  JOIN app_core.users u ON u.id = s.user_id AND u.tg_id IS NULL
  JOIN app_core.email_credential_states c ON c.subject = s.subject
  JOIN auth.users a ON a.id = s.subject AND a.email_confirmed_at IS NOT NULL
  WHERE s.digest = p_digest AND s.revoked_at IS NULL AND s.expires_at > now()
    AND NOT c.recovery_active AND c.credential_version = s.credential_version
    AND a.raw_app_meta_data ->> 'product_realm' = 'web'
    AND NOT EXISTS (SELECT 1 FROM admin.admin_users ad WHERE ad.user_id = a.id)
$$;

CREATE FUNCTION app_core.revoke_product_session(p_digest text)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$
  UPDATE app_core.auth_sessions SET revoked_at = COALESCE(revoked_at, now()) WHERE digest = p_digest
$$;

CREATE FUNCTION app_core.begin_email_recovery(p_subject uuid)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_version integer;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_subject AND u.raw_app_meta_data ->> 'product_realm' = 'web')
    OR EXISTS (SELECT 1 FROM admin.admin_users a WHERE a.user_id = p_subject) THEN RETURN NULL; END IF;
  INSERT INTO app_core.email_credential_states(subject) VALUES(p_subject) ON CONFLICT DO NOTHING;
  UPDATE app_core.email_credential_states c SET credential_version = c.credential_version + 1,
    recovery_active = true, updated_at = now() WHERE c.subject = p_subject AND NOT c.recovery_active
    RETURNING credential_version INTO v_version;
  IF v_version IS NULL THEN RETURN NULL; END IF;
  UPDATE app_core.auth_sessions SET revoked_at = COALESCE(revoked_at, now()) WHERE subject = p_subject;
  RETURN v_version;
END;
$$;

CREATE FUNCTION app_core.finish_email_recovery(p_subject uuid, p_version integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  UPDATE app_core.email_credential_states SET recovery_active = false, updated_at = now()
    WHERE subject = p_subject AND credential_version = p_version AND recovery_active;
  IF NOT FOUND THEN RAISE EXCEPTION 'Recovery state changed' USING ERRCODE = '40001'; END IF;
END;
$$;

REVOKE ALL ON FUNCTION billing.grant_wallet_on_user_insert() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION app_core.find_product_email(text), app_core.issue_email_session(uuid,integer,text,timestamptz),
  app_core.read_product_session(text), app_core.revoke_product_session(text),
  app_core.begin_email_recovery(uuid), app_core.finish_email_recovery(uuid,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_core.find_product_email(text), app_core.issue_email_session(uuid,integer,text,timestamptz),
  app_core.read_product_session(text), app_core.revoke_product_session(text),
  app_core.begin_email_recovery(uuid), app_core.finish_email_recovery(uuid,integer) TO service_role;

COMMIT;
