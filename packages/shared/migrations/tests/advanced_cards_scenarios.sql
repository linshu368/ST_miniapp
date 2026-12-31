-- 20261228_advanced_cards*.sql 执行后的场景（虚构数据）。每条断言失败即中止。
\set ON_ERROR_STOP 1
CREATE SCHEMA t;
CREATE FUNCTION t.ok(p boolean, m text) RETURNS void LANGUAGE plpgsql AS $$ BEGIN IF p IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %', m; END IF; RAISE NOTICE 'ok: %', m; END $$;
CREATE FUNCTION t.fails(q text, code text, m text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN EXECUTE q; EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = code THEN RAISE NOTICE 'ok: %', m; RETURN; END IF;
    RAISE EXCEPTION 'FAIL: % — got % %', m, SQLSTATE, SQLERRM;
  END;
  RAISE EXCEPTION 'FAIL: % — no error', m;
END $$;
CREATE FUNCTION t.shell(nm text, cover uuid, h text, body text) RETURNS jsonb LANGUAGE sql AS $$
  SELECT jsonb_build_object(
    'draft', jsonb_build_object('name', nm, 'description', '简介', 'opening', '', 'background', '', 'tags', '["测试"]'::jsonb, 'backgroundFiles', '[]'::jsonb),
    'runtime', jsonb_build_object('name', nm, 'description', '简介', 'first_mes', '', 'system_prompt', ''),
    'cover_asset_id', cover, 'content_hash', h, 'import_source', 'chunshui', 'raw_import', '{"ns":"taberna"}'::jsonb,
    'content', jsonb_build_object('info', jsonb_build_object('title', nm), 'prompt', jsonb_build_object('system_prompt', body), 'display', jsonb_build_object('guide_html', body)))
$$;
GRANT USAGE ON SCHEMA t TO service_role, authenticated;

INSERT INTO app_core.users VALUES ('00000000-0000-4000-8000-000000000001'), ('00000000-0000-4000-8000-000000000002');
INSERT INTO app_core.character_cover_assets(id, owner_user_id, storage_path, mime_type, byte_size, width, height)
  VALUES ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-000000000001', 'a', 'image/png', 1, 1, 1);
\set o '''00000000-0000-4000-8000-000000000001'''
\set p '''00000000-0000-4000-8000-000000000002'''
\set a '''aaaaaaaa-0000-4000-8000-000000000001'''
\set s '''bbbbbbbb-0000-4000-8000-000000000001'''
\set c '''00000000-0000-4000-8000-0000000000c1'''

SET ROLE service_role;
-- 简洁卡照旧
SELECT app_core.mutate_creator_character(:o, :s, 'create', NULL, '{"draft":{"name":"简","description":"介","opening":"开","background":"背","tags":["甲"],"backgroundFiles":[]},"runtime":{"name":"简","description":"介","first_mes":"开","system_prompt":"提"},"cover_asset_id":"00000000-0000-4000-8000-0000000000c1"}');
SELECT app_core.mutate_creator_character(:o, :s, 'publish', 1, '{"visibility":"public","review":{"approved":true,"reason":"直接发布"}}');
SELECT t.ok((SELECT card_format = 'simple' AND state = 'ready' AND approved_revision = 2 FROM app_core.character_creations WHERE character_id = :s), '简洁卡创建与公开发布不变');
-- 高级卡创建、重复提交
SELECT app_core.mutate_advanced_card(:o, :a, 'create', NULL, t.shell('高', NULL, 'h1', '一'));
SELECT app_core.mutate_advanced_card(:o, :a, 'create', NULL, t.shell('高', NULL, 'h1', '一'));
SELECT t.ok((SELECT count(*) = 1 FROM app_core.advanced_card_drafts), '重复导入只有一张卡');
SELECT t.ok((SELECT card_format = 'advanced' AND revision = 1 FROM app_core.character_creations WHERE character_id = :a), '记录为高级卡');
SELECT t.ok((SELECT raw_import->>'ns' = 'taberna' FROM app_core.advanced_card_drafts), '保留原始文件');
SELECT t.ok((SELECT enabled FROM app_core.character_listings WHERE character_id = :a), '作者可用');
-- 两类入口互相改不动
SELECT t.fails(format('SELECT app_core.mutate_creator_character(%L,%L,''save'',1,''{"draft":{},"runtime":{}}'')', :o, :a), 'P0404', '简洁入口不能改高级卡');
SELECT t.fails(format('SELECT app_core.mutate_creator_character(%L,%L,''create'',NULL,''{"draft":{},"runtime":{}}'')', :o, :a), 'P0404', '简洁入口不能重建高级卡');
SELECT t.fails(format('SELECT app_core.mutate_advanced_card(%L,%L,''save'',2,t.shell(''x'',NULL,''h'',''x''))', :o, :s), 'P0404', '高级入口不能改简洁卡');
SELECT t.fails(format('SELECT app_core.mutate_advanced_card(%L,%L,''save'',1,t.shell(''x'',NULL,''h'',''x''))', :p, :a), 'P0404', '别人不能改');
SELECT t.fails(format('SELECT app_core.mutate_advanced_card(%L,%L,''save'',1,t.shell(''高'',NULL,''h2'',''二'')-''content_hash'')', :o, :a), '22023', '缺正文指纹被拒');
-- 只改正文也要存下来；重复与冲突
SELECT app_core.mutate_advanced_card(:o, :a, 'save', 1, t.shell('高', :c, 'h2', '二'));
SELECT app_core.mutate_advanced_card(:o, :a, 'save', 2, t.shell('高', :c, 'h3', '三'));
SELECT t.ok((SELECT content_detail->'prompt'->>'system_prompt' = '三' FROM app_core.advanced_card_drafts), '外壳相同、只改正文也保存');
SELECT app_core.mutate_advanced_card(:o, :a, 'save', 2, t.shell('高', :c, 'h3', '三'));
SELECT t.ok((SELECT revision = 3 FROM app_core.character_creations WHERE character_id = :a), '重复保存不增加修订');
SELECT t.fails(format('SELECT app_core.mutate_advanced_card(%L,%L,''save'',2,t.shell(''高'',NULL,''h4'',''四''))', :o, :a), 'P0409', '旧修订被拒');
SELECT t.ok((SELECT content_detail->'prompt'->>'system_prompt' = '三' FROM app_core.advanced_card_drafts), '冲突不覆盖正文');
-- 未发布时别人不能用；作者能用草稿开聊
RESET ROLE;
INSERT INTO experience.chat_sessions(id, user_id, character_id) VALUES
  ('d0000000-0000-4000-8000-000000000001', :o, :a), ('d0000000-0000-4000-8000-000000000002', :p, :a);
INSERT INTO experience.chat_history(session_id) VALUES ('d0000000-0000-4000-8000-000000000001');
SELECT t.ok((SELECT v.prompt_snapshot->>'system_prompt' = '三' AND cv.audience = 'owner' AND cv.runtime->>'system_prompt' = '' AND v.prompt_snapshot->>'title' = '高' AND v.display_snapshot->>'title' = '高'
  FROM experience.chat_sessions s JOIN app_core.character_versions cv ON cv.id = s.character_version_id
  JOIN app_core.advanced_card_versions v ON v.version_id = cv.id WHERE s.id = 'd0000000-0000-4000-8000-000000000001'), '作者开聊绑定草稿版本');
SELECT t.fails($$INSERT INTO experience.chat_history(session_id) VALUES ('d0000000-0000-4000-8000-000000000002')$$, 'P0404', '未发布时别人不能开聊');
-- 没有开场白也能公开发布；版本在发布时写好
SET ROLE service_role;
SELECT app_core.mutate_advanced_card(:o, :a, 'publish', 3, '{"visibility":"public","review":{"approved":true,"reason":"直接发布"}}');
SELECT app_core.mutate_advanced_card(:o, :a, 'publish', 3, '{"visibility":"public","review":{"approved":true,"reason":"直接发布"}}');
SELECT t.ok((SELECT visibility = 'public' AND approved_revision = 4 AND published_revision = 4 FROM app_core.character_creations WHERE character_id = :a), '公开发布通过，重复提交无副作用');
SELECT t.ok((SELECT count(*) = 1 FROM app_core.character_versions WHERE character_id = :a AND audience = 'published'), '发布时写好一份版本');
SELECT t.ok((SELECT system_prompt = '' AND name = '高' FROM app_core.characters WHERE id = :a), '外壳有名字、没有正文');
-- 发布后作者继续改草稿：别人仍拿到发布时的内容，旧对话不变
SELECT app_core.mutate_advanced_card(:o, :a, 'save', 4, t.shell('高改', :c, 'h5', '五'));
RESET ROLE;
INSERT INTO experience.chat_history(session_id) VALUES ('d0000000-0000-4000-8000-000000000002');
SELECT t.ok((SELECT v.prompt_snapshot->>'system_prompt' = '三' FROM experience.chat_sessions s
  JOIN app_core.advanced_card_versions v ON v.version_id = s.character_version_id WHERE s.id = 'd0000000-0000-4000-8000-000000000002'), '别人拿到发布时的内容');
INSERT INTO experience.chat_sessions(id, user_id, character_id, branch_source_session_id)
  VALUES ('d0000000-0000-4000-8000-000000000003', :p, :a, 'd0000000-0000-4000-8000-000000000002');
SELECT t.ok((SELECT a.character_version_id = b.character_version_id FROM experience.chat_sessions a, experience.chat_sessions b
  WHERE a.id = 'd0000000-0000-4000-8000-000000000002' AND b.id = 'd0000000-0000-4000-8000-000000000003'), '分支继承同一版本');
-- 转私密不产生新版本；再公开发布当前草稿
SET ROLE service_role;
SELECT app_core.mutate_advanced_card(:o, :a, 'visibility', 5, '{"visibility":"private"}');
SELECT t.ok((SELECT count(*) = 1 FROM app_core.character_versions WHERE character_id = :a AND audience = 'published'), '转私密不产生版本');
SELECT app_core.mutate_advanced_card(:o, :a, 'visibility', 6, '{"visibility":"public","review":{"approved":true,"reason":"直接发布"}}');
SELECT t.ok((SELECT v.prompt_snapshot->>'system_prompt' = '五' FROM app_core.character_versions cv JOIN app_core.advanced_card_versions v ON v.version_id = cv.id
  WHERE cv.character_id = :a AND cv.audience = 'published' ORDER BY source_revision DESC LIMIT 1), '再公开用当前草稿');
-- 简洁卡开聊不变
RESET ROLE;
INSERT INTO experience.chat_sessions(id, user_id, character_id) VALUES ('d0000000-0000-4000-8000-000000000004', :o, :s);
INSERT INTO experience.chat_history(session_id) VALUES ('d0000000-0000-4000-8000-000000000004');
SELECT t.ok((SELECT cv.runtime->>'system_prompt' = '提' AND NOT EXISTS (SELECT 1 FROM app_core.advanced_card_versions v WHERE v.version_id = cv.id)
  FROM experience.chat_sessions s JOIN app_core.character_versions cv ON cv.id = s.character_version_id WHERE s.id = 'd0000000-0000-4000-8000-000000000004'), '简洁卡绑定逻辑不变');
-- 对话设置：没有行＝默认；只能改自己的高级卡对话
SET ROLE service_role;
\set s1 'd0000000-0000-4000-8000-000000000001'
SELECT experience.save_advanced_chat_settings(:o, :'s1', '{"top_p":0.5,"system_prompt":"本对话"}');
SELECT experience.save_advanced_chat_settings(:o, :'s1', '{"top_p":0.6,"temperature":1.05}');
SELECT t.ok((SELECT count(*) = 1 AND max(top_p) = 0.6 AND max(system_prompt) = '本对话' AND max(temperature) = 1.05 FROM experience.advanced_chat_settings), '一段对话一行，没带的项不动');
SELECT t.ok((SELECT experience.save_advanced_chat_settings(:o, :'s1', '{"top_p":null,"system_prompt":null}') = '{"system_prompt":"","pre_prompt":"","post_prompt":"","temperature":1.05,"top_p":null,"frequency_penalty":null,"presence_penalty":null}'), 'null 恢复默认，返回保存后的全部设置');
SELECT t.fails(format('SELECT experience.save_advanced_chat_settings(%L,%L,''{"top_p":0.3}'')', :p, :'s1'), 'P0002', '不能改别人的对话设置');
SELECT t.fails(format('SELECT experience.save_advanced_chat_settings(%L,''d0000000-0000-4000-8000-000000000004'',''{"top_p":0.3}'')', :o), 'P0002', '简洁卡没有这项设置');
SELECT t.fails(format('SELECT experience.save_advanced_chat_settings(%L,%L,''{"top_p":1.5}'')', :o, :'s1'), '23514', '模型参数超范围被拒');
SELECT t.fails(format('SELECT experience.save_advanced_chat_settings(%L,%L,''{"session_id":null}'')', :o, :'s1'), '22023', '不认识的项被拒');
SELECT t.fails('INSERT INTO experience.advanced_chat_settings(session_id) VALUES (''d0000000-0000-4000-8000-000000000002'')', '42501', '应用角色不能直接写设置');
-- 这段对话单独的世界书：整份替换，空数组就是没有
SELECT experience.save_advanced_chat_world_book(:o, :'s1', '[{"name":"旧"}]');
SELECT t.ok((SELECT experience.save_advanced_chat_world_book(:o, :'s1', '[{"name":"甲"},{"name":"乙"}]') = '[{"name":"甲"},{"name":"乙"}]'), '返回保存后的条目，顺序不变');
SELECT t.ok((SELECT count(*) = 1 AND max(entries_detail->1->>'name') = '乙' FROM experience.advanced_chat_world_books), '一段对话一行，后存的替换前面的');
SELECT t.fails(format('SELECT experience.save_advanced_chat_world_book(%L,%L,''[]'')', :p, :'s1'), 'P0002', '不能改别人对话的世界书');
SELECT t.fails(format('SELECT experience.save_advanced_chat_world_book(%L,''d0000000-0000-4000-8000-000000000004'',''[]'')', :o), 'P0002', '简洁卡没有对话世界书');
SELECT t.fails(format('SELECT experience.save_advanced_chat_world_book(%L,%L,''{}'')', :o, :'s1'), '22023', '条目必须是数组');
SELECT t.fails(format('SELECT experience.save_advanced_chat_world_book(%L,%L,NULL)', :o, :'s1'), '22023', '没传条目被拒');
SELECT t.fails(format('SELECT experience.save_advanced_chat_world_book(%L,%L,jsonb_build_array(repeat(''字'',300000)))', :o, :'s1'), '23514', '条目总量超限被拒');
SELECT t.fails('INSERT INTO experience.advanced_chat_world_books(session_id, entries_detail) VALUES (''d0000000-0000-4000-8000-000000000002'', ''[]'')', '42501', '应用角色不能直接写对话世界书');
SELECT app_core.save_user_advanced_chat_preferences(:o, '{"top_p":0.8}');
SELECT t.ok((SELECT app_core.save_user_advanced_chat_preferences(:o, '{"temperature":0.7}') = '{"temperature":0.70,"top_p":0.80,"frequency_penalty":null,"presence_penalty":null}'), '玩家的全局模型参数按补丁改');
RESET ROLE;
INSERT INTO experience.chat_sessions(id, user_id, character_id, branch_source_session_id) VALUES ('d0000000-0000-4000-8000-000000000005', :o, :a, :'s1');
SELECT t.ok((SELECT temperature = 1.05 FROM experience.advanced_chat_settings WHERE session_id = 'd0000000-0000-4000-8000-000000000005'), '开分支带上设置');
SELECT t.ok((SELECT entries_detail->0->>'name' = '甲' FROM experience.advanced_chat_world_books WHERE session_id = 'd0000000-0000-4000-8000-000000000005'), '开分支带上对话世界书');
SET ROLE service_role;
SELECT experience.save_advanced_chat_world_book(:o, 'd0000000-0000-4000-8000-000000000005', '[]');
RESET ROLE;
SELECT t.ok((SELECT count(*) = 1 AND bool_and(session_id = :'s1') FROM experience.advanced_chat_world_books), '清空分支的，原对话不受影响');
-- 继续剧情：只有高级卡能不带玩家的话开新一轮
SELECT experience.start_chat_history_turn(:'s1', '', 'm');
SELECT t.ok((SELECT count(*) = 1 FROM experience.chat_history WHERE session_id = :'s1' AND user_input = '' AND status = 'streaming'), '高级卡可以继续剧情');
SELECT t.ok((SELECT experience.start_chat_history_turn('d0000000-0000-4000-8000-000000000004', '你好', 'm')->>'turn_index' = '1'), '简洁卡照常开轮');
SELECT t.fails('SELECT experience.start_chat_history_turn(''d0000000-0000-4000-8000-000000000004'','' '',''m'')', '22023', '简洁卡仍然拒绝空话');
SELECT t.fails(format('SELECT experience.start_chat_history_turn(%L,NULL,''m'')', :'s1'), '22023', '没传内容仍然拒绝');
SELECT experience.start_chat_history_regeneration(:'s1', NULL, 'm');
SELECT t.ok((SELECT max(revision) = 1 FROM experience.chat_history WHERE session_id = :'s1'), '继续剧情的那一轮可以重新生成');
UPDATE experience.chat_history SET test_user_deleted = true WHERE session_id = :'s1';
SELECT t.fails(format('SELECT experience.start_chat_history_regeneration(%L,NULL,''m'')', :'s1'), '55000', '玩家删掉的话不能重新生成');
UPDATE experience.chat_history SET user_input = '' WHERE session_id = 'd0000000-0000-4000-8000-000000000004';
SELECT t.fails('SELECT experience.start_chat_history_regeneration(''d0000000-0000-4000-8000-000000000004'',NULL,''m'')', '55000', '简洁卡空话仍然不能重新生成');
RESET ROLE;
-- 不可变与权限
SELECT t.fails('UPDATE app_core.advanced_card_versions SET prompt_snapshot = ''{}''', '55000', '版本不可改');
SET ROLE service_role;
SELECT t.fails('UPDATE app_core.advanced_card_drafts SET import_source = ''blank''', '42501', '应用角色不能直接写草稿');
SELECT t.fails(format('SELECT app_core.ensure_advanced_card_version(%L,''owner'')', :a), '42501', '应用角色不能直接生成版本');
RESET ROLE; SET ROLE authenticated;
SELECT t.fails('SELECT count(*) FROM app_core.advanced_card_drafts', '42501', '登录用户直连读不到');
RESET ROLE; SET ROLE service_role;
-- 删除沿用现有入口，两类共用
SELECT app_core.mutate_creator_character(:o, :a, 'delete', NULL, '{}');
SELECT t.ok((SELECT deleted_at IS NOT NULL AND visibility = 'private' FROM app_core.character_creations WHERE character_id = :a), '删除沿用现有入口');
SELECT t.fails(format('SELECT app_core.mutate_advanced_card(%L,%L,''save'',8,t.shell(''x'',NULL,''h'',''x''))', :o, :a), 'P0404', '删除后不能再改');
-- 官方发布的卡归系统用户
SELECT app_core.mutate_advanced_card('c0f1c1a1-1230-4000-8000-000000000000', gen_random_uuid(), 'create', NULL, t.shell('官', NULL, 'g1', '一'));
SELECT t.ok((SELECT count(*) = 1 FROM app_core.character_creations WHERE owner_user_id = 'c0f1c1a1-1230-4000-8000-000000000000'), '系统用户名下可以建卡');
-- 采购批次与没写标签的卡
\set b '''aaaaaaaa-0000-4000-8000-0000000000b1'''
SELECT app_core.mutate_advanced_card(:o, :b, 'create', NULL, t.shell('批', :c, 'b1', '一') || '{"purchase_batch":"2026-12-30"}' || jsonb_build_object('draft', (t.shell('批', :c, 'b1', '一')->'draft') || '{"tags":[]}'));
SELECT app_core.mutate_advanced_card(:o, :b, 'publish', 1, '{"visibility":"public","review":{"approved":true,"reason":"直接发布"}}');
SELECT t.ok((SELECT state = 'ready' AND visibility = 'public' FROM app_core.character_creations WHERE character_id = :b), '大世界卡没标签也能公开');
SELECT app_core.mutate_advanced_card(:o, :b, 'save', 2, t.shell('批', :c, 'b2', '二'));
RESET ROLE;
SELECT t.ok((SELECT purchase_batch = '2026-12-30' FROM app_core.advanced_card_drafts WHERE character_id = :b), '批次建卡时写入，之后保存不会丢');
SELECT t.ok((SELECT purchase_batch IS NULL FROM app_core.advanced_card_drafts WHERE character_id = :a), '自己导入的卡没有批次');
SET ROLE service_role;
SELECT t.fails(format('SELECT app_core.mutate_advanced_card(%L,gen_random_uuid(),''create'',NULL,t.shell(''批'',NULL,''b3'',''一'')||''{"purchase_batch":"第一批"}'')', :o), '23514', '批次必须是日期');
SELECT app_core.mutate_creator_character(:o, 'bbbbbbbb-0000-4000-8000-0000000000b2', 'create', NULL, '{"draft":{"name":"简","description":"介","opening":"开","background":"背","tags":[],"backgroundFiles":[]},"runtime":{"name":"简","description":"介","first_mes":"开","system_prompt":"提"},"cover_asset_id":"00000000-0000-4000-8000-0000000000c1"}');
SELECT t.fails(format('SELECT app_core.mutate_creator_character(%L,''bbbbbbbb-0000-4000-8000-0000000000b2'',''publish'',1,''{"visibility":"public","review":{"approved":true,"reason":"直接发布"}}'')', :o), '22023', '纯文本卡照旧要标签');
-- 每小时上限：两类卡一起数，满 50 张再建就拒，一小时前建的不算
RESET ROLE;
\set q '''00000000-0000-4000-8000-000000000003'''
INSERT INTO app_core.users VALUES (:q);
SET ROLE service_role;
SELECT count(app_core.mutate_advanced_card(:q, gen_random_uuid(), 'create', NULL, t.shell('高', NULL, 'h' || n, '一'))) FROM generate_series(1, 50) n;
SELECT t.ok((SELECT count(*) = 50 FROM app_core.character_creations WHERE owner_user_id = :q), '一小时内可以建满 50 张');
SELECT t.fails(format('SELECT app_core.mutate_advanced_card(%L,gen_random_uuid(),''create'',NULL,t.shell(''高'',NULL,''h51'',''一''))', :q), 'P0429', '每小时第 51 张被拒');
RESET ROLE;
UPDATE app_core.character_creations SET created_at = now() - interval '61 minutes' WHERE owner_user_id = :q;
SET ROLE service_role;
SELECT app_core.mutate_advanced_card(:q, gen_random_uuid(), 'create', NULL, t.shell('高', NULL, 'h52', '一'));
SELECT t.ok((SELECT count(*) = 51 FROM app_core.character_creations WHERE owner_user_id = :q), '过了一小时可以接着建');
-- 官方发布不受这个上限
SELECT count(app_core.mutate_advanced_card('c0f1c1a1-1230-4000-8000-000000000000', gen_random_uuid(), 'create', NULL, t.shell('官', NULL, 'o' || n, '一'))) FROM generate_series(1, 60) n;
SELECT t.ok((SELECT count(*) = 61 FROM app_core.character_creations WHERE owner_user_id = 'c0f1c1a1-1230-4000-8000-000000000000' AND created_at > now() - interval '1 hour'), '官方发布不受每小时上限');
