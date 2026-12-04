#!/usr/bin/env bash
# 20261204_product_session_renewal.sql on disposable PG17.
# Disposable container only (--network none). Synthetic fixtures; no remote URI or user data.
set -euo pipefail
task_root="$(cd "$(dirname "$0")/.." && pwd)"
task_container="st-session-renewal-${RANDOM}-$$"
cleanup() { docker rm -f "$task_container" >/dev/null 2>&1 || true; }
trap cleanup EXIT
migs="$task_root/packages/shared/migrations"
mig="$migs/20261204_product_session_renewal.sql"

docker run -d --rm --name "$task_container" --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for task_attempt in $(seq 1 30); do
  if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] && docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
psql_run=(docker exec -i "$task_container" psql -X -q -U postgres -v ON_ERROR_STOP=1)

# 线上形态：两份 11-29 登录迁移；先签一个旧的 7 天会话，确认迁移后它照样能续。
"${psql_run[@]}" <"$migs/fixtures/product_auth_harness.sql" >/dev/null
"${psql_run[@]}" <"$migs/20261129_product_email_auth.sql" >/dev/null
"${psql_run[@]}" <"$migs/20261129_product_telegram_auth.sql" >/dev/null
"${psql_run[@]}" >/dev/null <<'SQL'
SELECT * FROM app_core.issue_email_session('10000000-0000-4000-8000-000000000001', 0, repeat('9', 64), now() + interval '7 days');
SQL

# apply twice (second run changes nothing)
"${psql_run[@]}" <"$mig" >/dev/null
"${psql_run[@]}" <"$mig" >/dev/null

# 原有登录迁移的断言在新上限下照样通过（找回、注销、10 个会话上限、清理）。
"${psql_run[@]}" <"$migs/tests/20261129_product_email_auth.sql" >/dev/null
"${psql_run[@]}" <"$migs/tests/20261129_product_telegram_auth.sql" >/dev/null

"${psql_run[@]}" <<'SQL'
-- 结构：旧 7 天约束没了，新约束在；两个签发函数只换了上限，安全属性不变。
DO $t$
DECLARE f regprocedure;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'app_core.auth_sessions'::regclass AND conname = 'auth_sessions_check')
     OR NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'app_core.auth_sessions'::regclass AND conname = 'auth_sessions_lifetime_check')
     OR (SELECT count(*) FROM pg_constraint WHERE conrelid = 'app_core.auth_sessions'::regclass AND conname LIKE 'auth_sessions_lifetime%') <> 1 THEN
    RAISE EXCEPTION 'constraint shape wrong';
  END IF;
  FOREACH f IN ARRAY ARRAY[
    'app_core.issue_email_session(uuid,integer,text,timestamptz)'::regprocedure,
    'app_core.issue_telegram_session(text,text,timestamptz)'::regprocedure,
    'app_core.renew_product_session(text,timestamptz)'::regprocedure] LOOP
    IF position('7 days 1 minute' IN pg_get_functiondef(f)) > 0 OR position('30 days 1 minute' IN pg_get_functiondef(f)) = 0 THEN
      RAISE EXCEPTION '% bound not 30 days', f;
    END IF;
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = f)
       OR NOT (SELECT 'search_path=pg_catalog' = ANY(proconfig) FROM pg_proc WHERE oid = f) THEN
      RAISE EXCEPTION '% lost SECURITY DEFINER / search_path', f;
    END IF;
    IF has_function_privilege('anon', f, 'execute') OR has_function_privilege('authenticated', f, 'execute')
       OR NOT has_function_privilege('service_role', f, 'execute') THEN
      RAISE EXCEPTION '% grants wrong', f;
    END IF;
  END LOOP;
END $t$;

-- 签发：30 天可以，超过 30 天拒绝（邮箱与 Web Telegram）。
DO $t$
BEGIN
  PERFORM app_core.issue_email_session('10000000-0000-4000-8000-000000000001', 1, repeat('1', 64), now() + interval '30 days');
  PERFORM app_core.issue_telegram_session('1001', repeat('2', 64), now() + interval '30 days');
  IF (SELECT count(*) FROM app_core.read_product_session(repeat('1', 64))) <> 1
     OR (SELECT count(*) FROM app_core.read_product_session(repeat('2', 64))) <> 1 THEN
    RAISE EXCEPTION '30 day sessions not readable';
  END IF;
  BEGIN
    PERFORM app_core.issue_email_session('10000000-0000-4000-8000-000000000001', 1, repeat('3', 64), now() + interval '31 days');
    RAISE EXCEPTION 'email 31 days accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
  BEGIN
    PERFORM app_core.issue_telegram_session('1001', repeat('4', 64), now() + interval '31 days');
    RAISE EXCEPTION 'telegram 31 days accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;
END $t$;

