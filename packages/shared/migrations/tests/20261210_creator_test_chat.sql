-- TEST postflight for 20261210_creator_test_chat.sql.
-- Never creates users or touches wallets: borrows one existing creator card on TEST and
-- rolls everything back. Skips the behaviour part (structure checks still run) if TEST has none.
BEGIN;
DO $verify$
DECLARE
  v_owner uuid; v_card uuid; v_other uuid;
  s1 jsonb; s2 jsonb; s3 jsonb; v jsonb; g jsonb;
  v_runtime jsonb := jsonb_build_object('name','试聊名','first_mes','试聊开场','system_prompt','试聊设定 A');
  v_presentation jsonb := jsonb_build_object('name','试聊名','description','试聊简介','first_mes','试聊开场','tags','[]'::jsonb);
BEGIN
  IF has_table_privilege('service_role','experience.creator_test_sessions','SELECT')
     OR has_table_privilege('authenticated','experience.creator_test_sessions','SELECT')
     OR has_function_privilege('anon','experience.open_creator_test_session(uuid,uuid,jsonb,jsonb,boolean)','EXECUTE')
     OR NOT has_function_privilege('service_role','experience.open_creator_test_session(uuid,uuid,jsonb,jsonb,boolean)','EXECUTE') THEN
    RAISE EXCEPTION 'creator_test: unexpected privileges';
  END IF;

  SELECT cr.owner_user_id, cr.character_id INTO v_owner, v_card
  FROM app_core.character_creations cr
  WHERE cr.deleted_at IS NULL AND cr.revision IS NOT NULL
  ORDER BY cr.updated_at DESC LIMIT 1;
  IF v_card IS NULL THEN
    RAISE NOTICE 'creator_test: no creator card on TEST, behaviour checks skipped';
    RETURN;
  END IF;
  SELECT id INTO v_other FROM app_core.users WHERE id <> v_owner LIMIT 1;

  -- 新建：creator_test 会话 + 快照；读卡走快照
  s1 := experience.open_creator_test_session(v_owner, v_card, v_runtime, v_presentation, false);
  IF NOT (s1->>'creator_test')::boolean OR s1->>'character_version_id' IS NOT NULL THEN
    RAISE EXCEPTION 'creator_test: open did not create a test session';
  END IF;
  v := app_core.read_session_character_runtime(v_card, v_owner, (s1->>'id')::uuid, false);
  IF v->>'system_prompt' <> '试聊设定 A' OR v->>'name' <> '试聊名' THEN
    RAISE EXCEPTION 'creator_test: runtime did not come from the snapshot';
  END IF;
  v := app_core.read_session_character_version(v_card, v_owner, (s1->>'id')::uuid, true);
  IF v->>'description' <> '试聊简介' OR NOT v ? 'avatar_url' THEN
    RAISE EXCEPTION 'creator_test: presentation snapshot missing';
  END IF;

  -- 接着聊：同一段，快照原地覆盖
  s2 := experience.open_creator_test_session(v_owner, v_card,
          v_runtime || '{"system_prompt":"试聊设定 B"}', v_presentation, false);
  IF s2->>'id' <> s1->>'id' THEN RAISE EXCEPTION 'creator_test: continue created a new session'; END IF;
  IF app_core.read_session_character_runtime(v_card, v_owner, (s1->>'id')::uuid, false)->>'system_prompt' <> '试聊设定 B' THEN
    RAISE EXCEPTION 'creator_test: continue did not overwrite the snapshot';
  END IF;

  -- 列表与文件夹不含试聊（即使有消息）
  UPDATE experience.chat_sessions SET message_count = 2, last_message_at = now() WHERE id = (s1->>'id')::uuid;
  g := experience.list_chat_session_groups(v_owner, NULL, false, 100, 0);
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(g->'groups') e WHERE e->'session'->>'id' = s1->>'id') THEN
    RAISE EXCEPTION 'creator_test: test session listed in chat groups';
  END IF;

  -- 试聊不能分叉
  BEGIN
    PERFORM experience.fork_chat_session(v_owner, (s1->>'id')::uuid, gen_random_uuid(), gen_random_uuid());
    RAISE EXCEPTION 'creator_test: test session was branched';
  EXCEPTION WHEN SQLSTATE 'P0422' THEN
    IF SQLERRM <> 'creator test sessions cannot branch' THEN RAISE; END IF;
  END;

  -- 从头再聊：旧段软删、新段新建，始终只有一段活着
  s3 := experience.open_creator_test_session(v_owner, v_card, v_runtime, v_presentation, true);
  IF s3->>'id' = s1->>'id'
     OR (SELECT deleted_at IS NULL FROM experience.chat_sessions WHERE id = (s1->>'id')::uuid)
     OR (SELECT count(*) FROM experience.chat_sessions
         WHERE user_id = v_owner AND character_id = v_card AND creator_test AND deleted_at IS NULL) <> 1 THEN
    RAISE EXCEPTION 'creator_test: restart did not replace the segment';
  END IF;

  -- 别人不能开别人的卡
  IF v_other IS NOT NULL THEN
    BEGIN
      PERFORM experience.open_creator_test_session(v_other, v_card, v_runtime, v_presentation, false);
      RAISE EXCEPTION 'creator_test: non-owner opened a test session';
    EXCEPTION WHEN SQLSTATE 'P0404' THEN NULL;
    END;
  END IF;
END;
$verify$;
ROLLBACK;
