-- migration domain: experience（会话）× 读取 app_core 创作卡
--
-- 角色卡试聊（作者调试，.trellis/tasks/12-10-creator-test-chat）。
--
-- 试聊会话就是 experience.chat_sessions 里 creator_test=true 的会话，整条生成链路原样复用；
-- 卡内容不绑不可变版本，而是读 experience.creator_test_sessions 里的快照（「接着聊」原地覆盖）。
--
--   1. chat_sessions.creator_test（真列：列表/统计要按它排除）+ 每人每卡最多一段活着的试聊。
--   2. experience.creator_test_sessions：试聊卡内容快照（S，最新值覆盖，随会话删除）。
--   3. experience.open_creator_test_session：新建 / 续用试聊（唯一写入口）。
--   4. read_session_character_version：试聊会话返回快照。
--   5. bind_creator_character_version：试聊会话不绑版本。
--   6. list_chat_session_groups / chat_folder_summary：对话分组与文件夹不含试聊。
--   7. fork_chat_session：试聊不能分叉（分叉出来的普通会话读不到快照）。
--
-- 4–7 按线上函数原文在固定锚点打补丁，锚点变了直接失败，不覆盖其他迁移后来加进去的内容。
-- 执行顺序：TEST → 生产；先迁移并确认生效，再部署后端（后端会按 creator_test 过滤），最后前端。
--
-- 回滚（先回退后端到不读 creator_test 的版本）：
--   把 4–7 的替换反向执行（删掉本文件加的那几段），再
--   DROP FUNCTION experience.open_creator_test_session(uuid,uuid,jsonb,jsonb,boolean);
--   DROP TABLE experience.creator_test_sessions;
--   DROP INDEX experience.chat_sessions_one_live_creator_test;
--   ALTER TABLE experience.chat_sessions DROP COLUMN creator_test;
--   （会丢失所有试聊记录；试聊不进任何业务数据，丢失可接受，仍需用户同意）
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $preflight$
BEGIN
  IF to_regclass('experience.chat_sessions') IS NULL
     OR to_regclass('app_core.character_creations') IS NULL
     OR to_regclass('app_core.characters') IS NULL
     OR to_regprocedure('app_core.read_character_runtime(uuid,uuid,boolean)') IS NULL
     OR to_regprocedure('app_core.can_use_character(uuid,uuid)') IS NULL
     OR to_regprocedure('app_core.read_session_character_version(uuid,uuid,uuid,boolean)') IS NULL
     OR to_regprocedure('experience.bind_creator_character_version()') IS NULL
     OR to_regprocedure('experience.list_chat_session_groups(uuid,uuid,boolean,integer,integer)') IS NULL
     OR to_regprocedure('experience.chat_folder_summary(uuid)') IS NULL
     OR to_regprocedure('experience.fork_chat_session(uuid,uuid,uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'creator test chat: prerequisite objects missing';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'experience' AND table_name = 'chat_sessions'
               AND column_name = 'creator_test')
     OR to_regclass('experience.creator_test_sessions') IS NOT NULL THEN
    RAISE EXCEPTION 'creator test chat: target objects already exist';
  END IF;
END
$preflight$;

-- ── 1. 会话标记 ───────────────────────────────────────────────────────────────
-- 常量默认值只改元数据，不重写表。
ALTER TABLE experience.chat_sessions
  ADD COLUMN creator_test boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN experience.chat_sessions.creator_test IS
  '角色卡试聊（作者调试）会话：建会话时写一次；不进对话列表、热度、累计轮数、畅聊次数等汇总。卡内容读 experience.creator_test_sessions。';
CREATE UNIQUE INDEX chat_sessions_one_live_creator_test
  ON experience.chat_sessions (user_id, character_id)
  WHERE creator_test AND deleted_at IS NULL;

