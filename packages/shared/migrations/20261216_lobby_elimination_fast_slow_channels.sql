-- 20261216_lobby_elimination_fast_slow_channels.sql
-- domain: analytics + admin (fast/slow dual-channel diagnostic candidate evaluation, zero cover discrimination)
--
-- Purpose:
--   1. Upgrade analytics.lobby_elimination_candidates without cover discrimination:
--      - Appends content_score = round((55 * depth_score + 25 * value_score) / 80, 2) measuring pure
--        in-room content quality (dialogue depth, return, favorite, stardust), never penalizing attractive covers.
--      - Appends elimination_channel ('fast' | 'slow' | 'watch' | NULL) as a read-only diagnostic reference
--        for manual review:
--          * 'fast'  (极差内容快通道参考): n_c >= 6 AND n_eff >= 5 AND depth_score < 18 AND content_score < 26
--                    AND below_median_prob >= 0.85 (severe in-room content collapse verified by >=6 distinct veterans).
--          * 'slow'  (一般低质慢通道参考): n_c >= 12 AND n_eff >= 8 AND depth_score < 42 AND content_score < 38
--                    AND consecutive 2 weeks low candidate (with n_c >= 15 or fresh veteran evidence between weeks).
--          * 'watch' (宽窗观察中): n_eff >= 6 AND depth_score < 45 AND (current_week_low OR content_score < 35).
--   2. Upgrade read-only admin.list_character_elimination_candidates(integer) to expose content_score and
--      elimination_channel, ordered by fast -> slow -> watch and ascending content_score.
--      Does NOT alter admin.eliminate_characters or impose fixed delisting reason templates.
--
-- Execution order: TEST -> Production -> CLI / Backend deploy.
-- Rollback: Re-apply 20261210_lobby_quality_score_v2.sql view section and 20261210_lobby_character_elimination_rpc.sql fn1.

