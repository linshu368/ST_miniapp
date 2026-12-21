-- Domain: app_core（角色卡内容 + 玩家对卡的选择）
-- 设计：.trellis/tasks/12-21-card-reply-guide/design.md；落位规则见 docs/db/CONTRACT.md §2。
--
--   1. app_core.characters.reply_guide（E，卡内容，同 status_bar_detail）：作者写的「回复要求与偏好」，
--      ≤1200 字，NULL = 没写。创作卡私密发布 / 审核通过时从 draft_runtime.reply_guide 写入。
--   2. app_core.user_character_preferences.reply_guide_off（S，同表同性质同写入模块 UserPersonaRepository）：
--      玩家在工具箱里关掉了这张卡的回复要求。玩家不能改作者的文本，只有这个开关。
--   3. 四个创作者函数原地加一处（照 20261119_status_bar_v2 的做法：读现行定义、只替换恰好一处，
--      对不上就拒绝执行；已改过的跳过）：
--        mutate_creator_character / review_creator_character（写卡上列）、
--        read_character_runtime / bind_creator_character_version（运行内容带上 reply_guide）。
--      作者本人：两个读函数都叠 draft_runtime，后端 creatorRuntime 恒带 reply_guide 键（没写为 null），
--      所以草稿删掉也能覆盖已发布的那份；试聊快照同理。会话绑版本后随版本冻结。
--   4. get_character_prompt_settings 多返回 reply_guide_off（返回列变化，事务内 DROP + CREATE，权限照旧）。
--
-- 纯新增，不改旧数据。
-- 执行顺序：TEST → 生产；先迁移并确认生效，再部署后端与前端（老后端 select * 多一列无影响）。
-- 回滚：回退后端/前端即可，列与函数保留无害。如需删除（会丢失作者写的回复要求与玩家的开关，需用户同意）：
--   四个创作者函数把 §3 的替换反向执行（删掉 reply_guide 那一处）；
--   get_character_prompt_settings 按 20261118_character_persona.sql 的定义 DROP + CREATE 回去；
--   ALTER TABLE app_core.user_character_preferences DROP COLUMN reply_guide_off;
--   ALTER TABLE app_core.characters DROP COLUMN reply_guide;
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $preflight$
BEGIN
  IF to_regclass('app_core.characters') IS NULL
     OR to_regclass('app_core.user_character_preferences') IS NULL
     OR to_regprocedure('app_core.mutate_creator_character(uuid,uuid,text,integer,jsonb)') IS NULL
     OR to_regprocedure('app_core.review_creator_character(uuid,uuid,integer,text,text,text)') IS NULL
     OR to_regprocedure('app_core.read_character_runtime(uuid,uuid,boolean)') IS NULL
     OR to_regprocedure('experience.bind_creator_character_version()') IS NULL
     OR to_regprocedure('app_core.get_character_prompt_settings(uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'card reply guide: prerequisite objects missing';
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE (table_schema, table_name, column_name) IN (
      ('app_core', 'characters', 'reply_guide'),
      ('app_core', 'user_character_preferences', 'reply_guide_off'))
  ) THEN
    RAISE EXCEPTION 'card reply guide: target columns already exist';
  END IF;
END
$preflight$;

-- ── 1. 卡上的回复要求 ────────────────────────────────────────────────────────
ALTER TABLE app_core.characters
  ADD COLUMN reply_guide text NULL,
  ADD CONSTRAINT characters_reply_guide_check CHECK (reply_guide IS NULL OR char_length(reply_guide) <= 1200);
COMMENT ON COLUMN app_core.characters.reply_guide IS
  '作者写的「回复要求与偏好」（≤1200 字），每轮进主体模板 {{CARD_REPLY_GUIDE}}；创作卡私密发布或审核通过时从 draft_runtime.reply_guide 写入；NULL = 没写。';

-- ── 2. 玩家的开关 ───────────────────────────────────────────────────────────
ALTER TABLE app_core.user_character_preferences
  ADD COLUMN reply_guide_off boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN app_core.user_character_preferences.reply_guide_off IS
  '玩家在工具箱里关掉了这张卡的作者回复要求；false = 用作者的（默认）。玩家不能改作者的文本。';

-- ── 3. 四个创作者函数各加一处 ────────────────────────────────────────────────
DO $creator$
DECLARE
  r record;
  v_def text;
  v_hits integer;
