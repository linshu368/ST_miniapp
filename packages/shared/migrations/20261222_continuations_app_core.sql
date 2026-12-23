-- 2026-12-22 续章（一）：续章身份与可见性、卡内人设、文风偏好多套
-- 任务：.trellis/tasks/12-22-chat-save-share
-- Domain: app_core
--
-- 做什么、为什么：
--   玩家可以把聊满 40 轮的会话发布成「续章」，别人从那一刻接着玩。续章就是 characters 里的一行，
--   本文件建续章的身份、可见性，以及接手要用到的人设和文风偏好结构：
--     1. app_core.character_continuations（E）：续章旁表（底卡、分享者、状态、公开轮数、带上的设定快照）。
--        续章的 listing 由插卡触发器建成未上架，大厅、运营列表不受影响。
--     2. can_discover_character / can_use_character 加续章分支，非续章的判定逐字保留（末尾自检逐卡比对）：
--        可发现 = 公开 + 分享者还在 + 底卡可发现；
--        可用 = 未被运营下架，且（可发现 或 本人是分享者 或 接手时发的使用授权）。
--     3. user_personas.scoped_character_id：只属于某张续章的人设，不进人设库、不占上限；人设库上限 10 → 50；
--        promote_user_persona = 存进人设库。
--     4. app_core.user_prose_presets（E）：文风偏好多套（每人最多 10 套，同时一套生效），回填现有文风偏好为「我的」。
--        生效那套的原文由本文件的函数同事务写回 user_preferences.pref_custom_instructions，生成链路不变。
--        上限 2500 字：输入框仍是 500，接手采用分享者那套时会并入对方开着的自建标签原文（最多 5×300）。
--     5. set_continuation_status（分享者撤回/重新公开、运营下架/恢复）、update_continuation_profile（改封面标题简介）。
--   发布、接手、快照在 20261222_continuations_experience.sql；15% 奖励在 20261222_continuations_billing.sql。
--
-- 前置：20261118_character_persona.sql、20261118_db_reorg_p3c_character_listings.sql 已执行；
--   守卫核对 can_use_character / can_discover_character / save_user_persona 的现行原文 md5（2026-12-22 生产），
--   不符整份回滚。
--
-- 执行：TEST → 核对 → 生产；三份按 app_core → experience → billing 依次执行，之后发后端，再发前端。
--   旧后端不受影响：没有续章行时新分支不触发；卡内人设只在接手时产生（要新后端）。
--   迁移到新后端上线之间，旧后端改文风偏好只写 pref_custom_instructions，生效那套的原文会落后，新后端上线后以
--   下一次保存为准（窗口几分钟，可接受）。
--   user_personas 每轮生成都读：它的加列放在最后，lock_timeout 800ms、最多重试 8 次，拿到后只剩建索引和建函数。
--   重跑幂等：表/列/索引/约束存在跳过；函数 CREATE OR REPLACE；回填只补一套都没有的用户。
--
-- 回滚：已执行迁移不改原文件。撤功能先关 chat.continuation_share；要还原判定另写迁移，把两个判定函数和
--   save_user_persona 换回原文（原文见 fixtures/continuation_baseline.sql）。表、列、回填数据保留。
--
-- 验证：bash scripts/test-continuations-migration.sh

BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '60s';

-- ── 0. 前置对象与原文守卫 ─────────────────────────────────────────────────────
DO $guard$
DECLARE
  v_src text;