DO $migration$
BEGIN
  PERFORM set_config('lock_timeout', '3s', true);
  PERFORM set_config('statement_timeout', '30s', true);

  IF to_regclass('features.lobby_ranking_scores') IS NULL
     OR to_regclass('features.lobby_quality_weekly_snapshots') IS NULL THEN
    RAISE EXCEPTION 'Missing prerequisite qualified-v2 tables';
  END IF;

  CREATE OR REPLACE VIEW analytics.lobby_elimination_candidates AS
  WITH weeks AS (
    SELECT date_trunc('week', (now() AT TIME ZONE 'Asia/Shanghai'))::date AS curr_week
  ),
  scored AS (
    SELECT
      c.id AS character_id,
      c.name AS character_name,
      l.sort_order,
      s.n_c,
      round(s.n_eff, 2) AS n_eff,
      round(s.exposure_n_eff, 1) AS exposure_n_eff,
      s.score,
      round(s.score_sd, 2) AS score_sd,
      s.attraction_score,
      s.depth_score,
      s.value_score,
      round(s.below_median_prob, 4) AS below_median_prob,
      COALESCE(curr.is_low_candidate, false) AS current_week_low,
      COALESCE(prev.is_low_candidate, false) AS prev_week_low,
      COALESCE(curr.cumulative_vet_evidence > prev.cumulative_vet_evidence, false) AS has_new_evidence,
      s.is_unattended,
      s.anchor_version,
      s.computed_at,
      round(((55.0 * s.depth_score + 25.0 * s.value_score) / 80.0)::numeric, 2) AS content_score,
      (
        s.n_c >= 6
        AND s.n_eff >= 5
        AND s.depth_score < 18
        AND ((55.0 * s.depth_score + 25.0 * s.value_score) / 80.0) < 26
        AND s.below_median_prob >= 0.85
      ) AS is_fast_channel,
      (
        s.n_c >= 12
        AND s.n_eff >= 8
        AND s.depth_score < 42
        AND ((55.0 * s.depth_score + 25.0 * s.value_score) / 80.0) < 38
        AND COALESCE(curr.is_low_candidate, false)
        AND COALESCE(prev.is_low_candidate, false)
        AND (
          s.n_c >= 15
          OR COALESCE(curr.cumulative_vet_evidence > prev.cumulative_vet_evidence, false)
        )
      ) AS is_slow_channel
    FROM app_core.characters c
    JOIN app_core.character_listings l ON l.character_id = c.id
    JOIN features.lobby_ranking_scores s ON s.character_id = c.id
    CROSS JOIN weeks w
    LEFT JOIN features.lobby_quality_weekly_snapshots curr
      ON curr.character_id = c.id AND curr.week_start_date = w.curr_week
    LEFT JOIN features.lobby_quality_weekly_snapshots prev
      ON prev.character_id = c.id AND prev.week_start_date = (w.curr_week - 7)
    WHERE NOT c.is_test
      AND app_core.can_discover_character(c.id)
      AND s.quality_version = 'qualified-v2'
  )
  SELECT
    character_id,
    character_name,
    sort_order,
    n_c,
    n_eff,
    exposure_n_eff,
    score,
    score_sd,
    attraction_score,
    depth_score,
    value_score,
    below_median_prob,
    current_week_low,
    prev_week_low,
    has_new_evidence,
    (is_fast_channel OR is_slow_channel) AS is_elimination_candidate,
    is_unattended,
    anchor_version,
    computed_at,
    content_score,
    CASE
      WHEN is_fast_channel THEN 'fast'::text
      WHEN is_slow_channel THEN 'slow'::text
      WHEN n_eff >= 6 AND depth_score < 45 AND (current_week_low OR content_score < 35) THEN 'watch'::text
      ELSE NULL
    END AS elimination_channel
  FROM scored;

  COMMENT ON VIEW analytics.lobby_elimination_candidates IS
    'Read-only review view of discoverable cards evaluated by qualified-v2 with pure in-room content_score and fast/slow dual-channel diagnostic classification';

  REVOKE ALL ON analytics.lobby_elimination_candidates FROM PUBLIC, anon, authenticated;
  GRANT SELECT ON analytics.lobby_elimination_candidates TO service_role;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'first_token_metrics_reader') THEN
    GRANT SELECT ON analytics.lobby_elimination_candidates TO first_token_metrics_reader;
  END IF;

  IF to_regclass('admin.admin_users') IS NOT NULL THEN

    EXECUTE $fn1$
    CREATE OR REPLACE FUNCTION admin.list_character_elimination_candidates(p_limit integer DEFAULT 20)
     RETURNS jsonb
     LANGUAGE plpgsql
     STABLE SECURITY DEFINER
     SET search_path TO 'pg_catalog'
    AS $function$
    DECLARE
      v_environment text := admin.current_environment();
      v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100);
      v_rows jsonb;
    BEGIN
      IF NOT admin.can_access_environment(v_environment) THEN
        RAISE EXCEPTION 'admin is not permitted to access current environment'
          USING ERRCODE = '42501';
      END IF;

      SELECT COALESCE(jsonb_agg(to_jsonb(q)), '[]'::jsonb)
        INTO v_rows
      FROM (
        SELECT
          e.character_id,
          e.character_name,
          (cr.character_id IS NOT NULL) AS is_ugc,
          CASE
            WHEN cr.character_id IS NOT NULL THEN 'ugc_to_private_and_notify'
            ELSE 'official_archive_delete'
          END AS planned_action,
          e.n_c,
          e.n_eff,
          e.exposure_n_eff,
          e.score,
          e.score_sd,
          e.attraction_score,
          e.depth_score,
          e.value_score,
          e.content_score,
          e.below_median_prob,
          e.current_week_low,
          e.prev_week_low,
          e.has_new_evidence,
          e.is_elimination_candidate,
          e.elimination_channel,
          e.is_unattended,
          e.anchor_version,
          e.computed_at
        FROM analytics.lobby_elimination_candidates e
        LEFT JOIN app_core.character_creations cr ON cr.character_id = e.character_id
        WHERE e.elimination_channel IS NOT NULL OR e.is_unattended
        ORDER BY
          CASE e.elimination_channel
            WHEN 'fast' THEN 0
            WHEN 'slow' THEN 1
            WHEN 'watch' THEN 2
            ELSE 3
          END ASC,
          e.content_score ASC,
          e.below_median_prob DESC,
          e.score ASC
        LIMIT v_limit
      ) q;

      RETURN v_rows;
    END;
    $function$;
    $fn1$;

    REVOKE ALL ON FUNCTION admin.list_character_elimination_candidates(integer) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION admin.list_character_elimination_candidates(integer) TO authenticated, service_role;
  END IF;
END;
$migration$;
