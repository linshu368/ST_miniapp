-- 20261222_continuations_*.sql 三份迁移之后的场景断言（数据见 continuations_seed.sql）。任一断言失败即报错退出。
\set ON_ERROR_STOP 1
SET client_min_messages = warning;

CREATE TEMP TABLE ctx (k text PRIMARY KEY, v uuid);

CREATE FUNCTION pg_temp.ok(p_cond boolean, p_msg text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF p_cond IS NOT TRUE THEN RAISE EXCEPTION 'FAIL: %', p_msg; END IF;
END $$;

-- 执行一条语句，必须以指定 SQLSTATE（及 HINT / DETAIL）失败；失败时语句的改动随子事务回滚。
CREATE FUNCTION pg_temp.err(p_sql text, p_state text, p_hint text DEFAULT NULL, p_detail text DEFAULT NULL)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE v_state text; v_hint text; v_detail text; v_msg text;
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT,
      v_detail = PG_EXCEPTION_DETAIL, v_msg = MESSAGE_TEXT;
    IF v_state IS DISTINCT FROM p_state OR (p_hint IS NOT NULL AND v_hint IS DISTINCT FROM p_hint)
       OR (p_detail IS NOT NULL AND v_detail IS DISTINCT FROM p_detail) THEN
      RAISE EXCEPTION 'FAIL: expected %/%/% got %/%/% (%) for: %', p_state, p_hint, p_detail, v_state, v_hint, v_detail, v_msg, p_sql;
    END IF;
    RETURN;
  END;
  RAISE EXCEPTION 'FAIL: expected % / % but succeeded: %', p_state, p_hint, p_sql;
END $$;

CREATE FUNCTION pg_temp.id(p_key text) RETURNS uuid LANGUAGE sql AS $$ SELECT v FROM ctx WHERE k = p_key $$;

INSERT INTO ctx VALUES
  ('A', 'a0000000-0000-4000-8000-00000000000a'), ('S', 'a0000000-0000-4000-8000-00000000000b'),
  ('F', 'a0000000-0000-4000-8000-00000000000c'), ('G', 'a0000000-0000-4000-8000-00000000000d'),
  ('V', 'a0000000-0000-4000-8000-00000000000e'),
  ('BASE', 'c0000000-0000-4000-8000-0000000000b1'), ('PRIV', 'c0000000-0000-4000-8000-0000000000b2'),
  ('OFFI', 'c0000000-0000-4000-8000-0000000000b3'),
  ('S45', '5e000000-0000-4000-8000-000000000045'), ('S39', '5e000000-0000-4000-8000-000000000039'),
  ('SFAIL', '5e000000-0000-4000-8000-000000000041'), ('SPRIV', '5e000000-0000-4000-8000-0000000000a5'),
  ('STEST', '5e000000-0000-4000-8000-0000000000e5'), ('SOFFI', '5e000000-0000-4000-8000-0000000000f1'),
  ('S520', '5e000000-0000-4000-8000-000000000520'), ('SA', '5e000000-0000-4000-8000-0000000000aa'),
  ('COVER_A', 'f0000000-0000-4000-8000-0000000000a0'), ('COVER_S1', 'f0000000-0000-4000-8000-0000000000b1'),
  ('COVER_S2', 'f0000000-0000-4000-8000-0000000000b2'), ('COVER_F', 'f0000000-0000-4000-8000-0000000000c1'),
  ('COVER_G', 'f0000000-0000-4000-8000-0000000000d1'), ('PERSONA_F', 'e0000000-0000-4000-8000-0000000000f1');

\echo '  A. 文风多套'
DO $$
DECLARE v uuid := pg_temp.id('V'); p1 app_core.user_prose_presets; p2 app_core.user_prose_presets; i int;
BEGIN
  PERFORM pg_temp.ok((SELECT count(*) FROM app_core.user_prose_presets WHERE user_id = pg_temp.id('F') AND is_active
    AND name = '我的' AND instructions = '接手者原来的文风') = 1, 'backfill F');
  PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM app_core.user_prose_presets WHERE user_id IN (pg_temp.id('G'), v)),
    'blank / null prefs get no preset');

  p1 := app_core.save_prose_preset(v, NULL, ' 第一套 ', '  文风一  ');
  PERFORM pg_temp.ok(p1.is_active AND p1.name = '第一套', 'first preset auto-active');
  PERFORM pg_temp.ok((SELECT pref_custom_instructions FROM app_core.user_preferences WHERE user_id = v) = '文风一', 'sync 1');
  p2 := app_core.save_prose_preset(v, NULL, '第二套', '文风二');
  PERFORM pg_temp.ok(NOT p2.is_active, 'second preset not active');
  PERFORM app_core.activate_prose_preset(v, p2.id);
  PERFORM pg_temp.ok((SELECT pref_custom_instructions FROM app_core.user_preferences WHERE user_id = v) = '文风二', 'sync 2');
  PERFORM pg_temp.ok((SELECT count(*) FROM app_core.user_prose_presets WHERE user_id = v AND is_active) = 1, 'one active');
  PERFORM app_core.save_prose_preset(v, p2.id, '第二套', '文风二改');
  PERFORM pg_temp.ok((SELECT pref_custom_instructions FROM app_core.user_preferences WHERE user_id = v) = '文风二改', 'edit active syncs');
  PERFORM app_core.activate_prose_preset(v, NULL);
  PERFORM pg_temp.ok((SELECT pref_custom_instructions FROM app_core.user_preferences WHERE user_id = v) IS NULL, 'deactivate clears');
  PERFORM app_core.activate_prose_preset(v, p1.id);
  PERFORM pg_temp.ok(app_core.delete_prose_preset(v, p1.id), 'delete active');
  PERFORM pg_temp.ok((SELECT pref_custom_instructions FROM app_core.user_preferences WHERE user_id = v) IS NULL, 'delete active clears');
  PERFORM pg_temp.ok(NOT app_core.delete_prose_preset(v, p1.id), 'delete twice');
  PERFORM pg_temp.err(format('SELECT app_core.activate_prose_preset(%L, %L)', pg_temp.id('G'), p2.id), 'P0002');
  PERFORM pg_temp.err(format('SELECT app_core.save_prose_preset(%L, %L, %L, %L)', pg_temp.id('G'), p2.id, 'x', 'y'), 'P0002');
  PERFORM pg_temp.err(format('SELECT app_core.save_prose_preset(%L, NULL, %L, %L)', v, repeat('名', 21), 'y'), '23514');
  PERFORM pg_temp.err(format('SELECT app_core.save_prose_preset(%L, NULL, %L, %L)', v, 'n', repeat('字', 2501)), '23514');
  PERFORM app_core.save_prose_preset(v, NULL, '长', repeat('字', 2500));
  FOR i IN 1..8 LOOP PERFORM app_core.save_prose_preset(v, NULL, '套' || i, '文风' || i); END LOOP;
  PERFORM pg_temp.ok((SELECT count(*) FROM app_core.user_prose_presets WHERE user_id = v) = 10, '10 presets');
  PERFORM pg_temp.err(format('SELECT app_core.save_prose_preset(%L, NULL, %L, %L)', v, '第十一', 'x'), '23514');
