-- 20261216_lobby_elimination_per_card_notifications.sql
-- domain: admin + app_core + features (per-card custom plain-language personal notification support in admin.eliminate_characters)
--
-- Purpose:
--   Upgrade admin.eliminate_characters(uuid[]) to admin.eliminate_characters(uuid[], jsonb DEFAULT NULL):
--     1. Drops the 1-arg signature after verifying its exact upstream definition MD5 so PostgREST
--        does not hit PGRST203 overload ambiguity while preserving backward compatibility for 1-arg callers.
--     2. Accepts optional p_notifications JSONB object mapping character_id -> { "title"?: string, "body": string }
--        (or string body shorthand), strictly validating key membership in p_character_ids and length bounds
--        matching features.notifications constraints (title 1..120 chars, body 1..4000 chars).
--     3. When a custom notification is provided for a UGC card, delivers that tailored in-app personal
--        notification (scope='personal', category='system', action_path='/create'); otherwise falls back
--        to a warm, plain-language default notice. Official cards continue to be archived directly without notice.
--
-- Execution order: TEST -> Production -> CLI / Backend deploy.
-- Rollback:
--   DROP FUNCTION IF EXISTS admin.eliminate_characters(uuid[], jsonb);
--   Re-apply fn2 section of 20261210_lobby_character_elimination_rpc.sql.

DO $migration$
DECLARE
  v_old_proc regprocedure := to_regprocedure('admin.eliminate_characters(uuid[])');
  v_old_md5 text;
