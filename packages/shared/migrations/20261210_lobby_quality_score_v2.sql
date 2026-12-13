-- 20261210_lobby_quality_score_v2.sql
-- domain: features + analytics + admin (character quality score v2 & weekly confidence elimination)
--
-- Purpose:
--   1. Extend features.lobby_ranking_scores with qualified-v2 derived columns (n_eff, exposure_n_eff,
--      score_sd, attraction_score, depth_score, value_score, below_median_prob, is_unattended, anchor_version).
--   2. Create features.lobby_quality_weekly_snapshots to record per-week card quality & cumulative
--      veteran evidence so weekly elimination requires 2 consecutive qualifying weeks with fresh evidence.
--   3. Create analytics.lobby_elimination_candidates view for semi-automated weekly review.
--   4. Extend admin.validate_lobby_ranking_params(jsonb) (guarded by exact upstream md5) to validate
--      optional quality_v2 configuration object while keeping existing configs valid.
--
-- Execution order: TEST -> Production -> Backend deploy.
-- Rollback:
--   DROP VIEW IF EXISTS analytics.lobby_elimination_candidates;
--   DROP TABLE IF EXISTS features.lobby_quality_weekly_snapshots;
--   Restore admin.validate_lobby_ranking_params(jsonb) from 088_lobby_ranking_params_config.sql;
--   Retain additive nullable/default columns on features.lobby_ranking_scores during backend revert.

DO $migration$
DECLARE
  v_fn_src text;
  v_fn_md5 text;
