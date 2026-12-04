#!/usr/bin/env bash
# 20261205_web_guest_chat.sql on disposable PG17.
# Disposable container only (--network none). Synthetic fixtures; no remote URI or user data.
set -euo pipefail
task_root="$(cd "$(dirname "$0")/.." && pwd)"
task_container="st-web-guest-chat-${RANDOM}-$$"
cleanup() { docker rm -f "$task_container" >/dev/null 2>&1 || true; }
trap cleanup EXIT
migs="$task_root/packages/shared/migrations"
mig="$migs/20261205_web_guest_chat.sql"

docker run -d --rm --name "$task_container" --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for task_attempt in $(seq 1 30); do
  if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] && docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
psql_run=(docker exec -i "$task_container" psql -X -q -U postgres -v ON_ERROR_STOP=1)

# 线上形态：两份 11-29 登录迁移 + 12-04 续期；对话域只建本迁移用到的列。
"${psql_run[@]}" <"$migs/fixtures/product_auth_harness.sql" >/dev/null
"${psql_run[@]}" <"$migs/20261129_product_email_auth.sql" >/dev/null
"${psql_run[@]}" <"$migs/20261129_product_telegram_auth.sql" >/dev/null
"${psql_run[@]}" <"$migs/20261204_product_session_renewal.sql" >/dev/null
"${psql_run[@]}" >/dev/null <<'SQL'
CREATE SCHEMA experience;
CREATE TABLE experience.chat_sessions(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES app_core.users(id));
CREATE TABLE experience.chat_history(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES app_core.users(id),
  session_id uuid REFERENCES experience.chat_sessions(id), turn_index integer, revision integer);
CREATE TABLE experience.chat_memory_snapshots(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES app_core.users(id), session_id uuid NOT NULL);
CREATE TABLE experience.chat_status_snapshots(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES app_core.users(id), session_id uuid NOT NULL);
SQL

# 替换前的两个函数与生产逐字一致（去掉回车后比对：生产函数体是 CRLF；md5 于 2026-12-04 只读结构采集）。
"${psql_run[@]}" <<'SQL'
DO $t$
BEGIN
  IF md5(replace(pg_get_functiondef('app_core.read_product_session(text)'::regprocedure), E'\r', '')) <> '529f29c0a43920f96a1fe9418b3f10db' THEN
    RAISE EXCEPTION 'read_product_session base differs from production';
  END IF;
  IF md5(replace(pg_get_functiondef('app_core.issue_email_session(uuid,integer,text,timestamptz)'::regprocedure), E'\r', '')) <> 'fd354fa204633cd47cf1274c043ade78' THEN
    RAISE EXCEPTION 'issue_email_session base differs from production';
  END IF;
END $t$;
SQL

# apply twice (second run changes nothing)
"${psql_run[@]}" <"$mig" >/dev/null
"${psql_run[@]}" <"$mig" >/dev/null

# 原有登录迁移的断言照样通过（旧四参数调用、找回、注销、10 个会话上限、清理）。
# 旧断言里只有 ACL 检查写了四参数签名字符串：换成新签名后原样执行，其余调用仍是四参数。
sed 's/issue_email_session(uuid,integer,text,timestamptz)/issue_email_session(uuid,integer,text,timestamptz,text)/' \
  "$migs/tests/20261129_product_email_auth.sql" | "${psql_run[@]}" >/dev/null
"${psql_run[@]}" <"$migs/tests/20261129_product_telegram_auth.sql" >/dev/null

"${psql_run[@]}" <<'SQL'
CREATE FUNCTION pg_temp.d(t text) RETURNS text LANGUAGE sql AS $$ SELECT encode(sha256(convert_to('guest-chat-test-' || t, 'UTF8')), 'hex') $$;
INSERT INTO auth.users VALUES
 ('10000000-0000-4000-8000-000000000011','new@example.invalid',now(),'{"product_realm":"web"}'),
 ('10000000-0000-4000-8000-000000000012','existing@example.invalid',now(),'{"product_realm":"web"}');

DO $t$
DECLARE r record; v_g1 uuid; v_g2 uuid; v_acct uuid; v_s uuid; v_n integer; v_before timestamptz;
  f regprocedure;
