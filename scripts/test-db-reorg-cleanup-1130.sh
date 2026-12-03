#!/usr/bin/env bash
# Disposable PG17 only. No remote URI, host ports or real user data.
#
# 20261130_db_reorg_cleanup.sql 的本地验证（迁移用非超级用户 app_admin 执行，与生产 postgres 同为非超级用户）：
#   - 守卫：函数 / 定时任务还提到要删的名字、预留列有值、归档表 11-20 后有写入 → 第一个块就拒绝，什么都不删；
#   - 正常路径：被引用表上有人持锁时外键删除会重试，最后删表、删 3 个函数、删列，其他表的数据与列不变；
#   - 锁一直拿不到时报错退出，已删的外键不回退，锁释放后整份重跑能补完；
#   - 重跑不变；对象都不存在的库（TEST 可能如此）直接通过。
# 夹具里 3 个函数是 2026-11-30 生产 pg_get_functiondef 原文（迁移的回滚说明指向这里）。
set -euo pipefail

repo_root=$(cd "$(dirname "$0")/.." && pwd)
migration="$repo_root/packages/shared/migrations/20261130_db_reorg_cleanup.sql"
pg="reorg-cleanup-pg-$$"
out_dir=$(mktemp -d)
trap 'docker rm -f "$pg" >/dev/null 2>&1 || true; rm -rf "$out_dir"' EXIT
fail() { echo "FAIL: $*" >&2; exit 1; }

docker run --rm -d --network none --name "$pg" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for _ in $(seq 1 60); do docker exec "$pg" pg_isready -U postgres >/dev/null 2>&1 && break; sleep 1; done
sleep 2
su_psql() { local db=$1; shift; docker exec -i "$pg" psql -X -q -U postgres -d "$db" -v ON_ERROR_STOP=1 "$@"; }
app_psql() { local db=$1; shift; docker exec -i "$pg" psql -X -q -U app_admin -d "$db" -v ON_ERROR_STOP=1 "$@"; }
migrate() { app_psql "$1" -f - <"$migration"; }

su_psql postgres >/dev/null <<'SQL'
CREATE ROLE app_admin LOGIN CREATEROLE;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
GRANT service_role TO app_admin;
SQL

# 生产形状：归档表 4 个外键的名字与 ON DELETE 与生产一致；usage_charges 留一个仍在用的列（refund_ledger_id）对照。
fixture() {
  local db=$1 with_cron=${2:-nocron}
  su_psql postgres -c "CREATE DATABASE $db OWNER app_admin" >/dev/null
  if [[ "$with_cron" == cron ]]; then
    su_psql "$db" >/dev/null <<'SQL'
CREATE SCHEMA cron;
CREATE TABLE cron.job (jobid bigserial PRIMARY KEY, jobname text, schedule text NOT NULL, command text NOT NULL);
GRANT USAGE ON SCHEMA cron TO app_admin;
GRANT SELECT, INSERT ON cron.job TO app_admin;
GRANT USAGE ON SEQUENCE cron.job_jobid_seq TO app_admin;
SQL
  fi
  app_psql "$db" >/dev/null <<'SQL'
CREATE SCHEMA app_core; CREATE SCHEMA experience; CREATE SCHEMA billing; CREATE SCHEMA features; CREATE SCHEMA admin;
CREATE TABLE app_core.users (id uuid PRIMARY KEY);
CREATE TABLE experience.chat_sessions (id uuid PRIMARY KEY);
CREATE TABLE experience.chat_history (id uuid PRIMARY KEY);
CREATE TABLE billing.wallet_ledger (id uuid PRIMARY KEY);
CREATE TABLE billing.user_wallets (
  user_id uuid PRIMARY KEY, main_credits numeric(14,1) NOT NULL DEFAULT 0,
  bonus_credits numeric(14,1) NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE features.character_favorites (character_id uuid NOT NULL, user_id uuid NOT NULL);
CREATE TABLE billing.usage_charges (
  id uuid PRIMARY KEY, kind text NOT NULL, quote_expires_at timestamptz, refund_ledger_id uuid);
CREATE TABLE experience.chat_message_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL, session_id uuid NOT NULL, message_id uuid NOT NULL, debit_ledger_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chat_message_images_user_id_fkey FOREIGN KEY (user_id) REFERENCES app_core.users(id) ON DELETE CASCADE,
  CONSTRAINT chat_message_images_session_id_fkey FOREIGN KEY (session_id) REFERENCES experience.chat_sessions(id) ON DELETE CASCADE,
  CONSTRAINT chat_message_images_message_id_fkey FOREIGN KEY (message_id) REFERENCES experience.chat_history(id) ON DELETE CASCADE,
  CONSTRAINT chat_message_images_debit_ledger_id_fkey FOREIGN KEY (debit_ledger_id) REFERENCES billing.wallet_ledger(id));

INSERT INTO app_core.users VALUES ('00000000-0000-4000-8000-000000000001');
INSERT INTO experience.chat_sessions VALUES ('00000000-0000-4000-8000-000000000002');
INSERT INTO experience.chat_history VALUES ('00000000-0000-4000-8000-000000000003');
INSERT INTO billing.wallet_ledger VALUES ('00000000-0000-4000-8000-000000000004');
INSERT INTO experience.chat_message_images (user_id, session_id, message_id, debit_ledger_id, created_at, updated_at)
VALUES ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002',
        '00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000004',
        '2026-09-29 00:13:01+08', '2026-09-29 00:13:30+08');