END $$;

\echo '  B. 人设库上限 50（只数库里的）'
DO $$
DECLARE g uuid := pg_temp.id('G'); i int;
BEGIN
  FOR i IN 1..50 LOOP PERFORM app_core.save_user_persona(g, NULL, '人设' || i, '描述' || i, false); END LOOP;
  PERFORM pg_temp.ok((SELECT count(*) FROM app_core.user_personas WHERE user_id = g AND is_default) = 1, 'first default');
  PERFORM pg_temp.err(format('SELECT app_core.save_user_persona(%L, NULL, %L, %L, false)', g, '51', '51'), '23514');
  DELETE FROM app_core.user_personas WHERE user_id = g AND NOT is_default;
END $$;

\echo '  C. 发布：失败路径'
DO $$
DECLARE s uuid := pg_temp.id('S'); n_before int := (SELECT count(*) FROM app_core.characters);
  pub text := 'SELECT app_core.publish_continuation(%L, %L, %L, %L, %L, %L, %s, NULL, %L::jsonb, ARRAY[''林晚'']::text[], ''林晚'')';
BEGIN
  PERFORM pg_temp.err(format(pub, pg_temp.id('F'), pg_temp.id('S45'), gen_random_uuid(), NULL, NULL, pg_temp.id('COVER_F'), 4, '{}'), 'P0002');
  PERFORM pg_temp.err(format(pub, s, pg_temp.id('STEST'), gen_random_uuid(), NULL, NULL, pg_temp.id('COVER_S1'), 4, '{}'), 'P0422', 'test_session');
  PERFORM pg_temp.err(format(pub, s, pg_temp.id('SPRIV'), gen_random_uuid(), NULL, NULL, pg_temp.id('COVER_S1'), 4, '{}'), 'P0422', 'card_not_public');
  PERFORM pg_temp.err(format(pub, s, pg_temp.id('S39'), gen_random_uuid(), NULL, NULL, pg_temp.id('COVER_S1'), 4, '{}'), 'P0422', 'turns_not_enough', '1');
  PERFORM pg_temp.err(format(pub, s, pg_temp.id('SFAIL'), gen_random_uuid(), NULL, NULL, pg_temp.id('COVER_S1'), 4, '{}'), 'P0422', 'last_turn_incomplete');
  PERFORM pg_temp.err(format(pub, s, pg_temp.id('S45'), gen_random_uuid(), NULL, NULL, NULL, 4, '{}'), 'P0422', 'cover_required');
  PERFORM pg_temp.err(format(pub, s, pg_temp.id('S45'), gen_random_uuid(), NULL, NULL, pg_temp.id('COVER_A'), 4, '{}'), 'P0422', 'cover_required');
  UPDATE app_core.characters SET avatar_url = 'creator-cover:' || pg_temp.id('COVER_S2') WHERE id = pg_temp.id('BASE');
  PERFORM pg_temp.err(format(pub, s, pg_temp.id('S45'), gen_random_uuid(), NULL, NULL, pg_temp.id('COVER_S2'), 4, '{}'), 'P0422', 'cover_required');
  UPDATE app_core.characters SET avatar_url = 'creator-cover:' || pg_temp.id('COVER_A') WHERE id = pg_temp.id('BASE');
  PERFORM pg_temp.err(format(pub, s, pg_temp.id('S45'), gen_random_uuid(), NULL, NULL, pg_temp.id('COVER_S1'), 5, '{}'), '22023');
  PERFORM pg_temp.err(format(pub, s, pg_temp.id('S45'), gen_random_uuid(), repeat('题', 21), NULL, pg_temp.id('COVER_S1'), 4, '{}'), '22023');
  PERFORM pg_temp.err(format(pub, s, pg_temp.id('S45'), gen_random_uuid(), NULL, repeat('介', 61), pg_temp.id('COVER_S1'), 4, '{}'), '22023');
  PERFORM pg_temp.err(format(pub, s, pg_temp.id('S45'), gen_random_uuid(), NULL, NULL, pg_temp.id('COVER_S1'), 4, '{"x":1}'), '22023');
  PERFORM pg_temp.err(format(pub, s, pg_temp.id('S45'), gen_random_uuid(), NULL, NULL, pg_temp.id('COVER_S1'), 4, '{"card":{"x":1}}'), '22023');
  PERFORM pg_temp.err(format(pub, s, pg_temp.id('S45'), gen_random_uuid(), NULL, NULL, pg_temp.id('COVER_S1'), 4,
    '{"card":{"persona":{"name":"林晚"}}}'), '22023');
  PERFORM pg_temp.ok((SELECT count(*) FROM app_core.characters) = n_before, 'failed publishes leave nothing');
END $$;

\echo '  D. 发布：S45 公开 4 轮，名字全部换掉'
DO $$
DECLARE s uuid := pg_temp.id('S'); r jsonb; cid uuid; cc app_core.character_continuations; snap experience.continuation_snapshots;
  t experience.continuation_snapshot_turns; req uuid := 'd0000000-0000-4000-8000-000000000045';
