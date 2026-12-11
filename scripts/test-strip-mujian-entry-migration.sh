#!/usr/bin/env bash
# 20261211_strip_mujian_entry.sql on disposable PG17.
# Disposable container only (--network none). No remote URI, user data or real Telegram calls.
# Base = fixtures/strip_mujian_entry_baseline.sql (production 2026-12-11 table shapes + pre-migration function text);
# md5 of every function the chain touches must equal production before the migration runs.
set -euo pipefail
task_root="$(cd "$(dirname "$0")/.." && pwd)"
task_container="st-strip-mujian-${RANDOM}-$$"
cleanup() { docker rm -f "$task_container" >/dev/null 2>&1 || true; }
trap cleanup EXIT
mig="$task_root/packages/shared/migrations"
migration="$mig/20261211_strip_mujian_entry.sql"
baseline="$mig/fixtures/strip_mujian_entry_baseline.sql"

docker run -d --rm --name "$task_container" --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for _ in $(seq 1 30); do
  if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] && docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
psql_db() { local db=$1; shift; docker exec -i "$task_container" psql -X -q -U postgres -d "$db" -v ON_ERROR_STOP=1 "$@"; }
psql_run() { psql_db postgres "$@"; }
q() { psql_run -At -c "$1"; }
# 后端以 service_role 调用
entry() { q "SET ROLE service_role; SELECT traffic.record_app_entry('$1', '$2', $3, ${4:-now()});" | tail -1; }
fail() { echo "FAIL: $*" >&2; exit 1; }
expect() { [[ "$2" == "$3" ]] || fail "$1: expected [$3], got [$2]"; echo "ok - $1"; }
expect_error() {
  local label=$1 sql=$2 out
  if out=$(q "SET ROLE service_role; $sql" 2>&1); then fail "$label: expected error, got [$out]"; fi
  [[ "$out" == *'invalid verified entry'* ]] || fail "$label: unexpected error [$out]"
  echo "ok - $label"
}

psql_run >/dev/null <<'SQL'
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
SQL
load_baseline() {
  psql_db "$1" >/dev/null < "$baseline"
  psql_db "$1" >/dev/null <<'SQL'
GRANT USAGE ON SCHEMA app_core, traffic, experience TO service_role;
GRANT SELECT, INSERT, UPDATE ON traffic.user_attributions TO service_role;
GRANT SELECT, UPDATE ON app_core.users TO service_role;  -- 旧函数对 users 行加 FOR UPDATE
GRANT SELECT ON traffic.botlinks, experience.chat_history, experience.user_chat_stats TO service_role;
SQL
}
load_baseline postgres

# 1. 底座函数原文与生产一致（2026-12-11 只读采集，去 CR 后 md5）
expected_md5="$(cat <<'EOF'
app_core.ensure_user|2cf51f76e40aa6e45f8ac9f4822e702b
experience.user_total_round|bcb1e6b217ff057cae889fca3c2ec5ac
traffic.increment_click|a9d55ec4aa2e3854ac2f3226953cb89e
traffic.record_app_entry|48287c82c0807e050f51686042ef3d3c
EOF
)"
md5_sql="SELECT n.nspname || '.' || p.proname || '|' || md5(replace(pg_get_functiondef(p.oid), chr(13), ''))
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname IN ('app_core', 'experience', 'traffic') ORDER BY (n.nspname || '.' || p.proname) COLLATE \"C\";"
actual_md5="$(q "$md5_sql")"
if [[ "$actual_md5" != "$expected_md5" ]]; then
  echo "baseline functions differ from production:" >&2
  diff <(echo "$expected_md5") <(echo "$actual_md5") >&2 || true
  exit 1
fi
echo "ok - baseline function text matches production"