BEGIN
  IF to_regclass('app_core.characters') IS NULL
     OR to_regclass('app_core.character_listings') IS NULL
     OR to_regclass('app_core.character_creations') IS NULL
     OR to_regclass('app_core.character_access_grants') IS NULL
     OR to_regclass('app_core.character_cover_assets') IS NULL
     OR to_regclass('app_core.user_personas') IS NULL
     OR to_regclass('app_core.user_preferences') IS NULL
     OR to_regclass('app_core.users') IS NULL THEN
    RAISE EXCEPTION 'continuations_app_core: 缺少前置表';
  END IF;

  -- 未替换时必须是 12-22 采集的原文；已替换（重跑）时认本功能的标记。
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = 'app_core.can_use_character(uuid,uuid)'::regprocedure;
  IF md5(v_src) IS DISTINCT FROM '8970f8ffb054909dd9d84e8af0d71023' AND strpos(v_src, 'character_continuations') = 0 THEN
    RAISE EXCEPTION 'continuations_app_core: can_use_character 原文已变化（md5 %），先核对再改', md5(v_src);
  END IF;
  SELECT prosrc INTO v_src FROM pg_proc WHERE oid = 'app_core.can_discover_character(uuid)'::regprocedure;
  IF md5(v_src) IS DISTINCT FROM '0a826581ccd7b86254b674162e80cf3d' AND strpos(v_src, 'character_continuations') = 0 THEN
    RAISE EXCEPTION 'continuations_app_core: can_discover_character 原文已变化（md5 %），先核对再改', md5(v_src);
  END IF;
  SELECT prosrc INTO v_src FROM pg_proc
   WHERE oid = 'app_core.save_user_persona(uuid,uuid,text,text,boolean)'::regprocedure;
  IF md5(v_src) IS DISTINCT FROM 'fa03fc11c291834cf585a91d8c6d64c9' AND strpos(v_src, 'scoped_character_id') = 0 THEN
    RAISE EXCEPTION 'continuations_app_core: save_user_persona 原文已变化（md5 %），先核对再改', md5(v_src);
  END IF;
END
$guard$;

-- ── 1. 续章旁表 ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS app_core.character_continuations (
  character_id uuid NOT NULL,
  base_character_id uuid NOT NULL,
  sharer_user_id uuid,
  source_session_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'public',
  exposed_turns smallint NOT NULL,
  story_turns integer NOT NULL,
  recommended_model_id text,
  settings_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  share_request_id uuid NOT NULL,
  status_changed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT character_continuations_pkey PRIMARY KEY (character_id),
  CONSTRAINT character_continuations_character_fkey FOREIGN KEY (character_id)
    REFERENCES app_core.characters(id) ON DELETE CASCADE,
  CONSTRAINT character_continuations_base_fkey FOREIGN KEY (base_character_id)
    REFERENCES app_core.characters(id) ON DELETE RESTRICT,
  CONSTRAINT character_continuations_sharer_fkey FOREIGN KEY (sharer_user_id)
    REFERENCES app_core.users(id) ON DELETE SET NULL,
  CONSTRAINT character_continuations_request_key UNIQUE (sharer_user_id, share_request_id),
  CONSTRAINT character_continuations_status_check CHECK (status IN ('public', 'withdrawn', 'taken_down')),
  CONSTRAINT character_continuations_exposed_turns_check CHECK (exposed_turns IN (1, 4, 6)),
  CONSTRAINT character_continuations_story_turns_check CHECK (story_turns BETWEEN 1 AND 1000000),
  CONSTRAINT character_continuations_not_self_check CHECK (base_character_id <> character_id),
  CONSTRAINT character_continuations_model_check CHECK (
    recommended_model_id IS NULL OR char_length(recommended_model_id) BETWEEN 1 AND 200),
  CONSTRAINT character_continuations_settings_snapshot_check CHECK (
    jsonb_typeof(settings_snapshot) = 'object' AND octet_length(settings_snapshot::text) <= 131072)
);
CREATE INDEX IF NOT EXISTS character_continuations_base_idx
  ON app_core.character_continuations (base_character_id, created_at DESC) WHERE status = 'public';
CREATE INDEX IF NOT EXISTS character_continuations_sharer_idx
  ON app_core.character_continuations (sharer_user_id, created_at DESC);
COMMENT ON TABLE app_core.character_continuations IS
  '续章（E）：玩家把自己的会话发布成一张卡，characters 同主键旁表。标题/简介/封面在 characters 行。'
  ' 只由 app_core.publish_continuation / set_continuation_status / update_continuation_profile 写；永久保留，撤回、下架只改 status。';
COMMENT ON COLUMN app_core.character_continuations.base_character_id IS
  '底卡（恒为普通卡：续章再分享时写最初那张底卡，奖励只分一层、40% 归底卡作者）';