INSERT INTO billing.usage_charges (id, kind, refund_ledger_id)
SELECT gen_random_uuid(), 'chat_text', CASE WHEN g = 1 THEN '00000000-0000-4000-8000-000000000004'::uuid END
FROM generate_series(1, 500) g;

-- ↓ 2026-11-30 生产原文（pg_get_functiondef）。
CREATE OR REPLACE FUNCTION billing.deduct_wallet_credits(p_user_id uuid, p_amount numeric)
 RETURNS billing.user_wallets
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_wallet billing.user_wallets;
  v_amount NUMERIC(14,1) := round(p_amount, 1);
  v_bonus_to_deduct NUMERIC(14,1);
  v_main_to_deduct NUMERIC(14,1);
BEGIN
  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'deduct amount must be positive: %', p_amount
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO billing.user_wallets (user_id)
  VALUES (p_user_id)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT * INTO v_wallet
  FROM billing.user_wallets
  WHERE user_id = p_user_id
  FOR UPDATE;

  IF v_wallet.main_credits + v_wallet.bonus_credits < v_amount THEN
    RAISE EXCEPTION 'insufficient credits: %', p_user_id
      USING ERRCODE = 'P0001';
  END IF;

  v_bonus_to_deduct := LEAST(v_wallet.bonus_credits, v_amount);
  v_main_to_deduct := v_amount - v_bonus_to_deduct;

  UPDATE billing.user_wallets
  SET bonus_credits = bonus_credits - v_bonus_to_deduct,
      main_credits = main_credits - v_main_to_deduct,
      updated_at = now()
  WHERE user_id = p_user_id
  RETURNING * INTO v_wallet;

  RETURN v_wallet;
END;
$function$;
GRANT EXECUTE ON FUNCTION billing.deduct_wallet_credits(uuid, numeric) TO service_role;

CREATE OR REPLACE FUNCTION features.get_character_favorite_counts(p_character_ids uuid[])
 RETURNS TABLE(character_id uuid, favorite_count bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT ids.character_id, count(favorites.user_id)
  FROM unnest(COALESCE(p_character_ids, ARRAY[]::UUID[])) AS ids(character_id)
  LEFT JOIN features.character_favorites AS favorites
    ON favorites.character_id = ids.character_id
  GROUP BY ids.character_id
$function$;
GRANT EXECUTE ON FUNCTION features.get_character_favorite_counts(uuid[]) TO service_role;

CREATE OR REPLACE FUNCTION admin.validate_platform_preset_payload(p_payload jsonb)
 RETURNS void
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF p_payload IS NULL OR jsonb_typeof(p_payload) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'platform preset payload must be a JSON object'
      USING ERRCODE = '22023';
  END IF;

  IF p_payload = '{}'::JSONB THEN
    RAISE EXCEPTION 'platform preset payload must not be empty'
      USING ERRCODE = '22023';
  END IF;

  IF pg_column_size(p_payload) > 1048576 THEN
    RAISE EXCEPTION 'platform preset payload must not exceed 1 MB'
      USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'prompts'
     AND jsonb_typeof(p_payload -> 'prompts') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'platform preset prompts must be an array'
      USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'prompt_order'
     AND jsonb_typeof(p_payload -> 'prompt_order') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'platform preset prompt_order must be an array'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(COALESCE(p_payload -> 'prompts', '[]'::JSONB)) AS prompt
    WHERE jsonb_typeof(prompt) IS DISTINCT FROM 'object'
      OR COALESCE(char_length(trim(prompt ->> 'identifier')), 0) = 0
  ) THEN
    RAISE EXCEPTION 'every platform preset prompt must have an identifier'
      USING ERRCODE = '22023';
  END IF;
