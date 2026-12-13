#!/usr/bin/env bash
# 20261209_merge_bonus_into_main.sql 本地验证：生产结构与迁移前函数原文搭底 → 迁移前行为确认 → 拿不到锁时整份回滚
# → 连跑两遍迁移 → 资金链路断言 → 函数原文对不上时整份回滚。
# 只用一次性本地 Postgres（无宿主 PG 时起 --network none 容器），不连 TEST 或生产。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if ! command -v createdb >/dev/null || ! command -v psql >/dev/null; then
  task_container="st-merge-bonus-${RANDOM}-$$"
  trap 'docker rm -f "$task_container" >/dev/null 2>&1 || true' EXIT
  docker run -d --rm --name "$task_container" --network none \
    -v "$ROOT:/workspace:ro" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
  for _ in $(seq 1 30); do
    if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] && \
      docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
    sleep 1
  done
  docker exec -u postgres "$task_container" bash /workspace/scripts/test-merge-bonus-into-main-migration.sh
  exit
fi

DB_NAME="st_merge_bonus_into_main_test"
DB_URL="postgresql:///${DB_NAME}"
MIG="$ROOT/packages/shared/migrations"
MIGRATION="$MIG/20261209_merge_bonus_into_main.sql"
dropdb --if-exists "$DB_NAME" >/dev/null
createdb "$DB_NAME"
trap 'dropdb --if-exists --force "$DB_NAME" >/dev/null 2>&1 || true' EXIT
run() { psql --no-psqlrc -q -d "$DB_URL" --set ON_ERROR_STOP=1 "$@"; }

echo "baseline (production structure + pre-migration functions) and seed"
run -f "$MIG/fixtures/merge_bonus_into_main_baseline.sql" >/dev/null
run -f "$MIG/tests/merge_bonus_into_main_seed.sql" >/dev/null

echo "pre-migration sanity: a refund of a bonus debit still returns to bonus"
run >/dev/null <<'SQL'
BEGIN;
SELECT billing.refund_wallet_debit('probe', 'd4', 'probe');
DO $$ BEGIN
  IF (SELECT bonus_credits FROM billing.user_wallets WHERE user_id = '00000000-0000-4000-8000-000000000004') <> 30 THEN
    RAISE EXCEPTION 'baseline does not match production behaviour';
  END IF;
END $$;
ROLLBACK;
SQL

echo "lock busy: migration must time out and change nothing"
psql --no-psqlrc -q -d "$DB_URL" -c "BEGIN; LOCK TABLE billing.usage_charges IN ROW EXCLUSIVE MODE; SELECT pg_sleep(8); COMMIT;" >/dev/null &
holder=$!
sleep 1
if run -f "$MIGRATION" >/dev/null 2>&1; then
  echo "FAIL: migration should abort while the table is locked"; exit 1
fi
wait "$holder"
run -At -c "SELECT count(*) FROM billing.wallet_ledger WHERE entry_type = 'bonus_merge'" | grep -qx 0 || { echo "FAIL: partial merge"; exit 1; }
run -At -c "SELECT sum(bonus_credits) FROM billing.user_wallets" | grep -qx '170.0' || { echo "FAIL: bonus changed"; exit 1; }

echo "apply migration (twice, must be idempotent)"
run -f "$MIGRATION" >/dev/null
run -f "$MIGRATION" >/dev/null 2>&1 || { echo "FAIL: second run"; exit 1; }
run -At -c "SELECT count(*) FROM billing.wallet_ledger WHERE entry_type = 'bonus_merge'" | grep -qx 3 || { echo "FAIL: second run added rows"; exit 1; }

echo "scenarios"
run -f "$MIG/tests/merge_bonus_into_main_scenarios.sql"

echo "anchor guard: a function that differs from production must abort the whole migration"
run >/dev/null <<'SQL'
CREATE OR REPLACE FUNCTION billing.reconcile_llm_usage(p_charge_key uuid, p_usage_cost_usd numeric, p_calculated_amount numeric, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb LANGUAGE plpgsql AS $f$ BEGIN RETURN '{}'::jsonb; END $f$;
SQL
if run -f "$MIGRATION" >/dev/null 2>&1; then
  echo "FAIL: migration should abort on unexpected function text"; exit 1
fi
echo "PASS"
