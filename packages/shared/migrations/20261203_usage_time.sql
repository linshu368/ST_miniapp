-- Domain: ops（前台有效使用时长，看数用，非业务数据）+ analytics（Grafana 只读视图）
-- 任务：.trellis/tasks/12-03-usage-time/（用户 12-03：看老用户把时间花在哪些板块，决定往哪里发力；2 小时粒度；
--       分全部老用户 / 付费老用户两层，买 VIP 也算付费）。
--
-- 1. ops.usage_time_observations：用户 × 2 小时格（北京偶数点对齐）× 板块的有效使用秒数（单格封顶 7200）。
--    user_id 软引用 app_core.users.id，不建外键；保留 400 天，生产 pg_cron usage_time_observations_retention
--    每天 20:37 UTC（北京 04:37）清理；TEST 没有 pg_cron，只建函数。
-- 2. app_core.record_usage_time(用户, items)：后端 POST /api/telemetry/usage-time 调用，按服务端当前时间归格、原子累加。
--    SECURITY DEFINER，只授 service_role（ops 不暴露给 PostgREST，沿用 record_chat_prompt_snapshot 的写法）。
-- 3. analytics.usage_time_buckets（每格每板块一行，带中文板块名）与 analytics.usage_time_user_days
--    （每人每天一行，带老用户 / 付费判定），只授 service_role 与 first_token_metrics_reader（Grafana）。
--    老用户：注册满 14 天（北京日期差）且当天往前 7 天（含当天）至少 2 天有使用；
--    付费：billing.payment_orders 里 status = 'completed' 且 paid_at 不为空的最早一笔早于当天结束（星尘、VIP 都算）。
-- 体积：老用户约 100 多人/天，全体每天约 2–5 千行，一年约 200 万行以内。
--
-- Verify: bash scripts/test-usage-time-migration.sh
-- Release: TEST -> Production -> 后端 + 前端发布（后端调用前 RPC 必须已存在）。
-- Rollback: SELECT cron.unschedule('usage_time_observations_retention');
--   DROP VIEW analytics.usage_time_user_days; DROP VIEW analytics.usage_time_buckets;
--   DROP FUNCTION app_core.record_usage_time(uuid, jsonb);
--   DROP FUNCTION ops.cleanup_usage_time_observations(interval, integer, integer);
--   DROP TABLE ops.usage_time_observations;
--   （后端写入失败只记 warn、返回 503，前端静默丢弃，回滚顺序不限。）

CREATE TABLE IF NOT EXISTS ops.usage_time_observations (
  user_id uuid NOT NULL,
  bucket_start timestamptz NOT NULL,
  area text NOT NULL,
  seconds integer NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT usage_time_observations_pkey PRIMARY KEY (user_id, bucket_start, area),
  CONSTRAINT usage_time_observations_area_check CHECK (area ~ '^[a-z][a-z_]{0,31}$'),
  CONSTRAINT usage_time_observations_seconds_check CHECK (seconds BETWEEN 0 AND 7200),
  -- 2 小时格从 UTC 偶数点开始，也就是北京偶数点；一格只落在一个北京日。
  CONSTRAINT usage_time_observations_bucket_check CHECK (
    bucket_start = date_bin(interval '2 hours', bucket_start, timestamptz '2000-01-01 00:00:00+00'))
);
CREATE INDEX IF NOT EXISTS usage_time_observations_bucket_start_idx ON ops.usage_time_observations (bucket_start);
ALTER TABLE ops.usage_time_observations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON ops.usage_time_observations FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON TABLE ops.usage_time_observations IS
  '前台有效使用时长（O，看数用）：用户 × 2 小时格 × 板块的秒数。后端经 app_core.record_usage_time 累加；保留 400 天，pg_cron usage_time_observations_retention 每天清理。产品请求路径不读，Grafana 读 analytics.usage_time_* 视图。';
COMMENT ON COLUMN ops.usage_time_observations.user_id IS 'soft ref → app_core.users.id（ops 不建外键，按保留期删除）';
COMMENT ON COLUMN ops.usage_time_observations.bucket_start IS '2 小时格起点（UTC 偶数点 = 北京偶数点），按服务端收到上报的时间归格';
COMMENT ON COLUMN ops.usage_time_observations.area IS '板块 id（shared USAGE_AREAS）：页面可见且 2 分钟内有操作才计时';
COMMENT ON COLUMN ops.usage_time_observations.seconds IS '该格该板块累计有效秒数，封顶 7200';

