-- Domain: app_core（MOD 的内容） + experience（玩家启用了谁、在一段对话里怎么取舍）
-- 设计：.trellis/tasks/12-31-world-card-mods/design.md §2。
--
-- 做什么：大世界卡的可选 MOD。
--   1. app_core.card_mods（E）：一个 MOD，含作者草稿；发布过的内容在下面这张表。
--   2. app_core.card_mod_versions（E，不可变）：每次发布的内容，外加列表要排序、筛选的数字。
--   3. app_core.mutate_card_mod：上面两张表的唯一写入口。
--   4. experience.user_card_mods（S）：玩家用过谁的 MOD。
--      experience.card_mod_enables（S）：启用在哪。
--      写入口 experience.set_card_mod_scope、experience.drop_card_mod。
--   5. experience.advanced_chat_mod_choices（S）：一段对话里九项内容各用谁的。
--      写入口 experience.save_advanced_chat_mod_choices。
--   6. 开分支时「本对话」的 MOD 和取舍一起带过去。
-- 前置：20261228_advanced_cards.sql、20261231_advanced_chat_world_book.sql。
-- 执行：TEST → 生产；先库后码，新后端读对话时会连这几张表。只加不改旧数据。
-- 回滚：退回应用即可，表留着无害。要删干净时先把 inherit_advanced_chat_settings 换回
--   20261231_advanced_chat_world_book.sql 里的原文，再删这五张表和五个函数。
-- 验证：node packages/shared/scripts/test-card-mods-migration.mjs
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $preflight$
BEGIN
  IF to_regclass('experience.advanced_chat_world_books') IS NULL
     OR to_regprocedure('app_core.can_use_character(uuid,uuid)') IS NULL
     OR to_regprocedure('app_core.guard_character_version_immutable()') IS NULL THEN
    RAISE EXCEPTION 'card mods: prerequisite objects missing';
  END IF;
  IF to_regclass('app_core.card_mods') IS NOT NULL THEN
    RAISE EXCEPTION 'card mods: target objects already exist';
  END IF;
END
$preflight$;

-- ── 1. MOD ─────────────────────────────────────────────────────────────────
CREATE TABLE app_core.card_mods (
  id uuid NOT NULL,
  owner_user_id uuid NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  visibility text NOT NULL DEFAULT 'private',
  for_one_card boolean NOT NULL DEFAULT false,
  character_id uuid NULL,
  content_detail jsonb NOT NULL,
  published_version_id uuid NULL,
  shared_version_id uuid NULL,
  first_shared_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz NULL,
  CONSTRAINT card_mods_pkey PRIMARY KEY (id),
  CONSTRAINT card_mods_owner_fkey FOREIGN KEY (owner_user_id) REFERENCES app_core.users(id) ON DELETE CASCADE,
  CONSTRAINT card_mods_character_fkey FOREIGN KEY (character_id) REFERENCES app_core.characters(id) ON DELETE SET NULL,
  CONSTRAINT card_mods_visibility_check CHECK (visibility IN ('private', 'public')),
  CONSTRAINT card_mods_public_check CHECK (visibility = 'private' OR shared_version_id IS NOT NULL),
  CONSTRAINT card_mods_character_check CHECK (character_id IS NULL OR for_one_card),
  CONSTRAINT card_mods_content_check CHECK (
    jsonb_typeof(content_detail) = 'object'
    AND coalesce(jsonb_typeof(content_detail->'prompt') = 'object', false)
    AND coalesce(jsonb_typeof(content_detail->'display') = 'object', false))
);
COMMENT ON TABLE app_core.card_mods IS
  '大世界卡的可选 MOD，一个一行。只由 app_core.mutate_card_mod 写；只软删除，别人可能还在用。';
COMMENT ON COLUMN app_core.card_mods.content_detail IS
  '作者的草稿，结构见 shared CardModContentSchema（从卡的内容里取的栏目）；发布前不影响任何人。';
COMMENT ON COLUMN app_core.card_mods.published_version_id IS '作者自己用的内容：最后一次发布，公开私有都算。空 = 还是草稿。';
COMMENT ON COLUMN app_core.card_mods.shared_version_id IS
  '别人用的内容：最后一次公开发布。转为私有或删除后仍留着，已经在用的人接着用。';