END;
$function$;
SQL
}

# 全部对象都还在、外键一个没少（守卫拒绝后应如此）。
untouched() {
  [[ "$(app_psql "$1" -At -c "SELECT
    (to_regclass('experience.chat_message_images') IS NOT NULL)::int::text ||
    (SELECT count(*) FROM pg_constraint WHERE conrelid = to_regclass('experience.chat_message_images') AND contype = 'f')::text ||
    (to_regprocedure('billing.deduct_wallet_credits(uuid,numeric)') IS NOT NULL)::int::text ||
    (to_regprocedure('features.get_character_favorite_counts(uuid[])') IS NOT NULL)::int::text ||
    (to_regprocedure('admin.validate_platform_preset_payload(jsonb)') IS NOT NULL)::int::text ||
    (SELECT count(*) FROM pg_attribute WHERE attrelid = 'billing.usage_charges'::regclass AND attname = 'quote_expires_at' AND NOT attisdropped)::text")" == "141111" ]]
}

# 全部删完，其他表的数据与仍在用的列不变。
cleaned() {
  [[ "$(app_psql "$1" -At -c "SELECT
    (to_regclass('experience.chat_message_images') IS NULL)::int::text ||
    (to_regprocedure('billing.deduct_wallet_credits(uuid,numeric)') IS NULL)::int::text ||
    (to_regprocedure('features.get_character_favorite_counts(uuid[])') IS NULL)::int::text ||
    (to_regprocedure('admin.validate_platform_preset_payload(jsonb)') IS NULL)::int::text ||
    (SELECT count(*) FROM pg_attribute WHERE attrelid = 'billing.usage_charges'::regclass AND attname = 'quote_expires_at' AND NOT attisdropped)::text ||
    '|' || (SELECT count(*) FROM billing.usage_charges) || '|' || (SELECT count(refund_ledger_id) FROM billing.usage_charges) ||
    '|' || (SELECT count(*) FROM app_core.users) + (SELECT count(*) FROM experience.chat_sessions) +
           (SELECT count(*) FROM experience.chat_history) + (SELECT count(*) FROM billing.wallet_ledger)")" == "11110|500|1|4" ]]
}

expect_refused() {
  local db=$1 why=$2 pattern=$3
  if migrate "$db" >"$out_dir/$db.log" 2>&1; then cat "$out_dir/$db.log"; fail "migration should refuse: $why"; fi
  grep -q "$pattern" "$out_dir/$db.log" || { cat "$out_dir/$db.log"; fail "unexpected refusal for $why"; }
  untouched "$db" || fail "refusal must not drop anything: $why"
}

echo "== guards refuse before dropping anything"
fixture g_fn
app_psql g_fn -c "CREATE FUNCTION experience.read_old_images() RETURNS bigint LANGUAGE sql AS \$\$ SELECT count(*) FROM experience.chat_message_images \$\$" >/dev/null
expect_refused g_fn 'function reads the archive table' 'still mention chat_message_images'

fixture g_caller
app_psql g_caller -c "CREATE FUNCTION billing.old_debit(p uuid) RETURNS void LANGUAGE plpgsql AS \$\$ BEGIN PERFORM billing.deduct_wallet_credits(p, 1); END \$\$" >/dev/null
expect_refused g_caller 'function calls deduct_wallet_credits' 'still mention deduct_wallet_credits'

