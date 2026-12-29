-- Domain: app_core（角色卡内容）
-- 设计：.trellis/tasks/12-28-advanced-card/design.md §2；落位规则见 docs/db/CONTRACT.md。
--
-- 做什么：高级创作（导入现成角色卡）的存储。
--   1. app_core.character_creations.card_format（S，类型标记，不是卡内容）：simple = 现有建卡，advanced = 高级创作。
--      创建时写入，之后不变。高级卡仍有一行 characters + character_creations 作外壳，
--      大厅、收藏、分成、使用权、修订号都沿用；正文只在下面两张表。
--   2. app_core.advanced_card_drafts（S）：高级卡当前草稿与导入的原始文件内容。
--   3. app_core.advanced_card_versions（E，不可变）：与 character_versions 一对一，会话绑定后内容不再变。
--   4. app_core.mutate_creator_character 原地改 5 处：记录类型、两类卡互相改不动、高级卡不要求开场白与角色背景。
--   5. app_core.mutate_advanced_card：高级卡唯一写入口，外壳与正文同一事务。
--   6. app_core.ensure_advanced_card_version：发布时、作者首次发消息时生成不可变版本。
--
-- 前置：20261221_card_reply_guide.sql（mutate_creator_character 的现行形状）。
-- 执行：TEST → 生产；先库后码。纯新增，存量卡 card_format = 'simple'，旧后端不受影响。
--       接着执行 20261228_advanced_cards_session_binding.sql，再部署后端。
-- 回滚：关闭 creation.advanced 开关并回退应用即可，列、表、函数留着无害。
--       不要删表：已有对话引用的版本在里面。
-- 验证：bash scripts/test-advanced-card-migration.sh
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $preflight$
BEGIN
  IF to_regclass('app_core.character_creations') IS NULL
     OR to_regclass('app_core.character_versions') IS NULL
     OR to_regprocedure('app_core.guard_character_version_immutable()') IS NULL
     OR to_regprocedure('app_core.mutate_creator_character(uuid,uuid,text,integer,jsonb)') IS NULL THEN
    RAISE EXCEPTION 'advanced cards: prerequisite objects missing';
  END IF;
  IF to_regclass('app_core.advanced_card_drafts') IS NOT NULL
     OR to_regclass('app_core.advanced_card_versions') IS NOT NULL
     OR EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_schema = 'app_core' AND table_name = 'character_creations' AND column_name = 'card_format') THEN
    RAISE EXCEPTION 'advanced cards: target objects already exist';
  END IF;
END
$preflight$;

-- ── 1. 类型标记 ─────────────────────────────────────────────────────────────
ALTER TABLE app_core.character_creations
  ADD COLUMN card_format text NOT NULL DEFAULT 'simple',
  ADD CONSTRAINT character_creations_card_format_check CHECK (card_format IN ('simple', 'advanced'));
COMMENT ON COLUMN app_core.character_creations.card_format IS
  '卡的类型：simple = 现有建卡（正文在 draft / characters）；advanced = 高级创作（正文在 advanced_card_drafts / advanced_card_versions，本行与 characters 只作外壳）。创建后不变。';

-- ── 2. 草稿 ────────────────────────────────────────────────────────────────
CREATE TABLE app_core.advanced_card_drafts (
  character_id uuid NOT NULL,
  content_detail jsonb NOT NULL,
  import_source text NOT NULL,
  raw_import jsonb NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT advanced_card_drafts_pkey PRIMARY KEY (character_id),
  CONSTRAINT advanced_card_drafts_character_fkey FOREIGN KEY (character_id)
    REFERENCES app_core.character_creations(character_id) ON DELETE CASCADE,
  CONSTRAINT advanced_card_drafts_content_check CHECK (
    jsonb_typeof(content_detail) = 'object'
    AND coalesce(jsonb_typeof(content_detail->'prompt') = 'object', false)
    AND coalesce(jsonb_typeof(content_detail->'display') = 'object', false)),
  CONSTRAINT advanced_card_drafts_source_check CHECK (import_source IN ('chunshui', 'fengyue', 'other', 'tavern', 'blank'))
);
COMMENT ON TABLE app_core.advanced_card_drafts IS
  '高级创作的当前草稿，一张卡一行；修订号、归属、可见性在 character_creations。只由 app_core.mutate_advanced_card 写。';
