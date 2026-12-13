#!/usr/bin/env bash
# 20261209_user_reply_styles.sql on disposable PG17.
# Disposable container only (--network none). No remote URI or user data.
set -euo pipefail
task_root="$(cd "$(dirname "$0")/.." && pwd)"
task_container="st-user-reply-styles-${RANDOM}-$$"
cleanup() { docker rm -f "$task_container" >/dev/null 2>&1 || true; }
trap cleanup EXIT
mig="$task_root/packages/shared/migrations/20261209_user_reply_styles.sql"

docker run -d --rm --name "$task_container" --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for task_attempt in $(seq 1 30); do
  if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] && docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
psql_run=(docker exec -i "$task_container" psql -X -q -U postgres -v ON_ERROR_STOP=1)

"${psql_run[@]}" >/dev/null <<'SQL'
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA app_core;
GRANT USAGE ON SCHEMA app_core TO service_role;
CREATE TABLE app_core.users (id uuid PRIMARY KEY);
INSERT INTO app_core.users VALUES ('11111111-1111-4111-8111-111111111111'), ('22222222-2222-4222-8222-222222222222');
SQL

# apply twice (idempotent)
"${psql_run[@]}" <"$mig" >/dev/null
"${psql_run[@]}" <"$mig" >/dev/null

"${psql_run[@]}" <<'SQL'
SET ROLE service_role;
DO $t$
DECLARE r app_core.user_reply_styles; n int; c int;
BEGIN
  -- 正常新建：默认开着、未删除
  r := app_core.create_user_reply_style('11111111-1111-4111-8111-111111111111', '欲拒还迎', '嘴上推开你，身体却越贴越近');
  IF NOT r.is_enabled OR r.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'new style must be enabled and active'; END IF;

  -- 非法内容一律被 CHECK 拒绝，不落库
  FOR c IN 1..5 LOOP
    BEGIN
      IF c = 1 THEN PERFORM app_core.create_user_reply_style('11111111-1111-4111-8111-111111111111', '', '要求');
      ELSIF c = 2 THEN PERFORM app_core.create_user_reply_style('11111111-1111-4111-8111-111111111111', '六个字的名字', '要求');
      ELSIF c = 3 THEN PERFORM app_core.create_user_reply_style('11111111-1111-4111-8111-111111111111', ' 名字', '要求');
      ELSIF c = 4 THEN PERFORM app_core.create_user_reply_style('11111111-1111-4111-8111-111111111111', '名字', '');
      ELSE PERFORM app_core.create_user_reply_style('11111111-1111-4111-8111-111111111111', '名字', repeat('长', 301));
      END IF;
      RAISE EXCEPTION 'case % should have failed', c;
    EXCEPTION WHEN check_violation THEN NULL;
    END;
  END LOOP;
  PERFORM app_core.create_user_reply_style('11111111-1111-4111-8111-111111111111', '刚好', repeat('满', 300));

  -- 加到 5 个，第 6 个被拒
  PERFORM app_core.create_user_reply_style('11111111-1111-4111-8111-111111111111', '三', '三');
  PERFORM app_core.create_user_reply_style('11111111-1111-4111-8111-111111111111', '四', '四');
  PERFORM app_core.create_user_reply_style('11111111-1111-4111-8111-111111111111', '五', '五');
  BEGIN
    PERFORM app_core.create_user_reply_style('11111111-1111-4111-8111-111111111111', '六', '六');
    RAISE EXCEPTION 'sixth style should have failed';
  EXCEPTION WHEN SQLSTATE 'P0409' THEN NULL;
  END;
  SELECT count(*) INTO n FROM app_core.user_reply_styles WHERE user_id = '11111111-1111-4111-8111-111111111111';
  IF n <> 5 THEN RAISE EXCEPTION 'expected 5 rows, got %', n; END IF;

  -- 别人的名额不受影响
  PERFORM app_core.create_user_reply_style('22222222-2222-4222-8222-222222222222', '别人', '别人的要求');

  -- 软删除后腾出名额，记录保留
  UPDATE app_core.user_reply_styles SET deleted_at = now()
  WHERE user_id = '11111111-1111-4111-8111-111111111111' AND name = '三';
  PERFORM app_core.create_user_reply_style('11111111-1111-4111-8111-111111111111', '新的', '新的要求');
  SELECT count(*) INTO n FROM app_core.user_reply_styles WHERE user_id = '11111111-1111-4111-8111-111111111111';
  IF n <> 6 THEN RAISE EXCEPTION 'soft-deleted row must stay, got % rows', n; END IF;
  SELECT count(*) INTO n FROM app_core.user_reply_styles
  WHERE user_id = '11111111-1111-4111-8111-111111111111' AND deleted_at IS NULL;
  IF n <> 5 THEN RAISE EXCEPTION 'expected 5 active, got %', n; END IF;
