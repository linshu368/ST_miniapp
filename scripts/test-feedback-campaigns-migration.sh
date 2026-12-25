#!/usr/bin/env bash
# 20261223_feedback_campaigns.sql 本地隔离验证：
# 基线建库 → 执行迁移 → 重跑幂等 → 名单解析/冻结/并发认领/幂等发奖/奖励0/结束/权限/对账。
# 只用一次性本地 Postgres（无宿主 PG 时起 --network none 容器），不连 TEST 或生产。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if ! command -v createdb >/dev/null || ! command -v psql >/dev/null; then
  task_container="st-feedback-campaigns-${RANDOM}-$$"
  trap 'docker rm -f "$task_container" >/dev/null 2>&1 || true' EXIT
  docker run -d --rm --name "$task_container" --network none \
    -v "$ROOT:/workspace:ro" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
  for _ in $(seq 1 30); do
    if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] && \
      docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
    sleep 1
  done
  docker exec -u postgres "$task_container" bash /workspace/scripts/test-feedback-campaigns-migration.sh
  exit
fi

DB_NAME="st_feedback_campaigns_test"
DB_URL="postgresql:///${DB_NAME}"
MIG="$ROOT/packages/shared/migrations"
MIGRATION="$MIG/20261223_feedback_campaigns.sql"
dropdb --if-exists "$DB_NAME" >/dev/null
createdb "$DB_NAME"
trap 'dropdb --if-exists --force "$DB_NAME" >/dev/null 2>&1 || true' EXIT
run() { psql --no-psqlrc -q -d "$DB_URL" --set ON_ERROR_STOP=1 "$@"; }

echo "baseline"
run -f "$MIG/tests/feedback_campaigns_baseline.sql" >/dev/null

echo "apply migration"
run -f "$MIGRATION" >/dev/null

echo "rerun (must be idempotent)"
run -f "$MIGRATION" >/dev/null 2>&1 || { echo "FAIL: second run failed"; exit 1; }

echo "scenarios"
run -f "$MIG/tests/feedback_campaigns_scenarios.sql" >/dev/null
echo "PASS"
