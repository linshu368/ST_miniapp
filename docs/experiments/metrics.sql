-- 实验看数的统一口径，经验卡里的表格都用它算，新卡也用它，免得口径漂移。
-- 在 Grafana 的「ST TelegramBot Supabase」数据源里跑，把 key 换掉。一次一两个实验，多了会超时。
--
-- 全部从进组那一刻算起，分母是分到这组的所有人（包括一句没聊的）。
-- until：两组最后一次同时在进人的时间。放量之后新用户只进实验组，不能算进来；没放量过就填很晚的日期。
-- 轮数、留存只算进组满 7 天的人，付费、收入只算满 14 天的人，所以两处分母可能不同。
WITH p AS (
  SELECT '<实验 key>'::text AS key, '2099-01-01 00:00+08'::timestamptz AS until
),
o AS (
  SELECT e.*,
    e.assigned_at <= now() - interval '7 days' AS m7,
    e.assigned_at <= now() - interval '14 days' AS m14
  FROM analytics.experiment_user_outcomes e
  JOIN p ON e.experiment_key = p.key AND e.assigned_at <= p.until
)
SELECT
  variant,
  count(*) AS "进组人数",
  count(*) FILTER (WHERE m7) AS "满7天人数",
  count(*) FILTER (WHERE m7 AND post_rounds_7d >= 1) AS "7天内开过聊",
  count(*) FILTER (WHERE m7 AND post_rounds_72h >= 5) AS "72小时满5轮",
  count(*) FILTER (WHERE m7 AND post_rounds_72h >= 10) AS "72小时满10轮",
  count(*) FILTER (WHERE m7 AND post_rounds_72h >= 30) AS "72小时满30轮",
  count(*) FILTER (WHERE m7 AND post_d1_retained) AS "次日回来",
  count(*) FILTER (WHERE m7 AND post_d3_retained) AS "第3天回来",
  count(*) FILTER (WHERE m7 AND post_d7_retained) AS "第7天回来",
  count(*) FILTER (WHERE m14) AS "满14天人数",
  count(*) FILTER (WHERE m14 AND post_paid_14d) AS "14天付费人数",
  round(sum(post_revenue_14d_cents) FILTER (WHERE m14) / 100.0, 2) AS "14天收入（元）",
  max(post_revenue_14d_cents) FILTER (WHERE m14) / 100.0 AS "最大单人（元）"
FROM o
GROUP BY variant
ORDER BY variant;
