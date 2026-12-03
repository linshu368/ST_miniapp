#!/usr/bin/env bash
# 20261203_usage_time.sql on disposable PG17.
# Disposable container only (--network none). No remote URI or user data.
# Builds the minimal production shape (schemas, roles, app_core.users, billing.payment_orders), applies the
# migration twice and checks: accumulation and cap, validation rejects, grants, cohort flags, retention guard.
set -euo pipefail
task_root="$(cd "$(dirname "$0")/.." && pwd)"
task_container="st-usage-time-${RANDOM}-$$"
cleanup() { docker rm -f "$task_container" >/dev/null 2>&1 || true; }
trap cleanup EXIT
mig="$task_root/packages/shared/migrations/20261203_usage_time.sql"

docker run -d --rm --name "$task_container" --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for _ in $(seq 1 30); do
  if [[ "$(docker logs "$task_container" 2>&1)" == *'PostgreSQL init process complete'* ]] && docker exec "$task_container" pg_isready -U postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
psql_run=(docker exec -i "$task_container" psql -X -q -U postgres -v ON_ERROR_STOP=1)

"${psql_run[@]}" <<'SQL'
CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN;
CREATE ROLE first_token_metrics_reader NOLOGIN;
CREATE SCHEMA app_core; CREATE SCHEMA billing; CREATE SCHEMA ops; CREATE SCHEMA analytics;
GRANT USAGE ON SCHEMA app_core, analytics TO service_role;
GRANT USAGE ON SCHEMA analytics TO first_token_metrics_reader;
CREATE TABLE app_core.users (id uuid PRIMARY KEY, created_at timestamptz NOT NULL);
CREATE TABLE billing.payment_orders (id text PRIMARY KEY, user_id uuid, status text, paid_at timestamptz);
SQL

"${psql_run[@]}" < "$mig"
"${psql_run[@]}" < "$mig"   # 重跑无变化

"${psql_run[@]}" <<'SQL'
\set ON_ERROR_STOP 1
-- 老用户（注册 30 天，付过钱）、老用户未付费、新用户（注册 3 天）
INSERT INTO app_core.users VALUES
  ('00000000-0000-0000-0000-00000000000a', now() - interval '30 days'),
  ('00000000-0000-0000-0000-00000000000b', now() - interval '30 days'),
  ('00000000-0000-0000-0000-00000000000c', now() - interval '3 days');
INSERT INTO billing.payment_orders VALUES
  ('o1', '00000000-0000-0000-0000-00000000000a', 'completed', now() - interval '20 days'),
  ('o2', '00000000-0000-0000-0000-00000000000b', 'expired', NULL);

SET ROLE service_role;
SELECT app_core.record_usage_time('00000000-0000-0000-0000-00000000000a', '[{"area":"chat","seconds":60},{"area":"lobby","seconds":30}]');
SELECT app_core.record_usage_time('00000000-0000-0000-0000-00000000000a', '[{"area":"chat","seconds":45}]');
RESET ROLE;

DO $t$
DECLARE v integer;
BEGIN
  SELECT seconds INTO v FROM ops.usage_time_observations
  WHERE user_id = '00000000-0000-0000-0000-00000000000a' AND area = 'chat';
  IF v <> 105 THEN RAISE EXCEPTION 'accumulate: expected 105, got %', v; END IF;
  -- 封顶 7200
  UPDATE ops.usage_time_observations SET seconds = 7150 WHERE area = 'chat';
  PERFORM app_core.record_usage_time('00000000-0000-0000-0000-00000000000a', '[{"area":"chat","seconds":900}]');
  SELECT seconds INTO v FROM ops.usage_time_observations WHERE area = 'chat';
  IF v <> 7200 THEN RAISE EXCEPTION 'cap: expected 7200, got %', v; END IF;
END
$t$;

-- 非法输入全部拒绝且不写库
DO $t$
DECLARE
  bad text;
  before bigint;
  after bigint;
BEGIN
  SELECT count(*) INTO before FROM ops.usage_time_observations;
  FOREACH bad IN ARRAY ARRAY[
    '[]', '{}', '[1]', '[{"area":"Chat","seconds":10}]', '[{"area":"chat","seconds":0}]',
    '[{"area":"chat","seconds":901}]', '[{"area":"chat","seconds":1.5}]', '[{"area":"chat","seconds":"10"}]',
    '[{"area":"chat","seconds":10},{"area":"chat","seconds":5}]', '[{"seconds":10}]'
  ] LOOP
    BEGIN
      PERFORM app_core.record_usage_time('00000000-0000-0000-0000-00000000000b', bad::jsonb);
      RAISE EXCEPTION 'accepted invalid report %', bad;
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;
  END LOOP;
  BEGIN
    PERFORM app_core.record_usage_time(NULL, '[{"area":"chat","seconds":10}]');
    RAISE EXCEPTION 'accepted null user';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  SELECT count(*) INTO after FROM ops.usage_time_observations;
  IF after <> before THEN RAISE EXCEPTION 'invalid reports wrote rows'; END IF;
END
$t$;