BEGIN
  r := app_core.publish_continuation(s, pg_temp.id('S45'), req, NULL, ' 一段简介 ', pg_temp.id('COVER_S1'), 4, ' model-x ',
    jsonb_build_object(
      'card', jsonb_build_object('character_notes', '林晚是将军之女', 'persona', jsonb_build_object('name', '林晚', 'description', '林晚，十八岁'),
        'status_bar_detail', jsonb_build_object('林晚', '键名不换', 'fields', jsonb_build_array('晚晚的心情')),
        'memory_request', '记住林晚', 'reply_guide_off', true),
      'play', jsonb_build_object('prose', '文风 linwan', 'word_count', 'long', 'reply_styles', jsonb_build_array('细腻'))),
    ARRAY['林晚', 'linwan', '晚晚', '林', '沈砚', 'user', '{x}', ' 林晚 '], '林晚');
  cid := (r->>'character_id')::uuid;
  INSERT INTO ctx VALUES ('C45', cid);
  PERFORM pg_temp.ok(r->>'name' = '沈砚 · 第 45 轮' AND (r->>'story_turns')::int = 45 AND r->>'status' = 'public', 'publish result ' || r::text);

  PERFORM pg_temp.ok((SELECT avatar_url = 'creator-cover:' || pg_temp.id('COVER_S1') AND creator = '林晚' AND description = '一段简介'
    AND first_mes = '' AND tags = '["古风","权谋"]'::jsonb FROM app_core.characters WHERE id = cid), 'card row');
  PERFORM pg_temp.ok((SELECT audience = 'published' AND source_revision = 1 AND runtime->>'system_prompt' = '底卡设定：{{char}} 与 {{user}}'
    AND runtime->>'name' = '沈砚' AND presentation->>'name' = '沈砚 · 第 45 轮'
    AND runtime->'status_bar' = '{"fields":["地点","好感"]}'::jsonb AND runtime->>'first_mes' = ''
    FROM app_core.character_versions WHERE character_id = cid), 'version (status bar falls back to base, no opening)');
  -- 不按会话读卡的地方（工具箱）读卡行：卡行也存了一份运行内容，与版本一致
  -- （S45 绑定的版本早于作者回复要求，所以没有；状态栏和读取时一样回落到底卡）。
  PERFORM pg_temp.ok((SELECT system_prompt = '底卡设定：{{char}} 与 {{user}}' AND reply_guide IS NULL
    AND status_bar_detail = '{"fields":["地点","好感"]}'::jsonb FROM app_core.characters WHERE id = cid), 'card row runtime copy');
  SELECT * INTO cc FROM app_core.character_continuations WHERE character_id = cid;
  PERFORM pg_temp.ok(cc.base_character_id = pg_temp.id('BASE') AND cc.sharer_user_id = s AND cc.exposed_turns = 4
    AND cc.story_turns = 45 AND cc.recommended_model_id = 'model-x' AND cc.source_session_id = pg_temp.id('S45'), 'continuation row');
  PERFORM pg_temp.ok(cc.settings_snapshot #>> '{card,character_notes}' = '{{user}}是将军之女'
    AND cc.settings_snapshot #>> '{card,persona,name}' = '{{user}}'
    AND cc.settings_snapshot #> '{card,status_bar_detail}' = '{"林晚":"键名不换","fields":["{{user}}的心情"]}'::jsonb
    AND cc.settings_snapshot #>> '{card,memory_request}' = '记住{{user}}'
    AND cc.settings_snapshot #>> '{play,prose}' = '文风 {{user}}', 'settings masked: ' || cc.settings_snapshot::text);

  SELECT * INTO snap FROM experience.continuation_snapshots WHERE character_id = cid;
  PERFORM pg_temp.ok(snap.memory_content = '{{user}}与沈砚结识，{{user}}记得' AND snap.memory_prompt_version = 'v5', 'memory v2: ' || snap.memory_content);
  -- 31..45 去掉失败的第 40 轮 = 14 轮；状态栏锚第 43 轮 → 快照第 12 轮；记忆栏锚第 20 轮（早于快照）→ 1。
  PERFORM pg_temp.ok(snap.turn_count = 14, 'turn_count ' || snap.turn_count);
  PERFORM pg_temp.ok(snap.status_text = '{{user}}：心情好' AND snap.status_anchor_turn = 12, 'status');
  PERFORM pg_temp.ok(snap.memory_bar_snapshot = '{"items":["{{user}}记得沈砚"],"林晚":"键名不换"}'::jsonb
    AND snap.memory_bar_anchor_turn = 1 AND snap.memory_bar_chars = 6, 'memory bar');
  SELECT * INTO t FROM experience.continuation_snapshot_turns WHERE character_id = cid AND turn_index = 1;
  PERFORM pg_temp.ok(t.source_turn_index = 31 AND t.user_input = '{{user}}对沈砚说第31句，{{user}}笑了，{{user}} 与 {{char}}'
    AND t.assistant_reply = '沈砚看着{{user}}（{{user}}），第31轮回复' AND t.postprocess_version = 7 AND t.choice_rules_mode = 'full'
    AND t.rich_reply_metadata = '{"choices":["{{user}}去东边","留下"]}'::jsonb, 'turn 1: ' || row_to_json(t)::text);
  PERFORM pg_temp.ok((SELECT assistant_reply FROM experience.continuation_snapshot_turns WHERE character_id = cid AND source_turn_index = 44)
    = '{{user}}改写过的第 44 轮', 'override applied');
  PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM experience.continuation_snapshot_turns WHERE character_id = cid AND source_turn_index = 40), 'failed turn skipped');
  PERFORM pg_temp.ok(NOT EXISTS (
    SELECT 1 FROM (
      SELECT row_to_json(x)::text AS j FROM experience.continuation_snapshot_turns AS x WHERE character_id = cid
      UNION ALL SELECT row_to_json(y)::text FROM experience.continuation_snapshots AS y WHERE character_id = cid
      UNION ALL SELECT settings_snapshot::text FROM app_core.character_continuations WHERE character_id = cid
    ) AS all_text
    WHERE regexp_replace(j, '"林晚": ?"键名不换"', '', 'g') ~ '(林晚|linwan|晚晚)'), 'sharer names leaked');

  r := app_core.publish_continuation(s, pg_temp.id('S45'), req, '别的', NULL, pg_temp.id('COVER_S2'), 1, NULL, '{}', NULL, '林晚');
  PERFORM pg_temp.ok((r->>'character_id')::uuid = cid AND (SELECT count(*) FROM app_core.character_continuations) = 1, 'replay');
  PERFORM pg_temp.err(format('SELECT app_core.publish_continuation(%L, %L, %L, NULL, NULL, %L, 4, NULL, ''{}'', NULL, ''林晚'')',
    s, pg_temp.id('S520'), req, pg_temp.id('COVER_S1')), 'P0409');
