#!/usr/bin/env bash
# 20261222_continuations_{app_core,experience,billing}.sql 本地隔离验证：
# 生产结构与现行函数原文搭底（md5 核对）→ 三份迁移各自在原文漂移时整份回滚 → 热表短锁被占时重试成功
# → 首次执行 + 幂等重跑 → 场景断言（文风多套、人设库、发布/接手/隐藏轮/再分享、可见性、15% 发放与冲回、权限）
# → 有数据后再重跑不改余额。只用一次性本地 Postgres（无宿主 PG 时起 --network none 容器），不连 TEST 或生产。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

if ! command -v createdb >/dev/null || ! command -v psql >/dev/null; then
  task_container="st-continuations-${RANDOM}-$$"
  trap 'docker rm -f "$task_container" >/dev/null 2>&1 || true' EXIT
  docker run -d --rm --name "$task_container" --network none \
    -v "$ROOT:/workspace:ro" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
  for _ in $(seq 1 30); do
    if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] && \
      docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
    sleep 1
  done
  docker exec -u postgres "$task_container" bash /workspace/scripts/test-continuations-migration.sh
  exit
fi

DB_NAME="st_continuations_test"
TEMPLATE="st_continuations_seeded"
MIG="$ROOT/packages/shared/migrations"
FILES=(app_core experience billing)
cleanup() {
  dropdb --if-exists --force "$DB_NAME" >/dev/null 2>&1 || true
  dropdb --if-exists --force "$TEMPLATE" >/dev/null 2>&1 || true
}
trap cleanup EXIT
cleanup
run() { psql --no-psqlrc -q -d "postgresql:///$1" --set ON_ERROR_STOP=1 "${@:2}"; }
migrate() { run "$1" -f "$MIG/20261222_continuations_$2.sql" >/dev/null 2>&1; }
fresh() { dropdb --if-exists --force "$DB_NAME" >/dev/null; createdb -T "$TEMPLATE" "$DB_NAME"; }
# 模拟别人改过函数：原样重建，只在原文里加一个空格（签名、默认值不变，md5 变）。
drift() {
  run "$DB_NAME" -v fn="$1" -v old="$2" >/dev/null <<'SQL'
SELECT set_config('drift.fn', :'fn', false), set_config('drift.old', :'old', false);
DO $d$
DECLARE v_def text := pg_get_functiondef(current_setting('drift.fn')::regprocedure);
BEGIN
  IF strpos(v_def, current_setting('drift.old')) = 0 THEN RAISE EXCEPTION 'drift anchor missing'; END IF;
  EXECUTE replace(v_def, current_setting('drift.old'), current_setting('drift.old') || ' ');
END $d$;
SQL
}