-- ── 2. 试聊卡内容快照 ─────────────────────────────────────────────────────────
CREATE TABLE experience.creator_test_sessions (
  session_id uuid PRIMARY KEY REFERENCES experience.chat_sessions(id) ON DELETE CASCADE,
  runtime_snapshot jsonb NOT NULL CHECK (jsonb_typeof(runtime_snapshot) = 'object'),
  presentation_snapshot jsonb NOT NULL CHECK (jsonb_typeof(presentation_snapshot) = 'object'),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE experience.creator_test_sessions IS
  '试聊会话的卡内容快照（编辑页当时的内容，不是已发布版本）；「接着聊」原地覆盖。只经 open_creator_test_session 写、read_session_character_version 读。';
ALTER TABLE experience.creator_test_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON experience.creator_test_sessions FROM PUBLIC, anon, authenticated, service_role;

-- ── 3. 新建 / 续用试聊 ───────────────────────────────────────────────────────
-- p_runtime 是后端 creatorRuntime(draft) 的结果（与发布同一套构建），叠在作者视角的运行内容上，
-- 与 bind_creator_character_version 给作者绑版本时 runtime||draft_runtime 同口径。
CREATE FUNCTION experience.open_creator_test_session(
  p_user_id uuid, p_character_id uuid, p_runtime jsonb, p_presentation jsonb, p_restart boolean
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog
SET lock_timeout = '3s' SET statement_timeout = '5s'
AS $fn$
DECLARE
  cr app_core.character_creations;
  c app_core.characters;
  s experience.chat_sessions;
  v_runtime jsonb;
  v_presentation jsonb;
  v_title text;
BEGIN
  IF p_user_id IS NULL OR p_character_id IS NULL OR p_restart IS NULL
     OR jsonb_typeof(p_runtime) IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_presentation) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'invalid creator test input' USING ERRCODE = '22023';
  END IF;
  -- 同一作者同一张卡串行：并发「从头再聊」不会各建一段（部分唯一索引兜底）。
  PERFORM pg_advisory_xact_lock(
    hashtextextended('creator-test:' || p_user_id::text || ':' || p_character_id::text, 0));

  SELECT * INTO cr FROM app_core.character_creations WHERE character_id = p_character_id;
  IF NOT FOUND OR cr.owner_user_id <> p_user_id OR cr.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'character unavailable' USING ERRCODE = 'P0404';
  END IF;
  SELECT * INTO c FROM app_core.characters WHERE id = p_character_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'character unavailable' USING ERRCODE = 'P0404'; END IF;

  v_runtime := COALESCE(app_core.read_character_runtime(p_character_id, p_user_id, false), '{}'::jsonb)
    || p_runtime;
  v_presentation := jsonb_build_object(
      'name', c.name, 'description', c.description, 'tags', to_jsonb(c.tags),
      'creator', c.creator, 'first_mes', c.first_mes, 'creator_notes', c.creator_notes,
      'avatar_url', CASE WHEN cr.cover_asset_id IS NULL THEN COALESCE(c.avatar_url, '')
                         ELSE 'creator-cover:' || cr.cover_asset_id::text END)
    || (p_presentation - 'avatar_url' - 'creator' - 'creator_notes');
  v_title := left(NULLIF(btrim(COALESCE(v_presentation->>'name', '')), ''), 80);

  SELECT * INTO s FROM experience.chat_sessions
  WHERE user_id = p_user_id AND character_id = p_character_id AND creator_test AND deleted_at IS NULL
  FOR UPDATE;

  IF FOUND AND NOT p_restart THEN
    INSERT INTO experience.creator_test_sessions (session_id, runtime_snapshot, presentation_snapshot)
    VALUES (s.id, v_runtime, v_presentation)
    ON CONFLICT (session_id) DO UPDATE
      SET runtime_snapshot = EXCLUDED.runtime_snapshot,
          presentation_snapshot = EXCLUDED.presentation_snapshot,
          updated_at = now();
    UPDATE experience.chat_sessions SET title = COALESCE(v_title, title), updated_at = now()
    WHERE id = s.id RETURNING * INTO s;
    RETURN to_jsonb(s);
  END IF;

  IF FOUND THEN
    -- 生成中不换段：和删会话、改消息一样等它结束，避免结算写进已删的会话。
    IF EXISTS (SELECT 1 FROM experience.chat_history WHERE session_id = s.id AND status = 'streaming') THEN
      RAISE EXCEPTION 'chat session busy' USING ERRCODE = '55006';
    END IF;
    UPDATE experience.chat_sessions SET deleted_at = now(), updated_at = now() WHERE id = s.id;
  END IF;

  INSERT INTO experience.chat_sessions (user_id, character_id, title, creator_test)
  VALUES (p_user_id, p_character_id, COALESCE(v_title, '试聊'), true)
  RETURNING * INTO s;
  INSERT INTO experience.creator_test_sessions (session_id, runtime_snapshot, presentation_snapshot)
  VALUES (s.id, v_runtime, v_presentation);
  RETURN to_jsonb(s);
END
$fn$;
ALTER FUNCTION experience.open_creator_test_session(uuid,uuid,jsonb,jsonb,boolean) OWNER TO postgres;
REVOKE ALL ON FUNCTION experience.open_creator_test_session(uuid,uuid,jsonb,jsonb,boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION experience.open_creator_test_session(uuid,uuid,jsonb,jsonb,boolean)
  TO service_role;

-- ── 4–7. 按线上原文打补丁 ────────────────────────────────────────────────────
DO $patch$
DECLARE v_src text; v_anchor text; v_new text;
BEGIN
  -- 4. 试聊会话读快照（仍校验归属与可用）
  SELECT pg_get_functiondef('app_core.read_session_character_version(uuid,uuid,uuid,boolean)'::regprocedure)
    INTO v_src;
  v_anchor := 'IF s.character_version_id IS NULL THEN RETURN NULL; END IF;';
  IF position(v_anchor IN v_src) = 0 THEN
    RAISE EXCEPTION 'read_session_character_version patch anchor changed';
  END IF;
  v_new := 'IF s.creator_test THEN
  IF NOT app_core.can_use_character(p_user_id,p_character_id) THEN RAISE EXCEPTION ''character unavailable'' USING ERRCODE=''P0404''; END IF;
  RETURN (SELECT CASE WHEN p_presentation THEN t.presentation_snapshot ELSE t.runtime_snapshot END
          FROM experience.creator_test_sessions t WHERE t.session_id=s.id);
 END IF;
 ' || v_anchor;
  EXECUTE replace(v_src, v_anchor, v_new);

  -- 5. 试聊会话不绑不可变版本
  SELECT pg_get_functiondef('experience.bind_creator_character_version()'::regprocedure) INTO v_src;
  v_anchor := 'IF NOT FOUND OR s.character_version_id IS NOT NULL THEN RETURN NEW; END IF;';
  IF position(v_anchor IN v_src) = 0 THEN
    RAISE EXCEPTION 'bind_creator_character_version patch anchor changed';
  END IF;
  EXECUTE replace(v_src, v_anchor,
    'IF NOT FOUND OR s.character_version_id IS NOT NULL OR s.creator_test THEN RETURN NEW; END IF;');

  -- 6. 对话分组与文件夹计数不含试聊
  v_anchor := 'WHERE s.user_id = p_user_id AND s.deleted_at IS NULL AND s.message_count > 0';
  SELECT pg_get_functiondef('experience.list_chat_session_groups(uuid,uuid,boolean,integer,integer)'::regprocedure)
    INTO v_src;
  IF position(v_anchor IN v_src) = 0 THEN
    RAISE EXCEPTION 'list_chat_session_groups patch anchor changed';
  END IF;
  EXECUTE replace(v_src, v_anchor, v_anchor || ' AND NOT s.creator_test');
  SELECT pg_get_functiondef('experience.chat_folder_summary(uuid)'::regprocedure) INTO v_src;
  IF position(v_anchor IN v_src) = 0 THEN
    RAISE EXCEPTION 'chat_folder_summary patch anchor changed';
  END IF;
  EXECUTE replace(v_src, v_anchor, v_anchor || ' AND NOT s.creator_test');

  -- 7. 试聊不能分叉
  SELECT pg_get_functiondef('experience.fork_chat_session(uuid,uuid,uuid,uuid)'::regprocedure) INTO v_src;
  v_anchor := 'PERFORM pg_advisory_xact_lock(hashtextextended(''conversation-branch:'' || p_user_id::text, 0));';
  IF position(v_anchor IN v_src) = 0 THEN
    RAISE EXCEPTION 'fork_chat_session patch anchor changed';
  END IF;
  EXECUTE replace(v_src, v_anchor,
    'IF EXISTS (SELECT 1 FROM experience.chat_sessions WHERE id = p_source_session_id AND creator_test) THEN
    RAISE EXCEPTION ''creator test sessions cannot branch'' USING ERRCODE = ''P0422'';
  END IF;
  ' || v_anchor);
END
$patch$;

DO $verify$
BEGIN
  IF position('s.creator_test' IN pg_get_functiondef('app_core.read_session_character_version(uuid,uuid,uuid,boolean)'::regprocedure)) = 0
     OR position('s.creator_test' IN pg_get_functiondef('experience.bind_creator_character_version()'::regprocedure)) = 0
     OR position('NOT s.creator_test' IN pg_get_functiondef('experience.list_chat_session_groups(uuid,uuid,boolean,integer,integer)'::regprocedure)) = 0
     OR position('NOT s.creator_test' IN pg_get_functiondef('experience.chat_folder_summary(uuid)'::regprocedure)) = 0
     OR position('creator test sessions cannot branch' IN pg_get_functiondef('experience.fork_chat_session(uuid,uuid,uuid,uuid)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'creator test chat: patch verification failed';
  END IF;
  IF has_table_privilege('service_role', 'experience.creator_test_sessions', 'SELECT')
     OR has_function_privilege('anon', 'experience.open_creator_test_session(uuid,uuid,jsonb,jsonb,boolean)', 'EXECUTE') THEN
    RAISE EXCEPTION 'creator test chat: ACL widened';
  END IF;
END
$verify$;

COMMIT;
NOTIFY pgrst, 'reload schema';
