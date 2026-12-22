-- 续章迁移本地场景数据（在三份迁移之前加载，迁移要在有存量数据时执行）。全部是虚构数据。
-- 人：A 底卡作者；S 分享者（故事名「晚晚」，TG 名「林晚」，用户名 linwan）；F 接手者（有旧文风偏好、
--     在底卡上有自己的设定和人设）；G 路人；V 没有文风偏好的用户。
-- 卡：BASE 公开创作卡（A）；PRIV 私密创作卡（S）；OFFI 官方卡（无创作行）。
-- 会话（都属于 S）：S45 底卡 45 轮（记忆三版、状态栏、记忆栏）；S39 底卡 39 轮；SFAIL 底卡 41 轮、最后一轮失败；
--     SPRIV 私密卡 45 轮；STEST 底卡试聊 45 轮；SOFFI 官方卡 41 轮；S520 底卡 520 轮。
--     SA：底卡作者 A 自己的会话 41 轮，绑定的是作者草稿（未审核）。
-- 会话都绑定之后，底卡才补上状态栏和作者回复要求（旧版本里没有状态栏，发布时要回落到底卡现在这份）。
BEGIN;

INSERT INTO app_core.users (id, tg_id, tg_first_name, tg_username, display_name) VALUES
  ('a0000000-0000-4000-8000-00000000000a', 'cont-a', '作者甲', 'author_a', NULL),
  ('a0000000-0000-4000-8000-00000000000b', 'cont-s', '林晚', 'linwan', NULL),
  ('a0000000-0000-4000-8000-00000000000c', 'cont-f', '阿青', 'aqing', NULL),
  ('a0000000-0000-4000-8000-00000000000d', 'cont-g', '路人', 'passerby', NULL),
  ('a0000000-0000-4000-8000-00000000000e', 'cont-v', '小五', 'xiaowu', NULL);

INSERT INTO app_core.user_preferences (user_id, pref_custom_instructions, pref_story_name) VALUES
  ('a0000000-0000-4000-8000-00000000000b', '多写景物，少写心理', '晚晚'),
  ('a0000000-0000-4000-8000-00000000000c', '  接手者原来的文风  ', NULL),
  ('a0000000-0000-4000-8000-00000000000d', '   ', NULL),
  ('a0000000-0000-4000-8000-00000000000e', NULL, NULL);

INSERT INTO app_core.character_cover_assets (id, owner_user_id, storage_path, mime_type, byte_size, width, height) VALUES
  ('f0000000-0000-4000-8000-0000000000a0', 'a0000000-0000-4000-8000-00000000000a', 'cont/a0', 'image/png', 10, 10, 10),
  ('f0000000-0000-4000-8000-0000000000b1', 'a0000000-0000-4000-8000-00000000000b', 'cont/b1', 'image/png', 10, 10, 10),
  ('f0000000-0000-4000-8000-0000000000b2', 'a0000000-0000-4000-8000-00000000000b', 'cont/b2', 'image/png', 10, 10, 10),
  ('f0000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-00000000000c', 'cont/c1', 'image/png', 10, 10, 10),
  ('f0000000-0000-4000-8000-0000000000d1', 'a0000000-0000-4000-8000-00000000000d', 'cont/d1', 'image/png', 10, 10, 10);

INSERT INTO app_core.characters (id, name, description, first_mes, system_prompt, avatar_url, tags) VALUES
  ('c0000000-0000-4000-8000-0000000000b1', '沈砚', '底卡简介', '你好', '底卡设定：{{char}} 与 {{user}}',
   'creator-cover:f0000000-0000-4000-8000-0000000000a0', '["古风","权谋"]'),
  ('c0000000-0000-4000-8000-0000000000b2', '私密卡', '', '你好', '私密设定', 'creator-cover:f0000000-0000-4000-8000-0000000000b2', '[]'),
  ('c0000000-0000-4000-8000-0000000000b3', '官方卡', '', '你好', '官方设定', 'https://example.invalid/o.png', '["官方"]');
