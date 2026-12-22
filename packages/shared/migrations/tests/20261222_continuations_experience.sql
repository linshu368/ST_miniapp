-- TEST postflight for 20261222_continuations_experience.sql.
-- Never creates users or touches wallets: borrows an existing ≥40-turn session on a public card and another existing
-- user, publishes and forks inside this transaction, then rolls everything back. A cover asset row is added for the
-- sharer only inside the transaction. Skips the behaviour part (structure checks still run) if TEST has no such session.
BEGIN;
DO $verify$
DECLARE
  r record;
  v_cover uuid;
  v_pub jsonb;
  v_cid uuid;
  v_other uuid;
  v_branch jsonb;
  v_seed uuid;
  v_visible integer;
  v_hidden integer;
  v_exposed integer;
BEGIN
  IF has_table_privilege('service_role', 'experience.continuation_snapshots', 'SELECT')
     OR has_table_privilege('service_role', 'experience.continuation_seed_sessions', 'SELECT')
     OR has_function_privilege('service_role', 'experience.mask_continuation_text(text,text[])', 'EXECUTE')
     OR has_function_privilege('anon', 'experience.fork_continuation(uuid,uuid,uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'experience.fork_continuation(uuid,uuid,uuid)', 'EXECUTE')
     OR NOT has_function_privilege('service_role',
       'app_core.publish_continuation(uuid,uuid,uuid,text,text,uuid,integer,text,jsonb,text[],text)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'experience.is_hidden_continuation_message(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'continuations_experience: unexpected privileges';
  END IF;
  IF strpos((SELECT prosrc FROM pg_proc WHERE oid = 'experience.list_chat_message_page(uuid,uuid,integer,integer)'::regprocedure),
            'continuation_seed_sessions') = 0
     OR strpos((SELECT prosrc FROM pg_proc WHERE oid = 'experience.list_chat_session_groups(uuid,uuid,boolean,integer,integer)'::regprocedure),
            'continuation_seed_sessions') = 0
     OR strpos((SELECT prosrc FROM pg_proc WHERE oid = 'experience.chat_folder_summary(uuid)'::regprocedure),
            'continuation_seed_sessions') = 0 THEN
    RAISE EXCEPTION 'continuations_experience: read paths not patched';
  END IF;

  -- 找一个能发布的会话：本人、非试聊、底卡公开、≥40 轮、最后一轮成功。
  FOR r IN
    SELECT s.id, s.user_id, s.character_id FROM experience.chat_sessions AS s
    WHERE s.deleted_at IS NULL AND NOT s.creator_test AND s.message_count >= 80
      AND app_core.can_discover_character(s.character_id)
      AND NOT EXISTS (SELECT 1 FROM app_core.character_continuations AS cc WHERE cc.character_id = s.character_id)
    ORDER BY s.last_message_at DESC NULLS LAST
    LIMIT 20
  LOOP
    INSERT INTO app_core.character_cover_assets (id, owner_user_id, storage_path, mime_type, byte_size, width, height)
    VALUES (gen_random_uuid(), r.user_id, 'postflight/continuation/' || gen_random_uuid(), 'image/png', 1, 1, 1) RETURNING id INTO v_cover;
    BEGIN
      v_pub := app_core.publish_continuation(r.user_id, r.id, gen_random_uuid(), NULL, NULL, v_cover, 4, NULL, '{}',
        ARRAY[]::text[], '自检');
      EXIT;
    EXCEPTION WHEN SQLSTATE 'P0422' THEN
      v_pub := NULL;  -- 轮数不够、最后一轮没成功等：换下一个
    END;
  END LOOP;
  IF v_pub IS NULL THEN
    RAISE NOTICE 'continuations_experience: no publishable session on TEST, behaviour checks skipped';
    RETURN;
  END IF;
  v_cid := (v_pub->>'character_id')::uuid;
  IF NOT app_core.can_discover_character(v_cid) OR (v_pub->>'story_turns')::int < 40 THEN
    RAISE EXCEPTION 'continuations_experience: published continuation not discoverable: %', v_pub;
  END IF;

  SELECT u.id INTO v_other FROM app_core.users AS u WHERE u.id <> r.user_id LIMIT 1;
  v_branch := experience.fork_continuation(v_other, v_cid, gen_random_uuid());
  v_seed := (v_branch->>'branch_source_session_id')::uuid;
  SELECT seed_turns - hidden_through_turn, hidden_through_turn INTO v_exposed, v_hidden
  FROM experience.continuation_seed_sessions WHERE session_id = v_seed;
  SELECT count(*) INTO v_visible FROM experience.list_chat_message_page(v_other, (v_branch->>'id')::uuid, NULL, 50);
  IF v_exposed <> 4 OR v_visible <> 4 THEN
    RAISE EXCEPTION 'continuations_experience: expected 4 visible turns, got % (exposed %)', v_visible, v_exposed;
  END IF;
  IF (SELECT count(*) FILTER (WHERE experience.is_hidden_continuation_message(id)) FROM experience.chat_history
      WHERE session_id = v_seed) <> v_hidden THEN
    RAISE EXCEPTION 'continuations_experience: hidden turn check mismatch';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(experience.list_chat_session_groups(v_other, NULL, false, 100, 0)->'groups') AS e
             WHERE e->'session'->>'id' = v_seed::text) THEN
    RAISE EXCEPTION 'continuations_experience: seed session listed';
  END IF;
  IF (SELECT story_turns FROM experience.session_story_turns((v_branch->>'id')::uuid)) <> (v_pub->>'story_turns')::int THEN
    RAISE EXCEPTION 'continuations_experience: story turns differ after fork';
  END IF;
END;
$verify$;
ROLLBACK;