BEGIN
  PERFORM set_config('lock_timeout', '3s', true);
  PERFORM set_config('statement_timeout', '30s', true);

  IF to_regclass('features.lobby_ranking_scores') IS NULL THEN
    RAISE EXCEPTION 'Missing table features.lobby_ranking_scores';
  END IF;

  IF to_regprocedure('admin.validate_lobby_ranking_params(jsonb)') IS NULL THEN
    RAISE EXCEPTION 'Missing function admin.validate_lobby_ranking_params(jsonb)';
  END IF;

  v_fn_src := pg_get_functiondef('admin.validate_lobby_ranking_params(jsonb)'::regprocedure);
  v_fn_md5 := md5(replace(v_fn_src, E'\r', ''));
  IF position('quality_v2' IN v_fn_src) = 0 AND v_fn_md5 <> 'eba33bd85be65527073a0e4a7131bd6d' THEN
    RAISE EXCEPTION 'admin.validate_lobby_ranking_params md5 mismatch before v2 upgrade: got %', v_fn_md5;
  END IF;

  ALTER TABLE features.lobby_ranking_scores
    ADD COLUMN IF NOT EXISTS n_eff numeric NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS exposure_n_eff numeric NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS score_sd numeric,
    ADD COLUMN IF NOT EXISTS attraction_score numeric,
    ADD COLUMN IF NOT EXISTS depth_score numeric,
    ADD COLUMN IF NOT EXISTS value_score numeric,
    ADD COLUMN IF NOT EXISTS below_median_prob numeric,
    ADD COLUMN IF NOT EXISTS is_unattended boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS anchor_version text;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'features.lobby_ranking_scores'::regclass
      AND conname = 'lobby_ranking_scores_v2_bounds_check'
  ) THEN
    ALTER TABLE features.lobby_ranking_scores
      ADD CONSTRAINT lobby_ranking_scores_v2_bounds_check CHECK (
        n_eff >= 0
        AND exposure_n_eff >= 0
        AND (score_sd IS NULL OR score_sd >= 0)
        AND (attraction_score IS NULL OR (attraction_score >= 0 AND attraction_score <= 100))
        AND (depth_score IS NULL OR (depth_score >= 0 AND depth_score <= 100))
        AND (value_score IS NULL OR (value_score >= 0 AND value_score <= 100))
        AND (below_median_prob IS NULL OR (below_median_prob >= 0 AND below_median_prob <= 1))
      );
  END IF;

  COMMENT ON COLUMN features.lobby_ranking_scores.n_eff IS
    'Time-decayed and version-weighted effective veteran talker count in the v2 scoring window';
  COMMENT ON COLUMN features.lobby_ranking_scores.exposure_n_eff IS
    'Time-decayed effective veteran exposure count in the v2 scoring window';
  COMMENT ON COLUMN features.lobby_ranking_scores.score_sd IS
    'Posterior standard deviation of the 0-100 v2 quality score';
  COMMENT ON COLUMN features.lobby_ranking_scores.attraction_score IS
    'Stage 1 (0-100): veteran exposure-to-talk and room-to-talk score';
  COMMENT ON COLUMN features.lobby_ranking_scores.depth_score IS
    'Stage 2 (0-100): 5-turn survival, 20-turn deep rate, log120 depth, and 7d cross-day return score';
  COMMENT ON COLUMN features.lobby_ranking_scores.value_score IS
    'Stage 3 (0-100): veteran favorite rate and >=3 charged-turn engagement score';
  COMMENT ON COLUMN features.lobby_ranking_scores.below_median_prob IS
    'Posterior probability P(true score < median threshold), used for weekly elimination review';
  COMMENT ON COLUMN features.lobby_ranking_scores.is_unattended IS
    'True when veteran weighted exposure >= threshold yet 90% upper bound of open rate < 1%';
  COMMENT ON COLUMN features.lobby_ranking_scores.anchor_version IS
    'Frozen physical anchor calibration version used to compute qualified-v2 score';

  CREATE TABLE IF NOT EXISTS features.lobby_quality_weekly_snapshots (
    week_start_date date NOT NULL,
    character_id uuid NOT NULL,
    n_c integer NOT NULL,
    n_eff numeric NOT NULL,
    exposure_n_eff numeric NOT NULL,
    cumulative_vet_evidence bigint NOT NULL,
    score numeric NOT NULL,
    score_sd numeric NOT NULL,
    attraction_score numeric NOT NULL,
    depth_score numeric NOT NULL,
    value_score numeric NOT NULL,
    below_median_prob numeric NOT NULL,
    is_low_candidate boolean NOT NULL,
    is_unattended boolean NOT NULL,
    anchor_version text NOT NULL,
    evaluated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT lobby_quality_weekly_snapshots_pkey PRIMARY KEY (week_start_date, character_id),
    CONSTRAINT lobby_quality_weekly_snapshots_character_fkey FOREIGN KEY (character_id)
      REFERENCES app_core.characters(id) ON DELETE CASCADE,
    CONSTRAINT lobby_quality_weekly_snapshots_bounds_check CHECK (
      n_c >= 0
      AND n_eff >= 0
      AND exposure_n_eff >= 0
      AND cumulative_vet_evidence >= 0
      AND score >= 0 AND score <= 100
      AND score_sd >= 0
      AND attraction_score >= 0 AND attraction_score <= 100
      AND depth_score >= 0 AND depth_score <= 100
      AND value_score >= 0 AND value_score <= 100
      AND below_median_prob >= 0 AND below_median_prob <= 1
    )
  );

  CREATE INDEX IF NOT EXISTS lobby_quality_weekly_snapshots_character_idx
    ON features.lobby_quality_weekly_snapshots(character_id, week_start_date DESC);

  COMMENT ON TABLE features.lobby_quality_weekly_snapshots IS
    'Per-Shanghai-ISO-week card quality v2 snapshot and cumulative veteran evidence count for consecutive-week elimination confirmation';
  COMMENT ON COLUMN features.lobby_quality_weekly_snapshots.cumulative_vet_evidence IS
    'Monotonic all-time veteran exposure + room + talker count; ensures consecutive-week elimination observed fresh evidence';

  ALTER TABLE features.lobby_quality_weekly_snapshots ENABLE ROW LEVEL SECURITY;
  REVOKE ALL ON features.lobby_quality_weekly_snapshots FROM PUBLIC, anon, authenticated;
  GRANT SELECT, INSERT, UPDATE, DELETE ON features.lobby_quality_weekly_snapshots TO service_role;

  CREATE OR REPLACE VIEW analytics.lobby_elimination_candidates AS
  WITH weeks AS (
    SELECT date_trunc('week', (now() AT TIME ZONE 'Asia/Shanghai'))::date AS curr_week
  )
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
    (
      COALESCE(curr.is_low_candidate, false)
      AND COALESCE(prev.is_low_candidate, false)
      AND COALESCE(curr.cumulative_vet_evidence > prev.cumulative_vet_evidence, false)
    ) AS is_elimination_candidate,
    s.is_unattended,
    s.anchor_version,
    s.computed_at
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
    AND s.quality_version = 'qualified-v2';

  COMMENT ON VIEW analytics.lobby_elimination_candidates IS
    'Read-only weekly review view of discoverable cards evaluated by qualified-v2, flagging 2-week consecutive P(score<45)>=85% candidates with new evidence';

  REVOKE ALL ON analytics.lobby_elimination_candidates FROM PUBLIC, anon, authenticated;
  GRANT SELECT ON analytics.lobby_elimination_candidates TO service_role;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'first_token_metrics_reader') THEN
    GRANT SELECT ON analytics.lobby_elimination_candidates TO first_token_metrics_reader;
  END IF;

  EXECUTE $fn_ddl$
  CREATE OR REPLACE FUNCTION admin.validate_lobby_ranking_params(p_value jsonb)
   RETURNS void
   LANGUAGE plpgsql
   IMMUTABLE
   SET search_path TO 'pg_catalog'
  AS $function$
  DECLARE
    v_specs JSONB := jsonb_build_array(
      jsonb_build_array('window_days', 1, 365, 1),
      jsonb_build_array('turn_cap', 1, 1000, 1),
      jsonb_build_array('session_gap_minutes', 1, 1440, 1),
      jsonb_build_array('return_window_hours', 1, 720, 1),
      jsonb_build_array('d30_weight', 0, 1, 0),
      jsonb_build_array('r48_weight', 0, 1, 0),
      jsonb_build_array('d30_prior_weight', 0, 100000, 0),
      jsonb_build_array('min_users', 1, 1000000, 1),
      jsonb_build_array('r48_full_trust_sample', 1, 1000000, 1),
      jsonb_build_array('neutral_norm', 0, 1, 0),
      jsonb_build_array('norm_percentile_low', 0, 1, 0),
      jsonb_build_array('norm_percentile_high', 0, 1, 0)
    );
    v_v2_specs JSONB := jsonb_build_array(
      jsonb_build_array('window_days', 14, 365, 1),
      jsonb_build_array('half_life_days', 7, 365, 0),
      jsonb_build_array('prior_version_weight', 0.1, 1, 0),
      jsonb_build_array('log_turn_cap', 20, 1000, 1),
      jsonb_build_array('return_observation_days', 2, 30, 1),
      jsonb_build_array('stardust_min_charged_turns', 1, 50, 1),
      jsonb_build_array('min_effective_users', 1, 10000, 0),
      jsonb_build_array('attraction_weight', 0, 1, 0),
      jsonb_build_array('depth_weight', 0, 1, 0),
      jsonb_build_array('value_weight', 0, 1, 0),
      jsonb_build_array('elimination_min_n_eff', 1, 10000, 0),
      jsonb_build_array('elimination_median_score', 1, 99, 0),
      jsonb_build_array('elimination_min_below_prob', 0.5, 0.999, 0),
      jsonb_build_array('niche_protect_depth_score', 0, 100, 0),
      jsonb_build_array('unattended_min_exposure_n_eff', 10, 100000, 0),
      jsonb_build_array('unattended_max_open_rate_upper90', 0.0001, 0.5, 0)
    );
    v_anchor_keys TEXT[] := ARRAY[
      'exposure_open', 'room_open', 'survive_5', 'deep_20',
      'log_depth', 'return_7d', 'favorite', 'stardust'
    ];
    v_spec JSONB;
    v_name TEXT;
    v_num NUMERIC;
    v_lookback NUMERIC;
    v_qv2 JSONB;
    v_anchors JSONB;
    v_anchor JSONB;
    v_akey TEXT;
  BEGIN
    IF p_value IS NULL OR jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'lobby_ranking_params must be a JSON object'
        USING ERRCODE = '22023';
    END IF;

    FOR v_spec IN SELECT value FROM jsonb_array_elements(v_specs)
    LOOP
      v_name := v_spec ->> 0;
      IF jsonb_typeof(p_value -> v_name) IS DISTINCT FROM 'number' THEN
        RAISE EXCEPTION 'lobby_ranking_params.% must be a number', v_name
          USING ERRCODE = '22023';
      END IF;
      v_num := (p_value ->> v_name)::NUMERIC;
      IF v_num < (v_spec ->> 1)::NUMERIC OR v_num > (v_spec ->> 2)::NUMERIC THEN
        RAISE EXCEPTION 'lobby_ranking_params.% must be between % and %',
          v_name, v_spec ->> 1, v_spec ->> 2
          USING ERRCODE = '22023';
      END IF;
      IF (v_spec ->> 3)::INT = 1 AND v_num <> trunc(v_num) THEN
        RAISE EXCEPTION 'lobby_ranking_params.% must be an integer', v_name
          USING ERRCODE = '22023';
      END IF;
    END LOOP;

    IF NOT p_value ? 'first_touch_lookback_days' THEN
      RAISE EXCEPTION 'lobby_ranking_params.first_touch_lookback_days is required (use null for unlimited)'
        USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(p_value -> 'first_touch_lookback_days') NOT IN ('number', 'null') THEN
      RAISE EXCEPTION 'lobby_ranking_params.first_touch_lookback_days must be a number or null'
        USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(p_value -> 'first_touch_lookback_days') = 'number' THEN
      v_lookback := (p_value ->> 'first_touch_lookback_days')::NUMERIC;
      IF v_lookback < 1 OR v_lookback > 3650 OR v_lookback <> trunc(v_lookback) THEN
        RAISE EXCEPTION 'lobby_ranking_params.first_touch_lookback_days must be an integer between 1 and 3650'
          USING ERRCODE = '22023';
      END IF;
    END IF;

    IF abs((p_value ->> 'd30_weight')::NUMERIC + (p_value ->> 'r48_weight')::NUMERIC - 1) > 0.000001 THEN
      RAISE EXCEPTION 'lobby_ranking_params d30_weight + r48_weight must equal 1'
        USING ERRCODE = '22023';
    END IF;

    IF (p_value ->> 'norm_percentile_low')::NUMERIC >= (p_value ->> 'norm_percentile_high')::NUMERIC THEN
      RAISE EXCEPTION 'lobby_ranking_params norm_percentile_low must be less than norm_percentile_high'
        USING ERRCODE = '22023';
    END IF;

    IF p_value ? 'quality_v2' AND jsonb_typeof(p_value -> 'quality_v2') IS DISTINCT FROM 'null' THEN
      v_qv2 := p_value -> 'quality_v2';
      IF jsonb_typeof(v_qv2) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'lobby_ranking_params.quality_v2 must be an object'
          USING ERRCODE = '22023';
      END IF;
      IF jsonb_typeof(v_qv2 -> 'anchor_version') IS DISTINCT FROM 'string'
         OR length(btrim(v_qv2 ->> 'anchor_version')) NOT BETWEEN 1 AND 64 THEN
        RAISE EXCEPTION 'lobby_ranking_params.quality_v2.anchor_version must be a non-empty string'
          USING ERRCODE = '22023';
      END IF;
      FOR v_spec IN SELECT value FROM jsonb_array_elements(v_v2_specs)
      LOOP
        v_name := v_spec ->> 0;
        IF jsonb_typeof(v_qv2 -> v_name) IS DISTINCT FROM 'number' THEN
          RAISE EXCEPTION 'lobby_ranking_params.quality_v2.% must be a number', v_name
            USING ERRCODE = '22023';
        END IF;
        v_num := (v_qv2 ->> v_name)::NUMERIC;
        IF v_num < (v_spec ->> 1)::NUMERIC OR v_num > (v_spec ->> 2)::NUMERIC THEN
          RAISE EXCEPTION 'lobby_ranking_params.quality_v2.% out of range', v_name
            USING ERRCODE = '22023';
        END IF;
        IF (v_spec ->> 3)::INT = 1 AND v_num <> trunc(v_num) THEN
          RAISE EXCEPTION 'lobby_ranking_params.quality_v2.% must be an integer', v_name
            USING ERRCODE = '22023';
        END IF;
      END LOOP;
      IF abs(
        (v_qv2 ->> 'attraction_weight')::NUMERIC +
        (v_qv2 ->> 'depth_weight')::NUMERIC +
        (v_qv2 ->> 'value_weight')::NUMERIC - 1
      ) > 0.000001 THEN
        RAISE EXCEPTION 'lobby_ranking_params.quality_v2 stage weights must sum to 1'
          USING ERRCODE = '22023';
      END IF;
      v_anchors := v_qv2 -> 'anchors';
      IF jsonb_typeof(v_anchors) IS DISTINCT FROM 'object' THEN
        RAISE EXCEPTION 'lobby_ranking_params.quality_v2.anchors must be an object'
          USING ERRCODE = '22023';
      END IF;
      FOREACH v_akey IN ARRAY v_anchor_keys
      LOOP
        v_anchor := v_anchors -> v_akey;
        IF jsonb_typeof(v_anchor) IS DISTINCT FROM 'object'
           OR jsonb_typeof(v_anchor -> 'low') IS DISTINCT FROM 'number'
           OR jsonb_typeof(v_anchor -> 'high') IS DISTINCT FROM 'number'
           OR jsonb_typeof(v_anchor -> 'prior_strength') IS DISTINCT FROM 'number' THEN
          RAISE EXCEPTION 'Invalid anchor % in lobby_ranking_params.quality_v2', v_akey
            USING ERRCODE = '22023';
        END IF;
        IF (v_anchor ->> 'low')::NUMERIC < 0
           OR (v_anchor ->> 'high')::NUMERIC > 1
           OR (v_anchor ->> 'low')::NUMERIC >= (v_anchor ->> 'high')::NUMERIC
           OR (v_anchor ->> 'prior_strength')::NUMERIC < 0.1
           OR (v_anchor ->> 'prior_strength')::NUMERIC > 100000 THEN
          RAISE EXCEPTION 'Anchor bounds invalid for % in lobby_ranking_params.quality_v2', v_akey
            USING ERRCODE = '22023';
        END IF;
      END LOOP;
    END IF;
  END;
  $function$;
  $fn_ddl$;
END;
$migration$;