COMMENT ON COLUMN app_core.card_mods.for_one_card IS
  'true = 只能用在 character_id 那张卡上。单独存一列：卡被删掉后 character_id 会变空，不能因此变成通用。';
COMMENT ON COLUMN app_core.card_mods.first_shared_at IS '第一次公开的时间，市场按它排「最新」；更新不会重新置顶。';
CREATE INDEX card_mods_owner ON app_core.card_mods (owner_user_id, updated_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX card_mods_market ON app_core.card_mods (first_shared_at DESC) WHERE visibility = 'public' AND deleted_at IS NULL;

-- ── 2. 发布过的内容 ──────────────────────────────────────────────────────────
CREATE TABLE app_core.card_mod_versions (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  mod_id uuid NOT NULL,
  title text NOT NULL,
  summary text NOT NULL,
  tags text[] NOT NULL,
  recommended_model text NOT NULL,
  system_chars integer NOT NULL,
  pre_chars integer NOT NULL,
  post_chars integer NOT NULL,
  world_book_chars integer NOT NULL,
  world_book_count integer NOT NULL,
  text_rule_count integer NOT NULL,
  has_css boolean NOT NULL,
  has_background_desktop boolean NOT NULL,
  has_background_mobile boolean NOT NULL,
  has_model_params boolean NOT NULL,
  prompt_snapshot jsonb NOT NULL,
  display_snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT card_mod_versions_pkey PRIMARY KEY (id),
  CONSTRAINT card_mod_versions_mod_fkey FOREIGN KEY (mod_id) REFERENCES app_core.card_mods(id) ON DELETE CASCADE,
  CONSTRAINT card_mod_versions_title_check CHECK (btrim(title) <> ''),
  CONSTRAINT card_mod_versions_prompt_check CHECK (jsonb_typeof(prompt_snapshot) = 'object'),
  CONSTRAINT card_mod_versions_display_check CHECK (jsonb_typeof(display_snapshot) = 'object')
);
COMMENT ON TABLE app_core.card_mod_versions IS
  'MOD 每次发布的内容，写入后不改，后端按 id 缓存。只由 app_core.mutate_card_mod 写。';
COMMENT ON COLUMN app_core.card_mod_versions.prompt_snapshot IS '每轮拼提示词要读的部分（草稿的 prompt）。';
COMMENT ON COLUMN app_core.card_mod_versions.display_snapshot IS '进聊天页才读的部分（草稿的 display）：样式、背景。';
COMMENT ON COLUMN app_core.card_mod_versions.system_chars IS '各项字数、条数和有没有，见 shared cardModFacts；列表显示、排序、筛选用。';
CREATE INDEX card_mod_versions_mod ON app_core.card_mod_versions (mod_id);
ALTER TABLE app_core.card_mods
  ADD CONSTRAINT card_mods_published_fkey FOREIGN KEY (published_version_id) REFERENCES app_core.card_mod_versions(id),
  ADD CONSTRAINT card_mods_shared_fkey FOREIGN KEY (shared_version_id) REFERENCES app_core.card_mod_versions(id);

-- ── 3. 玩家这一侧 ────────────────────────────────────────────────────────────
CREATE TABLE experience.user_card_mods (
  user_id uuid NOT NULL,
  mod_id uuid NOT NULL,
  added_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz NULL,
  CONSTRAINT user_card_mods_pkey PRIMARY KEY (user_id, mod_id),
  CONSTRAINT user_card_mods_user_fkey FOREIGN KEY (user_id) REFERENCES app_core.users(id) ON DELETE CASCADE
);
COMMENT ON TABLE experience.user_card_mods IS
  '玩家用过的、别人做的 MOD。移出只写 removed_at，行留着：「多少人用过」按行数算。mod_id 软引用 app_core.card_mods。';
CREATE INDEX user_card_mods_mod ON experience.user_card_mods (mod_id);

CREATE TABLE experience.card_mod_enables (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  mod_id uuid NOT NULL,
  scope text NOT NULL,
  character_id uuid NULL,
  session_id uuid NULL,
  enabled_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT card_mod_enables_pkey PRIMARY KEY (id),
  CONSTRAINT card_mod_enables_once UNIQUE NULLS NOT DISTINCT (user_id, mod_id, character_id, session_id),
  CONSTRAINT card_mod_enables_user_fkey FOREIGN KEY (user_id) REFERENCES app_core.users(id) ON DELETE CASCADE,
  CONSTRAINT card_mod_enables_character_fkey FOREIGN KEY (character_id) REFERENCES app_core.characters(id) ON DELETE CASCADE,
  CONSTRAINT card_mod_enables_session_fkey FOREIGN KEY (session_id) REFERENCES experience.chat_sessions(id) ON DELETE CASCADE,
  CONSTRAINT card_mod_enables_scope_check CHECK (
    (scope = 'global' AND character_id IS NULL AND session_id IS NULL)
    OR (scope = 'character' AND character_id IS NOT NULL AND session_id IS NULL)
    OR (scope = 'session' AND character_id IS NOT NULL AND session_id IS NOT NULL))
);
COMMENT ON TABLE experience.card_mod_enables IS
  'MOD 启用在哪，有行就是启用：global 所有大世界卡对话 / character 这张卡的所有对话 / session 这一段对话。同一段对话里一个 MOD 只会有一行管到它。mod_id 软引用 app_core.card_mods。';
COMMENT ON COLUMN experience.card_mod_enables.enabled_at IS '先启用的在前；只能用一个的内容默认用最早启用的那个。';
CREATE INDEX card_mod_enables_mod ON experience.card_mod_enables (mod_id);
CREATE INDEX card_mod_enables_session ON experience.card_mod_enables (session_id) WHERE session_id IS NOT NULL;

CREATE TABLE experience.advanced_chat_mod_choices (
  session_id uuid NOT NULL,
  choices_detail jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT advanced_chat_mod_choices_pkey PRIMARY KEY (session_id),
  CONSTRAINT advanced_chat_mod_choices_session_fkey FOREIGN KEY (session_id)
    REFERENCES experience.chat_sessions(id) ON DELETE CASCADE,
  CONSTRAINT advanced_chat_mod_choices_check CHECK (
    jsonb_typeof(choices_detail) = 'object' AND char_length(choices_detail::text) <= 200000)
);
COMMENT ON TABLE experience.advanced_chat_mod_choices IS
  '玩家在这段对话里对 MOD 九项内容做的取舍，最多一行，没有行 = 全按默认规则。只由 experience.save_advanced_chat_mod_choices 写，开分支时一起复制。';
COMMENT ON COLUMN experience.advanced_chat_mod_choices.choices_detail IS
  '结构见 shared CardModChoicesSchema：pick 选了谁、skip 去掉了谁、order 自己排的先后。';

ALTER TABLE app_core.card_mods ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_core.card_mod_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE experience.user_card_mods ENABLE ROW LEVEL SECURITY;
ALTER TABLE experience.card_mod_enables ENABLE ROW LEVEL SECURITY;
ALTER TABLE experience.advanced_chat_mod_choices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_core.card_mods, app_core.card_mod_versions, experience.user_card_mods,
  experience.card_mod_enables, experience.advanced_chat_mod_choices FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON app_core.card_mods, app_core.card_mod_versions, experience.user_card_mods,
  experience.card_mod_enables, experience.advanced_chat_mod_choices TO service_role;

-- ── 4. 作者写入口 ────────────────────────────────────────────────────────────
CREATE FUNCTION app_core.mutate_card_mod(
  p_user_id uuid, p_mod_id uuid, p_action text, p_expected_revision integer, p_payload jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
  r app_core.card_mods;
  v_current app_core.card_mod_versions;
  v_next app_core.card_mod_versions;
  v_character uuid := nullif(p_payload->>'character_id', '')::uuid;
  v_public boolean := p_payload->>'visibility' = 'public';
BEGIN
  IF p_action NOT IN ('create', 'save', 'publish', 'delete') THEN
    RAISE EXCEPTION 'invalid card mod action' USING ERRCODE = '22023';
  END IF;
  IF p_action = 'create' THEN
    -- 防脚本刷，和建卡同一个上限；官方发布（系统用户）不受限
    PERFORM pg_advisory_xact_lock(hashtextextended('card_mod_create:' || p_user_id::text, 0));
    IF NOT EXISTS (SELECT 1 FROM app_core.card_mods m WHERE m.id = p_mod_id)
       AND p_user_id <> 'c0f1c1a1-1230-4000-8000-000000000000'::uuid
       AND (SELECT count(*) FROM app_core.card_mods m
             WHERE m.owner_user_id = p_user_id AND m.created_at > now() - interval '1 hour') >= 50 THEN
      RAISE EXCEPTION 'too many card mods' USING ERRCODE = 'P0429';
    END IF;
    INSERT INTO app_core.card_mods (id, owner_user_id, content_detail)
    VALUES (p_mod_id, p_user_id, p_payload->'content') ON CONFLICT (id) DO NOTHING;
  END IF;

  SELECT m.* INTO r FROM app_core.card_mods m WHERE m.id = p_mod_id AND m.owner_user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'card mod not found' USING ERRCODE = 'P0404';
  END IF;
  IF p_action = 'delete' THEN
    UPDATE app_core.card_mods m SET visibility = 'private', deleted_at = coalesce(m.deleted_at, now()), updated_at = now()
     WHERE m.id = p_mod_id;
    RETURN;
  END IF;
  IF r.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'card mod not found' USING ERRCODE = 'P0404';
  END IF;
  IF p_action = 'create' THEN
    RETURN;
  END IF;

  IF p_action = 'save' THEN
    -- 断网重试：内容已经存上了就算成功
    IF r.content_detail = p_payload->'content' THEN
      RETURN;
    END IF;
    IF r.revision IS DISTINCT FROM p_expected_revision THEN
      RAISE EXCEPTION 'card mod changed' USING ERRCODE = 'P0409';
    END IF;
    UPDATE app_core.card_mods m SET content_detail = p_payload->'content', revision = m.revision + 1, updated_at = now()
     WHERE m.id = p_mod_id;
    RETURN;
  END IF;

  IF r.revision IS DISTINCT FROM p_expected_revision THEN
    RAISE EXCEPTION 'card mod changed' USING ERRCODE = 'P0409';
  END IF;
  IF p_payload->>'visibility' IS NULL OR p_payload->>'visibility' NOT IN ('private', 'public') THEN
    RAISE EXCEPTION 'invalid card mod visibility' USING ERRCODE = '22023';
  END IF;
  IF v_character IS NOT NULL AND NOT (
    app_core.can_use_character(p_user_id, v_character)
    AND EXISTS (SELECT 1 FROM app_core.character_creations cr
                 WHERE cr.character_id = v_character AND cr.card_format = 'advanced')) THEN
    RAISE EXCEPTION 'card unavailable' USING ERRCODE = 'P0405';
  END IF;

  v_next := jsonb_populate_record(NULL::app_core.card_mod_versions, p_payload->'facts');
  v_next.id := gen_random_uuid();
  v_next.mod_id := p_mod_id;
  v_next.title := btrim(r.content_detail->'info'->>'title');
  v_next.summary := r.content_detail->'info'->>'summary';
  v_next.tags := ARRAY(SELECT jsonb_array_elements_text(r.content_detail->'info'->'tags'));
  v_next.recommended_model := r.content_detail->'display'->>'recommended_model';
  v_next.prompt_snapshot := r.content_detail->'prompt';
  v_next.display_snapshot := r.content_detail->'display';
  v_next.created_at := now();
  SELECT v.* INTO v_current FROM app_core.card_mod_versions v WHERE v.id = r.published_version_id;
  -- 内容没变（只改可见性、断网重试）就接着用原来那一版
  IF v_current.id IS NOT NULL
     AND to_jsonb(v_current) - ARRAY['id', 'created_at'] = to_jsonb(v_next) - ARRAY['id', 'created_at'] THEN
    v_next.id := v_current.id;
  ELSE
    INSERT INTO app_core.card_mod_versions VALUES (v_next.*);
  END IF;
  UPDATE app_core.card_mods m SET
    visibility = p_payload->>'visibility',
    for_one_card = v_character IS NOT NULL,
    character_id = v_character,
    published_version_id = v_next.id,
    shared_version_id = CASE WHEN v_public THEN v_next.id ELSE m.shared_version_id END,
    first_shared_at = CASE WHEN v_public THEN coalesce(m.first_shared_at, now()) ELSE m.first_shared_at END,
    updated_at = now()
   WHERE m.id = p_mod_id;
END
$fn$;
COMMENT ON FUNCTION app_core.mutate_card_mod(uuid, uuid, text, integer, jsonb) IS
  'MOD 的唯一写入口：create / save（草稿，带修订号）/ publish（把草稿变成正在用的内容）/ delete（软删除）。';
REVOKE ALL ON FUNCTION app_core.mutate_card_mod(uuid, uuid, text, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_core.mutate_card_mod(uuid, uuid, text, integer, jsonb) TO service_role;

-- ── 5. 玩家写入口 ────────────────────────────────────────────────────────────
CREATE FUNCTION experience.set_card_mod_scope(
  p_user_id uuid, p_mod_id uuid, p_scope text, p_session_id uuid, p_max_active integer)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
  v_character uuid;
  v_mod app_core.card_mods;
BEGIN
  IF p_scope NOT IN ('global', 'character', 'session')
     OR (p_scope IN ('character', 'session') AND p_session_id IS NULL) THEN
    RAISE EXCEPTION 'invalid card mod scope' USING ERRCODE = '22023';
  END IF;
  -- 同一个玩家的启用排队：连点两下不会各留一行，也不会一起越过数量上限
  PERFORM pg_advisory_xact_lock(hashtextextended('card_mod_scope:' || p_user_id::text, 0));
  IF p_session_id IS NOT NULL THEN
    SELECT s.character_id INTO v_character FROM experience.chat_sessions s
      JOIN app_core.character_creations cr ON cr.character_id = s.character_id AND cr.card_format = 'advanced'
     WHERE s.id = p_session_id AND s.user_id = p_user_id AND s.deleted_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'chat session not found' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  IF p_scope IS NOT NULL THEN
    SELECT m.* INTO v_mod FROM app_core.card_mods m WHERE m.id = p_mod_id AND CASE
      WHEN m.owner_user_id = p_user_id THEN m.published_version_id IS NOT NULL AND m.deleted_at IS NULL
      -- 作者收回以后，用过的人还能再打开
      ELSE m.shared_version_id IS NOT NULL AND (
        (m.visibility = 'public' AND m.deleted_at IS NULL)
        OR EXISTS (SELECT 1 FROM experience.user_card_mods u
                    WHERE u.user_id = p_user_id AND u.mod_id = m.id AND u.removed_at IS NULL))
      END;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'card mod not found' USING ERRCODE = 'P0404';
    END IF;
    IF v_mod.for_one_card AND (p_scope = 'global' OR v_mod.character_id IS DISTINCT FROM v_character) THEN
      RAISE EXCEPTION 'card mod is for another card' USING ERRCODE = '22023';
    END IF;
  END IF;

  -- 换范围就是换掉管着这段对话的那一行；范围没变时留着原来的，先后不变
  DELETE FROM experience.card_mod_enables e
   WHERE e.user_id = p_user_id AND e.mod_id = p_mod_id AND e.scope IS DISTINCT FROM p_scope AND (
     p_scope = 'global'
     OR e.scope = 'global'
     OR (e.scope = 'character' AND e.character_id = v_character)
     OR (e.scope = 'session' AND (e.session_id = p_session_id OR (p_scope = 'character' AND e.character_id = v_character))));
  IF p_scope IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO experience.card_mod_enables (user_id, mod_id, scope, character_id, session_id)
  VALUES (p_user_id, p_mod_id, p_scope,
    CASE WHEN p_scope <> 'global' THEN v_character END,
    CASE WHEN p_scope = 'session' THEN p_session_id END)
  ON CONFLICT ON CONSTRAINT card_mod_enables_once DO NOTHING;
  IF (SELECT count(*) FROM experience.card_mod_enables e
       WHERE e.user_id = p_user_id AND (e.scope = 'global'
         OR (e.scope = 'character' AND e.character_id = v_character)
         OR (e.scope = 'session' AND e.session_id = p_session_id))) > p_max_active THEN
    RAISE EXCEPTION 'too many active card mods' USING ERRCODE = 'P0413';
  END IF;
  IF v_mod.owner_user_id <> p_user_id THEN
    INSERT INTO experience.user_card_mods (user_id, mod_id) VALUES (p_user_id, p_mod_id)
    ON CONFLICT (user_id, mod_id) DO UPDATE SET removed_at = NULL;
  END IF;
END
$fn$;
COMMENT ON FUNCTION experience.set_card_mod_scope(uuid, uuid, text, uuid, integer) IS
  '给 MOD 换范围，NULL = 在当前这段对话（没带对话就是全局）停用。第一次启用别人的 MOD 时记为用过。';
REVOKE ALL ON FUNCTION experience.set_card_mod_scope(uuid, uuid, text, uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION experience.set_card_mod_scope(uuid, uuid, text, uuid, integer) TO service_role;

CREATE FUNCTION experience.drop_card_mod(p_user_id uuid, p_mod_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('card_mod_scope:' || p_user_id::text, 0));
  DELETE FROM experience.card_mod_enables e WHERE e.user_id = p_user_id AND e.mod_id = p_mod_id;
  UPDATE experience.user_card_mods u SET removed_at = now()
   WHERE u.user_id = p_user_id AND u.mod_id = p_mod_id AND u.removed_at IS NULL;
END
$fn$;
COMMENT ON FUNCTION experience.drop_card_mod(uuid, uuid) IS '移出已拥有：所有范围一起停用。';
REVOKE ALL ON FUNCTION experience.drop_card_mod(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION experience.drop_card_mod(uuid, uuid) TO service_role;

CREATE FUNCTION experience.save_advanced_chat_mod_choices(p_user_id uuid, p_session_id uuid, p_choices jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
BEGIN
  IF jsonb_typeof(p_choices) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid card mod choices' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM experience.chat_sessions s
    JOIN app_core.character_creations cr ON cr.character_id = s.character_id AND cr.card_format = 'advanced'
   WHERE s.id = p_session_id AND s.user_id = p_user_id AND s.deleted_at IS NULL
     FOR UPDATE OF s;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'chat session not found' USING ERRCODE = 'P0002';
  END IF;
  INSERT INTO experience.advanced_chat_mod_choices (session_id, choices_detail) VALUES (p_session_id, p_choices)
  ON CONFLICT (session_id) DO UPDATE SET choices_detail = excluded.choices_detail, updated_at = now();
  RETURN p_choices;
END
$fn$;
COMMENT ON FUNCTION experience.save_advanced_chat_mod_choices(uuid, uuid, jsonb) IS
  '整份替换这段对话的 MOD 取舍。只认自己的、没删除的大世界卡对话。';
REVOKE ALL ON FUNCTION experience.save_advanced_chat_mod_choices(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION experience.save_advanced_chat_mod_choices(uuid, uuid, jsonb) TO service_role;

-- ── 6. 开分支时带过去 ─────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION experience.inherit_advanced_chat_settings()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
  v_row experience.advanced_chat_settings;
BEGIN
  SELECT t.* INTO v_row FROM experience.advanced_chat_settings t
    JOIN experience.chat_sessions source ON source.id = t.session_id AND source.user_id = NEW.user_id
   WHERE t.session_id = NEW.branch_source_session_id;
  IF FOUND THEN
    v_row.session_id := NEW.id;
    v_row.updated_at := now();
    INSERT INTO experience.advanced_chat_settings VALUES (v_row.*) ON CONFLICT (session_id) DO NOTHING;
  END IF;
  INSERT INTO experience.advanced_chat_world_books (session_id, entries_detail)
  SELECT NEW.id, book.entries_detail FROM experience.advanced_chat_world_books book
    JOIN experience.chat_sessions source ON source.id = book.session_id AND source.user_id = NEW.user_id
   WHERE book.session_id = NEW.branch_source_session_id
  ON CONFLICT (session_id) DO NOTHING;
  INSERT INTO experience.card_mod_enables (user_id, mod_id, scope, character_id, session_id, enabled_at)
  SELECT e.user_id, e.mod_id, e.scope, e.character_id, NEW.id, e.enabled_at FROM experience.card_mod_enables e
   WHERE e.session_id = NEW.branch_source_session_id AND e.user_id = NEW.user_id
  ON CONFLICT ON CONSTRAINT card_mod_enables_once DO NOTHING;
  INSERT INTO experience.advanced_chat_mod_choices (session_id, choices_detail)
  SELECT NEW.id, choices.choices_detail FROM experience.advanced_chat_mod_choices choices
    JOIN experience.chat_sessions source ON source.id = choices.session_id AND source.user_id = NEW.user_id
   WHERE choices.session_id = NEW.branch_source_session_id
  ON CONFLICT (session_id) DO NOTHING;
  RETURN NULL;
END
$fn$;

COMMIT;