COMMENT ON COLUMN app_core.character_continuations.sharer_user_id IS '分享者；注销后为 NULL，续章随之不可发现';
COMMENT ON COLUMN app_core.character_continuations.source_session_id IS
  'soft ref → experience.chat_sessions：发布自哪段会话（只作溯源，内容以快照为准）';
COMMENT ON COLUMN app_core.character_continuations.status IS
  'public 公开；withdrawn 分享者撤回（不能新接手，已接手照常聊）；taken_down 运营下架（已接手的也不能再聊）';
COMMENT ON COLUMN app_core.character_continuations.exposed_turns IS '接手者能看到最后几轮（1/4/6）';
COMMENT ON COLUMN app_core.character_continuations.story_turns IS '发布时整段故事的总轮数（分支前的轮也算）';
COMMENT ON COLUMN app_core.character_continuations.recommended_model_id IS '推荐模型，只展示，不替接手者切换';
COMMENT ON COLUMN app_core.character_continuations.settings_snapshot IS
  '分享者带上的设定（不可变快照，名字已换成 {{user}}）：card{character_notes,persona{name,description},'
  'status_bar_detail,memory_request,reply_guide_off} 与 play{reply_styles,word_count,drive_mode,narrative_person,prose}；'
  '只含分享者勾选的键，键在值为 null 表示带上了「用卡默认」。形状见 packages/shared continuation 契约';
COMMENT ON COLUMN app_core.character_continuations.share_request_id IS '发布幂等键，同一分享者内唯一';

ALTER TABLE app_core.character_continuations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_core.character_continuations FROM PUBLIC, anon, authenticated, service_role;

-- ── 2. 文风偏好多套 ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS app_core.user_prose_presets (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  name text NOT NULL,
  instructions text NOT NULL,
  is_active boolean NOT NULL DEFAULT false,
  source_continuation_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT user_prose_presets_pkey PRIMARY KEY (id),
  CONSTRAINT user_prose_presets_user_fkey FOREIGN KEY (user_id) REFERENCES app_core.users(id) ON DELETE CASCADE,
  CONSTRAINT user_prose_presets_name_check CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 20),
  CONSTRAINT user_prose_presets_instructions_check CHECK (
    instructions = btrim(instructions) AND char_length(instructions) BETWEEN 1 AND 2500)
);
CREATE UNIQUE INDEX IF NOT EXISTS user_prose_presets_one_active_idx
  ON app_core.user_prose_presets (user_id) WHERE is_active;
CREATE UNIQUE INDEX IF NOT EXISTS user_prose_presets_source_idx
  ON app_core.user_prose_presets (user_id, source_continuation_id) WHERE source_continuation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS user_prose_presets_user_idx ON app_core.user_prose_presets (user_id, created_at, id);
COMMENT ON TABLE app_core.user_prose_presets IS
  '文风偏好多套（E）：每人最多 10 套、同时一套生效。只由 app_core.save/activate/delete_prose_preset 写；用户删即删。'
  ' 生效那套的原文同事务写回 user_preferences.pref_custom_instructions（生成链路只读那一列）。';
COMMENT ON COLUMN app_core.user_prose_presets.source_continuation_id IS
  'soft ref → app_core.character_continuations：从哪张续章「用上」的（同一张只建一套，再点直接切过去）';

ALTER TABLE app_core.user_prose_presets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_core.user_prose_presets FROM PUBLIC, anon, authenticated, service_role;

COMMENT ON COLUMN app_core.user_preferences.pref_custom_instructions IS
  '文风偏好生效原文（生成链路读）。有多套后由 app_core.save/activate/delete_prose_preset 同事务维护，等于生效那套；'
  '没有生效的套时为 NULL';

-- 回填：现有非空文风偏好 → 一套「我的」并设为生效；已经有套的用户不动（重跑幂等）。
INSERT INTO app_core.user_prose_presets (user_id, name, instructions, is_active)
SELECT p.user_id, '我的', left(btrim(p.pref_custom_instructions), 2500), true
FROM app_core.user_preferences AS p
WHERE btrim(COALESCE(p.pref_custom_instructions, '')) <> ''
  AND NOT EXISTS (SELECT 1 FROM app_core.user_prose_presets AS x WHERE x.user_id = p.user_id);

