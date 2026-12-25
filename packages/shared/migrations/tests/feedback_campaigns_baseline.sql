-- 隔离测试基线：构造 feedback_campaigns 迁移依赖的最小 schema、角色与核心表/函数
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role; END IF;
END $$;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE SCHEMA IF NOT EXISTS app_core;
CREATE SCHEMA IF NOT EXISTS billing;
CREATE SCHEMA IF NOT EXISTS features;
CREATE SCHEMA IF NOT EXISTS admin;

GRANT USAGE ON SCHEMA features TO anon, authenticated, service_role;

CREATE TABLE auth.users (
  id uuid PRIMARY KEY,
  email text
);

CREATE TABLE app_core.users (
  id uuid PRIMARY KEY,
  tg_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE app_core.email_identities (
  subject uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE RESTRICT,
  user_id uuid NOT NULL UNIQUE REFERENCES app_core.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE admin.admin_users (
  user_id uuid PRIMARY KEY,
  email text NOT NULL,
  role text NOT NULL DEFAULT 'owner'
);

CREATE TABLE admin.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id uuid REFERENCES admin.admin_users(user_id) ON DELETE SET NULL,
  actor_email text NOT NULL,
  environment text NOT NULL CHECK (environment IN ('test', 'production')),
  action text NOT NULL,
  schema_name text NOT NULL,
  table_name text NOT NULL,
  record_id text NOT NULL,
  before_value jsonb,
  after_value jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION admin.current_environment() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT 'test'::text;
$$;

CREATE TABLE billing.user_wallets (
  user_id uuid PRIMARY KEY REFERENCES app_core.users(id) ON DELETE CASCADE,
  main_credits numeric(14,1) NOT NULL DEFAULT 0,
  bonus_credits numeric(14,1) NOT NULL DEFAULT 0,
  creator_reward_credits numeric(14,1) NOT NULL DEFAULT 0
);

CREATE TABLE billing.wallet_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES app_core.users(id) ON DELETE CASCADE,
  entry_type text NOT NULL CHECK (entry_type IN ('survey_reward', 'recharge', 'chat_usage')),
  amount numeric(14,1) NOT NULL,
  reference_type text,
  reference_id text,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE FUNCTION billing.grant_bonus_credits(
  p_user_id uuid,
  p_credits numeric,
  p_entry_type text,
  p_reference_type text,
  p_reference_id text,
  p_metadata jsonb DEFAULT '{}'::jsonb,
  OUT o_ledger_id uuid,
  OUT o_wallet billing.user_wallets
)
RETURNS record
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $$
BEGIN
  INSERT INTO billing.user_wallets (user_id) VALUES (p_user_id) ON CONFLICT (user_id) DO NOTHING;
  UPDATE billing.user_wallets
  SET main_credits = main_credits + p_credits
  WHERE user_id = p_user_id
  RETURNING * INTO o_wallet;

  INSERT INTO billing.wallet_ledger (user_id, entry_type, amount, reference_type, reference_id, metadata)
  VALUES (p_user_id, p_entry_type, p_credits, p_reference_type, p_reference_id, p_metadata)
  RETURNING id INTO o_ledger_id;
END;
$$;
