-- Isolated PostgreSQL only. These are synthetic schema fixtures, never a production bootstrap.
CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE SCHEMA admin;
CREATE SCHEMA app_core;
CREATE SCHEMA billing;
GRANT USAGE ON SCHEMA app_core TO service_role, anon, authenticated;
CREATE TABLE auth.users(id uuid PRIMARY KEY, email text UNIQUE, email_confirmed_at timestamptz, raw_app_meta_data jsonb NOT NULL DEFAULT '{}');
CREATE TABLE admin.admin_users(user_id uuid PRIMARY KEY REFERENCES auth.users(id));
CREATE TABLE app_core.users(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tg_id text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE billing.user_wallets(user_id uuid PRIMARY KEY REFERENCES app_core.users(id), bonus_credits integer NOT NULL DEFAULT 0);
CREATE FUNCTION billing.grant_new_user_signup_bonus(p_user_id uuid) RETURNS void LANGUAGE sql AS $$
  INSERT INTO billing.user_wallets(user_id, bonus_credits) VALUES(p_user_id, 398) ON CONFLICT DO NOTHING
$$;
CREATE FUNCTION billing.grant_wallet_on_user_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM billing.grant_new_user_signup_bonus(NEW.id); RETURN NEW; END;
$$;
CREATE TRIGGER signup_wallet AFTER INSERT ON app_core.users FOR EACH ROW EXECUTE FUNCTION billing.grant_wallet_on_user_insert();
INSERT INTO app_core.users(tg_id) VALUES('1001');
INSERT INTO auth.users VALUES
 ('10000000-0000-4000-8000-000000000001','first@example.invalid',now(),'{"product_realm":"web"}'),
 ('10000000-0000-4000-8000-000000000002','second@example.invalid',now(),'{"product_realm":"web"}'),
 ('10000000-0000-4000-8000-000000000003','admin@example.invalid',now(),'{"product_realm":"web"}'),
 ('10000000-0000-4000-8000-000000000004','old@example.invalid',now(),'{}'),
 ('10000000-0000-4000-8000-000000000005','unverified@example.invalid',NULL,'{"product_realm":"web"}');
INSERT INTO admin.admin_users VALUES('10000000-0000-4000-8000-000000000003');
CREATE FUNCTION app_core.ensure_user(p_tg_id text) RETURNS TABLE(user_id uuid, created boolean)
LANGUAGE plpgsql AS $$
DECLARE v_id uuid;
BEGIN
  SELECT id INTO v_id FROM app_core.users WHERE tg_id=p_tg_id;
  IF v_id IS NOT NULL THEN RETURN QUERY SELECT v_id,false; RETURN; END IF;
  INSERT INTO app_core.users(tg_id) VALUES(p_tg_id) ON CONFLICT(tg_id) DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NOT NULL THEN RETURN QUERY SELECT v_id,true; RETURN; END IF;
  RETURN QUERY SELECT id,false FROM app_core.users WHERE tg_id=p_tg_id;
END;
$$;