-- 生效那套写回 pref_custom_instructions；没有生效的套就清空。三个写函数共用，不对外授权。
CREATE OR REPLACE FUNCTION app_core.sync_active_prose_preset(p_user_id uuid)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
  INSERT INTO app_core.user_preferences (user_id) VALUES (p_user_id) ON CONFLICT (user_id) DO NOTHING;
  UPDATE app_core.user_preferences AS p
  SET pref_custom_instructions = (
        SELECT x.instructions FROM app_core.user_prose_presets AS x WHERE x.user_id = p_user_id AND x.is_active),
      updated_at = now()
  WHERE p.user_id = p_user_id;
$function$;

-- 新建或修改一套。p_source_continuation_id 不为空时是「用上分享者的文风」：同一张续章已经建过就直接返回那套
-- （按 p_activate 切过去），不覆盖用户改过的原文。第一套自动生效。
CREATE OR REPLACE FUNCTION app_core.save_prose_preset(
  p_user_id uuid, p_preset_id uuid, p_name text, p_instructions text,
  p_activate boolean DEFAULT false, p_source_continuation_id uuid DEFAULT NULL)
RETURNS app_core.user_prose_presets
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_row app_core.user_prose_presets;
  v_count integer;
  v_activate boolean := COALESCE(p_activate, false);
BEGIN
  IF p_user_id IS NULL OR (p_preset_id IS NOT NULL AND p_source_continuation_id IS NOT NULL) THEN
    RAISE EXCEPTION 'invalid prose preset input' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app_core.user_prose_presets:' || p_user_id::text, 0));

  IF p_source_continuation_id IS NOT NULL THEN
    SELECT * INTO v_row FROM app_core.user_prose_presets
    WHERE user_id = p_user_id AND source_continuation_id = p_source_continuation_id;
  END IF;

  IF v_row.id IS NULL AND p_preset_id IS NULL THEN
    SELECT count(*) INTO v_count FROM app_core.user_prose_presets WHERE user_id = p_user_id;
    IF v_count >= 10 THEN
      RAISE EXCEPTION 'prose_preset_limit' USING ERRCODE = '23514';
    END IF;
    INSERT INTO app_core.user_prose_presets (user_id, name, instructions, source_continuation_id)
    VALUES (p_user_id, btrim(p_name), btrim(p_instructions), p_source_continuation_id)
    RETURNING * INTO v_row;
    v_activate := v_activate OR v_count = 0;
  ELSIF v_row.id IS NULL THEN
    UPDATE app_core.user_prose_presets
    SET name = btrim(p_name), instructions = btrim(p_instructions), updated_at = now()
    WHERE id = p_preset_id AND user_id = p_user_id
    RETURNING * INTO v_row;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'prose_preset_not_found' USING ERRCODE = 'P0002';
    END IF;
  END IF;

  IF v_activate AND NOT v_row.is_active THEN
    UPDATE app_core.user_prose_presets SET is_active = false, updated_at = now()
    WHERE user_id = p_user_id AND is_active;
    UPDATE app_core.user_prose_presets SET is_active = true, updated_at = now()
    WHERE id = v_row.id RETURNING * INTO v_row;
  END IF;
  IF v_row.is_active THEN
    PERFORM app_core.sync_active_prose_preset(p_user_id);
  END IF;
  RETURN v_row;
END;
$function$;

-- 切换生效的那套；p_preset_id 为空表示都不用（文风偏好清空）。返回生效的那套，没有时返回 NULL。
CREATE OR REPLACE FUNCTION app_core.activate_prose_preset(p_user_id uuid, p_preset_id uuid)
RETURNS app_core.user_prose_presets
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_row app_core.user_prose_presets;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'user id is required' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app_core.user_prose_presets:' || p_user_id::text, 0));
  IF p_preset_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM app_core.user_prose_presets WHERE id = p_preset_id AND user_id = p_user_id) THEN
    RAISE EXCEPTION 'prose_preset_not_found' USING ERRCODE = 'P0002';
  END IF;
  UPDATE app_core.user_prose_presets SET is_active = false, updated_at = now()
  WHERE user_id = p_user_id AND is_active AND id IS DISTINCT FROM p_preset_id;
  IF p_preset_id IS NOT NULL THEN
    UPDATE app_core.user_prose_presets SET is_active = true, updated_at = now()
    WHERE id = p_preset_id AND NOT is_active;
    SELECT * INTO v_row FROM app_core.user_prose_presets WHERE id = p_preset_id;
  END IF;
  PERFORM app_core.sync_active_prose_preset(p_user_id);
  RETURN v_row;