fixture g_cron cron
app_psql g_cron -c "INSERT INTO cron.job (jobname, schedule, command) VALUES ('fav', '* * * * *', 'SELECT * FROM features.get_character_favorite_counts(NULL)')" >/dev/null
expect_refused g_cron 'cron job calls a function' 'cron job(s) still mention get_character_favorite_counts'

fixture g_value
app_psql g_value -c "UPDATE billing.usage_charges SET quote_expires_at = now() WHERE id = (SELECT id FROM billing.usage_charges LIMIT 1)" >/dev/null
expect_refused g_value 'reserved column has a value' 'quote_expires_at has values'

fixture g_write
app_psql g_write -c "UPDATE experience.chat_message_images SET updated_at = '2026-11-25 10:00+08'" >/dev/null
expect_refused g_write 'archive written after retirement' 'written after the 11-19 retirement'

echo "== lock contention: FK drop retries, then everything is dropped"
fixture happy cron
app_psql happy -c "INSERT INTO cron.job (jobname, schedule, command) VALUES ('other', '* * * * *', 'SELECT 1')" >/dev/null
docker exec "$pg" psql -X -q -U app_admin -d happy -c "BEGIN; LOCK TABLE experience.chat_history IN ROW EXCLUSIVE MODE; SELECT pg_sleep(4); COMMIT;" >/dev/null &
holder=$!
sleep 1
migrate happy >"$out_dir/happy.log" 2>&1 || { cat "$out_dir/happy.log"; fail 'migration failed under short lock contention'; }
wait "$holder"
grep -q 'chat_message_images_message_id_fkey lock busy' "$out_dir/happy.log" || { cat "$out_dir/happy.log"; fail 'expected a retry on the chat_history FK'; }
cleaned happy || fail 'objects not dropped or other data changed'

echo "== rerun is a no-op"
migrate happy >"$out_dir/happy2.log" 2>&1 || { cat "$out_dir/happy2.log"; fail 'rerun failed'; }
grep -q 'chat_message_images already dropped' "$out_dir/happy2.log" || { cat "$out_dir/happy2.log"; fail 'rerun should report already dropped'; }
cleaned happy || fail 'rerun changed state'

echo "== lock never available: stop with an error, rerun completes"
fixture stuck
docker exec "$pg" psql -X -q -U app_admin -d stuck -c "BEGIN; LOCK TABLE billing.wallet_ledger IN ROW EXCLUSIVE MODE; SELECT pg_sleep(120); COMMIT;" >/dev/null 2>&1 &
holder=$!
sleep 1
if migrate stuck >"$out_dir/stuck.log" 2>&1; then cat "$out_dir/stuck.log"; fail 'migration should give up while the ledger is locked'; fi
grep -q 'chat_message_images_debit_ledger_id_fkey could not get the lock after 10 tries' "$out_dir/stuck.log" || { cat "$out_dir/stuck.log"; fail 'unexpected failure while locked'; }
[[ "$(app_psql stuck -At -c "SELECT (to_regclass('experience.chat_message_images') IS NOT NULL)::int::text || (SELECT count(*) FROM pg_constraint WHERE conrelid = 'experience.chat_message_images'::regclass AND contype = 'f')")" == "11" ]] ||
  fail 'after giving up only the ledger FK should remain on the archive table'
su_psql postgres -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'stuck' AND query LIKE '%pg_sleep(120)%'" >/dev/null
wait "$holder" || true
migrate stuck >"$out_dir/stuck2.log" 2>&1 || { cat "$out_dir/stuck2.log"; fail 'rerun after the lock was released failed'; }
cleaned stuck || fail 'rerun after giving up did not finish the cleanup'

echo "== database without these objects (TEST may differ)"
su_psql postgres -c "CREATE DATABASE bare OWNER app_admin" >/dev/null
app_psql bare >/dev/null <<'SQL'
CREATE SCHEMA billing;
CREATE TABLE billing.usage_charges (id uuid PRIMARY KEY, kind text NOT NULL);
SQL
migrate bare >"$out_dir/bare.log" 2>&1 || { cat "$out_dir/bare.log"; fail 'migration failed on a database without the objects'; }

echo "ALL REORG-CLEANUP-1130 CHECKS PASSED"
