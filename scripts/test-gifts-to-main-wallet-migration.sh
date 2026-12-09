#!/usr/bin/env bash
# 20261209_gifts_to_main_wallet.sql 本地验证：生产结构与迁移前函数原文搭底 → 迁移前行为确认 → 连跑两遍迁移 → 资金链路断言。
# 只用一次性本地 Postgres（无宿主 PG 时起 --network none 容器），不连 TEST 或生产。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if ! command -v createdb >/dev/null || ! command -v psql >/dev/null; then
  task_container="st-gifts-main-${RANDOM}-$$"
  trap 'docker rm -f "$task_container" >/dev/null 2>&1 || true' EXIT
  docker run -d --rm --name "$task_container" --network none \
    -v "$ROOT:/workspace:ro" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
  for _ in $(seq 1 30); do
    if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] && \
      docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
    sleep 1
  done
  docker exec -u postgres "$task_container" bash /workspace/scripts/test-gifts-to-main-wallet-migration.sh
  exit
fi

DB_NAME="st_gifts_to_main_wallet_test"
DB_URL="postgresql:///${DB_NAME}"
MIG="$ROOT/packages/shared/migrations"
dropdb --if-exists "$DB_NAME" >/dev/null
createdb "$DB_NAME"
trap 'dropdb --if-exists "$DB_NAME" >/dev/null 2>&1 || true' EXIT
run() { psql --no-psqlrc -q -d "$DB_URL" --set ON_ERROR_STOP=1 "$@"; }

echo "baseline (production structure + pre-migration functions)"
run -f "$MIG/fixtures/gifts_to_main_wallet_baseline.sql" >/dev/null

echo "pre-migration sanity: gifts still land in bonus"
run >/dev/null <<'SQL'
BEGIN;
INSERT INTO app_core.users (id) VALUES ('00000000-0000-4000-8000-0000000000ff');
SELECT billing.grant_bonus_credits('00000000-0000-4000-8000-0000000000ff', 5, 'adjustment', 'probe', 'p1', '{}');
DO $$ BEGIN
  IF (SELECT bonus_credits FROM billing.user_wallets WHERE user_id = '00000000-0000-4000-8000-0000000000ff') <> 5 THEN
    RAISE EXCEPTION 'baseline does not match production behaviour';
  END IF;
END $$;
ROLLBACK;
SQL

echo "apply migration (twice, must be idempotent)"
run -f "$MIG/20261209_gifts_to_main_wallet.sql" >/dev/null
run -f "$MIG/20261209_gifts_to_main_wallet.sql" >/dev/null 2>&1 || { echo "FAIL: second run"; exit 1; }

echo "scenarios"
run -f "$MIG/tests/gifts_to_main_wallet_scenarios.sql"

echo "anchor guard: a function that differs from production must abort the whole migration"
run >/dev/null <<'SQL'
CREATE OR REPLACE FUNCTION billing.submit_drama_survey(p_user_id uuid, p_survey_key text, p_reward_credits integer, p_open_reasons text[], p_open_other_text text, p_watch_reasons text[], p_watch_other_text text, p_comment text, p_platform text, p_engaged_dramas integer, p_max_episode integer)
 RETURNS TABLE(result_status text, result_credits integer) LANGUAGE plpgsql AS $f$ BEGIN RETURN; END $f$;
SQL
if run -f "$MIG/20261209_gifts_to_main_wallet.sql" >/dev/null 2>&1; then
  echo "FAIL: migration should abort on unexpected function text"; exit 1
fi
echo "PASS"