echo "baseline: billing + wish bounty chain + continuation fixture, then seed"
createdb "$TEMPLATE"
run "$TEMPLATE" -f "$MIG/fixtures/creator_reward_no_secondary_baseline.sql" >/dev/null
run "$TEMPLATE" -f "$MIG/20261216_creator_reward_no_secondary.sql" >/dev/null 2>&1
run "$TEMPLATE" -f "$MIG/fixtures/wish_bounty_baseline.sql" >/dev/null
run "$TEMPLATE" -f "$MIG/20261219_wish_bounty.sql" >/dev/null 2>&1
run "$TEMPLATE" -f "$MIG/fixtures/continuation_baseline.sql" >/dev/null
# 2026-12-22 生产 md5(prosrc)（billing 函数按 LF 计）；不一致说明夹具与生产不同，迁移守卫的结论就不可信。
expected="app_core.can_discover_character|0a826581ccd7b86254b674162e80cf3d
app_core.can_use_character|8970f8ffb054909dd9d84e8af0d71023
app_core.read_session_character_runtime|b8461734647c230d4970aaa0eb81d239
app_core.save_user_persona|fa03fc11c291834cf585a91d8c6d64c9
billing.charge_llm_usage|acc0aa11edb5360eaf1a250d9a7ba9de
billing.grant_bonus_credits|4d2060a84ed47c24042f96c32f72e2f9
billing.grant_character_creator_reward|b40fa0a9dfaa1236c31cb4e12cecb753
billing.lock_character_creator_wallets|6f2f6db328dcefeeafa83fbee2f249ca
billing.refund_llm_usage_charge|b1b153d59a17b7dab85fd725573eb563
billing.reverse_character_creator_reward|538487780f9e9fcba970d73a46edbc23
experience.chat_folder_summary|48f1b9546ed8bd64a4d038acf0fa70be
experience.fork_chat_session|21be6edf247f45347f194c45fb92546c
experience.get_chat_memory|3b9440fa981f531847ad91ba2affcbe9
experience.get_chat_status|e725824d8a3a4381768279fdf6931f20
experience.guard_chat_history_instruction_slot_modes|7b7bd7794ec7656dfa300dfe4be497eb
experience.guard_chat_history_postprocess_version|29877c6b671ed19075f0a389fcb07bc7
experience.instruction_slot_mode_bind_enter|b7ab2329bef3be123af1733da11cde4f
experience.list_chat_message_page|5c3ec32a77eaa83585d0422cad3e070b
experience.list_chat_session_groups|83e267cb70a02529b33e41af9a2bb0e2
experience.text_postprocess_bind_enter|37d7cf7f29e5a21db3086e436f33d0fb"
actual="$(run "$TEMPLATE" -At -c "SELECT n.nspname || '.' || p.proname || '|' || md5(replace(p.prosrc, E'\r\n', E'\n'))
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname || '.' || p.proname IN ('app_core.can_discover_character', 'app_core.can_use_character',
    'app_core.read_session_character_runtime', 'app_core.save_user_persona', 'billing.charge_llm_usage',
    'billing.grant_bonus_credits', 'billing.grant_character_creator_reward', 'billing.lock_character_creator_wallets',
    'billing.refund_llm_usage_charge', 'billing.reverse_character_creator_reward', 'experience.chat_folder_summary',
    'experience.fork_chat_session', 'experience.get_chat_memory', 'experience.get_chat_status',
    'experience.guard_chat_history_instruction_slot_modes', 'experience.guard_chat_history_postprocess_version',
    'experience.instruction_slot_mode_bind_enter', 'experience.list_chat_message_page',
    'experience.list_chat_session_groups', 'experience.text_postprocess_bind_enter')
  ORDER BY 1")"
if [[ "$actual" != "$expected" ]]; then
  echo "FAIL: baseline function text differs from production (2026-12-22)"; diff <(echo "$expected") <(echo "$actual") || true; exit 1
fi
run "$TEMPLATE" -f "$MIG/tests/continuations_seed.sql" >/dev/null

echo "guard: each migration aborts as a whole when the function text it relies on has drifted"
fresh
drift 'app_core.can_use_character(uuid,uuid)' 'l.enabled AND'
if migrate "$DB_NAME" app_core; then echo "FAIL: app_core should abort on drifted can_use_character"; exit 1; fi
[[ "$(run "$DB_NAME" -At -c "SELECT to_regclass('app_core.character_continuations') IS NULL
  AND NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'app_core.user_personas'::regclass AND attname = 'scoped_character_id')")" == "t" ]] || {
  echo "FAIL: app_core left partial objects"; exit 1; }
fresh
if migrate "$DB_NAME" experience; then echo "FAIL: experience should abort before app_core"; exit 1; fi
migrate "$DB_NAME" app_core
drift 'experience.list_chat_message_page(uuid,uuid,integer,integer)' 'ORDER BY b.turn_index DESC'
if migrate "$DB_NAME" experience; then echo "FAIL: experience should abort on drifted list_chat_message_page"; exit 1; fi
[[ "$(run "$DB_NAME" -At -c "SELECT to_regclass('experience.continuation_seed_sessions') IS NULL")" == "t" ]] || {
  echo "FAIL: experience left partial objects"; exit 1; }
fresh
migrate "$DB_NAME" app_core
migrate "$DB_NAME" experience
drift 'billing.reverse_character_creator_reward(uuid)' 'v_debt := r.reward_amount-v_recovered;'
if migrate "$DB_NAME" billing; then echo "FAIL: billing should abort on drifted reverse_character_creator_reward"; exit 1; fi
[[ "$(run "$DB_NAME" -At -c "SELECT to_regclass('billing.continuation_share_rewards') IS NULL
  AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wallet_ledger_entry_type_check'
    AND strpos(pg_get_constraintdef(oid), 'continuation') > 0)")" == "t" ]] || {
  echo "FAIL: billing left partial objects"; exit 1; }

