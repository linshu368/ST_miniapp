#!/usr/bin/env bash
# Disposable PG17 only (--network none). No remote URI, host ports or real user data.
#
# 验证三份多端归属迁移（非超级用户 app_admin 执行）：
#   1. 20261207_users_origin_surface.sql
#   2. 20261207_llm_calls_client_surface.sql
#   3. 20261207_chat_turn_costs_client_surface.sql
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/.." && pwd)
m_users="$repo_root/packages/shared/migrations/20261207_users_origin_surface.sql"
m_calls="$repo_root/packages/shared/migrations/20261207_llm_calls_client_surface.sql"
m_turns="$repo_root/packages/shared/migrations/20261207_chat_turn_costs_client_surface.sql"
pg="surface-attr-pg-$$"
out_dir=$(mktemp -d)
trap 'docker rm -f "$pg" >/dev/null 2>&1 || true; rm -rf "$out_dir"' EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }
pass() { echo "ok - $*"; }

docker run --rm -d --network none --name "$pg" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for _ in $(seq 1 60); do docker exec "$pg" pg_isready -U postgres >/dev/null 2>&1 && break; sleep 1; done
sleep 2

su_psql() { local db=$1; shift; docker exec -i "$pg" psql -X -q -U postgres -d "$db" -v ON_ERROR_STOP=1 "$@"; }
app_psql() { local db=$1; shift; docker exec -i "$pg" psql -X -q -U app_admin -d "$db" -v ON_ERROR_STOP=1 "$@"; }
q() { local db=$1; shift; app_psql "$db" -At -c "$*"; }

su_psql postgres >/dev/null <<'SQL'
CREATE ROLE app_admin LOGIN CREATEROLE;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE first_token_metrics_reader NOLOGIN;
CREATE ROLE grafana_cloud LOGIN IN ROLE first_token_metrics_reader;
GRANT service_role, anon, authenticated, first_token_metrics_reader TO app_admin;
SQL