END $$;

\echo '  E. 发布：500 轮上限、官方卡、设定里人设明确不带'
DO $$
DECLARE s uuid := pg_temp.id('S'); r jsonb; t0 timestamptz := clock_timestamp(); ms int;
BEGIN
  r := app_core.publish_continuation(s, pg_temp.id('S520'), gen_random_uuid(), '长篇', NULL, pg_temp.id('COVER_S2'), 6, NULL, '{}',
    ARRAY['林晚'], '林晚');
  ms := extract(epoch FROM clock_timestamp() - t0) * 1000;
  RAISE WARNING '    publish 520 turns: % ms', ms;
  INSERT INTO ctx VALUES ('C520', (r->>'character_id')::uuid);
  PERFORM pg_temp.ok((SELECT turn_count = 500 AND memory_content = '长会话记忆 {{user}}' FROM experience.continuation_snapshots
    WHERE character_id = pg_temp.id('C520')), 'cap 500');
  PERFORM pg_temp.ok((SELECT min(source_turn_index) = 21 AND max(source_turn_index) = 520 FROM experience.continuation_snapshot_turns
    WHERE character_id = pg_temp.id('C520')), 'last 500 turns');
  PERFORM pg_temp.ok((SELECT name = '长篇' FROM app_core.characters WHERE id = pg_temp.id('C520')), 'title used');

  -- 底卡作者分享自己卡的续章：会话绑定的是草稿，发布只用审核过的卡行内容。封面也必须是自己的。
  PERFORM pg_temp.err(format('SELECT app_core.publish_continuation(%L, %L, gen_random_uuid(), NULL, NULL, %L, 4, NULL, ''{}'', NULL, ''作者甲'')',
    pg_temp.id('A'), pg_temp.id('SA'), pg_temp.id('COVER_S1')), 'P0422', 'cover_required');
END $$;
DO $$
DECLARE r jsonb;
BEGIN
  PERFORM pg_temp.ok((SELECT runtime->>'system_prompt' = '作者草稿（未审核）' FROM app_core.character_versions v
    JOIN experience.chat_sessions s ON s.character_version_id = v.id WHERE s.id = pg_temp.id('SA')), 'author session bound to draft');
  INSERT INTO app_core.character_cover_assets (id, owner_user_id, storage_path, mime_type, byte_size, width, height)
  VALUES ('f0000000-0000-4000-8000-0000000000a1', pg_temp.id('A'), 'cont/a1', 'image/png', 10, 10, 10);
  r := app_core.publish_continuation(pg_temp.id('A'), pg_temp.id('SA'), gen_random_uuid(), NULL, NULL,
    'f0000000-0000-4000-8000-0000000000a1', 4, NULL, '{}', ARRAY['作者甲'], '作者甲');
  PERFORM pg_temp.ok((SELECT runtime->>'system_prompt' = '底卡设定：{{char}} 与 {{user}}' AND runtime->>'name' = '沈砚'
    AND runtime->>'reply_guide' = '作者的回复要求'
    FROM app_core.character_versions WHERE character_id = (r->>'character_id')::uuid), 'author share uses reviewed content, not draft');
  INSERT INTO ctx VALUES ('CA', (r->>'character_id')::uuid);
END $$;
DO $$
DECLARE s uuid := pg_temp.id('S'); r jsonb;
BEGIN
  r := app_core.publish_continuation(s, pg_temp.id('SOFFI'), gen_random_uuid(), NULL, NULL, pg_temp.id('COVER_S1'), 1, NULL,
    '{"card":{"persona":null,"character_notes":null}}', ARRAY['林晚'], '林晚');
  INSERT INTO ctx VALUES ('COFFI', (r->>'character_id')::uuid);
  PERFORM pg_temp.ok((SELECT runtime->>'system_prompt' = '官方设定' FROM app_core.character_versions WHERE character_id = pg_temp.id('COFFI')),
    'official runtime');
  PERFORM pg_temp.ok((SELECT memory_content IS NULL AND status_text IS NULL AND memory_bar_snapshot IS NULL AND turn_count = 41
    FROM experience.continuation_snapshots WHERE character_id = pg_temp.id('COFFI')), 'official snapshot without memory/status');
END $$;

