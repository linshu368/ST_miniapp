#!/usr/bin/env bash
# 高级创作十份迁移（20261228_advanced_cards / _session_binding / _chat_settings / _chat_continue_story、20261229_creator_hourly_limit、20261230_advanced_card_purchase_batch / _tags_optional、20261230_creator_hourly_limit_official、20261231_chat_trim_following、20261231_advanced_chat_world_book）本地隔离验证：
# 生产现行结构与函数原文搭底（核对 md5）→ 依次执行 → 全链路场景 → 重跑行为 → 原文漂移时整份回滚。
# 只用一次性、无网络的本地 Postgres 17 容器，不连 TEST 或生产。
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
MIG="$ROOT/packages/shared/migrations"
box="st-advanced-cards-${RANDOM}-$$"
trap 'docker rm -f "$box" >/dev/null 2>&1 || true' EXIT
docker run -d --rm --name "$box" --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for _ in $(seq 1 60); do
  if [[ "$(docker logs "$box" 2>&1)" == *'PostgreSQL init process complete'* ]] && docker exec "$box" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 0.5
done
run() { local db="$1"; shift; docker exec -i "$box" psql -X -q -U postgres -d "$db" -v ON_ERROR_STOP=1 "$@"; }
baseline() { docker exec "$box" createdb -U postgres "$1"; run "$1" <"$MIG/fixtures/advanced_cards_baseline.sql" >/dev/null; }

baseline main
actual="$(run main -At -c "SELECT md5(pg_get_functiondef('app_core.mutate_creator_character(uuid,uuid,text,integer,jsonb)'::regprocedure)) || ' ' || md5(pg_get_functiondef('experience.bind_creator_character_version()'::regprocedure)) || ' ' || md5(pg_get_functiondef('experience.start_chat_history_turn(uuid,text,text,integer,integer,integer)'::regprocedure)) || ' ' || md5(pg_get_functiondef('experience.start_chat_history_regeneration(uuid,integer,text,integer,integer,integer)'::regprocedure))")"
[[ "$actual" == "4c264758a5d1857baad046de10727007 b597e6a9621b240334ced5b49089ccf5 bde9edf5e0add17e4167620e05549c7a 49e553e31533ead52d2d440c2ed104be" ]] || { echo "FAIL: 底座函数与生产（2026-12-28）不一致：$actual"; exit 1; }
if run main <"$MIG/20261228_advanced_cards_session_binding.sql" >/dev/null 2>&1; then echo "FAIL: 缺前置迁移时应拒绝执行"; exit 1; fi
run main <"$MIG/20261228_advanced_cards.sql" >/dev/null
run main <"$MIG/20261228_advanced_cards_session_binding.sql" >/dev/null
run main <"$MIG/20261228_advanced_chat_settings.sql" >/dev/null
run main <"$MIG/20261228_advanced_chat_continue_story.sql" >/dev/null
run main <"$MIG/20261229_creator_hourly_limit.sql" >/dev/null
run main <"$MIG/20261230_advanced_card_purchase_batch.sql" >/dev/null
run main <"$MIG/20261230_advanced_card_tags_optional.sql" >/dev/null
run main <"$MIG/20261230_creator_hourly_limit_official.sql" >/dev/null
run main <"$MIG/20261231_chat_trim_following.sql" >/dev/null
run main <"$MIG/20261231_advanced_chat_world_book.sql" >/dev/null
# 场景用 RAISE NOTICE 报告；任何一条不符 psql 即非零退出，末条场景必须出现，避免中途停下还算通过。
if ! report="$(run main <"$MIG/tests/advanced_cards_scenarios.sql" 2>&1 >/dev/null)"; then echo "$report"; echo "FAIL: 场景未通过"; exit 1; fi
grep -o 'ok: .*' <<<"$report"
grep -q '官方发布不受每小时上限' <<<"$report" || { echo "FAIL: 场景没有跑完"; exit 1; }
run main <"$MIG/20261228_advanced_cards_session_binding.sql" >/dev/null
run main <"$MIG/20261228_advanced_chat_continue_story.sql" >/dev/null
run main <"$MIG/20261229_creator_hourly_limit.sql" >/dev/null
run main <"$MIG/20261230_advanced_card_purchase_batch.sql" >/dev/null
run main <"$MIG/20261230_advanced_card_tags_optional.sql" >/dev/null
run main <"$MIG/20261230_creator_hourly_limit_official.sql" >/dev/null
run main <"$MIG/20261231_chat_trim_following.sql" >/dev/null
for f in 20261228_advanced_cards 20261231_advanced_chat_world_book; do
  if run main <"$MIG/$f.sql" >/dev/null 2>&1; then echo "FAIL: 重跑应明确拒绝 $f"; exit 1; fi
done

baseline drift
run drift -c "DO \$\$ BEGIN EXECUTE replace(pg_get_functiondef('app_core.mutate_creator_character(uuid,uuid,text,integer,jsonb)'::regprocedure),'cover uuid; mutation jsonb;','cover uuid; mutation  jsonb;'); END \$\$" >/dev/null
if run drift <"$MIG/20261228_advanced_cards.sql" >/dev/null 2>&1; then echo "FAIL: 原文漂移时应拒绝"; exit 1; fi
[[ "$(run drift -At -c "SELECT to_regclass('app_core.advanced_card_drafts') IS NULL AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE column_name='card_format')")" == t ]] || { echo "FAIL: 漂移后留下半成品"; exit 1; }
echo "PASS: advanced cards migrations"