END $t$;
RESET ROLE;

-- 清掉用户 1，准备并发场景：先有 4 个在用
DELETE FROM app_core.user_reply_styles WHERE user_id = '11111111-1111-4111-8111-111111111111';
SET ROLE service_role;
SELECT app_core.create_user_reply_style('11111111-1111-4111-8111-111111111111', n::text, n::text) FROM generate_series(1, 4) n;
RESET ROLE;
SQL

# 并发：A 建第 5 个后不提交、停 2 秒；B 在 A 持锁期间建第 6 个，必须等 A 提交后被拒
docker exec -i "$task_container" psql -X -q -U postgres -v ON_ERROR_STOP=1 >/dev/null <<'SQL' &
SET ROLE service_role;
BEGIN;
SELECT app_core.create_user_reply_style('11111111-1111-4111-8111-111111111111', 'A', 'A');
SELECT pg_sleep(2);
COMMIT;
SQL
task_a=$!
sleep 0.7
task_b_out="$(docker exec -i "$task_container" psql -X -q -U postgres -v ON_ERROR_STOP=1 2>&1 <<'SQL' || true
SET ROLE service_role;
SELECT app_core.create_user_reply_style('11111111-1111-4111-8111-111111111111', 'B', 'B');
SQL
)"
wait "$task_a"
if [[ "$task_b_out" != *'user_reply_style_limit'* ]]; then
  echo "concurrent create should hit the limit, got: $task_b_out" >&2
  exit 1
fi

"${psql_run[@]}" <<'SQL'
DO $t$
BEGIN
  IF (SELECT count(*) FROM app_core.user_reply_styles
      WHERE user_id = '11111111-1111-4111-8111-111111111111' AND deleted_at IS NULL) <> 5 THEN
    RAISE EXCEPTION 'concurrent creates must stop at 5';
  END IF;

  -- 权限：只有 service_role 能读写和调用
  IF has_function_privilege('authenticated', 'app_core.create_user_reply_style(uuid,text,text)', 'execute')
     OR has_function_privilege('anon', 'app_core.create_user_reply_style(uuid,text,text)', 'execute')
     OR NOT has_function_privilege('service_role', 'app_core.create_user_reply_style(uuid,text,text)', 'execute') THEN
    RAISE EXCEPTION 'function grants wrong';
  END IF;
  IF has_table_privilege('authenticated', 'app_core.user_reply_styles', 'select')
     OR has_table_privilege('anon', 'app_core.user_reply_styles', 'select')
     OR NOT has_table_privilege('service_role', 'app_core.user_reply_styles', 'update')
     OR has_table_privilege('service_role', 'app_core.user_reply_styles', 'delete') THEN
    RAISE EXCEPTION 'table grants wrong';
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'app_core.user_reply_styles'::regclass) THEN
    RAISE EXCEPTION 'RLS must be enabled';
  END IF;

  -- 用户删除时级联
  DELETE FROM app_core.users WHERE id = '22222222-2222-4222-8222-222222222222';
  IF EXISTS (SELECT 1 FROM app_core.user_reply_styles WHERE user_id = '22222222-2222-4222-8222-222222222222') THEN
    RAISE EXCEPTION 'rows must cascade with the user';
  END IF;
END $t$;
SQL
echo ok