\echo '  F. 可见性与状态'
DO $$
DECLARE c uuid := pg_temp.id('C45'); s uuid := pg_temp.id('S'); g uuid := pg_temp.id('G');
BEGIN
  PERFORM pg_temp.ok(app_core.can_discover_character(c) AND app_core.can_use_character(g, c) AND app_core.can_use_character(s, c), 'public');
  PERFORM app_core.set_continuation_status(c, 'withdrawn', s);
  PERFORM pg_temp.ok(NOT app_core.can_discover_character(c) AND NOT app_core.can_use_character(g, c) AND app_core.can_use_character(s, c), 'withdrawn');
  PERFORM pg_temp.err(format('SELECT app_core.set_continuation_status(%L, ''public'', %L)', c, g), 'P0404');
  PERFORM pg_temp.err(format('SELECT app_core.set_continuation_status(%L, ''taken_down'', %L)', c, s), 'P0422', 'taken_down');
  PERFORM app_core.set_continuation_status(c, 'public', s);
  PERFORM pg_temp.ok(app_core.can_discover_character(c), 'restored');

  PERFORM app_core.update_continuation_profile(s, c, ' 新标题 ', '新简介', pg_temp.id('COVER_S2'));
  PERFORM pg_temp.ok((SELECT name = '新标题' AND description = '新简介' AND avatar_url = 'creator-cover:' || pg_temp.id('COVER_S2')
    FROM app_core.characters WHERE id = c), 'profile updated');
  PERFORM app_core.update_continuation_profile(s, c, NULL, NULL, NULL);
  PERFORM pg_temp.ok((SELECT name = '新标题' FROM app_core.characters WHERE id = c), 'null keeps');
  PERFORM pg_temp.err(format('SELECT app_core.update_continuation_profile(%L, %L, %L, NULL, NULL)', s, c, repeat('题', 21)), '22023');
  PERFORM pg_temp.err(format('SELECT app_core.update_continuation_profile(%L, %L, NULL, NULL, %L)', s, c, pg_temp.id('COVER_G')), 'P0422', 'cover_required');
  PERFORM pg_temp.err(format('SELECT app_core.update_continuation_profile(%L, %L, ''x'', NULL, NULL)', g, c), 'P0404');

  -- 底卡转私密：续章不可发现，没接手过的人不能用。
  UPDATE app_core.character_creations SET visibility = 'private' WHERE character_id = pg_temp.id('BASE');
  PERFORM pg_temp.ok(NOT app_core.can_discover_character(c) AND NOT app_core.can_use_character(g, c), 'base private hides');
  UPDATE app_core.character_creations SET visibility = 'public' WHERE character_id = pg_temp.id('BASE');
END $$;

\echo '  G. 接手：种子 + 分支、隐藏轮、设定、人设'
DO $$
DECLARE f uuid := pg_temp.id('F'); c uuid := pg_temp.id('C45'); b jsonb; bid uuid; seed uuid; n int; persona uuid;
  req uuid := 'b0000000-0000-4000-8000-0000000000f1';
BEGIN
  b := experience.fork_continuation(f, c, req);
  bid := (b->>'id')::uuid;
  INSERT INTO ctx VALUES ('FB1', bid);
  seed := (b->>'branch_source_session_id')::uuid;
  PERFORM pg_temp.ok(b->>'title' = '新标题' AND (b->>'character_id')::uuid = c
    AND (b->>'character_version_id')::uuid = (SELECT id FROM app_core.character_versions WHERE character_id = c), 'branch ' || b::text);
  PERFORM pg_temp.ok((SELECT seed_turns = 14 AND hidden_through_turn = 10 FROM experience.continuation_seed_sessions WHERE session_id = seed), 'seed row');
  PERFORM pg_temp.ok((SELECT count(*) FROM experience.chat_history WHERE session_id = seed AND revision = 0 AND postprocess_version = 7
    AND choice_rules_mode = 'full' AND user_id = f) = 14, 'seed rows copied');

  SELECT count(*) INTO n FROM experience.list_chat_message_page(f, bid, NULL, 50);
  PERFORM pg_temp.ok(n = 4, 'visible turns ' || n);
  PERFORM pg_temp.ok((SELECT min(turn_index) = 11 FROM experience.list_chat_message_page(f, bid, NULL, 50)), 'first visible = 11');
  SELECT count(*) INTO n FROM experience.list_chat_message_page(f, bid, 12, 50);
  PERFORM pg_temp.ok(n = 1, 'paging stops at hidden ' || n);
  PERFORM pg_temp.ok((SELECT count(*) FILTER (WHERE experience.is_hidden_continuation_message(id)) FROM experience.chat_history
    WHERE session_id = seed) = 10, 'hidden 10');
  PERFORM pg_temp.ok((SELECT story_turns = 45 AND own_turns = 0 FROM experience.session_story_turns(bid)), 'story turns');
  PERFORM pg_temp.ok((SELECT status_text = '{{user}}：心情好' AND anchor_turn_index = 12 FROM experience.get_chat_status(bid)), 'status inherited');
  PERFORM pg_temp.ok((SELECT anchor_turn_index = 1 FROM experience.get_chat_memory(bid)), 'memory bar inherited');
  PERFORM pg_temp.ok((SELECT content = '{{user}}与沈砚结识，{{user}}记得' FROM experience.story_memories WHERE session_id = bid), 'story memory inherited');
  PERFORM pg_temp.ok(jsonb_array_length(experience.list_chat_session_groups(f, NULL, false, 20, 0)->'groups') = 1, 'seed hidden from list');
  PERFORM pg_temp.ok((experience.chat_folder_summary(f)->>'all')::int = 1, 'seed not counted in folders');
  PERFORM pg_temp.ok(EXISTS (SELECT 1 FROM app_core.character_access_grants WHERE user_id = f AND character_id = c), 'grant');

  SELECT persona_id INTO persona FROM app_core.user_character_preferences WHERE user_id = f AND character_id = c;
  PERFORM pg_temp.ok((SELECT character_notes = '{{user}}是将军之女' AND NOT persona_disabled AND memory_request = '记住{{user}}'
    AND reply_guide_off AND status_bar_detail = '{"林晚":"键名不换","fields":["{{user}}的心情"]}'::jsonb
    FROM app_core.user_character_preferences WHERE user_id = f AND character_id = c), 'prefs from sharer');
  PERFORM pg_temp.ok((SELECT name = '{{user}}' AND description = '{{user}}，十八岁' AND scoped_character_id = c AND NOT is_default
    FROM app_core.user_personas WHERE id = persona), 'scoped persona');
  PERFORM pg_temp.ok((SELECT character_notes = 'F 自己的补充设定' FROM app_core.user_character_preferences
    WHERE user_id = f AND character_id = pg_temp.id('BASE')), 'base prefs untouched');
  PERFORM pg_temp.err(format('SELECT app_core.save_user_persona(%L, %L, ''x'', ''y'', true)', f, persona), '22023');
  PERFORM app_core.promote_user_persona(f, persona);
  PERFORM pg_temp.ok((SELECT scoped_character_id IS NULL AND NOT is_default FROM app_core.user_personas WHERE id = persona), 'promoted');

  -- 重放、换卡冲突；再接一次不覆盖已有设定。
  PERFORM pg_temp.ok((experience.fork_continuation(f, c, req)->>'id')::uuid = bid, 'fork replay');
  PERFORM pg_temp.err(format('SELECT experience.fork_continuation(%L, %L, %L)', f, pg_temp.id('C520'), req), 'P0409');
  UPDATE app_core.user_character_preferences SET character_notes = 'F 改过' WHERE user_id = f AND character_id = c;
  b := experience.fork_continuation(f, c, gen_random_uuid());
  PERFORM pg_temp.ok((b->>'id')::uuid <> bid AND (SELECT character_notes = 'F 改过' FROM app_core.user_character_preferences
    WHERE user_id = f AND character_id = c), 'second fork keeps prefs');
  PERFORM pg_temp.ok((SELECT count(*) FROM app_core.user_personas WHERE user_id = f AND scoped_character_id = c) = 0, 'no new scoped persona');

  -- 从可见的继承轮再开分支：隐藏轮仍然隐藏。
  b := experience.fork_chat_session(f, bid, (SELECT id FROM experience.chat_history WHERE session_id = seed AND turn_index = 12), gen_random_uuid());
  PERFORM pg_temp.ok((SELECT count(*) FROM experience.list_chat_message_page(f, (b->>'id')::uuid, NULL, 50)) = 2, 'nested branch hides');
