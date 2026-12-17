#!/usr/bin/env bash
# 20261216_creator_reward_no_secondary.sql 本地隔离验证：
# 生产结构与迁移前函数原文搭底 → 迁移前复现二次分成 → 拿不到锁时整份回滚 → 首次执行 + 幂等重跑
# → 全链路资金/退款/预留/对账/权限断言 → 消费后再次重跑不覆盖现行水位 → 函数原文漂移时前置守卫整份回滚。
# 只用一次性本地 Postgres（无宿主 PG 时起 --network none 容器），不连 TEST 或生产。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if ! command -v createdb >/dev/null || ! command -v psql >/dev/null; then
  task_container="st-creator-reward-no-sec-${RANDOM}-$$"
  trap 'docker rm -f "$task_container" >/dev/null 2>&1 || true' EXIT
  docker run -d --rm --name "$task_container" --network none \
    -v "$ROOT:/workspace:ro" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
  for _ in $(seq 1 30); do
    if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] && \
      docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
    sleep 1
  done
  docker exec -u postgres "$task_container" bash /workspace/scripts/test-creator-reward-no-secondary-migration.sh
  exit
fi

DB_NAME="st_creator_reward_no_secondary_test"
DB_URL="postgresql:///${DB_NAME}"
MIG="$ROOT/packages/shared/migrations"
MIGRATION="$MIG/20261216_creator_reward_no_secondary.sql"
dropdb --if-exists "$DB_NAME" >/dev/null
createdb "$DB_NAME"
trap 'dropdb --if-exists --force "$DB_NAME" >/dev/null 2>&1 || true' EXIT
run() { psql --no-psqlrc -q -d "$DB_URL" --set ON_ERROR_STOP=1 "$@"; }

echo "baseline (production structure + pre-migration functions) and seed"
run -f "$MIG/fixtures/creator_reward_no_secondary_baseline.sql" >/dev/null
run -f "$MIG/tests/creator_reward_no_secondary_seed.sql" >/dev/null

echo "pre-migration sanity: spending creator_reward credits still triggers secondary 40% reward before migration"
run >/dev/null <<'SQL'
BEGIN;
SELECT billing.charge_llm_usage(
  '99999999-0000-4000-8000-000000000001', 'gen-probe',
  '00000000-0000-4000-8000-000000000001', 'std-model', 'openai/gpt-4.1', 'GPT-4.1',
  1, 1, 0.01, 7.2, 1.0, 15, false,
  jsonb_build_object(
    'billing_mode', 'fixed_tier', 'chat_status', 'success', 'finish_reason', 'stop',
    'payable_credits', 15, 'wallet_policy', 'main_only', 'model_tier', 'standard',
    'creator_reward', jsonb_build_object(
      'creator_user_id', '00000000-0000-4000-8000-000000000003',
      'character_id', 'c0000000-0000-4000-8000-000000000003',
      'rate', 0.4,
      'wallet', 'bonus',
      'policy_version', 1
    )
  )
);
DO $$ BEGIN
  IF (SELECT reward_amount FROM billing.character_creator_rewards WHERE charge_key = '99999999-0000-4000-8000-000000000001') <> 6.0 THEN
    RAISE EXCEPTION 'baseline does not reproduce pre-migration secondary creator reward';
  END IF;
END $$;
ROLLBACK;
SQL

echo "lock busy: migration must time out and change nothing"
psql --no-psqlrc -q -d "$DB_URL" -c "BEGIN; LOCK TABLE billing.user_wallets IN ROW EXCLUSIVE MODE; SELECT pg_sleep(8); COMMIT;" >/dev/null &
holder=$!
sleep 1
if run -f "$MIGRATION" >/dev/null 2>&1; then
  echo "FAIL: migration should abort while billing.user_wallets is locked"; exit 1
fi
wait "$holder"
run -At -c "SELECT count(*) FROM pg_attribute WHERE attrelid = 'billing.user_wallets'::regclass AND attname = 'creator_reward_credits' AND NOT attisdropped" | grep -qx 0 || {
  echo "FAIL: partial column added despite lock timeout"; exit 1
}

echo "apply migration (twice, must be idempotent)"
run -f "$MIGRATION" >/dev/null
run -f "$MIGRATION" >/dev/null 2>&1 || { echo "FAIL: second run failed"; exit 1; }

echo "scenarios"
run -f "$MIG/tests/creator_reward_no_secondary_scenarios.sql"

echo "post-consumption idempotency: rerunning migration must not overwrite live creator_reward_credits"
before_snapshot="$(run -At -c "SELECT user_id, main_credits, creator_reward_credits FROM billing.user_wallets ORDER BY user_id")"
run -f "$MIGRATION" >/dev/null
after_snapshot="$(run -At -c "SELECT user_id, main_credits, creator_reward_credits FROM billing.user_wallets ORDER BY user_id")"
if [[ "$before_snapshot" != "$after_snapshot" ]]; then
  echo "FAIL: rerun overwrote post-migration wallet balances"
  echo "before: $before_snapshot"
  echo "after:  $after_snapshot"
  exit 1
fi

echo "anchor guard: unexpected function text must abort the whole migration"
run >/dev/null <<'SQL'
CREATE OR REPLACE FUNCTION billing.grant_character_creator_reward(p_charge billing.usage_charges)
 RETURNS void LANGUAGE plpgsql AS $f$ BEGIN RETURN; END $f$;
SQL
if run -f "$MIGRATION" >/dev/null 2>&1; then
  echo "FAIL: migration should abort on unexpected function text"; exit 1
fi
echo "PASS"