COMMENT ON COLUMN app_core.advanced_card_drafts.content_detail IS
  '草稿正文，结构见 shared AdvancedCardContentSchema：info（作品名、简介、标签…）、prompt（拼提示词用）、display（引导页、样式、图片、开场白）。';
COMMENT ON COLUMN app_core.advanced_card_drafts.import_source IS
  '来源：chunshui / fengyue / tavern = 导入文件的格式；blank = 从空白新建。';
COMMENT ON COLUMN app_core.advanced_card_drafts.raw_import IS
  '导入文件的原始内容，导入时写一次，不返回前端；转换规则修正或支持新内容时可据此重新转换。NULL = 从空白新建。';

-- ── 3. 不可变版本 ────────────────────────────────────────────────────────────
CREATE TABLE app_core.advanced_card_versions (
  version_id uuid NOT NULL,
  prompt_snapshot jsonb NOT NULL,
  display_snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT advanced_card_versions_pkey PRIMARY KEY (version_id),
  CONSTRAINT advanced_card_versions_version_fkey FOREIGN KEY (version_id)
    REFERENCES app_core.character_versions(id) ON DELETE RESTRICT,
  CONSTRAINT advanced_card_versions_prompt_check CHECK (jsonb_typeof(prompt_snapshot) = 'object'),
  CONSTRAINT advanced_card_versions_display_check CHECK (jsonb_typeof(display_snapshot) = 'object')
);
COMMENT ON TABLE app_core.advanced_card_versions IS
  '高级卡的不可变内容，与 character_versions 一对一；会话仍绑 chat_sessions.character_version_id。只由 app_core.ensure_advanced_card_version 写。';
COMMENT ON COLUMN app_core.advanced_card_versions.prompt_snapshot IS '每轮拼提示词要读的部分（草稿的 prompt，外加作品名 title）。';
COMMENT ON COLUMN app_core.advanced_card_versions.display_snapshot IS '进聊天页才读的部分（草稿的 display）：引导页、样式、图片、开场白。';
CREATE TRIGGER advanced_card_versions_immutable BEFORE UPDATE OR DELETE ON app_core.advanced_card_versions
  FOR EACH ROW EXECUTE FUNCTION app_core.guard_character_version_immutable();
ALTER TABLE app_core.advanced_card_versions ENABLE ALWAYS TRIGGER advanced_card_versions_immutable;

ALTER TABLE app_core.advanced_card_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_core.advanced_card_versions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_core.advanced_card_drafts, app_core.advanced_card_versions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON app_core.advanced_card_drafts, app_core.advanced_card_versions TO service_role;