END $$;

\echo '  H. 接手：设定回落到底卡、人设明确不带、撤回与下架'
DO $$
DECLARE f uuid := pg_temp.id('F'); g uuid := pg_temp.id('G'); s uuid := pg_temp.id('S'); c uuid := pg_temp.id('C45');
  t0 timestamptz; ms int;
BEGIN
  t0 := clock_timestamp();
  PERFORM experience.fork_continuation(f, pg_temp.id('C520'), gen_random_uuid());
  ms := extract(epoch FROM clock_timestamp() - t0) * 1000;
  RAISE WARNING '    fork 500 turns: % ms', ms;
  PERFORM pg_temp.ok(ms < 4000, 'fork 500 turns too slow');
  -- C520 没带任何设定：F 在底卡上的设定原样带过来。
  PERFORM pg_temp.ok((SELECT character_notes = 'F 自己的补充设定' AND persona_id = pg_temp.id('PERSONA_F') AND memory_request = 'F 的记忆要求'
    AND reply_guide_off FROM app_core.user_character_preferences WHERE user_id = f AND character_id = pg_temp.id('C520')), 'fallback to base prefs');
  -- COFFI 明确不带人设、补充设定为空。
  PERFORM experience.fork_continuation(g, pg_temp.id('COFFI'), gen_random_uuid());
  PERFORM pg_temp.ok((SELECT persona_disabled AND persona_id IS NULL AND character_notes = '' FROM app_core.user_character_preferences
    WHERE user_id = g AND character_id = pg_temp.id('COFFI')), 'explicit no persona');

  PERFORM app_core.set_continuation_status(c, 'withdrawn', s);
  PERFORM pg_temp.err(format('SELECT experience.fork_continuation(%L, %L, %L)', g, c, gen_random_uuid()), 'P0404');
  PERFORM pg_temp.ok(app_core.can_use_character(f, c), 'existing fork continues after withdraw');
  PERFORM experience.fork_continuation(s, c, gen_random_uuid());
  PERFORM app_core.set_continuation_status(c, 'public', s);

  -- 底卡转私密：接手过的人照常用（D9）。
  UPDATE app_core.character_creations SET visibility = 'private' WHERE character_id = pg_temp.id('BASE');
  PERFORM pg_temp.ok(app_core.can_use_character(f, c) AND NOT app_core.can_use_character(g, c), 'base private keeps forks');
  UPDATE app_core.character_creations SET visibility = 'public' WHERE character_id = pg_temp.id('BASE');
END $$;

