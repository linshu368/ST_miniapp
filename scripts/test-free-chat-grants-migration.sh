#!/usr/bin/env bash
# 20261203_free_chat_grants.sql on disposable PG17.
# Disposable container only (--network none). No remote URI or user data.
set -euo pipefail
task_root="$(cd "$(dirname "$0")/.." && pwd)"
task_container="st-free-chat-grants-${RANDOM}-$$"
cleanup() { docker rm -f "$task_container" >/dev/null 2>&1 || true; }
trap cleanup EXIT
mig="$task_root/packages/shared/migrations/20261203_free_chat_grants.sql"

docker run -d --rm --name "$task_container" --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for task_attempt in $(seq 1 30); do
  if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] && docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
psql_run=(docker exec -i "$task_container" psql -X -q -U postgres -v ON_ERROR_STOP=1)

"${psql_run[@]}" >/dev/null <<'SQL'
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
CREATE SCHEMA app_core; CREATE SCHEMA features;
CREATE TABLE app_core.users (id uuid PRIMARY KEY);
INSERT INTO app_core.users VALUES ('11111111-1111-4111-8111-111111111111');
SQL

# apply twice (idempotent)
"${psql_run[@]}" <"$mig" >/dev/null
"${psql_run[@]}" <"$mig" >/dev/null

"${psql_run[@]}" <<'SQL'
\set u '11111111-1111-4111-8111-111111111111'
DO $t$
DECLARE s timestamptz; e timestamptz; n int;
BEGIN
  -- 没有已有畅聊：从现在起
  SELECT starts_at, ends_at INTO s, e FROM features.grant_free_chat_manual('11111111-1111-4111-8111-111111111111', 48, NULL, 'op', '补偿');
  IF abs(extract(epoch FROM s - now())) > 5 OR e <> s + interval '48 hours' THEN RAISE EXCEPTION 'plain grant wrong: % %', s, e; END IF;
  -- 接在已有畅聊之后
  SELECT starts_at, ends_at INTO s, e FROM features.grant_free_chat_manual('11111111-1111-4111-8111-111111111111', 24, now() + interval '3 days', 'op', NULL);
  IF abs(extract(epoch FROM s - (now() + interval '3 days'))) > 5 OR e <> s + interval '24 hours' THEN RAISE EXCEPTION 'extend grant wrong: % %', s, e; END IF;
  -- 过去的起点按现在
  SELECT starts_at INTO s FROM features.grant_free_chat_manual('11111111-1111-4111-8111-111111111111', 1, now() - interval '2 days', 'op', '');
  IF abs(extract(epoch FROM s - now())) > 5 THEN RAISE EXCEPTION 'past extend_from must clamp to now'; END IF;
  SELECT count(*) INTO n FROM features.free_chat_grants;
  IF n <> 3 THEN RAISE EXCEPTION 'expected 3 rows, got %', n; END IF;
  IF (SELECT reason FROM features.free_chat_grants WHERE hours = 1) IS NOT NULL THEN RAISE EXCEPTION 'blank reason must be NULL'; END IF;
END $t$;

-- 非法入参与不存在用户都不落库
DO $t$
DECLARE c int;
BEGIN
  FOR c IN 1..5 LOOP
    BEGIN
      IF c = 1 THEN PERFORM features.grant_free_chat_manual('11111111-1111-4111-8111-111111111111', 0, NULL, 'op', NULL);
      ELSIF c = 2 THEN PERFORM features.grant_free_chat_manual('11111111-1111-4111-8111-111111111111', 721, NULL, 'op', NULL);
      ELSIF c = 3 THEN PERFORM features.grant_free_chat_manual('11111111-1111-4111-8111-111111111111', 1, now() + interval '90 days', 'op', NULL);
      ELSIF c = 4 THEN PERFORM features.grant_free_chat_manual('11111111-1111-4111-8111-111111111111', 1, NULL, ' ', NULL);
      ELSE PERFORM features.grant_free_chat_manual('22222222-2222-4222-8222-222222222222', 1, NULL, 'op', NULL);
      END IF;
      RAISE EXCEPTION 'case % should have failed', c;
    EXCEPTION WHEN SQLSTATE '22023' OR SQLSTATE 'P0002' THEN NULL;
    END;
  END LOOP;
  IF (SELECT count(*) FROM features.free_chat_grants) <> 3 THEN RAISE EXCEPTION 'rejected calls must not write'; END IF;
END $t$;

-- 权限：只有 service_role 能调用 / 读写
DO $t$
BEGIN
  IF has_function_privilege('authenticated', 'features.grant_free_chat_manual(uuid,integer,timestamptz,text,text)', 'execute')
     OR has_function_privilege('anon', 'features.grant_free_chat_manual(uuid,integer,timestamptz,text,text)', 'execute')
     OR NOT has_function_privilege('service_role', 'features.grant_free_chat_manual(uuid,integer,timestamptz,text,text)', 'execute') THEN
    RAISE EXCEPTION 'function grants wrong';
  END IF;
  IF has_table_privilege('authenticated', 'features.free_chat_grants', 'select')
     OR has_table_privilege('anon', 'features.free_chat_grants', 'select')
     OR NOT has_table_privilege('service_role', 'features.free_chat_grants', 'select') THEN
    RAISE EXCEPTION 'table grants wrong';
  END IF;
END $t$;
SQL
echo ok