-- ── 4. 现有写入口：记录类型、互相改不动、必填项按类型 ──────────────────────────
DO $creator$
DECLARE
  r record;
  v_fn regprocedure := 'app_core.mutate_creator_character(uuid,uuid,text,integer,jsonb)'::regprocedure;
  v_def text := replace(pg_get_functiondef(v_fn), E'\r', '');
  v_hits integer;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    (1, $p$cover uuid; mutation jsonb;$p$,
        $n$cover uuid; mutation jsonb; v_format text:=coalesce(p_payload->>'card_format','simple');$n$),
    (2, $p$IF r.owner_user_id<>p_user_id OR r.deleted_at IS NOT NULL THEN$p$,
        $n$IF r.owner_user_id<>p_user_id OR r.deleted_at IS NOT NULL OR r.card_format<>v_format THEN$n$),
    (3, $p$(character_id,owner_user_id,draft,draft_runtime,cover_asset_id)
   VALUES(p_character_id,p_user_id,p_payload->'draft',p_payload->'runtime',cover)$p$,
        $n$(character_id,owner_user_id,draft,draft_runtime,cover_asset_id,card_format)
   VALUES(p_character_id,p_user_id,p_payload->'draft',p_payload->'runtime',cover,v_format)$n$),
    (4, $p$ IF r.deleted_at IS NOT NULL THEN$p$,
        $n$ -- 两类卡只能从各自的入口改；删除在上面，两类共用。
 IF r.deleted_at IS NOT NULL OR r.card_format<>v_format THEN$n$),
    (5, $p$OR btrim(coalesce(r.draft->>'opening',''))='' OR jsonb_array_length(r.draft->'tags')=0
       OR (btrim(coalesce(r.draft->>'background',''))=''$p$,
        $n$OR (r.card_format='simple' AND btrim(coalesce(r.draft->>'opening',''))='') OR jsonb_array_length(r.draft->'tags')=0
       OR (r.card_format='simple' AND btrim(coalesce(r.draft->>'background',''))=''$n$)
  ) AS t(step, old_text, new_text) ORDER BY step
  LOOP
    v_hits := (length(v_def) - length(replace(v_def, r.old_text, ''))) / length(r.old_text);
    IF v_hits <> 1 THEN
      RAISE EXCEPTION 'mutate_creator_character step %: expected exactly one match, found %; refusing to rewrite', r.step, v_hits;
    END IF;
    v_def := replace(v_def, r.old_text, r.new_text);
  END LOOP;
  EXECUTE v_def;
END
$creator$;

-- ── 5. 生成不可变版本 ────────────────────────────────────────────────────────
-- 调用方须已持有 characters / character_creations 的行锁（发布持 FOR UPDATE，首条消息持 FOR SHARE）。
CREATE FUNCTION app_core.ensure_advanced_card_version(p_character_id uuid, p_audience text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
  cr app_core.character_creations;
  c app_core.characters;
  d app_core.advanced_card_drafts;
  v_revision integer;
  v_id uuid;
BEGIN
  IF p_audience NOT IN ('owner', 'published') THEN
    RAISE EXCEPTION 'invalid version audience' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO cr FROM app_core.character_creations WHERE character_id = p_character_id AND card_format = 'advanced';
  v_revision := CASE p_audience WHEN 'owner' THEN cr.revision ELSE cr.published_revision END;
  IF v_revision IS NULL THEN
    RAISE EXCEPTION 'character unavailable' USING ERRCODE = 'P0404';
  END IF;
  SELECT id INTO v_id FROM app_core.character_versions
   WHERE character_id = p_character_id AND audience = p_audience AND source_revision = v_revision;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;
  -- 草稿只代表当前修订。发布时没有留下版本就明确失败，不拿后来的草稿冒充。
  IF v_revision <> cr.revision THEN
    RAISE EXCEPTION 'advanced card version missing' USING ERRCODE = 'P0404';
  END IF;
  SELECT * INTO c FROM app_core.characters WHERE id = p_character_id;
  SELECT * INTO d FROM app_core.advanced_card_drafts WHERE character_id = p_character_id;
  IF d.character_id IS NULL THEN
    RAISE EXCEPTION 'advanced card draft missing' USING ERRCODE = 'P0404';
  END IF;
  -- runtime 保持现有读取方要的完整形状，但正文与开场白留空：高级卡的提示词只从 advanced_card_versions 读。
  INSERT INTO app_core.character_versions(character_id, audience, source_revision, runtime, presentation)
  VALUES (
    p_character_id, p_audience, v_revision,
    jsonb_build_object('id', c.id, 'name', cr.draft->>'name', 'description', cr.draft->>'description',
      'personality', '', 'scenario', '', 'first_mes', '', 'mes_example', '', 'system_prompt', '',
      'post_history_instructions', '', 'character_persona_and_style', NULL, 'status_bar', NULL,
      'reply_guide', NULL, 'card_format', 'advanced'),
    jsonb_build_object('name', cr.draft->>'name', 'description', cr.draft->>'description',
      'avatar_url', CASE WHEN cr.cover_asset_id IS NULL THEN '' ELSE 'creator-cover:' || cr.cover_asset_id::text END,
      'tags', cr.draft->'tags', 'creator', c.creator, 'first_mes', '', 'creator_notes', c.creator_notes)
  ) ON CONFLICT (character_id, audience, source_revision) DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    -- 作者在两处同时发第一条消息：等到对方提交后用它写好的那份。
    SELECT id INTO v_id FROM app_core.character_versions
     WHERE character_id = p_character_id AND audience = p_audience AND source_revision = v_revision;
    RETURN v_id;
  END IF;
  INSERT INTO app_core.advanced_card_versions(version_id, prompt_snapshot, display_snapshot)
  -- 作品名放进两份快照：{{char}} 取作品名（春水的规则），而每轮只读 prompt_snapshot 这一列。
  VALUES (v_id,
    (d.content_detail->'prompt') || jsonb_build_object('title', coalesce(d.content_detail->'info'->>'title', '')),
    (d.content_detail->'display') || jsonb_build_object('title', coalesce(d.content_detail->'info'->>'title', '')));
  RETURN v_id;
END
$fn$;
COMMENT ON FUNCTION app_core.ensure_advanced_card_version(uuid, text) IS
  '取得（没有就生成）高级卡某受众当前修订的不可变版本。由 mutate_advanced_card 与会话首条消息触发器调用，不开放给应用角色。';

-- ── 6. 高级卡唯一写入口 ──────────────────────────────────────────────────────
CREATE FUNCTION app_core.mutate_advanced_card(
  p_user_id uuid, p_character_id uuid, p_action text, p_expected_revision integer, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
DECLARE
  v_row jsonb;
  v_content jsonb := p_payload->'content';
BEGIN
  IF p_action IS NULL OR p_action NOT IN ('create', 'save', 'publish', 'visibility') OR p_payload IS NULL THEN
    RAISE EXCEPTION 'invalid advanced card mutation' USING ERRCODE = '22023';
  END IF;
  -- 外壳看不出正文变化，必须带正文指纹，否则只改正文的保存会被当成重复请求丢掉。
  IF p_action IN ('create', 'save')
     AND (jsonb_typeof(v_content) IS DISTINCT FROM 'object' OR coalesce(p_payload->>'content_hash', '') = '') THEN
    RAISE EXCEPTION 'advanced card content missing' USING ERRCODE = '22023';
  END IF;
  -- 归属、限频、修订号、可见性、上架全部沿用现有入口；同一事务，任一步失败整体回滚。
  v_row := app_core.mutate_creator_character(
    p_user_id, p_character_id, p_action, p_expected_revision,
    (p_payload - 'content' - 'raw_import' - 'import_source') || jsonb_build_object('card_format', 'advanced'));
  IF p_action = 'create' THEN
    INSERT INTO app_core.advanced_card_drafts(character_id, content_detail, import_source, raw_import)
    VALUES (p_character_id, v_content, p_payload->>'import_source', nullif(p_payload->'raw_import', 'null'::jsonb))
    ON CONFLICT (character_id) DO NOTHING;
  ELSIF p_action = 'save' THEN
    UPDATE app_core.advanced_card_drafts SET content_detail = v_content, updated_at = now()
     WHERE character_id = p_character_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'advanced card draft missing' USING ERRCODE = 'P0404';
    END IF;
  ELSIF (v_row->>'published_revision')::integer = (v_row->>'revision')::integer THEN
    -- 这次确实产生了新的发布内容（转私密只改可见性，不进这里）。
    PERFORM app_core.ensure_advanced_card_version(p_character_id, 'published');
  END IF;
  RETURN v_row - 'last_mutation' - 'submission';
END
$fn$;
COMMENT ON FUNCTION app_core.mutate_advanced_card(uuid, uuid, text, integer, jsonb) IS
  '高级卡唯一写入口：外壳走 mutate_creator_character，正文写 advanced_card_drafts，发布时生成 advanced_card_versions，同一事务。';

REVOKE ALL ON FUNCTION app_core.ensure_advanced_card_version(uuid, text) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION app_core.mutate_advanced_card(uuid, uuid, text, integer, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_core.mutate_advanced_card(uuid, uuid, text, integer, jsonb) TO service_role;

COMMIT;
NOTIFY pgrst, 'reload schema';