\echo '  I. 再分享：自己再聊满 100 轮'
DO $$
DECLARE f uuid := pg_temp.id('F'); bid uuid := pg_temp.id('FB1'); r jsonb;
BEGIN
  PERFORM pg_temp.err(format('SELECT app_core.publish_continuation(%L, %L, gen_random_uuid(), NULL, NULL, %L, 4, NULL, ''{}'', ARRAY[''阿青''], ''阿青'')',
    f, bid, pg_temp.id('COVER_F')), 'P0422', 'own_turns_not_enough', '100');
  PERFORM experience.text_postprocess_bind_enter();
  INSERT INTO experience.chat_history (user_id, model, user_input, assistant_reply, character_id, status, session_id, turn_index, revision)
  SELECT f, 'm', '阿青第' || i || '句', '回复' || i, pg_temp.id('C45'), 'success', bid, i, 0 FROM generate_series(15, 113) AS i;
  PERFORM pg_temp.ok((SELECT story_turns = 144 AND own_turns = 99 FROM experience.session_story_turns(bid)), 'own 99');
  PERFORM pg_temp.err(format('SELECT app_core.publish_continuation(%L, %L, gen_random_uuid(), NULL, NULL, %L, 4, NULL, ''{}'', ARRAY[''阿青''], ''阿青'')',
    f, bid, pg_temp.id('COVER_F')), 'P0422', 'own_turns_not_enough', '1');
  INSERT INTO experience.chat_history (user_id, model, user_input, assistant_reply, character_id, status, session_id, turn_index, revision)
  VALUES (f, 'm', '阿青第114句', '回复114', pg_temp.id('C45'), 'success', bid, 114, 0);
  r := app_core.publish_continuation(f, bid, gen_random_uuid(), NULL, NULL, pg_temp.id('COVER_F'), 6, NULL, '{}', ARRAY['阿青', 'aqing'], '阿青');
  INSERT INTO ctx VALUES ('CF', (r->>'character_id')::uuid);
  PERFORM pg_temp.ok(r->>'name' = '沈砚 · 第 145 轮', 're-share name ' || r::text);
  PERFORM pg_temp.ok((SELECT base_character_id = pg_temp.id('BASE') AND story_turns = 145 FROM app_core.character_continuations
    WHERE character_id = pg_temp.id('CF')), 're-share base is original card');
  PERFORM pg_temp.ok(NOT EXISTS (SELECT 1 FROM experience.continuation_snapshot_turns WHERE character_id = pg_temp.id('CF')
    AND user_input ~ '阿青'), 'forker names masked');

  -- 运营下架：已接手的也停；分享者自己也不能再接、不能改资料、接手者不能再分享。
  PERFORM app_core.set_continuation_status(pg_temp.id('C45'), 'taken_down');
  PERFORM pg_temp.ok(NOT app_core.can_use_character(f, pg_temp.id('C45')) AND NOT app_core.can_use_character(pg_temp.id('S'), pg_temp.id('C45')), 'taken down');
  PERFORM pg_temp.err(format('SELECT experience.fork_continuation(%L, %L, gen_random_uuid())', pg_temp.id('S'), pg_temp.id('C45')), 'P0404');
  PERFORM pg_temp.err(format('SELECT app_core.update_continuation_profile(%L, %L, ''x'', NULL, NULL)', pg_temp.id('S'), pg_temp.id('C45')), 'P0422', 'taken_down');
  PERFORM pg_temp.err(format('SELECT app_core.publish_continuation(%L, %L, gen_random_uuid(), NULL, NULL, %L, 4, NULL, ''{}'', NULL, ''阿青'')',
    f, bid, pg_temp.id('COVER_F')), 'P0404');
  PERFORM app_core.set_continuation_status(pg_temp.id('C45'), 'public');
END $$;

\echo '  J. 15% 奖励：发放、自接不发、作者兼分享者、分成池不计、退款冲回与欠款'
CREATE FUNCTION pg_temp.charge(p_key uuid, p_payer uuid, p_credits numeric, p_creator uuid, p_sharer uuid, p_rate numeric DEFAULT 0.15)
RETURNS jsonb LANGUAGE sql AS $$
  SELECT billing.charge_llm_usage(p_key, 'gen-' || p_key::text, p_payer, 'std-model', 'openai/gpt-4.1', 'GPT-4.1',
    1, 1, 0.01, 7.2, 1.0, p_credits, false,
    jsonb_strip_nulls(jsonb_build_object(
      'billing_mode', 'fixed_tier', 'chat_status', 'success', 'finish_reason', 'stop',
      'payable_credits', p_credits, 'wallet_policy', 'main_only', 'model_tier', 'standard',
      'creator_reward', CASE WHEN p_creator IS NOT NULL THEN jsonb_build_object('creator_user_id', p_creator,
        'character_id', 'c0000000-0000-4000-8000-0000000000b1', 'rate', 0.4, 'wallet', 'bonus', 'policy_version', 1) END,
      'continuation_share_reward', CASE WHEN p_sharer IS NOT NULL THEN jsonb_build_object('sharer_user_id', p_sharer,
        'character_id', (SELECT v FROM ctx WHERE k = 'C45'), 'rate', p_rate, 'policy_version', 1) END)))
$$;
DO $$
DECLARE a uuid := pg_temp.id('A'); s uuid := pg_temp.id('S'); f uuid := pg_temp.id('F'); g uuid := pg_temp.id('G');
  k1 uuid := '99990000-0000-4000-8000-000000000001'; k2 uuid := '99990000-0000-4000-8000-000000000002';
  k3 uuid := '99990000-0000-4000-8000-000000000003'; k4 uuid := '99990000-0000-4000-8000-000000000004';
  k5 uuid := '99990000-0000-4000-8000-000000000005'; k6 uuid := '99990000-0000-4000-8000-000000000006';
  r jsonb; w billing.user_wallets; sr billing.continuation_share_rewards;