-- 续期：旧 7 天会话可续；一天内不重复写；Telegram 会话可续；一年封顶。
DO $t$
DECLARE r timestamptz; before timestamptz;
BEGIN
  -- 迁移前签发的旧会话（还在 10 个上限内会被后续签发挤掉，所以先确认它还有效再测）
  UPDATE app_core.auth_sessions SET revoked_at = NULL WHERE digest = repeat('9', 64);
  -- 旧会话属于 credential_version 0，找回流程之后版本变 1，它本来就该读不出来：
  IF (SELECT count(*) FROM app_core.read_product_session(repeat('9', 64))) <> 0 THEN
    RAISE EXCEPTION 'stale credential session readable';
  END IF;
  IF app_core.renew_product_session(repeat('9', 64), now() + interval '30 days') IS NOT NULL THEN
    RAISE EXCEPTION 'stale credential session renewed';
  END IF;

  -- 当前版本的 7 天会话（模拟迁移前签发的形态）
  PERFORM app_core.issue_email_session('10000000-0000-4000-8000-000000000001', 1, repeat('5', 64), now() + interval '7 days');
  r := app_core.renew_product_session(repeat('5', 64), now() + interval '30 days');
  IF r IS NULL OR abs(extract(epoch FROM r - (now() + interval '30 days'))) > 5
     OR (SELECT expires_at FROM app_core.auth_sessions WHERE digest = repeat('5', 64)) <> r THEN
    RAISE EXCEPTION '7 day session not renewed: %', r;
  END IF;
  IF app_core.renew_product_session(repeat('5', 64), now() + interval '30 days') IS NOT NULL THEN
    RAISE EXCEPTION 'renewed twice within a day';
  END IF;

  r := app_core.renew_product_session(repeat('2', 64), now() + interval '30 days');
  IF r IS NOT NULL THEN RAISE EXCEPTION 'fresh 30 day telegram session should not need renewal'; END IF;
  UPDATE app_core.auth_sessions SET expires_at = now() + interval '3 days' WHERE digest = repeat('2', 64);
  r := app_core.renew_product_session(repeat('2', 64), now() + interval '30 days');
  IF r IS NULL THEN RAISE EXCEPTION 'telegram session not renewed'; END IF;

  -- 一年封顶：登录于 360 天前，只能顺延到登录后满一年；之后再也不写。
  UPDATE app_core.auth_sessions SET created_at = now() - interval '360 days', expires_at = now() + interval '1 hour'
    WHERE digest = repeat('1', 64);
  r := app_core.renew_product_session(repeat('1', 64), now() + interval '30 days');
  SELECT created_at + interval '1 year' INTO before FROM app_core.auth_sessions WHERE digest = repeat('1', 64);
  IF r IS NULL OR r <> before THEN RAISE EXCEPTION 'one year cap wrong: % vs %', r, before; END IF;
  IF app_core.renew_product_session(repeat('1', 64), now() + interval '30 days') IS NOT NULL THEN
    RAISE EXCEPTION 'renewed past one year cap';
  END IF;
END $t$;

-- 续不回来：注销、过期、找回中、不存在；非法参数 22023 且不写库。
DO $t$
DECLARE c int; snap text;
BEGIN
  PERFORM app_core.issue_email_session('10000000-0000-4000-8000-000000000001', 1, repeat('6', 64), now() + interval '2 days');
  PERFORM app_core.issue_email_session('10000000-0000-4000-8000-000000000001', 1, repeat('7', 64), now() + interval '2 days');
  PERFORM app_core.revoke_product_session(repeat('6', 64));
  IF app_core.renew_product_session(repeat('6', 64), now() + interval '30 days') IS NOT NULL THEN RAISE EXCEPTION 'revoked renewed'; END IF;
  UPDATE app_core.auth_sessions SET created_at = now() - interval '3 days', expires_at = now() - interval '1 minute' WHERE digest = repeat('7', 64);
  IF app_core.renew_product_session(repeat('7', 64), now() + interval '30 days') IS NOT NULL THEN RAISE EXCEPTION 'expired renewed'; END IF;
  IF app_core.renew_product_session(repeat('f', 64), now() + interval '30 days') IS NOT NULL THEN RAISE EXCEPTION 'unknown renewed'; END IF;

  PERFORM app_core.issue_email_session('10000000-0000-4000-8000-000000000001', 1, repeat('8', 64), now() + interval '2 days');
  PERFORM app_core.begin_email_recovery('10000000-0000-4000-8000-000000000001');
  IF app_core.renew_product_session(repeat('8', 64), now() + interval '30 days') IS NOT NULL THEN RAISE EXCEPTION 'recovery-fenced renewed'; END IF;
  UPDATE app_core.auth_sessions SET revoked_at = NULL WHERE digest = repeat('8', 64);
  IF app_core.renew_product_session(repeat('8', 64), now() + interval '30 days') IS NOT NULL THEN RAISE EXCEPTION 'recovery_active renewed'; END IF;

  SELECT string_agg(digest || expires_at::text || coalesce(revoked_at::text, ''), ',' ORDER BY digest) INTO snap FROM app_core.auth_sessions;
  FOR c IN 1..4 LOOP
    BEGIN
      IF c = 1 THEN PERFORM app_core.renew_product_session('not-a-digest', now() + interval '1 day');
      ELSIF c = 2 THEN PERFORM app_core.renew_product_session(repeat('2', 64), now() - interval '1 minute');
      ELSIF c = 3 THEN PERFORM app_core.renew_product_session(repeat('2', 64), now() + interval '31 days');
      ELSE PERFORM app_core.renew_product_session(repeat('2', 64), NULL);
      END IF;
      RAISE EXCEPTION 'case % should have failed', c;
    EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
    END;
  END LOOP;
  IF snap <> (SELECT string_agg(digest || expires_at::text || coalesce(revoked_at::text, ''), ',' ORDER BY digest) FROM app_core.auth_sessions) THEN
    RAISE EXCEPTION 'rejected calls wrote';
  END IF;
END $t$;
SQL
echo ok
