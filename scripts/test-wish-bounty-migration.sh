#!/usr/bin/env bash
# 20261219_wish_bounty.sql 本地隔离验证：
# 生产现行结构与函数原文搭底（核对 md5）→ 热表锁被占时短锁重试后成功 → 重跑幂等
# → 发布/撤回/回应/到期/手动与自动分配/总账/权限全链路场景 → 原文漂移时守卫整份回滚。
# 只用一次性本地 Postgres（无宿主 PG 时起 --network none 容器），不连 TEST 或生产。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if ! command -v createdb >/dev/null || ! command -v psql >/dev/null; then
  task_container="st-wish-bounty-${RANDOM}-$$"
  trap 'docker rm -f "$task_container" >/dev/null 2>&1 || true' EXIT
  docker run -d --rm --name "$task_container" --network none \
    -v "$ROOT:/workspace:ro" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
  for _ in $(seq 1 30); do
    if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] && \
      docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
    sleep 1
  done
  docker exec -u postgres "$task_container" bash /workspace/scripts/test-wish-bounty-migration.sh
  exit
fi

DB_NAME="st_wish_bounty_test"
DB_URL="postgresql:///${DB_NAME}"
MIG="$ROOT/packages/shared/migrations"
MIGRATION="$MIG/20261219_wish_bounty.sql"
dropdb --if-exists "$DB_NAME" >/dev/null
createdb "$DB_NAME"
trap 'dropdb --if-exists --force "$DB_NAME" >/dev/null 2>&1 || true' EXIT
run() { psql --no-psqlrc -q -d "$DB_URL" --set ON_ERROR_STOP=1 "$@"; }

echo "baseline: 12-16 billing baseline + creator-reward migration + wish fixture"
run -f "$MIG/fixtures/creator_reward_no_secondary_baseline.sql" >/dev/null
run -f "$MIG/20261216_creator_reward_no_secondary.sql" >/dev/null 2>&1
run -f "$MIG/fixtures/wish_bounty_baseline.sql" >/dev/null
expected="apply_wallet_debit|e10657899b8f333940be51073c85eb05
character_wish_dto|c1ca28ef0fdd45d047344f7e3146a796
grant_bonus_credits|22f22fe535c4b4879b740c0765562c79
list_character_wishes|9d9ca30f20459790972049f40fdb9938
mutate_character_wish|3f38dbf92f9563948b249a1c4ea96f88
read_character_wish|16cac84633c0970ce50cf7b31a7ee4a0
refund_wallet_debit|3ed6f7c115819726162c154e851c0bd7"
actual="$(run -At -c "SELECT p.proname || '|' || md5(p.prosrc) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE (n.nspname = 'features' AND p.proname LIKE '%character_wish%')
     OR (n.nspname = 'billing' AND p.proname IN ('apply_wallet_debit', 'grant_bonus_credits', 'refund_wallet_debit'))
  ORDER BY 1")"
if [[ "$actual" != "$expected" ]]; then
  echo "FAIL: baseline function text differs from production (2026-12-18)"; echo "$actual"; exit 1
fi
run -f "$MIG/tests/wish_bounty_seed.sql" >/dev/null

echo "hot-table lock briefly busy: migration retries the short lock and succeeds"
psql --no-psqlrc -q -d "$DB_URL" -c "BEGIN; LOCK TABLE billing.wallet_ledger IN ROW EXCLUSIVE MODE; SELECT pg_sleep(2); COMMIT;" >/dev/null &
holder=$!
sleep 0.3
run -f "$MIGRATION" >/dev/null
wait "$holder"

echo "rerun (must be idempotent)"
run -f "$MIGRATION" >/dev/null 2>&1 || { echo "FAIL: second run failed"; exit 1; }

echo "scenarios"
run -f "$MIG/tests/wish_bounty_scenarios.sql" >/dev/null
echo "scenarios PASS"

echo "rerun after live data must not touch balances"
before="$(run -At -c "SELECT user_id, main_credits, creator_reward_credits FROM billing.user_wallets ORDER BY user_id")"
run -f "$MIGRATION" >/dev/null 2>&1
after="$(run -At -c "SELECT user_id, main_credits, creator_reward_credits FROM billing.user_wallets ORDER BY user_id")"
[[ "$before" == "$after" ]] || { echo "FAIL: rerun changed wallets"; exit 1; }

echo "guard: drifted wallet function text aborts the whole migration on a fresh database"
dropdb --force "$DB_NAME"
createdb "$DB_NAME"
run -f "$MIG/fixtures/creator_reward_no_secondary_baseline.sql" >/dev/null
run -f "$MIG/20261216_creator_reward_no_secondary.sql" >/dev/null 2>&1
run -f "$MIG/fixtures/wish_bounty_baseline.sql" >/dev/null
run -c "CREATE OR REPLACE FUNCTION billing.grant_bonus_credits(p_user_id uuid, p_credits numeric, p_entry_type text, p_reference_type text,
  p_reference_id text, p_metadata jsonb DEFAULT '{}'::jsonb, OUT o_ledger_id uuid, OUT o_wallet billing.user_wallets)
  LANGUAGE plpgsql AS \$f\$ BEGIN RETURN; END \$f\$" >/dev/null
if run -f "$MIGRATION" >/dev/null 2>&1; then
  echo "FAIL: migration should abort on drifted function text"; exit 1
fi
[[ "$(run -At -c "SELECT to_regclass('billing.wish_bounties') IS NULL")" == "t" ]] || {
  echo "FAIL: partial objects left after guard abort"; exit 1; }
echo "PASS"