END;
$function$;

-- 删一套。删的是生效那套时文风偏好清空，不自动换成别的套。
CREATE OR REPLACE FUNCTION app_core.delete_prose_preset(p_user_id uuid, p_preset_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_was_active boolean;
BEGIN
  IF p_user_id IS NULL OR p_preset_id IS NULL THEN
    RAISE EXCEPTION 'user id and preset id are required' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app_core.user_prose_presets:' || p_user_id::text, 0));
  DELETE FROM app_core.user_prose_presets WHERE id = p_preset_id AND user_id = p_user_id
  RETURNING is_active INTO v_was_active;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF v_was_active THEN
    PERFORM app_core.sync_active_prose_preset(p_user_id);
  END IF;
  RETURN true;
END;
$function$;

-- ── 3. 访问判定：加续章分支，非续章逐字保留 ───────────────────────────────────
CREATE OR REPLACE FUNCTION app_core.can_discover_character(p_character_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT CASE WHEN cc.character_id IS NULL THEN
 EXISTS(SELECT 1 FROM app_core.character_listings l LEFT JOIN app_core.character_creations cr ON cr.character_id=l.character_id
 WHERE l.character_id=p_character_id AND l.enabled AND l.archived_at IS NULL
 AND (cr.character_id IS NULL OR (cr.state='ready' AND cr.visibility='public' AND cr.approved_revision IS NOT NULL)))
 -- 续章：公开、分享者还在、底卡可发现。底卡恒为普通卡，递归只有一层。
 ELSE cc.status='public' AND cc.sharer_user_id IS NOT NULL AND app_core.can_discover_character(cc.base_character_id)
 END
 FROM (SELECT 1) AS one LEFT JOIN app_core.character_continuations cc ON cc.character_id=p_character_id
$function$;

CREATE OR REPLACE FUNCTION app_core.can_use_character(p_user_id uuid, p_character_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT CASE WHEN cc.character_id IS NULL THEN
 EXISTS(SELECT 1 FROM app_core.character_listings l LEFT JOIN app_core.character_creations cr ON cr.character_id=l.character_id
 WHERE l.character_id=p_character_id AND l.enabled AND l.archived_at IS NULL AND (
 cr.character_id IS NULL OR cr.owner_user_id=p_user_id OR
 (cr.state='ready' AND ((cr.visibility='public' AND cr.approved_revision IS NOT NULL) OR
 EXISTS(SELECT 1 FROM app_core.character_access_grants g WHERE g.character_id=l.character_id AND g.user_id=p_user_id)))))
 -- 续章不看上架表：运营下架一律不可用；否则分享者本人、接手时拿到授权的人照常用（撤回、底卡下架都不影响），
 -- 其他人要续章可发现。
 ELSE cc.status<>'taken_down' AND COALESCE(
   cc.sharer_user_id=p_user_id
   OR EXISTS(SELECT 1 FROM app_core.character_access_grants g WHERE g.character_id=p_character_id AND g.user_id=p_user_id)
   OR (cc.status='public' AND cc.sharer_user_id IS NOT NULL AND app_core.can_discover_character(cc.base_character_id)),
   false)
 END
 FROM (SELECT 1) AS one LEFT JOIN app_core.character_continuations cc ON cc.character_id=p_character_id
$function$;

-- ── 4. 续章封面、状态、资料 ───────────────────────────────────────────────────
-- 封面必须是分享者自己的素材，且不能和底卡封面相同（混排时不出现同一张图）。返回写进 characters.avatar_url 的值。
CREATE OR REPLACE FUNCTION app_core.continuation_cover_url(p_user_id uuid, p_cover_asset_id uuid, p_base_character_id uuid)
RETURNS text
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_url text;
BEGIN
  IF p_cover_asset_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM app_core.character_cover_assets WHERE id = p_cover_asset_id AND owner_user_id = p_user_id) THEN
    RAISE EXCEPTION 'continuation cover required' USING ERRCODE = 'P0422', HINT = 'cover_required';
  END IF;
  v_url := 'creator-cover:' || p_cover_asset_id::text;
  IF EXISTS (SELECT 1 FROM app_core.characters WHERE id = p_base_character_id AND avatar_url = v_url) THEN
    RAISE EXCEPTION 'continuation cover must differ from the base card' USING ERRCODE = 'P0422', HINT = 'cover_required';
  END IF;
  RETURN v_url;
END;
$function$;

-- 分享者：public ↔ withdrawn；运营（p_sharer_user_id 为空）：三种状态任意切换。同状态重放直接返回。
CREATE OR REPLACE FUNCTION app_core.set_continuation_status(
  p_character_id uuid, p_status text, p_sharer_user_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
SET lock_timeout TO '3s'
AS $function$
DECLARE
  v_row app_core.character_continuations;
BEGIN
  IF p_character_id IS NULL OR p_status IS NULL OR p_status NOT IN ('public', 'withdrawn', 'taken_down') THEN
    RAISE EXCEPTION 'invalid continuation status' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_row FROM app_core.character_continuations WHERE character_id = p_character_id FOR UPDATE;
  IF NOT FOUND OR (p_sharer_user_id IS NOT NULL AND v_row.sharer_user_id IS DISTINCT FROM p_sharer_user_id) THEN
    RAISE EXCEPTION 'continuation unavailable' USING ERRCODE = 'P0404';
  END IF;
  IF p_sharer_user_id IS NOT NULL AND (v_row.status = 'taken_down' OR p_status = 'taken_down') THEN
    RAISE EXCEPTION 'continuation taken down' USING ERRCODE = 'P0422', HINT = 'taken_down';
  END IF;
  IF v_row.status <> p_status THEN
    UPDATE app_core.character_continuations
    SET status = p_status, status_changed_at = now(), updated_at = now()
    WHERE character_id = p_character_id RETURNING * INTO v_row;
  END IF;
  RETURN to_jsonb(v_row) - 'settings_snapshot';
END;
$function$;

-- 分享者改封面、标题、简介（参数为 NULL 表示不改）。内容要变就重新分享一张，这里只改展示资料。
CREATE OR REPLACE FUNCTION app_core.update_continuation_profile(
  p_user_id uuid, p_character_id uuid, p_name text, p_description text, p_cover_asset_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
SET lock_timeout TO '3s'
AS $function$
DECLARE
  v_row app_core.character_continuations;
  v_name text := btrim(p_name);
  v_description text := btrim(p_description);
  v_cover text;
  v_card app_core.characters;
BEGIN
  IF p_user_id IS NULL OR p_character_id IS NULL
     OR (p_name IS NOT NULL AND char_length(v_name) NOT BETWEEN 1 AND 20)
     OR (p_description IS NOT NULL AND char_length(v_description) > 60) THEN
    RAISE EXCEPTION 'invalid continuation profile' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_row FROM app_core.character_continuations WHERE character_id = p_character_id FOR UPDATE;
  IF NOT FOUND OR v_row.sharer_user_id IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'continuation unavailable' USING ERRCODE = 'P0404';
  END IF;
  IF v_row.status = 'taken_down' THEN
    RAISE EXCEPTION 'continuation taken down' USING ERRCODE = 'P0422', HINT = 'taken_down';
  END IF;
  IF p_cover_asset_id IS NOT NULL THEN
    v_cover := app_core.continuation_cover_url(p_user_id, p_cover_asset_id, v_row.base_character_id);
  END IF;
  UPDATE app_core.characters
  SET name = COALESCE(v_name, name),
      description = COALESCE(v_description, description),
      avatar_url = COALESCE(v_cover, avatar_url),
      updated_at = timezone('Asia/Shanghai'::text, now())
  WHERE id = p_character_id
  RETURNING * INTO v_card;
  UPDATE app_core.character_continuations SET updated_at = now() WHERE character_id = p_character_id;
  RETURN jsonb_build_object('character_id', v_card.id, 'name', v_card.name,
    'description', v_card.description, 'avatar_url', v_card.avatar_url);
END;
$function$;

-- ── 5. 自检：非续章的卡，改写后的判定与原文逐卡一致 ─────────────────────────────
DO $self_check$
DECLARE
  v_diff integer;
BEGIN
  SELECT count(*) INTO v_diff
  FROM app_core.characters AS c
  LEFT JOIN app_core.character_listings AS l ON l.character_id = c.id
  LEFT JOIN app_core.character_creations AS cr ON cr.character_id = c.id
  WHERE NOT EXISTS (SELECT 1 FROM app_core.character_continuations AS x WHERE x.character_id = c.id)
    AND (app_core.can_discover_character(c.id) IS DISTINCT FROM COALESCE(
          l.enabled AND l.archived_at IS NULL
          AND (cr.character_id IS NULL OR (cr.state = 'ready' AND cr.visibility = 'public' AND cr.approved_revision IS NOT NULL)),
          false)
     OR app_core.can_use_character(cr.owner_user_id, c.id) IS DISTINCT FROM COALESCE(
          l.enabled AND l.archived_at IS NULL, false)
     OR app_core.can_use_character(NULL, c.id) IS DISTINCT FROM COALESCE(
          l.enabled AND l.archived_at IS NULL
          AND (cr.character_id IS NULL OR (cr.state = 'ready' AND cr.visibility = 'public' AND cr.approved_revision IS NOT NULL)),
          false));
  IF v_diff > 0 THEN
    RAISE EXCEPTION 'continuations_app_core: 判定改写后 % 张卡的结果与原文不一致', v_diff;
  END IF;
END
$self_check$;

-- ── 6. 卡内人设与人设库上限（热表加列放最后，拿锁后只剩建索引、建函数）────────────
DO $personas$
DECLARE
  v_attempt integer;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'app_core.user_personas'::regclass
             AND attname = 'scoped_character_id' AND NOT attisdropped) THEN
    RETURN;
  END IF;
  FOR v_attempt IN 1..8 LOOP
    BEGIN
      PERFORM set_config('lock_timeout', '800ms', true);
      ALTER TABLE app_core.user_personas
        ADD COLUMN scoped_character_id uuid,
        ADD CONSTRAINT user_personas_scoped_not_default_check
          CHECK (NOT (is_default AND scoped_character_id IS NOT NULL));
      EXIT;
    EXCEPTION WHEN lock_not_available THEN
      IF v_attempt = 8 THEN
        RAISE;
      END IF;
      PERFORM pg_sleep(0.5 * v_attempt);
    END;
  END LOOP;
END
$personas$;
CREATE UNIQUE INDEX IF NOT EXISTS user_personas_scoped_uidx
  ON app_core.user_personas (user_id, scoped_character_id) WHERE scoped_character_id IS NOT NULL;
COMMENT ON COLUMN app_core.user_personas.scoped_character_id IS
  'soft ref → app_core.characters：为空 = 在人设库里；有值 = 接手续章时带来、只属于这张续章（不显示在人设库、不占上限、'
  '不能设为默认）。promote_user_persona 清空即存进人设库';

CREATE OR REPLACE FUNCTION app_core.save_user_persona(p_user_id uuid, p_persona_id uuid, p_name text, p_description text, p_is_default boolean)
 RETURNS app_core.user_personas
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_row app_core.user_personas;
  v_count integer;
  v_default boolean := COALESCE(p_is_default, false);
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'user id is required' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app_core.user_personas:' || p_user_id::text, 0));

  IF p_persona_id IS NULL THEN
    -- 上限只数人设库里的；只属于某张续章的人设（scoped_character_id）不算。
    SELECT count(*) INTO v_count FROM app_core.user_personas
    WHERE user_id = p_user_id AND scoped_character_id IS NULL;
    IF v_count >= 50 THEN
      RAISE EXCEPTION 'persona_limit' USING ERRCODE = '23514';
    END IF;
    IF v_count = 0 THEN v_default := true; END IF;
    IF v_default THEN
      UPDATE app_core.user_personas SET is_default = false, updated_at = clock_timestamp()
      WHERE user_id = p_user_id AND is_default;
    END IF;
    INSERT INTO app_core.user_personas (user_id, name, description, is_default)
    VALUES (p_user_id, btrim(p_name), btrim(p_description), v_default)
    RETURNING * INTO v_row;
  ELSE
    IF v_default AND EXISTS (SELECT 1 FROM app_core.user_personas
                             WHERE id = p_persona_id AND user_id = p_user_id AND scoped_character_id IS NOT NULL) THEN
      RAISE EXCEPTION 'persona_scoped' USING ERRCODE = '22023';
    END IF;
    IF v_default THEN
      UPDATE app_core.user_personas SET is_default = false, updated_at = clock_timestamp()
      WHERE user_id = p_user_id AND is_default AND id <> p_persona_id;
    END IF;
    UPDATE app_core.user_personas
    SET name = btrim(p_name), description = btrim(p_description),
        is_default = v_default, updated_at = clock_timestamp()
    WHERE id = p_persona_id AND user_id = p_user_id
    RETURNING * INTO v_row;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'persona_not_found' USING ERRCODE = 'P0002';
    END IF;
  END IF;
  RETURN v_row;
END;
$function$;

-- 「存进人设库」：清掉 scoped_character_id。选用它的续章设定行 persona_id 不变。人设库空时顺带设为默认。
CREATE OR REPLACE FUNCTION app_core.promote_user_persona(p_user_id uuid, p_persona_id uuid)
RETURNS app_core.user_personas
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_row app_core.user_personas;
  v_count integer;
BEGIN
  IF p_user_id IS NULL OR p_persona_id IS NULL THEN
    RAISE EXCEPTION 'user id and persona id are required' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app_core.user_personas:' || p_user_id::text, 0));
  SELECT * INTO v_row FROM app_core.user_personas WHERE id = p_persona_id AND user_id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'persona_not_found' USING ERRCODE = 'P0002';
  END IF;
  IF v_row.scoped_character_id IS NULL THEN
    RETURN v_row;
  END IF;
  SELECT count(*) INTO v_count FROM app_core.user_personas WHERE user_id = p_user_id AND scoped_character_id IS NULL;
  IF v_count >= 50 THEN
    RAISE EXCEPTION 'persona_limit' USING ERRCODE = '23514';
  END IF;
  UPDATE app_core.user_personas
  SET scoped_character_id = NULL, is_default = (v_count = 0), updated_at = clock_timestamp()
  WHERE id = p_persona_id
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$function$;

-- ── 7. 函数权限：只给后端（service_role）执行；内部 helper 不授权 ────────────────────
REVOKE ALL ON FUNCTION
  app_core.sync_active_prose_preset(uuid),
  app_core.continuation_cover_url(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION
  app_core.save_prose_preset(uuid, uuid, text, text, boolean, uuid),
  app_core.activate_prose_preset(uuid, uuid),
  app_core.delete_prose_preset(uuid, uuid),
  app_core.set_continuation_status(uuid, text, uuid),
  app_core.update_continuation_profile(uuid, uuid, text, text, uuid),
  app_core.promote_user_persona(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  app_core.save_prose_preset(uuid, uuid, text, text, boolean, uuid),
  app_core.activate_prose_preset(uuid, uuid),
  app_core.delete_prose_preset(uuid, uuid),
  app_core.set_continuation_status(uuid, text, uuid),
  app_core.update_continuation_profile(uuid, uuid, text, text, uuid),
  app_core.promote_user_persona(uuid, uuid)
  TO service_role;
-- CREATE OR REPLACE 保留原有 ACL；这里再收一次，防止有人手工放开过。
REVOKE ALL ON FUNCTION app_core.can_use_character(uuid, uuid), app_core.can_discover_character(uuid),
  app_core.save_user_persona(uuid, uuid, text, text, boolean) FROM PUBLIC, anon, authenticated;

COMMIT;