BEGIN
  PERFORM set_config('lock_timeout', '3s', true);
  PERFORM set_config('statement_timeout', '30s', true);

  IF to_regclass('analytics.lobby_elimination_candidates') IS NULL THEN
    RAISE EXCEPTION 'Missing prerequisite view analytics.lobby_elimination_candidates';
  END IF;
  IF to_regclass('features.notifications') IS NULL THEN
    RAISE EXCEPTION 'Missing table features.notifications';
  END IF;
  IF to_regclass('app_core.character_creations') IS NULL THEN
    RAISE EXCEPTION 'Missing table app_core.character_creations';
  END IF;
  IF to_regclass('admin.admin_users') IS NULL THEN
    RAISE EXCEPTION 'Missing table admin.admin_users';
  END IF;

  IF v_old_proc IS NOT NULL THEN
    v_old_md5 := md5(pg_get_functiondef(v_old_proc));
    IF v_old_md5 <> '988928f2f05d3e7c012bb56d0663d96c' THEN
      RAISE EXCEPTION 'Unexpected admin.eliminate_characters(uuid[]) md5: %', v_old_md5;
    END IF;
    DROP FUNCTION admin.eliminate_characters(uuid[]);
  END IF;

  EXECUTE $fn$
  CREATE OR REPLACE FUNCTION admin.eliminate_characters(
    p_character_ids uuid[],
    p_notifications jsonb DEFAULT NULL
  )
   RETURNS jsonb
   LANGUAGE plpgsql
   VOLATILE SECURITY DEFINER
   SET search_path TO 'pg_catalog'
  AS $function$
  DECLARE
    v_actor admin.admin_users%ROWTYPE;
    v_environment text := admin.current_environment();
    v_ids uuid[];
    v_missing uuid[];
    v_notif_key text;
    v_notif_val jsonb;
    v_custom_title text;
    v_custom_body text;
    v_char_id uuid;
    v_card app_core.characters%ROWTYPE;
    v_listing app_core.character_listings%ROWTYPE;
    v_creation app_core.character_creations%ROWTYPE;
    v_has_creation boolean;
    v_card_title text;
    v_has_custom_notice boolean;
    v_notice_title text;
    v_notice_body text;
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

    IF p_notifications IS NOT NULL AND jsonb_typeof(p_notifications) <> 'null' THEN
      IF jsonb_typeof(p_notifications) <> 'object' THEN
        RAISE EXCEPTION 'p_notifications must be a JSON object mapping character_id to {title?, body}'
          USING ERRCODE = '22023';
      END IF;

      FOR v_notif_key, v_notif_val IN SELECT key, value FROM jsonb_each(p_notifications)
      LOOP
        IF NOT EXISTS (
          SELECT 1 FROM unnest(v_ids) AS req(id) WHERE req.id::text = v_notif_key
        ) THEN
          RAISE EXCEPTION 'p_notifications key % is not in p_character_ids', v_notif_key
            USING ERRCODE = '22023';
        END IF;

        IF jsonb_typeof(v_notif_val) = 'string' THEN
          v_custom_title := NULL;
          v_custom_body := btrim(v_notif_val #>> '{}');
        ELSIF jsonb_typeof(v_notif_val) = 'object' THEN
          IF (v_notif_val - 'title' - 'body') <> '{}'::jsonb THEN
            RAISE EXCEPTION 'p_notifications entry for % may only contain title and body', v_notif_key
              USING ERRCODE = '22023';
          END IF;
          IF NOT (v_notif_val ? 'body') OR jsonb_typeof(v_notif_val->'body') <> 'string' THEN
            RAISE EXCEPTION 'p_notifications entry for % requires a string body', v_notif_key
              USING ERRCODE = '22023';
          END IF;
          IF (v_notif_val ? 'title') AND jsonb_typeof(v_notif_val->'title') NOT IN ('string', 'null') THEN
            RAISE EXCEPTION 'p_notifications title for % must be a string', v_notif_key
              USING ERRCODE = '22023';
          END IF;
          v_custom_title := NULLIF(btrim(COALESCE(v_notif_val->>'title', '')), '');
          v_custom_body := btrim(v_notif_val->>'body');
        ELSE
          RAISE EXCEPTION 'p_notifications entry for % must be a string or {title?, body} object', v_notif_key
            USING ERRCODE = '22023';
        END IF;

        IF char_length(v_custom_body) < 1 OR char_length(v_custom_body) > 4000 THEN
          RAISE EXCEPTION 'p_notifications body for % must be between 1 and 4000 characters', v_notif_key
            USING ERRCODE = '22023';
        END IF;
        IF v_custom_title IS NOT NULL AND char_length(v_custom_title) > 120 THEN
          RAISE EXCEPTION 'p_notifications title for % must be between 1 and 120 characters', v_notif_key
            USING ERRCODE = '22023';
        END IF;
      END LOOP;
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
      v_has_custom_notice := false;

      IF v_has_creation THEN
        -- UGC card: keep character_listings.enabled = true so future creator re-submissions work,
        -- and hide from public Lobby by switching character_creations.visibility -> 'private'.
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
            v_notice_title := '关于《' || left(v_card_title, 40) || '》转为私密调优的说明';
            v_notice_body := '你好呀，首先感谢你在平台用心创作并分享《' || left(v_card_title, 80) || '》！从近期老玩家的实际游玩反馈来看，大家点进来试玩后，能够顺畅聊过 5 句以上、或者第二天还惦记着回来接着玩的人还比较少，目前暂时还没达到推荐大厅持续公开展示的标准，因此我们先将这张卡从「公开」切换为「私密」状态供你从容调整。'
              || E'\n\n'
              || '请放心，转为私密不会影响任何已有权益：历史创作收益与数据记录全部保留，你自己和之前聊过这张卡的玩家依然可以正常继续对话。几乎每张好作品都要经过几轮打磨，你随时可以在「我的创作」里优化开场白和角色设定后重新申请公开，新版上架后会重新获得公平的推荐机会！';

            IF p_notifications IS NOT NULL
               AND jsonb_typeof(p_notifications) = 'object'
               AND (p_notifications ? (v_char_id::text)) THEN
              v_notif_val := p_notifications -> (v_char_id::text);
              v_has_custom_notice := true;
              IF jsonb_typeof(v_notif_val) = 'string' THEN
                v_notice_body := btrim(v_notif_val #>> '{}');
              ELSIF jsonb_typeof(v_notif_val) = 'object' THEN
                v_custom_title := NULLIF(btrim(COALESCE(v_notif_val->>'title', '')), '');
                IF v_custom_title IS NOT NULL THEN
                  v_notice_title := v_custom_title;
                END IF;
                v_notice_body := btrim(v_notif_val->>'body');
              END IF;
            END IF;

            INSERT INTO features.notifications (
              scope, category, title, body, user_id,
              is_published, published_at, created_by, action_path,
              created_at, updated_at
            ) VALUES (
              'personal',
              'system',
              v_notice_title,
              v_notice_body,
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
            'notified_user_id', CASE WHEN v_notified THEN v_creation.owner_user_id ELSE NULL END,
            'custom_notification', (v_notified AND v_has_custom_notice)
          ));
        ELSE
          v_items := v_items || jsonb_build_array(jsonb_build_object(
            'id', v_char_id,
            'name', v_card_title,
            'kind', 'ugc',
            'outcome', 'already_private',
            'notified_user_id', NULL,
            'custom_notification', false
          ));
        END IF;
      ELSE
        -- Official card: directly archive/delete without sending notifications.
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
          'notified_user_id', NULL,
          'custom_notification', false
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
      jsonb_build_object('layout_version', v_version, 'items', v_items)
    );

    RETURN jsonb_build_object(
      'layout_version', v_version,
      'listing_changed', v_listing_changed,
      'items', v_items
    );
  END;
  $function$;
  $fn$;

  REVOKE ALL ON FUNCTION admin.eliminate_characters(uuid[], jsonb) FROM PUBLIC, anon;
  GRANT EXECUTE ON FUNCTION admin.eliminate_characters(uuid[], jsonb) TO authenticated, service_role;
END;
$migration$;