-- 人群判定：A 今天和 3 天前有使用 → 老用户且付费；B 只今天 → 不算老用户；C 新用户
INSERT INTO ops.usage_time_observations (user_id, bucket_start, area, seconds) VALUES
  ('00000000-0000-0000-0000-00000000000a',
   date_bin(interval '2 hours', now() - interval '3 days', timestamptz '2000-01-01 00:00:00+00'), 'novel_read', 600),
  ('00000000-0000-0000-0000-00000000000b',
   date_bin(interval '2 hours', now(), timestamptz '2000-01-01 00:00:00+00'), 'chat', 300),
  ('00000000-0000-0000-0000-00000000000c',
   date_bin(interval '2 hours', now(), timestamptz '2000-01-01 00:00:00+00'), 'chat', 300),
  ('00000000-0000-0000-0000-00000000000c',
   date_bin(interval '2 hours', now() - interval '1 day', timestamptz '2000-01-01 00:00:00+00'), 'chat', 300);

SET ROLE first_token_metrics_reader;
DO $t$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM analytics.usage_time_user_days
           WHERE day = (now() AT TIME ZONE 'Asia/Shanghai')::date ORDER BY user_id LOOP
    IF r.user_id = '00000000-0000-0000-0000-00000000000a' AND NOT (r.is_veteran AND r.is_payer AND r.active_days_7d = 2) THEN
      RAISE EXCEPTION 'A cohort wrong: %', r;
    ELSIF r.user_id = '00000000-0000-0000-0000-00000000000b' AND (r.is_veteran OR r.is_payer) THEN
      RAISE EXCEPTION 'B cohort wrong: %', r;
    ELSIF r.user_id = '00000000-0000-0000-0000-00000000000c' AND r.is_veteran THEN
      RAISE EXCEPTION 'C cohort wrong: %', r;
    END IF;
  END LOOP;
  IF (SELECT count(*) FROM analytics.usage_time_buckets WHERE area_label = '对话') = 0 THEN
    RAISE EXCEPTION 'bucket view missing labels';
  END IF;
END
$t$;
RESET ROLE;

-- 读者不能直接读 ops、不能调写入函数；anon 读不了视图
DO $t$
BEGIN
  IF has_table_privilege('first_token_metrics_reader', 'ops.usage_time_observations', 'SELECT') THEN RAISE EXCEPTION 'reader reads ops'; END IF;
  IF has_function_privilege('first_token_metrics_reader', 'app_core.record_usage_time(uuid,jsonb)', 'EXECUTE') THEN RAISE EXCEPTION 'reader can write'; END IF;
  IF has_function_privilege('anon', 'app_core.record_usage_time(uuid,jsonb)', 'EXECUTE') THEN RAISE EXCEPTION 'anon can write'; END IF;
  IF has_table_privilege('anon', 'analytics.usage_time_buckets', 'SELECT') THEN RAISE EXCEPTION 'anon reads view'; END IF;
  IF has_function_privilege('service_role', 'ops.cleanup_usage_time_observations(interval,integer,integer)', 'EXECUTE') THEN RAISE EXCEPTION 'service_role can cleanup'; END IF;
END
$t$;

-- 保留期：过短拒绝；超期删、未超期留
DO $t$
DECLARE n bigint;
BEGIN
  BEGIN
    PERFORM ops.cleanup_usage_time_observations(interval '1 day');
    RAISE EXCEPTION 'accepted short retention';
  EXCEPTION WHEN invalid_parameter_value THEN NULL;
  END;
  INSERT INTO ops.usage_time_observations (user_id, bucket_start, area, seconds) VALUES
    ('00000000-0000-0000-0000-00000000000b', timestamptz '2024-01-01 00:00:00+00', 'chat', 10);
  n := ops.cleanup_usage_time_observations(interval '400 days', 1, 5);
  IF n <> 1 THEN RAISE EXCEPTION 'cleanup deleted % rows', n; END IF;
  IF (SELECT count(*) FROM ops.usage_time_observations) = 0 THEN RAISE EXCEPTION 'cleanup deleted fresh rows'; END IF;
END
$t$;
SQL

# 两个会话并发累加同一格同一板块：不丢更新
for _ in $(seq 1 20); do
  "${psql_run[@]}" -c "SELECT app_core.record_usage_time('00000000-0000-0000-0000-00000000000c', '[{\"area\":\"image\",\"seconds\":10},{\"area\":\"lobby\",\"seconds\":1}]')" >/dev/null &
  "${psql_run[@]}" -c "SELECT app_core.record_usage_time('00000000-0000-0000-0000-00000000000c', '[{\"area\":\"lobby\",\"seconds\":1},{\"area\":\"image\",\"seconds\":10}]')" >/dev/null &
done
wait
total="$("${psql_run[@]}" -tA -c "SELECT sum(seconds) FILTER (WHERE area='image') || ',' || sum(seconds) FILTER (WHERE area='lobby') FROM ops.usage_time_observations WHERE user_id='00000000-0000-0000-0000-00000000000c' AND bucket_start = date_bin(interval '2 hours', now(), timestamptz '2000-01-01 00:00:00+00')")"
[[ "$total" == "400,40" ]] || { echo "concurrent accumulate: expected 400,40 got $total"; exit 1; }

echo "usage time migration: ok"