-- 创作卡（含私密）上架行都是启用的，私密靠 visibility 区分（can_use_character 要求上架行启用）。
UPDATE app_core.character_listings SET enabled = true WHERE character_id::text LIKE 'c0000000-0000-4000-8000-0000000000b_';
INSERT INTO app_core.character_creations
  (character_id, owner_user_id, state, visibility, approved_revision, published_revision, revision) VALUES
  ('c0000000-0000-4000-8000-0000000000b1', 'a0000000-0000-4000-8000-00000000000a', 'ready', 'public', 1, 1, 1),
  ('c0000000-0000-4000-8000-0000000000b2', 'a0000000-0000-4000-8000-00000000000b', 'ready', 'private', NULL, NULL, 1);
UPDATE app_core.character_creations SET draft_runtime = '{"system_prompt":"作者草稿（未审核）"}'
WHERE character_id = 'c0000000-0000-4000-8000-0000000000b1';

-- F 在底卡上已有设定：补充设定 + 自己人设库里的人设。
INSERT INTO app_core.user_personas (id, user_id, name, description, is_default) VALUES
  ('e0000000-0000-4000-8000-0000000000f1', 'a0000000-0000-4000-8000-00000000000c', '阿青', '阿青的人设', true);
INSERT INTO app_core.user_character_preferences
  (user_id, character_id, character_notes, persona_id, persona_disabled, memory_request, reply_guide_off) VALUES
  ('a0000000-0000-4000-8000-00000000000c', 'c0000000-0000-4000-8000-0000000000b1', 'F 自己的补充设定',
   'e0000000-0000-4000-8000-0000000000f1', false, 'F 的记忆要求', true);

INSERT INTO app_core.text_postprocess_versions (version, source, schema_version, policy_version, published_at, artifact)
VALUES (7, '{}', 1, 1, now(), '{"schema_version":1,"policy_version":1,"rules":[]}')
ON CONFLICT (version) DO NOTHING;

INSERT INTO experience.chat_sessions (id, user_id, character_id, title, creator_test) VALUES
  ('5e000000-0000-4000-8000-000000000045', 'a0000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-0000000000b1', 'S45', false),
  ('5e000000-0000-4000-8000-000000000039', 'a0000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-0000000000b1', 'S39', false),
  ('5e000000-0000-4000-8000-000000000041', 'a0000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-0000000000b1', 'SFAIL', false),
  ('5e000000-0000-4000-8000-0000000000a5', 'a0000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-0000000000b2', 'SPRIV', false),
  ('5e000000-0000-4000-8000-0000000000e5', 'a0000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-0000000000b1', 'STEST', true),
  ('5e000000-0000-4000-8000-0000000000f1', 'a0000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-0000000000b3', 'SOFFI', false),
  ('5e000000-0000-4000-8000-000000000520', 'a0000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-0000000000b1', 'S520', false),
  ('5e000000-0000-4000-8000-0000000000aa', 'a0000000-0000-4000-8000-00000000000a', 'c0000000-0000-4000-8000-0000000000b1', 'SA', false);

SELECT experience.text_postprocess_bind_enter();
SELECT experience.instruction_slot_mode_bind_enter();
INSERT INTO experience.chat_history (user_id, model, user_input, assistant_reply, character_id, status, session_id,
  turn_index, revision, postprocess_version, choice_rules_mode, rich_reply_metadata)
SELECT CASE WHEN s.tag = 'author' THEN 'a0000000-0000-4000-8000-00000000000a'::uuid
            ELSE 'a0000000-0000-4000-8000-00000000000b'::uuid END, 'model-' || s.tag,
       '林晚对沈砚说第' || i || '句，晚晚笑了，{{user}} 与 {{char}}',
       '沈砚看着林晚（linwan），第' || i || '轮回复',
       s.card, CASE WHEN s.tag = 'fail' AND i = s.n THEN 'failed' ELSE 'success' END, s.id, i, 0,
       7, 'full', jsonb_build_object('choices', jsonb_build_array('林晚去东边', '留下'))