BEGIN
  -- 1. F 接着 S 的续章聊，扣 15：A 40% = 6.0，S 15% = 2.3（2.25 四舍五入），都进分成池。
  r := pg_temp.charge(k1, f, 15, a, s);
  PERFORM pg_temp.ok(r->>'charge_status' = 'charged', 'charge 1 ' || r::text);
  SELECT * INTO sr FROM billing.continuation_share_rewards WHERE charge_key = k1;
  PERFORM pg_temp.ok(sr.reward_amount = 2.3 AND sr.credited_amount = 2.3 AND sr.sharer_user_id = s AND sr.payer_user_id = f, 'share reward');
  PERFORM pg_temp.ok((SELECT reward_amount FROM billing.character_creator_rewards WHERE charge_key = k1) = 6.0, 'creator reward unchanged');
  SELECT * INTO w FROM billing.user_wallets WHERE user_id = s;
  PERFORM pg_temp.ok(w.main_credits = 2.3 AND w.creator_reward_credits = 2.3, 'sharer wallet');
  PERFORM pg_temp.ok((SELECT entry_type = 'continuation_share_reward' AND creator_reward_delta = 2.3 AND reference_id = k1::text
    FROM billing.wallet_ledger WHERE id = sr.grant_ledger_id), 'ledger');
  -- 2. 重放同一笔扣费不重复发。
  PERFORM pg_temp.charge(k1, f, 15, a, s);
  PERFORM pg_temp.ok((SELECT count(*) FROM billing.continuation_share_rewards WHERE charge_key = k1) = 1, 'replay');
  -- 3. 分享者接自己的续章：不发 15%。
  UPDATE billing.user_wallets SET main_credits = main_credits + 100 WHERE user_id = s;
  r := pg_temp.charge(k2, s, 10, a, s);
  PERFORM pg_temp.ok(r->>'charge_status' = 'charged' AND NOT EXISTS (SELECT 1 FROM billing.continuation_share_rewards WHERE charge_key = k2), 'self fork');
  -- 4. 作者分享自己卡的续章：40% + 15% 各一笔。
  r := pg_temp.charge(k3, g, 20, a, a);
  PERFORM pg_temp.ok((SELECT reward_amount FROM billing.character_creator_rewards WHERE charge_key = k3) = 8.0
    AND (SELECT reward_amount FROM billing.continuation_share_rewards WHERE charge_key = k3) = 3.0, 'creator + sharer');
  PERFORM pg_temp.ok((SELECT count(*) FROM billing.wallet_ledger WHERE user_id = a AND reference_id = k3::text) = 2, 'two ledger rows');
  -- 5. 付款人花分成池里的星尘：那部分不计 15%。A 池里 6.0（k1）+ 3.1（k2：S 先花掉自己池里的 2.3，7.7 × 40%）
  --    + 8.0 + 3.0（k3）= 20.1，另充 100；扣 30 → 计奖励 9.9 → 1.485 → 1.5。
  UPDATE billing.user_wallets SET main_credits = main_credits + 100 WHERE user_id = a;
  PERFORM pg_temp.ok((SELECT creator_reward_credits FROM billing.user_wallets WHERE user_id = a) = 20.1, 'A pool');
  r := pg_temp.charge(k4, a, 30, NULL, s);
  SELECT * INTO sr FROM billing.continuation_share_rewards WHERE charge_key = k4;
  PERFORM pg_temp.ok(sr.excluded_reward_credits = 20.1 AND sr.reward_amount = 1.5, 'pool excluded ' || row_to_json(sr)::text);
  -- 6. 退款 k1：40% 与 15% 都冲回。
  r := billing.refund_llm_usage_charge(k1, 'upstream_compensation');
  PERFORM pg_temp.ok(r->>'status' = 'refunded', 'refund ' || r::text);
  SELECT * INTO sr FROM billing.continuation_share_rewards WHERE charge_key = k1;
  PERFORM pg_temp.ok(sr.reversed_at IS NOT NULL AND sr.reversal_recovered_amount = 2.3 AND sr.reversal_debt_amount = 0, 'share reversed');
  PERFORM pg_temp.ok((SELECT reversed_at IS NOT NULL FROM billing.character_creator_rewards WHERE charge_key = k1), 'creator reversed');
  PERFORM pg_temp.ok((SELECT entry_type = 'continuation_share_reward_reversal' FROM billing.wallet_ledger WHERE id = sr.reversal_ledger_id), 'reversal ledger');
  PERFORM billing.refund_llm_usage_charge(k1, 'upstream_compensation');
  PERFORM pg_temp.ok((SELECT count(*) FROM billing.wallet_ledger WHERE entry_type = 'continuation_share_reward_reversal') = 1, 'refund replay');
  -- 7. 分享者已花光：冲回记欠款，下一笔奖励先抵欠款。
  r := pg_temp.charge(k5, f, 30, NULL, s);
  PERFORM pg_temp.ok((SELECT reward_amount FROM billing.continuation_share_rewards WHERE charge_key = k5) = 4.5, 'k5');
  UPDATE billing.user_wallets SET main_credits = 0, bonus_credits = 0, creator_reward_credits = 0 WHERE user_id = s;
  PERFORM billing.refund_llm_usage_charge(k5, 'upstream_compensation');
  PERFORM pg_temp.ok((SELECT reversal_debt_amount = 4.5 FROM billing.continuation_share_rewards WHERE charge_key = k5)
    AND (SELECT outstanding_debt FROM billing.character_creator_reward_balances WHERE creator_user_id = s) = 4.5, 'debt');
  r := pg_temp.charge(k6, f, 40, NULL, s);
  SELECT * INTO sr FROM billing.continuation_share_rewards WHERE charge_key = k6;
  PERFORM pg_temp.ok(sr.reward_amount = 6.0 AND sr.debt_offset_amount = 4.5 AND sr.credited_amount = 1.5, 'debt offset');
  PERFORM pg_temp.ok((SELECT outstanding_debt FROM billing.character_creator_reward_balances WHERE creator_user_id = s) = 0, 'debt cleared');
  -- 8. 冻结规则不对：整笔扣费失败。
  PERFORM pg_temp.err(format('SELECT pg_temp.charge(%L, %L, 10, NULL, %L, 0.2)', gen_random_uuid(), f, s), '22023');
  -- 9. 没有冻结键：照旧只发 40%。
  r := pg_temp.charge(gen_random_uuid(), f, 10, a, NULL);
  PERFORM pg_temp.ok(r->>'charge_status' = 'charged'
    AND (SELECT count(*) FROM billing.continuation_share_rewards) = 5, 'no share key');
END $$;

\echo '  K. 权限'
DO $$
BEGIN
  PERFORM pg_temp.ok(NOT has_table_privilege('service_role', 'app_core.character_continuations', 'SELECT')
    AND NOT has_table_privilege('service_role', 'experience.continuation_snapshots', 'SELECT')
    AND NOT has_table_privilege('service_role', 'billing.continuation_share_rewards', 'SELECT')
    AND NOT has_function_privilege('service_role', 'experience.mask_continuation_text(text,text[])', 'EXECUTE')
    AND NOT has_function_privilege('service_role', 'billing.grant_continuation_share_reward(billing.usage_charges)', 'EXECUTE')
    AND NOT has_function_privilege('anon', 'app_core.publish_continuation(uuid,uuid,uuid,text,text,uuid,integer,text,jsonb,text[],text)', 'EXECUTE')
    AND has_function_privilege('service_role', 'app_core.publish_continuation(uuid,uuid,uuid,text,text,uuid,integer,text,jsonb,text[],text)', 'EXECUTE')
    AND has_function_privilege('service_role', 'experience.fork_continuation(uuid,uuid,uuid)', 'EXECUTE')
    AND has_function_privilege('service_role', 'app_core.save_prose_preset(uuid,uuid,text,text,boolean,uuid)', 'EXECUTE'), 'privileges');
END $$;

\echo '  scenarios PASS'