BEGIN
  FOR r IN
  SELECT * FROM (VALUES
    (1, 'app_core.mutate_creator_character(uuid,uuid,text,integer,jsonb)',
     $p$status_bar_detail=r\.draft_runtime->'status_bar',$p$,
     $n$status_bar_detail=r.draft_runtime->'status_bar',reply_guide=r.draft_runtime->>'reply_guide',$n$),
    (2, 'app_core.review_creator_character(uuid,uuid,integer,text,text,text)',
     $p$status_bar_detail=runtime->'status_bar',$p$,
     $n$status_bar_detail=runtime->'status_bar',reply_guide=runtime->>'reply_guide',$n$),
    (3, 'app_core.read_character_runtime(uuid,uuid,boolean)',
     $p$'status_bar',c\.status_bar_detail\);$p$,
     $n$'status_bar',c.status_bar_detail,'reply_guide',c.reply_guide);$n$),
    (4, 'experience.bind_creator_character_version()',
     $p$'status_bar',c\.status_bar_detail\);$p$,
     $n$'status_bar',c.status_bar_detail,'reply_guide',c.reply_guide);$n$)
  ) AS t(step, fn, pattern, replacement)
  ORDER BY step
  LOOP
    v_def := replace(pg_get_functiondef(to_regprocedure(r.fn)), E'\r', '');
    IF position('reply_guide' IN v_def) > 0 THEN
      CONTINUE;  -- 已改（重跑）
    END IF;
    SELECT count(*) INTO v_hits FROM regexp_matches(v_def, r.pattern, 'g');
    IF v_hits <> 1 THEN
      RAISE EXCEPTION '% step %: expected exactly one match, found %; refusing to rewrite', r.fn, r.step, v_hits;
    END IF;
    EXECUTE regexp_replace(v_def, r.pattern, r.replacement);
  END LOOP;
  IF EXISTS (
    SELECT 1 FROM pg_proc
    WHERE oid IN ('app_core.mutate_creator_character(uuid,uuid,text,integer,jsonb)'::regprocedure,
                  'app_core.review_creator_character(uuid,uuid,integer,text,text,text)'::regprocedure,
                  'app_core.read_character_runtime(uuid,uuid,boolean)'::regprocedure,
                  'experience.bind_creator_character_version()'::regprocedure)
      AND position('reply_guide' IN prosrc) = 0
  ) THEN
    RAISE EXCEPTION 'card reply guide: creator functions not rewritten';
  END IF;
END
$creator$;

-- ── 4. 生成链路一次读出玩家的开关 ─────────────────────────────────────────────
DROP FUNCTION app_core.get_character_prompt_settings(uuid, uuid);
CREATE FUNCTION app_core.get_character_prompt_settings(p_user_id uuid, p_character_id uuid)
RETURNS TABLE(character_notes text, persona_description text, reply_guide_off boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog
SET statement_timeout = '3s'
AS $fn$
  SELECT
    COALESCE(cp.character_notes, ''),
    COALESCE(
      CASE
        WHEN cp.persona_disabled THEN NULL
        WHEN cp.persona_id IS NOT NULL THEN
          (SELECT p.description FROM app_core.user_personas p
           WHERE p.id = cp.persona_id AND p.user_id = p_user_id)
        ELSE
          (SELECT p.description FROM app_core.user_personas p
           WHERE p.user_id = p_user_id AND p.is_default)
      END,
      ''
    ),
    COALESCE(cp.reply_guide_off, false)
  FROM (SELECT 1) AS one
  LEFT JOIN app_core.user_character_preferences cp
    ON cp.user_id = p_user_id AND cp.character_id = p_character_id;
$fn$;
ALTER FUNCTION app_core.get_character_prompt_settings(uuid, uuid) OWNER TO postgres;
COMMENT ON FUNCTION app_core.get_character_prompt_settings(uuid, uuid) IS
  '一次读出某用户在某角色卡上的补充设定、生效人设描述（指定 > 不使用 > 默认）与是否关掉作者回复要求。';
REVOKE ALL ON FUNCTION app_core.get_character_prompt_settings(uuid, uuid) FROM PUBLIC;
DO $fn_acl$
DECLARE
  v_role text;
BEGIN
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = v_role) THEN
      EXECUTE format('REVOKE ALL ON FUNCTION app_core.get_character_prompt_settings(uuid, uuid) FROM %I', v_role);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    GRANT EXECUTE ON FUNCTION app_core.get_character_prompt_settings(uuid, uuid) TO service_role;
  END IF;
END
$fn_acl$;

COMMIT;