setup_db() {
  local db=$1 with_provider_name=${2:-yes}
  su_psql postgres -c "CREATE DATABASE $db OWNER app_admin" >/dev/null
  app_psql "$db" >/dev/null <<'SQL'
CREATE SCHEMA auth;
CREATE SCHEMA admin;
CREATE SCHEMA app_core;
CREATE SCHEMA experience;
CREATE SCHEMA ops;
CREATE SCHEMA analytics;
GRANT USAGE ON SCHEMA app_core TO service_role;
GRANT USAGE ON SCHEMA analytics TO first_token_metrics_reader, service_role, anon;

CREATE TABLE auth.users (
  id uuid PRIMARY KEY,
  email_confirmed_at timestamptz,
  raw_app_meta_data jsonb
);
CREATE TABLE admin.admin_users (user_id uuid PRIMARY KEY);
CREATE TABLE app_core.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tg_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE app_core.email_identities (
  subject uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_core.users(id)
);
CREATE TABLE app_core.email_credential_states (
  subject uuid PRIMARY KEY,
  credential_version integer NOT NULL DEFAULT 1,
  recovery_active boolean NOT NULL DEFAULT false
);
CREATE TABLE app_core.auth_sessions (
  digest text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES app_core.users(id),
  subject uuid,
  credential_version integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  method text NOT NULL DEFAULT 'email' CHECK (method IN ('email', 'telegram', 'guest'))
);
CREATE TABLE app_core.guest_identities (
  user_id uuid PRIMARY KEY REFERENCES app_core.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  claimed_by uuid REFERENCES app_core.users(id) ON DELETE SET NULL
);

CREATE TABLE experience.chat_sessions (id uuid PRIMARY KEY, user_id uuid NOT NULL);
CREATE TABLE experience.chat_history (id uuid PRIMARY KEY, user_id uuid, model text);
CREATE TABLE experience.chat_memory_snapshots (session_id uuid, user_id uuid);
CREATE TABLE experience.chat_status_snapshots (session_id uuid, user_id uuid);

CREATE FUNCTION experience.move_guest_conversations(p_from uuid, p_to uuid) RETURNS integer
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT 0 $$;

CREATE FUNCTION app_core.ensure_user(p_tg_id text)
RETURNS TABLE(user_id uuid, created boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_id uuid;
BEGIN
  SELECT u.id INTO v_id FROM app_core.users u WHERE u.tg_id = p_tg_id;
  IF v_id IS NOT NULL THEN RETURN QUERY SELECT v_id, false; RETURN; END IF;
  INSERT INTO app_core.users(tg_id) VALUES (p_tg_id) ON CONFLICT (tg_id) DO NOTHING RETURNING id INTO v_id;
  RETURN QUERY SELECT v_id, true;
END;
$$;

CREATE FUNCTION app_core.issue_telegram_session(p_telegram_id text, p_digest text, p_expires_at timestamptz)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF p_expires_at > now() + interval '30 days 1 minute' THEN RAISE EXCEPTION 'bounds'; END IF;
  RETURN (SELECT e.user_id FROM app_core.ensure_user(p_telegram_id) e);
END;
$$;

CREATE FUNCTION app_core.issue_guest_session(p_digest text, p_expires_at timestamptz, p_daily_cap integer)
RETURNS TABLE(user_id uuid, created_at timestamptz) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN RETURN; END;
$$;

CREATE FUNCTION app_core.issue_email_session(p_subject uuid, p_version integer, p_digest text,
  p_expires_at timestamptz, p_guest_digest text DEFAULT NULL)
RETURNS TABLE(user_id uuid, created_at timestamptz, guest_outcome text) LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN RETURN; END;
$$;

CREATE TABLE ops.llm_calls (
  id uuid PRIMARY KEY,
  attempt_id uuid,
  chat_history_id uuid,
  provider text NOT NULL,
  generation_id text,
  request_id text,
  model text,
  http_status integer,
  prompt_tokens bigint,
  completion_tokens bigint,
  cost_usd numeric,
  cost_source text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  lane text NOT NULL,
  role text,
  slot smallint,
  candidate_id text,
  dispatched_at timestamptz,
  end_reason text,
  panel_trigger text,
  provider_name text
);
SQL

  if [[ "$with_provider_name" == yes ]]; then
    app_psql "$db" >/dev/null <<'SQL'
CREATE VIEW analytics.llm_call_costs AS
 SELECT l.id, l.chat_history_id, l.lane,
    CASE WHEN l.lane = 'free_zone'::text THEN l.candidate_id ELSE h.model END AS model_id,
    l.role, l.slot, l.provider, l.model AS provider_model, l.dispatched_at, l.end_reason,
    l.end_reason = 'first_token_observed'::text AS won, l.cost_source,
    l.cost_source IS NULL OR (l.provider = ANY (ARRAY['packy'::text, 'onexmodel'::text, 'apipaths'::text])) AND l.cost_usd IS NULL AS cost_pending,
    l.cost_source = 'estimated'::text AS cost_estimated,
    CASE WHEN l.cost_source IS NOT NULL THEN
      CASE WHEN l.provider = ANY (ARRAY['packy'::text, 'onexmodel'::text, 'apipaths'::text]) THEN l.cost_usd ELSE COALESCE(l.cost_usd, 0::numeric) END
    ELSE NULL::numeric END AS cost_usd,
    l.prompt_tokens,
    l.completion_tokens,
    l.provider_name
   FROM ops.llm_calls l LEFT JOIN experience.chat_history h ON h.id = l.chat_history_id
  WHERE l.dispatched_at IS NOT NULL AND (l.lane = ANY (ARRAY['chat'::text, 'free_zone'::text]));
SQL
  else
    app_psql "$db" >/dev/null <<'SQL'
CREATE VIEW analytics.llm_call_costs AS
 SELECT l.id, l.chat_history_id, l.lane,
    CASE WHEN l.lane = 'free_zone'::text THEN l.candidate_id ELSE h.model END AS model_id,
    l.role, l.slot, l.provider, l.model AS provider_model, l.dispatched_at, l.end_reason,
    l.end_reason = 'first_token_observed'::text AS won, l.cost_source,
    l.cost_source IS NULL AS cost_pending,
    l.cost_source = 'estimated'::text AS cost_estimated,
    l.cost_usd, l.prompt_tokens, l.completion_tokens
   FROM ops.llm_calls l LEFT JOIN experience.chat_history h ON h.id = l.chat_history_id
  WHERE l.dispatched_at IS NOT NULL AND (l.lane = ANY (ARRAY['chat'::text, 'free_zone'::text]));
SQL
  fi

  app_psql "$db" >/dev/null <<'SQL'
CREATE TABLE analytics.chat_turn_costs (
  chat_history_id uuid PRIMARY KEY,
  turn_at timestamptz NOT NULL,
  lane text NOT NULL,
  model_id text NOT NULL,
  platform text NOT NULL DEFAULT 'unknown',
  calls integer NOT NULL,
  primary_calls integer NOT NULL,
  fallback_calls integer NOT NULL,
  rewrite_calls integer NOT NULL,
  total_cost_usd numeric NOT NULL,
  primary_won_cost_usd numeric NOT NULL,
  primary_lost_cost_usd numeric NOT NULL,
  fallback_cost_usd numeric NOT NULL,
  rewrite_cost_usd numeric NOT NULL,
  estimated_cost_usd numeric NOT NULL,
  known_calls integer NOT NULL,
  pending_calls integer NOT NULL,
  unavailable_calls integer NOT NULL,
  prompt_tokens bigint NOT NULL,
  completion_tokens bigint NOT NULL,
  refreshed_at timestamptz NOT NULL
);
ALTER TABLE analytics.chat_turn_costs ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON analytics.llm_call_costs, analytics.chat_turn_costs TO service_role, first_token_metrics_reader;

CREATE FUNCTION analytics.refresh_chat_costs(p_since timestamptz)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN RETURN true; END;
$$;
REVOKE ALL ON FUNCTION analytics.refresh_chat_costs(timestamptz) FROM PUBLIC, anon, authenticated, service_role, first_token_metrics_reader;

-- 种子数据：历史 TG 账号 + 历史 Web 邮箱账号 + 历史模型调用
INSERT INTO app_core.users(id, tg_id) VALUES
  ('10000000-0000-4000-8000-000000000001', '10001'),
  ('10000000-0000-4000-8000-000000000002', NULL);
INSERT INTO auth.users(id, email_confirmed_at, raw_app_meta_data) VALUES
  ('20000000-0000-4000-8000-000000000001', now(), '{"product_realm":"web"}'::jsonb),
  ('20000000-0000-4000-8000-000000000002', now(), '{"product_realm":"web"}'::jsonb);
INSERT INTO experience.chat_history(id, model) VALUES
  ('a0000000-0000-4000-8000-000000000001', 'model-legacy'),
  ('a0000000-0000-4000-8000-000000000002', 'model-web'),
  ('a0000000-0000-4000-8000-000000000003', 'model-tg');
INSERT INTO ops.llm_calls(id, chat_history_id, provider, model, lane, role, slot, dispatched_at, end_reason, cost_source, cost_usd, prompt_tokens, completion_tokens, http_status)
VALUES
  ('b0000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-000000000001', 'openrouter', 'or/m1', 'chat', 'primary', 0, date_trunc('hour', now()) - interval '2 hours', 'first_token_observed', 'openrouter_generation', 0.01, 500, 100, 200);
SQL
}

setup_db main_db yes
setup_db broken_db no

echo "== Guard checks on broken/out-of-order DB"
if app_psql broken_db -f - <"$m_calls" >"$out_dir/broken_calls.log" 2>&1; then
  fail 'llm_calls migration accepted view without provider_name'
fi
grep -q 'unexpected analytics.llm_call_costs columns' "$out_dir/broken_calls.log" || { cat "$out_dir/broken_calls.log"; fail 'unexpected guard error'; }
pass 'Migration 2 rejects view without provider_name'

if app_psql main_db -f - <"$m_turns" >"$out_dir/out_of_order_turns.log" 2>&1; then
  fail 'chat_turn_costs migration ran before llm_calls migration'
fi
grep -q 'apply 20261207_llm_calls_client_surface.sql first' "$out_dir/out_of_order_turns.log" || { cat "$out_dir/out_of_order_turns.log"; fail 'unexpected turns guard error'; }
pass 'Migration 3 rejects running before Migration 2'

echo "== Apply all 3 migrations in order and rerun for idempotency"
for f in "$m_users" "$m_calls" "$m_turns"; do
  app_psql main_db -f - <"$f" >"$out_dir/run1.log" 2>&1 || { cat "$out_dir/run1.log"; fail "failed: $f"; }
  app_psql main_db -f - <"$f" >"$out_dir/run2.log" 2>&1 || { cat "$out_dir/run2.log"; fail "rerun failed: $f"; }
done
pass 'All 3 migrations applied and rerun idempotently'

echo "== Verify Migration 1: users.origin_surface backfill, RPCs, immutability, constraints"
[[ "$(q main_db "SELECT origin_surface FROM app_core.users WHERE id = '10000000-0000-4000-8000-000000000001'")" == 'telegram' ]] || fail 'legacy TG user origin_surface'
[[ "$(q main_db "SELECT origin_surface FROM app_core.users WHERE id = '10000000-0000-4000-8000-000000000002'")" == 'web' ]] || fail 'legacy web user backfill'

if app_psql main_db -c "INSERT INTO app_core.users(tg_id, origin_surface) VALUES ('99999', 'Bad-Surface')" >/dev/null 2>&1; then
  fail 'users_origin_surface_format_check allowed invalid value'
fi

# 老单参 ensure_user 兼容
[[ "$(q main_db "SELECT (SELECT origin_surface FROM app_core.users WHERE id = e.user_id) FROM app_core.ensure_user('10002') e")" == 'telegram' ]] || fail 'legacy 1-arg ensure_user'
# 新端免 DDL 写入
[[ "$(q main_db "SELECT (SELECT origin_surface FROM app_core.users WHERE id = e.user_id) FROM app_core.ensure_user('10003', 'android') e")" == 'android' ]] || fail 'ensure_user android'
# 老 TG 账号跨端 Web OIDC 登录不覆盖 origin_surface
digest1="aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
[[ "$(q main_db "SELECT u.origin_surface FROM app_core.users u WHERE u.id = app_core.issue_telegram_session('10001', '$digest1', now() + interval '7 days', 'web')")" == 'telegram' ]] || fail 'existing TG user overwritten by web OIDC'
# 新 TG 账号经 Web OIDC 注册写入 web
digest2="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
[[ "$(q main_db "SELECT u.origin_surface FROM app_core.users u WHERE u.id = app_core.issue_telegram_session('10004', '$digest2', now() + interval '7 days', 'web')")" == 'web' ]] || fail 'new web OIDC user not web'
# 游客建号（含非法值回退 web）
digest3="cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
guest_uid=$(q main_db "SELECT user_id FROM app_core.issue_guest_session('$digest3', now() + interval '7 days', 100, 'INVALID!')")
[[ "$(q main_db "SELECT origin_surface FROM app_core.users WHERE id = '$guest_uid'")" == 'web' ]] || fail 'guest fallback to web'
# 邮箱认领游客保留原 origin_surface；直接邮箱注册写入指定端（ios）
digest4="dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd"
claimed_uid=$(q main_db "SELECT user_id FROM app_core.issue_email_session('20000000-0000-4000-8000-000000000001', 1, '$digest4', now() + interval '7 days', '$digest3', 'ios')")
[[ "$claimed_uid" == "$guest_uid" && "$(q main_db "SELECT origin_surface FROM app_core.users WHERE id = '$claimed_uid'")" == 'web' ]] || fail 'guest claim changed origin_surface'
digest5="eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"
ios_uid=$(q main_db "SELECT user_id FROM app_core.issue_email_session('20000000-0000-4000-8000-000000000002', 1, '$digest5', now() + interval '7 days', NULL, 'ios')")
[[ "$(q main_db "SELECT origin_surface FROM app_core.users WHERE id = '$ios_uid'")" == 'ios' ]] || fail 'new email ios origin_surface'
pass 'users.origin_surface backfill, RPCs, immutability, fallback, and format check verified'

echo "== Verify Migration 2 & 3: llm_calls, llm_call_costs, chat_turn_costs, refresh_chat_costs"
if app_psql main_db -c "INSERT INTO ops.llm_calls(id, provider, lane, client_surface) VALUES ('b0000000-0000-4000-8000-000000000099', 'openrouter', 'chat', 'INVALID')" >/dev/null 2>&1; then
  fail 'llm_calls_client_surface_format_check allowed invalid value'
fi

# 历史行直接透出 NULL
[[ "$(q main_db "SELECT client_surface IS NULL FROM analytics.llm_call_costs WHERE id = 'b0000000-0000-4000-8000-000000000001'")" == 't' ]] || fail 'legacy llm_call_costs row not NULL'
[[ "$(q main_db "SELECT client_surface IS NULL FROM analytics.chat_turn_costs WHERE chat_history_id = 'a0000000-0000-4000-8000-000000000001'")" == 't' ]] || fail 'legacy chat_turn_costs row not NULL'

# 插入新多路竞速与兜底数据
app_psql main_db >/dev/null <<'SQL'
INSERT INTO ops.llm_calls(id, chat_history_id, provider, model, lane, role, slot, dispatched_at, end_reason, cost_source, cost_usd, prompt_tokens, completion_tokens, http_status, client_surface)
VALUES
  ('b0000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-000000000002', 'openrouter', 'or/m2', 'chat', 'primary', 0, date_trunc('hour', now()) - interval '1 hour', 'first_token_observed', 'openrouter_generation', 0.02, 600, 120, 200, 'web'),
  ('b0000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-000000000002', 'openrouter', 'or/fb', 'chat', 'fallback', 0, date_trunc('hour', now()) - interval '1 hour' + interval '3 seconds', 'cancelled', 'openrouter_generation', 0.001, 200, 0, 200, NULL),
  ('b0000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-000000000003', 'surplus', 's/m3', 'chat', 'fallback', 0, date_trunc('hour', now()) - interval '1 hour', 'first_token_observed', 'surplus_request_record', 0.003, 700, 150, 200, 'telegram');
SQL

[[ "$(q main_db "SELECT analytics.refresh_chat_costs(now() - interval '4 hours')")" == 't' ]] || fail 'refresh_chat_costs failed'
[[ "$(q main_db "SELECT client_surface FROM analytics.llm_call_costs WHERE id = 'b0000000-0000-4000-8000-000000000002'")" == 'web' ]] || fail 'view web client_surface'
[[ "$(q main_db "SELECT client_surface FROM analytics.chat_turn_costs WHERE chat_history_id = 'a0000000-0000-4000-8000-000000000002'")" == 'web' ]] || fail 'turn primary web client_surface'
[[ "$(q main_db "SELECT client_surface FROM analytics.chat_turn_costs WHERE chat_history_id = 'a0000000-0000-4000-8000-000000000003'")" == 'telegram' ]] || fail 'turn fallback telegram client_surface'
pass 'llm_call_costs NULL passthrough and chat_turn_costs primary/fallback aggregation verified'

echo "== Verify reader privileges"
reader() { docker exec -i "$pg" psql -X -q -U grafana_cloud -d main_db -v ON_ERROR_STOP=1 -At -c "$*"; }
[[ "$(reader "SELECT count(client_surface) FROM analytics.llm_call_costs")" == '2' ]] || fail 'reader llm_call_costs.client_surface'
[[ "$(reader "SELECT count(client_surface) FROM analytics.chat_turn_costs")" == '2' ]] || fail 'reader chat_turn_costs.client_surface'
if reader "SELECT analytics.refresh_chat_costs(now() - interval '1 hour')" >/dev/null 2>&1; then
  fail 'reader executed refresh_chat_costs'
fi
pass 'first_token_metrics_reader can SELECT client_surface and cannot EXECUTE refresh_chat_costs'

echo "PASS: surface attribution migrations (users + llm_calls + chat_turn_costs)"