FROM (VALUES
  ('5e000000-0000-4000-8000-000000000045'::uuid, 'c0000000-0000-4000-8000-0000000000b1'::uuid, 45, 's45'),
  ('5e000000-0000-4000-8000-000000000039'::uuid, 'c0000000-0000-4000-8000-0000000000b1'::uuid, 39, 's39'),
  ('5e000000-0000-4000-8000-000000000041'::uuid, 'c0000000-0000-4000-8000-0000000000b1'::uuid, 41, 'fail'),
  ('5e000000-0000-4000-8000-0000000000a5'::uuid, 'c0000000-0000-4000-8000-0000000000b2'::uuid, 45, 'priv'),
  ('5e000000-0000-4000-8000-0000000000e5'::uuid, 'c0000000-0000-4000-8000-0000000000b1'::uuid, 45, 'test'),
  ('5e000000-0000-4000-8000-0000000000f1'::uuid, 'c0000000-0000-4000-8000-0000000000b3'::uuid, 41, 'offi'),
  ('5e000000-0000-4000-8000-000000000520'::uuid, 'c0000000-0000-4000-8000-0000000000b1'::uuid, 520, 'long'),
  ('5e000000-0000-4000-8000-0000000000aa'::uuid, 'c0000000-0000-4000-8000-0000000000b1'::uuid, 41, 'author')
) AS s(id, card, n, tag)
CROSS JOIN LATERAL generate_series(1, s.n) AS i;

-- S45：第 40 轮失败（快照应跳过它）；第 44 轮回复被改写过（快照用改写后的内容）。
UPDATE experience.chat_history SET status = 'failed', assistant_reply = ''
WHERE session_id = '5e000000-0000-4000-8000-000000000045' AND turn_index = 40;
INSERT INTO experience.chat_message_overrides (session_id, message_id, role, content, deleted, version)
SELECT h.session_id, h.id, 'assistant', '林晚改写过的第 44 轮', false, 1
FROM experience.chat_history AS h WHERE h.session_id = '5e000000-0000-4000-8000-000000000045' AND h.turn_index = 44;

INSERT INTO experience.story_memories (session_id, version, content, covered_end_turn, prompt_version, model) VALUES
  ('5e000000-0000-4000-8000-000000000045', 1, '林晚初到（T1-T10）', 10, 'v5', 'mem-model'),
  ('5e000000-0000-4000-8000-000000000045', 2, '林晚与沈砚结识（T1-T30），晚晚记得', 30, 'v5', 'mem-model'),
  ('5e000000-0000-4000-8000-000000000045', 3, '最新记忆 林晚（T1-T42）', 42, 'v5', 'mem-model'),
  ('5e000000-0000-4000-8000-000000000520', 1, '长会话记忆 林晚（T1-T10）', 10, 'v5', 'mem-model');

INSERT INTO experience.chat_status_snapshots
  (session_id, user_id, anchor_history_id, anchor_turn_index, status_text, template_source, trigger)
SELECT session_id, user_id, id, turn_index, '林晚：心情好', 'card', 'auto'
FROM experience.chat_history WHERE session_id = '5e000000-0000-4000-8000-000000000045' AND turn_index = 43;
INSERT INTO experience.chat_memory_snapshots
  (session_id, user_id, anchor_history_id, anchor_turn_index, memory_snapshot, memory_chars, trigger, prompt_version)
SELECT session_id, user_id, id, turn_index, '{"items":["林晚记得沈砚"],"林晚":"键名不换"}', 6, 'auto', 3
FROM experience.chat_history WHERE session_id = '5e000000-0000-4000-8000-000000000045' AND turn_index = 20;

UPDATE app_core.characters SET status_bar_detail = '{"fields":["地点","好感"]}', reply_guide = '作者的回复要求'
WHERE id = 'c0000000-0000-4000-8000-0000000000b1';

INSERT INTO billing.user_wallets (user_id, main_credits) VALUES
  ('a0000000-0000-4000-8000-00000000000a', 0),
  ('a0000000-0000-4000-8000-00000000000b', 0),
  ('a0000000-0000-4000-8000-00000000000c', 1000),
  ('a0000000-0000-4000-8000-00000000000d', 1000)
ON CONFLICT (user_id) DO UPDATE SET main_credits = EXCLUDED.main_credits;

COMMIT;