BEGIN
  -- 名额：上限 2，第三个返回空；游客没有注册星尘。
  SELECT * INTO r FROM app_core.issue_guest_session(pg_temp.d('a'), now() + interval '30 days', 2);
  v_g1 := r.user_id;
  SELECT * INTO r FROM app_core.issue_guest_session(pg_temp.d('b'), now() + interval '30 days', 2);
  v_g2 := r.user_id;
  IF v_g1 IS NULL OR v_g2 IS NULL THEN RAISE EXCEPTION 'guest not issued'; END IF;
  IF EXISTS (SELECT 1 FROM app_core.issue_guest_session(pg_temp.d('c'), now() + interval '30 days', 2)) THEN
    RAISE EXCEPTION 'daily cap not enforced';
  END IF;
  IF (SELECT bonus_credits FROM billing.user_wallets WHERE user_id = v_g1) <> 0 THEN RAISE EXCEPTION 'guest got signup bonus'; END IF;
  BEGIN
    PERFORM app_core.issue_guest_session(pg_temp.d('d'), now() + interval '31 days', 100);
    RAISE EXCEPTION 'over-long guest session accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;

  -- 读取：游客会话是 guest、无 subject。
  SELECT * INTO r FROM app_core.read_product_session(pg_temp.d('a'));
  IF r.method IS DISTINCT FROM 'guest' OR r.subject IS NOT NULL OR r.user_id <> v_g1 THEN RAISE EXCEPTION 'guest read wrong'; END IF;

  -- 游客聊天数据
  INSERT INTO experience.chat_sessions(user_id) VALUES (v_g1) RETURNING id INTO v_s;
  INSERT INTO experience.chat_history(user_id, session_id, turn_index, revision) VALUES (v_g1, v_s, 1, 0), (v_g1, v_s, 2, 0);
  INSERT INTO experience.chat_sessions(user_id) VALUES (v_g2) RETURNING id INTO v_s;
  INSERT INTO experience.chat_history(user_id, session_id, turn_index, revision) VALUES (v_g2, v_s, 1, 0), (v_g2, v_s, 1, 1);
  INSERT INTO experience.chat_memory_snapshots(user_id, session_id) VALUES (v_g2, v_s);
  INSERT INTO experience.chat_status_snapshots(user_id, session_id) VALUES (v_g2, v_s);

  -- 新邮箱认领：游客 UUID 直接成为账号，注册时间改为现在，游客会话失效。
  UPDATE app_core.users SET created_at = now() - interval '2 days' WHERE id = v_g1;
  SELECT * INTO r FROM app_core.issue_email_session('10000000-0000-4000-8000-000000000011', 0, pg_temp.d('e'),
    now() + interval '30 days', pg_temp.d('a'));
  IF r.user_id <> v_g1 OR r.guest_outcome IS DISTINCT FROM 'claimed' THEN RAISE EXCEPTION 'claim wrong: %', r; END IF;
  IF r.created_at < now() - interval '1 minute' THEN RAISE EXCEPTION 'registration time not reset'; END IF;
  IF EXISTS (SELECT 1 FROM app_core.read_product_session(pg_temp.d('a'))) THEN RAISE EXCEPTION 'claimed guest session still valid'; END IF;
  SELECT * INTO r FROM app_core.read_product_session(pg_temp.d('e'));
  IF r.method <> 'email' OR r.user_id <> v_g1 THEN RAISE EXCEPTION 'claimed email session wrong'; END IF;
  IF (SELECT count(*) FROM experience.chat_history WHERE user_id = v_g1) <> 2 THEN RAISE EXCEPTION 'claimed chats changed'; END IF;
  IF NOT EXISTS (SELECT 1 FROM app_core.guest_identities WHERE user_id = v_g1 AND claimed_by = v_g1 AND claimed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'claim not recorded';
  END IF;

  -- 老账号搬迁：先有账号，再带游客登录；对话与快照搬过去，钱包不动。
  SELECT * INTO r FROM app_core.issue_email_session('10000000-0000-4000-8000-000000000012', 0, pg_temp.d('f'), now() + interval '30 days');
  v_acct := r.user_id;
  IF r.guest_outcome IS NOT NULL THEN RAISE EXCEPTION 'plain login reported guest outcome'; END IF;
  SELECT u.created_at INTO v_before FROM app_core.users u WHERE u.id = v_acct;
  SELECT * INTO r FROM app_core.issue_email_session('10000000-0000-4000-8000-000000000012', 0, pg_temp.d('1'),
    now() + interval '30 days', pg_temp.d('b'));
  IF r.user_id <> v_acct OR r.guest_outcome IS DISTINCT FROM 'merged' THEN RAISE EXCEPTION 'merge wrong: %', r; END IF;
  IF (SELECT u.created_at FROM app_core.users u WHERE u.id = v_acct) <> v_before THEN RAISE EXCEPTION 'existing account time changed'; END IF;
  SELECT count(*) INTO v_n FROM experience.chat_sessions WHERE user_id = v_acct;
  IF v_n <> 1 OR EXISTS (SELECT 1 FROM experience.chat_history WHERE user_id = v_g2)
     OR EXISTS (SELECT 1 FROM experience.chat_memory_snapshots WHERE user_id = v_g2)
     OR EXISTS (SELECT 1 FROM experience.chat_status_snapshots WHERE user_id = v_g2) THEN
    RAISE EXCEPTION 'merge left rows behind';
  END IF;
  IF EXISTS (SELECT 1 FROM app_core.read_product_session(pg_temp.d('b'))) THEN RAISE EXCEPTION 'merged guest session still valid'; END IF;

  -- 重放已认领游客：普通登录，不再认领/搬迁。
  SELECT * INTO r FROM app_core.issue_email_session('10000000-0000-4000-8000-000000000012', 0, pg_temp.d('2'),
    now() + interval '30 days', pg_temp.d('b'));
  IF r.guest_outcome IS NOT NULL OR r.user_id <> v_acct THEN RAISE EXCEPTION 'replayed guest claimed again'; END IF;
  -- 无效摘要与非游客会话摘要都被忽略。
  SELECT * INTO r FROM app_core.issue_email_session('10000000-0000-4000-8000-000000000012', 0, pg_temp.d('3'),
    now() + interval '30 days', 'not-a-digest');
  IF r.guest_outcome IS NOT NULL THEN RAISE EXCEPTION 'invalid digest used'; END IF;
  SELECT * INTO r FROM app_core.issue_email_session('10000000-0000-4000-8000-000000000012', 0, pg_temp.d('4'),
    now() + interval '30 days', pg_temp.d('e'));
  IF r.guest_outcome IS NOT NULL THEN RAISE EXCEPTION 'email session treated as guest'; END IF;

  -- 约束：游客会话不能带 subject。
  BEGIN
    INSERT INTO app_core.auth_sessions(digest, user_id, subject, credential_version, expires_at, method)
      VALUES (pg_temp.d('5'), v_g1, '10000000-0000-4000-8000-000000000011', 0, now() + interval '1 day', 'guest');
    RAISE EXCEPTION 'guest session with subject accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  -- 权限与安全属性。
  FOREACH f IN ARRAY ARRAY['app_core.issue_guest_session(text,timestamptz,integer)'::regprocedure,
    'app_core.issue_email_session(uuid,integer,text,timestamptz,text)'::regprocedure,
    'app_core.read_product_session(text)'::regprocedure] LOOP
    IF has_function_privilege('anon', f, 'execute') OR has_function_privilege('authenticated', f, 'execute')
       OR NOT has_function_privilege('service_role', f, 'execute') THEN RAISE EXCEPTION '% grants wrong', f; END IF;
    IF NOT (SELECT prosecdef FROM pg_proc WHERE oid = f)
       OR NOT (SELECT 'search_path=pg_catalog' = ANY(proconfig) FROM pg_proc WHERE oid = f) THEN
      RAISE EXCEPTION '% lost SECURITY DEFINER / search_path', f;
    END IF;
  END LOOP;
  IF has_function_privilege('service_role', 'experience.move_guest_conversations(uuid,uuid)', 'execute') THEN
    RAISE EXCEPTION 'move function exposed';
  END IF;
  IF to_regprocedure('app_core.issue_email_session(uuid,integer,text,timestamptz)') IS NOT NULL
     AND (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
          WHERE n.nspname = 'app_core' AND p.proname = 'issue_email_session') <> 1 THEN
    RAISE EXCEPTION 'old issue_email_session overload left behind';
  END IF;
  IF has_table_privilege('service_role', 'app_core.guest_identities', 'select') THEN RAISE EXCEPTION 'guest table exposed'; END IF;
END $t$;
SQL
echo "web guest chat migration rehearsal passed"