echo "hot tables briefly busy: app_core (user_personas) and billing (wallet_ledger) retry their short locks"
fresh
psql --no-psqlrc -q -d "postgresql:///$DB_NAME" -c "BEGIN; LOCK TABLE app_core.user_personas IN ROW EXCLUSIVE MODE; SELECT pg_sleep(2); COMMIT;" >/dev/null &
holder=$!
sleep 0.3
migrate "$DB_NAME" app_core || { echo "FAIL: app_core did not retry the user_personas lock"; exit 1; }
wait "$holder"
migrate "$DB_NAME" experience
psql --no-psqlrc -q -d "postgresql:///$DB_NAME" -c "BEGIN; LOCK TABLE billing.wallet_ledger IN ROW EXCLUSIVE MODE; SELECT pg_sleep(2); COMMIT;" >/dev/null &
holder=$!
sleep 0.3
migrate "$DB_NAME" billing || { echo "FAIL: billing did not retry the wallet_ledger lock"; exit 1; }
wait "$holder"

echo "rerun (must be idempotent)"
for f in "${FILES[@]}"; do migrate "$DB_NAME" "$f" || { echo "FAIL: rerun of $f failed"; exit 1; }; done
patched="$(run "$DB_NAME" -At -c "SELECT string_agg(md5(prosrc), ',' ORDER BY oid::regprocedure::text) FROM pg_proc
  WHERE oid IN ('experience.list_chat_session_groups(uuid,uuid,boolean,integer,integer)'::regprocedure,
    'experience.chat_folder_summary(uuid)'::regprocedure, 'experience.list_chat_message_page(uuid,uuid,integer,integer)'::regprocedure,
    'billing.charge_llm_usage(uuid,text,uuid,text,text,text,integer,integer,numeric,numeric,numeric,numeric,boolean,jsonb)'::regprocedure,
    'billing.refund_llm_usage_charge(uuid,text)'::regprocedure, 'billing.grant_bonus_credits(uuid,numeric,text,text,text,jsonb)'::regprocedure)")"
echo "  patched md5: $patched"

echo "scenarios"
run "$DB_NAME" -f "$MIG/tests/continuations_scenarios.sql"

echo "rerun after live data must not touch balances, snapshots or patched functions"
before="$(run "$DB_NAME" -At -c "SELECT string_agg(user_id || ':' || main_credits || ':' || creator_reward_credits, ',' ORDER BY user_id) FROM billing.user_wallets")
$(run "$DB_NAME" -At -c "SELECT count(*) || ':' || sum(turn_count) FROM experience.continuation_snapshots")"
for f in "${FILES[@]}"; do migrate "$DB_NAME" "$f" || { echo "FAIL: rerun of $f with data failed"; exit 1; }; done
after="$(run "$DB_NAME" -At -c "SELECT string_agg(user_id || ':' || main_credits || ':' || creator_reward_credits, ',' ORDER BY user_id) FROM billing.user_wallets")
$(run "$DB_NAME" -At -c "SELECT count(*) || ':' || sum(turn_count) FROM experience.continuation_snapshots")"
[[ "$before" == "$after" ]] || { echo "FAIL: rerun changed data"; echo "$before"; echo "$after"; exit 1; }
patched_after="$(run "$DB_NAME" -At -c "SELECT string_agg(md5(prosrc), ',' ORDER BY oid::regprocedure::text) FROM pg_proc
  WHERE oid IN ('experience.list_chat_session_groups(uuid,uuid,boolean,integer,integer)'::regprocedure,
    'experience.chat_folder_summary(uuid)'::regprocedure, 'experience.list_chat_message_page(uuid,uuid,integer,integer)'::regprocedure,
    'billing.charge_llm_usage(uuid,text,uuid,text,text,text,integer,integer,numeric,numeric,numeric,numeric,boolean,jsonb)'::regprocedure,
    'billing.refund_llm_usage_charge(uuid,text)'::regprocedure, 'billing.grant_bonus_credits(uuid,numeric,text,text,text,jsonb)'::regprocedure)")"
[[ "$patched" == "$patched_after" ]] || { echo "FAIL: rerun re-patched functions"; exit 1; }
echo "PASS"
