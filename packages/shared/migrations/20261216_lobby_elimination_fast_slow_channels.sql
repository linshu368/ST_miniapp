-- 20261216_lobby_elimination_fast_slow_channels.sql
-- domain: analytics + admin (fast/slow dual-channel elimination candidate evaluation + fixed delisting reason wording)
--
-- Purpose:
--   1. Upgrade analytics.lobby_elimination_candidates without cover discrimination:
--      - Appends content_score = round((55 * depth_score + 25 * value_score) / 80, 2) measuring pure
--        in-room content quality (dialogue depth, return, favorite, stardust), never penalizing attractive covers.
--      - Appends elimination_channel ('fast' | 'slow' | 'watch' | NULL):
--          * 'fast'  (极差内容快通道): n_c >= 6 AND n_eff >= 5 AND depth_score < 18 AND content_score < 26
--                    AND below_median_prob >= 0.85 (severe in-room content collapse verified by >=6 distinct veterans).
--          * 'slow'  (一般低质慢通道): n_c >= 12 AND n_eff >= 8 AND depth_score < 42 AND content_score < 38
--                    AND consecutive 2 weeks low candidate (with n_c >= 15 or fresh veteran evidence between weeks).
--          * 'watch' (宽窗观察中): n_eff >= 6 AND depth_score < 45 AND (current_week_low OR content_score < 35),
--                    not yet eligible for delisting.
--   2. Upgrade admin.list_character_elimination_candidates(integer) to expose content_score and elimination_channel,
--      ordered by fast -> slow -> watch and ascending content_score.
--   3. Upgrade admin.eliminate_characters(uuid[]) with unified fixed delisting reason wording in creator
--      notifications (features.notifications) and admin.audit_logs.
--
-- Execution order: TEST -> Production -> CLI / Backend deploy.
-- Rollback: Re-apply 20261210_lobby_quality_score_v2.sql view section and 20261210_lobby_character_elimination_rpc.sql.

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
    'Read-only review view of discoverable cards evaluated by qualified-v2 with pure in-room content_score and fast/slow dual-channel elimination classification';

  REVOKE ALL ON analytics.lobby_elimination_candidates FROM PUBLIC, anon, authenticated;
  GRANT SELECT ON analytics.lobby_elimination_candidates TO service_role;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'first_token_metrics_reader') THEN
    GRANT SELECT ON analytics.lobby_elimination_candidates TO first_token_metrics_reader;
  END IF;

  IF to_regclass('admin.admin_users') IS NOT NULL
     AND to_regclass('features.notifications') IS NOT NULL THEN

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

    EXECUTE $fn2$
    CREATE OR REPLACE FUNCTION admin.eliminate_characters(p_character_ids uuid[])
     RETURNS jsonb
     LANGUAGE plpgsql
     VOLATILE SECURITY DEFINER
     SET search_path TO 'pg_catalog'
    AS $function$
    DECLARE
      v_actor admin.admin_users%ROWTYPE;
      v_environment text := admin.current_environment();
      v_fixed_reason constant text := '经多位老玩家实际体验检验，角色卡进房后的有效对话深度与跨日回访留存未达到大厅公开展示标准';
      v_ids uuid[];
      v_missing uuid[];
      v_char_id uuid;
      v_card app_core.characters%ROWTYPE;
      v_listing app_core.character_listings%ROWTYPE;
      v_creation app_core.character_creations%ROWTYPE;
      v_has_creation boolean;
      v_card_title text;
      v_notified boolean;
      v_listing_changed boolean := false;
      v_version integer;
      v_listed uuid[];
      v_delisted uuid[];
      v_deleted uuid[];
      v_items jsonb := '[]'::jsonb;
    BEGIN
      SELECT actor.* INTO v_actor
      FROM admin.admin_users AS actor
      WHERE actor.user_id = auth.uid();

      IF NOT FOUND OR v_actor.role NOT IN ('owner', 'operator')
         OR NOT admin.can_access_environment(v_environment) THEN
        RAISE EXCEPTION 'operator access required' USING ERRCODE = '42501';
      END IF;

      SELECT COALESCE(array_agg(u.id ORDER BY u.ord), '{}')
        INTO v_ids
      FROM (
        SELECT DISTINCT ON (item.id) item.id, item.ord
        FROM unnest(COALESCE(p_character_ids, '{}')) WITH ORDINALITY AS item(id, ord)
        WHERE item.id IS NOT NULL
        ORDER BY item.id, item.ord
      ) u;

      IF cardinality(v_ids) = 0 OR cardinality(v_ids) > 50 THEN
        RAISE EXCEPTION 'eliminate_characters requires between 1 and 50 character IDs'
          USING ERRCODE = '22023';
      END IF;

      PERFORM pg_advisory_xact_lock(hashtext('admin.character_layout:' || v_environment));

      IF EXISTS (
        SELECT 1 FROM admin.character_layout_drafts AS draft
        WHERE draft.environment = v_environment AND draft.status = 'draft'
      ) THEN
        RAISE EXCEPTION 'discard or publish the active character layout draft before eliminating characters'
          USING ERRCODE = '55000';
      END IF;

      SELECT COALESCE(array_agg(req.id), '{}')
        INTO v_missing
      FROM unnest(v_ids) AS req(id)
      WHERE NOT EXISTS (
        SELECT 1 FROM app_core.characters c WHERE c.id = req.id AND NOT c.is_test
      );

      IF cardinality(v_missing) > 0 THEN
        RAISE EXCEPTION 'unknown or test character IDs: %', array_to_string(v_missing, ', ')
          USING ERRCODE = 'P0002';
      END IF;

      FOREACH v_char_id IN ARRAY v_ids
      LOOP
        SELECT * INTO v_card FROM app_core.characters WHERE id = v_char_id FOR UPDATE;
        SELECT * INTO v_listing FROM app_core.character_listings WHERE character_id = v_char_id FOR UPDATE;
        SELECT * INTO v_creation FROM app_core.character_creations WHERE character_id = v_char_id FOR UPDATE;
        v_has_creation := FOUND;
        v_notified := false;

        IF v_has_creation THEN
          IF NOT v_listing.enabled OR v_listing.archived_at IS NOT NULL THEN
            UPDATE app_core.character_listings
            SET enabled = true,
                archived_at = NULL,
                updated_at = now()
            WHERE character_id = v_char_id;
            v_listing_changed := true;
          END IF;

          v_card_title := COALESCE(
            NULLIF(btrim(v_card.name), ''),
            NULLIF(btrim(v_creation.draft->>'name'), ''),
            '未命名角色'
          );

          IF v_creation.deleted_at IS NULL AND v_creation.visibility = 'public' THEN
            UPDATE app_core.character_creations
            SET visibility = 'private',
                review_status = 'not_submitted',
                review_message = NULL,
                submitted_revision = NULL,
                submission = NULL,
                approved_revision = NULL,
                revision = v_creation.revision + 1,
                last_mutation = NULL,
                updated_at = now()
            WHERE character_id = v_char_id;

            IF v_creation.owner_user_id IS NOT NULL AND EXISTS (
              SELECT 1 FROM app_core.users u WHERE u.id = v_creation.owner_user_id
            ) THEN
              INSERT INTO features.notifications (
                scope, category, title, body, user_id,
                is_published, published_at, created_by, action_path,
                created_at, updated_at
              ) VALUES (
                'personal',
                'system',
                '角色卡《' || left(v_card_title, 40) || '》已转为私密',
                '你好，你的角色卡《' || left(v_card_title, 80) || '》在近期大厅公开推荐的质量评估中未达标，现已从「公开」转为「私密」状态。'
                  || E'\n\n'
                  || '下架原因：' || v_fixed_reason || '。'
                  || E'\n\n'
                  || '转为私密后，你本人及已获取权限的玩家仍可正常对话；你也可以前往「我的创作」继续优化角色人设、开场白与设定后，随时重新申请公开。',
                v_creation.owner_user_id,
                true,
                now(),
                v_actor.user_id,
                '/create',
                now(),
                now()
              );
              v_notified := true;
            END IF;

            v_items := v_items || jsonb_build_array(jsonb_build_object(
              'id', v_char_id,
              'name', v_card_title,
              'kind', 'ugc',
              'outcome', CASE WHEN v_notified THEN 'privatized_and_notified' ELSE 'privatized_no_owner' END,
              'reason', v_fixed_reason,
              'notified_user_id', CASE WHEN v_notified THEN v_creation.owner_user_id ELSE NULL END
            ));
          ELSE
            v_items := v_items || jsonb_build_array(jsonb_build_object(
              'id', v_char_id,
              'name', v_card_title,
              'kind', 'ugc',
              'outcome', 'already_private',
              'reason', v_fixed_reason,
              'notified_user_id', NULL
            ));
          END IF;
        ELSE
          IF v_listing.enabled OR v_listing.archived_at IS NULL THEN
            UPDATE app_core.character_listings
            SET enabled = false,
                archived_at = COALESCE(v_listing.archived_at, timezone('Asia/Shanghai', now())),
                updated_at = now()
            WHERE character_id = v_char_id;
            v_listing_changed := true;
          END IF;

          v_items := v_items || jsonb_build_array(jsonb_build_object(
            'id', v_char_id,
            'name', COALESCE(NULLIF(btrim(v_card.name), ''), '未命名角色'),
            'kind', 'official',
            'outcome', 'deleted',
            'reason', v_fixed_reason,
            'notified_user_id', NULL
          ));
        END IF;
      END LOOP;

      INSERT INTO admin.character_layout_state(environment)
      VALUES (v_environment) ON CONFLICT (environment) DO NOTHING;
      SELECT state.layout_version INTO v_version
      FROM admin.character_layout_state AS state
      WHERE state.environment = v_environment FOR UPDATE;

      IF v_listing_changed THEN
        SELECT COALESCE(array_agg(card.id ORDER BY listing.sort_order, card.created_at DESC), '{}')
          INTO v_listed
        FROM app_core.characters AS card
        JOIN app_core.character_listings AS listing ON listing.character_id = card.id
        WHERE listing.enabled AND listing.archived_at IS NULL AND NOT card.is_test;

        SELECT COALESCE(array_agg(card.id ORDER BY listing.sort_order, card.created_at DESC), '{}')
          INTO v_delisted
        FROM app_core.characters AS card
        JOIN app_core.character_listings AS listing ON listing.character_id = card.id
        WHERE NOT listing.enabled AND listing.archived_at IS NULL AND NOT card.is_test;

        SELECT COALESCE(array_agg(card.id ORDER BY listing.archived_at DESC, card.created_at DESC), '{}')
          INTO v_deleted
        FROM app_core.characters AS card
        JOIN app_core.character_listings AS listing ON listing.character_id = card.id
        WHERE listing.archived_at IS NOT NULL AND NOT card.is_test;

        PERFORM admin.validate_character_layout(v_listed, v_delisted, v_deleted);

        v_version := v_version + 1;
        UPDATE admin.character_layout_state
        SET layout_version = v_version, updated_at = now()
        WHERE environment = v_environment;

        INSERT INTO admin.character_layout_releases (
          environment, layout_version, listed_ids, delisted_ids, deleted_ids,
          source_draft_id, released_by
        ) VALUES (
          v_environment, v_version, v_listed, v_delisted, v_deleted,
          NULL, v_actor.user_id
        );
      END IF;

      INSERT INTO admin.audit_logs (
        actor_user_id, actor_email, environment, action, schema_name,
        table_name, record_id, after_value
      ) VALUES (
        v_actor.user_id, v_actor.email, v_environment, 'character.eliminate',
        'app_core', 'characters', array_to_string(v_ids, ','),
        jsonb_build_object('layout_version', v_version, 'reason', v_fixed_reason, 'items', v_items)
      );

      RETURN jsonb_build_object(
        'layout_version', v_version,
        'listing_changed', v_listing_changed,
        'reason', v_fixed_reason,
        'items', v_items
      );
    END;
    $function$;
    $fn2$;

    REVOKE ALL ON FUNCTION admin.eliminate_characters(uuid[]) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION admin.eliminate_characters(uuid[]) TO authenticated, service_role;
  END IF;
END;
$migration$;