# 2. 迁移前：旧函数下各有一次秘境、幕间进入
q "INSERT INTO traffic.botlinks (source_id, source_name) VALUES ('channel_a', 'A'), ('channel_b', 'B');" >/dev/null
entry 2001 mijing "'channel_a'" >/dev/null
entry 2002 mujian "'channel_b'" >/dev/null
expect "old function wrote entry facts" "$(q "SELECT count(*) FROM traffic.app_entry_facts")" "2"
expect "old clicks" "$(q "SELECT string_agg(source_id || '=' || clicks, ',' ORDER BY source_id) FROM traffic.traffic_clicks")" "channel_a=1,channel_b=1"
acl_before="$(q "SELECT pg_get_userbyid(proowner) || ' ' || proacl::text || ' ' || proconfig::text || ' ' || prosecdef FROM pg_proc WHERE oid = 'traffic.record_app_entry(text,text,text,timestamptz)'::regprocedure")"

# 3. 执行迁移
psql_run >/dev/null < "$migration"
expect "entry facts table dropped" "$(q "SELECT to_regclass('traffic.app_entry_facts') IS NULL")" "t"
expect "owner/acl/search_path/invoker unchanged" "$(q "SELECT pg_get_userbyid(proowner) || ' ' || proacl::text || ' ' || proconfig::text || ' ' || prosecdef FROM pg_proc WHERE oid = 'traffic.record_app_entry(text,text,text,timestamptz)'::regprocedure")" "$acl_before"
expect "no function mentions app_entry_facts or mujian" "$(q "WITH f AS MATERIALIZED (SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('app_core','experience','traffic') AND p.prokind = 'f') SELECT count(*) FROM f WHERE pg_get_functiondef(f.oid) ILIKE '%app_entry_facts%' OR pg_get_functiondef(f.oid) ILIKE '%mujian%'")" "0"
migrated_md5="$(q "$md5_sql")"

clicks() { q "SELECT COALESCE(sum(clicks), 0) FROM traffic.traffic_clicks WHERE source_id = '$1'"; }
attr() { q "SELECT COALESCE(a.source_id, '-') || ' ' || CASE WHEN a.miniapp_entered_at IS NOT NULL THEN 't' ELSE 'f' END FROM traffic.user_attributions a JOIN app_core.users u ON u.id = a.user_id WHERE u.tg_id = '$1'"; }

# 4. 通用归因：新用户、重复进入、换来源、未登记来源、自然流量、老幕间用户
expect "new user returns" "$(entry 3001 mijing "'channel_a'")" '{"recorded": true, "source_id": "channel_a"}'
expect "new user attribution" "$(attr 3001)" "channel_a t"
expect "first source counted" "$(clicks channel_a)" "2"
entered_3001="$(q "SELECT miniapp_entered_at FROM traffic.user_attributions a JOIN app_core.users u ON u.id = a.user_id WHERE u.tg_id = '3001'")"
entry 3001 mijing "'channel_a'" >/dev/null
entry 3001 mijing "'channel_b'" >/dev/null
expect "repeat entries keep first source" "$(attr 3001)" "channel_a t"
expect "repeat entries do not count again" "$(clicks channel_a) $(clicks channel_b)" "2 1"
expect "first entry time kept" "$(q "SELECT miniapp_entered_at FROM traffic.user_attributions a JOIN app_core.users u ON u.id = a.user_id WHERE u.tg_id = '3001'")" "$entered_3001"
expect "organic returns" "$(entry 3002 mijing "NULL")" '{"recorded": true, "source_id": null}'
expect "organic attribution" "$(attr 3002)" "- t"
expect "unregistered source returns as before" "$(entry 3003 mijing "'unknown_x'")" '{"recorded": true, "source_id": "unknown_x"}'
expect "unregistered source not attributed" "$(attr 3003) $(clicks unknown_x)" "- t 0"
entry 2002 mijing "'channel_b'" >/dev/null
expect "old mujian user keeps source, gets entry time" "$(attr 2002) $(clicks channel_b)" "channel_b t 1"
entry 2001 mijing "'channel_b'" >/dev/null
expect "old mijing user unchanged" "$(attr 2001) $(clicks channel_b)" "channel_a t 1"
q "INSERT INTO app_core.users (tg_id) VALUES ('3004'); INSERT INTO traffic.user_attributions (user_id, bot_entered_at) SELECT id, now() FROM app_core.users WHERE tg_id = '3004';" >/dev/null
entry 3004 mijing "'channel_b'" >/dev/null
expect "bot-only user gets entry time and source" "$(attr 3004) $(clicks channel_b)" "channel_b t 2"