CREATE OR REPLACE FUNCTION app_core.record_usage_time(p_user_id uuid, p_items jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $fn$
DECLARE
  v_bucket CONSTANT timestamptz := date_bin(interval '2 hours', now(), timestamptz '2000-01-01 00:00:00+00');
  v_rows integer;
BEGIN
  IF p_user_id IS NULL OR jsonb_typeof(p_items) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 16 THEN
    RAISE EXCEPTION 'Invalid usage time report' USING ERRCODE = '22023';
  END IF;
  -- CASE 包住转换：不合法的 seconds 先变成 0 再被区间拒绝，不让类型转换报出另一种错误。
  IF EXISTS (
       SELECT 1 FROM jsonb_array_elements(p_items) AS e(item)
       WHERE jsonb_typeof(e.item) IS DISTINCT FROM 'object'
          OR jsonb_typeof(e.item -> 'area') IS DISTINCT FROM 'string'
          OR (e.item ->> 'area') !~ '^[a-z][a-z_]{0,31}$'
          OR jsonb_typeof(e.item -> 'seconds') IS DISTINCT FROM 'number'
          OR (CASE WHEN (e.item ->> 'seconds') ~ '^[0-9]{1,3}$' THEN (e.item ->> 'seconds')::integer ELSE 0 END)
             NOT BETWEEN 1 AND 900)
     OR (SELECT count(*) <> count(DISTINCT e.item ->> 'area') FROM jsonb_array_elements(p_items) AS e(item)) THEN
    RAISE EXCEPTION 'Invalid usage time report' USING ERRCODE = '22023';
  END IF;
  -- 按板块排序写入：同一用户两条并发上报以相同顺序取行锁，不互相死锁。
  INSERT INTO ops.usage_time_observations AS o (user_id, bucket_start, area, seconds)
  SELECT p_user_id, v_bucket, e.item ->> 'area', (e.item ->> 'seconds')::integer
  FROM jsonb_array_elements(p_items) AS e(item)
  ORDER BY e.item ->> 'area'
  ON CONFLICT (user_id, bucket_start, area) DO UPDATE
    SET seconds = least(o.seconds + EXCLUDED.seconds, 7200), updated_at = now();
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows;
END
$fn$;
REVOKE ALL ON FUNCTION app_core.record_usage_time(uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_core.record_usage_time(uuid, jsonb) TO service_role;
COMMENT ON FUNCTION app_core.record_usage_time(uuid, jsonb) IS
  '累加前台有效使用时长（ops.usage_time_observations）：items = [{area, seconds 1–900}]，按服务端当前时间归 2 小时格，单格封顶 7200 秒。非业务、失败不影响产品。';

CREATE OR REPLACE FUNCTION ops.cleanup_usage_time_observations(
  p_keep interval DEFAULT interval '400 days',
  p_batch integer DEFAULT 5000,
  p_max_batches integer DEFAULT 20
) RETURNS bigint
LANGUAGE plpgsql
SET search_path TO 'pg_catalog'
AS $fn$
DECLARE
  v_cut CONSTANT timestamptz := now() - p_keep;
  v_batch CONSTANT integer := least(greatest(COALESCE(p_batch, 5000), 1), 50000);
  v_total bigint := 0;
  v_n bigint;
BEGIN
  IF p_keep IS NULL OR p_keep < interval '30 days' THEN
    RAISE EXCEPTION 'usage time retention must be at least 30 days' USING ERRCODE = '22023';
  END IF;
  FOR i IN 1 .. least(greatest(COALESCE(p_max_batches, 20), 1), 1000) LOOP
    DELETE FROM ops.usage_time_observations
    WHERE (user_id, bucket_start, area) IN (
      SELECT s.user_id, s.bucket_start, s.area FROM ops.usage_time_observations s
      WHERE s.bucket_start < v_cut
      ORDER BY s.bucket_start
      LIMIT v_batch);
    GET DIAGNOSTICS v_n = ROW_COUNT;
    v_total := v_total + v_n;
    EXIT WHEN v_n < v_batch;
  END LOOP;
  RETURN v_total;
END
$fn$;
REVOKE ALL ON FUNCTION ops.cleanup_usage_time_observations(interval, integer, integer)
  FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON FUNCTION ops.cleanup_usage_time_observations(interval, integer, integer) IS
  '删超过保留期的使用时长（按 bucket_start，分批），返回删除行数。生产 pg_cron usage_time_observations_retention 每天调用。';

CREATE OR REPLACE VIEW analytics.usage_time_buckets AS
SELECT
  o.bucket_start,
  (o.bucket_start AT TIME ZONE 'Asia/Shanghai')::date AS day,
  o.user_id,
  o.area,
  CASE o.area
    WHEN 'chat' THEN '对话'
    WHEN 'chat_list' THEN '对话列表'
    WHEN 'lobby' THEN '角色大厅'
    WHEN 'wishes' THEN '心愿墙'
    WHEN 'novel_read' THEN '小说阅读'
    WHEN 'novel_store' THEN '小说书城'
    WHEN 'image' THEN '图片广场'
    WHEN 'creation' THEN '角色卡创作'
    WHEN 'recharge' THEN '充值与 VIP'
    WHEN 'profile' THEN '我的'
    WHEN 'other' THEN '其他页面'
    ELSE o.area
  END AS area_label,
  o.seconds
FROM ops.usage_time_observations o;
COMMENT ON VIEW analytics.usage_time_buckets IS
  'Grafana 读：前台有效使用时长，每用户 × 2 小时格（北京偶数点）× 板块一行；人群判定 join analytics.usage_time_user_days（user_id, day）。';

CREATE OR REPLACE VIEW analytics.usage_time_user_days AS
WITH daily AS (
  SELECT o.user_id, (o.bucket_start AT TIME ZONE 'Asia/Shanghai')::date AS day, sum(o.seconds)::integer AS seconds
  FROM ops.usage_time_observations o
  GROUP BY 1, 2
), windowed AS (
  SELECT d.user_id, d.day, d.seconds,
    count(*) OVER (PARTITION BY d.user_id ORDER BY d.day
                   RANGE BETWEEN interval '6 days' PRECEDING AND CURRENT ROW)::integer AS active_days_7d
  FROM daily d
), payers AS (
  SELECT p.user_id, min(p.paid_at) AS first_paid_at
  FROM billing.payment_orders p
  WHERE p.status = 'completed' AND p.paid_at IS NOT NULL
  GROUP BY p.user_id
)
SELECT
  w.user_id,
  w.day,
  w.seconds,
  w.active_days_7d,
  (u.created_at AT TIME ZONE 'Asia/Shanghai')::date AS registered_day,
  pay.first_paid_at,
  (w.day - (u.created_at AT TIME ZONE 'Asia/Shanghai')::date >= 14 AND w.active_days_7d >= 2) AS is_veteran,
  (pay.first_paid_at IS NOT NULL
    AND pay.first_paid_at < ((w.day + 1)::timestamp AT TIME ZONE 'Asia/Shanghai')) AS is_payer
FROM windowed w
JOIN app_core.users u ON u.id = w.user_id
LEFT JOIN payers pay ON pay.user_id = w.user_id;
COMMENT ON VIEW analytics.usage_time_user_days IS
  'Grafana 读：每用户每北京日一行（当天有使用才有行）。is_veteran = 注册满 14 天且当天往前 7 天（含）至少 2 天有使用；is_payer = 当天结束前有过完成的付费订单（星尘或 VIP）。';

REVOKE ALL ON analytics.usage_time_buckets, analytics.usage_time_user_days FROM PUBLIC, anon, authenticated;
GRANT SELECT ON analytics.usage_time_buckets, analytics.usage_time_user_days TO service_role;
DO $acl_view$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'first_token_metrics_reader') THEN
    EXECUTE 'GRANT SELECT ON analytics.usage_time_buckets, analytics.usage_time_user_days TO first_token_metrics_reader';
  END IF;
END
$acl_view$;

DO $cron$
BEGIN
  -- 两层 IF：PL/pgSQL 解析整个条件，没装 pg_cron 的库（TEST）不能在同一条件里提到 cron.job。
  IF to_regprocedure('cron.schedule(text,text,text)') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'usage_time_observations_retention') THEN
      -- 每天约数千行，每批 5000、最多 20 批足够；北京 04:37 低峰。
      PERFORM cron.schedule('usage_time_observations_retention', '37 20 * * *',
        $job$SET statement_timeout = '300s'; SET lock_timeout = '1s'; SELECT ops.cleanup_usage_time_observations(interval '400 days', 5000, 20);$job$);
    END IF;
  END IF;
END
$cron$;

NOTIFY pgrst, 'reload schema';