# 5. 非法输入一律拒绝（含幕间）
expect_error "mujian surface rejected" "SELECT traffic.record_app_entry('3005', 'mujian', 'channel_a', now());"
expect_error "null surface rejected" "SELECT traffic.record_app_entry('3005', NULL, 'channel_a', now());"
expect_error "bad source rejected" "SELECT traffic.record_app_entry('3005', 'mijing', 'a!', now());"
expect_error "stale launch rejected" "SELECT traffic.record_app_entry('3005', 'mijing', NULL, now() - interval '2 days');"
expect_error "future launch rejected" "SELECT traffic.record_app_entry('3005', 'mijing', NULL, now() + interval '5 minutes');"
expect_error "bad tg id rejected" "SELECT traffic.record_app_entry('0123', 'mijing', NULL, now());"
expect "rejected calls wrote nothing" "$(q "SELECT count(*) FROM app_core.users WHERE tg_id IN ('3005', '0123')")" "0"

# 6. 同一新用户两次启动同时到达：只建一个用户、只记一次来源点击
before_a="$(clicks channel_a)"
docker exec -i "$task_container" psql -X -q -U postgres -v ON_ERROR_STOP=1 -At >/dev/null \
  -c "SET ROLE service_role; BEGIN; SELECT traffic.record_app_entry('4001', 'mijing', 'channel_a', now()); SELECT pg_sleep(2); COMMIT;" &
first_pid=$!
sleep 0.5
started=$(date +%s)
second="$(entry 4001 mijing "'channel_a'")"
waited=$(( $(date +%s) - started ))
wait "$first_pid"
(( waited >= 1 )) || fail "concurrent: second call did not wait for the first (${waited}s)"
echo "ok - second call waited for the first transaction"
expect "concurrent second call succeeds" "$second" '{"recorded": true, "source_id": "channel_a"}'
expect "concurrent calls create one user" "$(q "SELECT count(*) FROM app_core.users WHERE tg_id = '4001'")" "1"
expect "concurrent calls count once" "$(clicks channel_a)" "$((before_a + 1))"

# 7. 重跑无变化
snapshot="$(q "SELECT (SELECT count(*) FROM app_core.users) || '/' || (SELECT sum(clicks) FROM traffic.traffic_clicks)")"
psql_run >/dev/null < "$migration"
expect "rerun keeps function" "$(q "$md5_sql")" "$migrated_md5"
expect "rerun keeps data" "$(q "SELECT (SELECT count(*) FROM app_core.users) || '/' || (SELECT sum(clicks) FROM traffic.traffic_clicks)")" "$snapshot"

# 8. 现行函数不是审核过的原文时拒绝执行，表保留
q "CREATE DATABASE guard_db" >/dev/null
load_baseline guard_db
psql_db guard_db -c "ALTER FUNCTION traffic.record_app_entry(text,text,text,timestamptz) SET search_path TO pg_catalog, public;" >/dev/null
if out=$(psql_db guard_db < "$migration" 2>&1); then fail "guard: migration ran on unexpected function text"; fi
[[ "$out" == *'differs from the reviewed production text'* ]] || fail "guard: unexpected error [$out]"
expect "guard keeps table" "$(psql_db guard_db -At -c "SELECT to_regclass('traffic.app_entry_facts') IS NOT NULL")" "t"

echo "all checks passed"
