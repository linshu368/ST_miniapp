-- 2026-12-22 续章（二）：发布快照、接手（种子会话 + 普通分支）、隐藏轮次
-- 任务：.trellis/tasks/12-22-chat-save-share
-- Domain: experience（快照、种子会话、轮数、分页）+ app_core（发布写续章卡行、版本、续章行；接手写授权、设定、卡内人设）
--
-- 做什么、为什么：
--   1. experience.continuation_snapshots / continuation_snapshot_turns（E，不可变）：发布那一刻冻结的长期记忆、
--      记忆压缩点之后的原文（至少最后 6 轮、最多 500 轮，叠加改写，含选项等富回复数据）、状态栏、记忆栏。
--      分享者的名字一律换成 {{user}}（jsonb 只换值不换键），
--      生成和显示会实时换成当前玩家的名字。分享者注销时快照随账号删除。
--   2. app_core.publish_continuation：一个事务完成校验（本人会话、非试聊、底卡可发现、总轮数 ≥ 40、接手来的会话
--      自己再聊 ≥ 100 轮、公开 1/4/6 轮、封面是本人素材且不同于底卡）、建续章卡行与不可变版本（运行内容抄会话绑定的版本；
--      分享者是底卡作者时只用审核过的卡行内容，不带草稿；卡行也存一份运行内容）、
--      写快照和续章行。幂等键 (sharer, request_id)。
--   3. experience.fork_continuation：给接手者建隐藏的种子会话（快照轮次写成接手者自己的 history，记忆 v1、
--      状态栏、记忆栏快照锚在种子上），再用现有 fork_chat_session 从种子最后一轮开出可见会话；发使用授权；
--      没有设定行时写一行（分享者带了用分享者的，没带用接手者在底卡上的）；带了人设就建只属于这张续章的人设。
--      同一用户锁、限流（每分钟 10 次）与开分支共用。快照轮次保留原文本后处理版本，显示与分享者看到的一致。
--   4. experience.continuation_seed_sessions（S）：种子会话旁表；hidden_through_turn 之前的种子轮次对接手者隐藏。
--      list_chat_message_page 跳过隐藏轮（多层分支后仍追到种子原行）；is_hidden_continuation_message 供改写/删除/开分支拒绝。
--   5. 会话列表、文件夹计数排除种子会话（list_chat_session_groups、chat_folder_summary 按锚点精确替换）。
--   6. experience.session_story_turns：沿分支链累计的故事总轮数与「接手后自己聊的轮数」。
--
-- 前置：20261222_continuations_app_core.sql 已执行；20261029_conversation_branches.sql、20261110_story_memory.sql、
--   20261123_branch_panel_inheritance.sql、20261210_creator_test_chat.sql 已执行。
--   守卫核对 fork_chat_session / get_chat_status / get_chat_memory / list_chat_session_groups / chat_folder_summary /
--   list_chat_message_page 及两个写入守卫的现行原文 md5（2026-12-22 生产），不符整份回滚。
--
-- 执行：app_core 之后、billing 之前；TEST → 核对 → 生产。旧后端不受影响（没有种子会话时三处补丁不改变结果）。
--   只建新表、新函数、替换函数，不锁业务表。重跑幂等：表/索引存在跳过；补丁已打过跳过；新函数 CREATE OR REPLACE。
--
-- 回滚：已执行迁移不改原文件。撤功能先关 chat.continuation_share；三处补丁可按反向精确替换还原（另写迁移）。
--   快照、种子会话属于用户数据，不删。
--
-- 验证：bash scripts/test-continuations-migration.sh

BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '60s';

-- ── 0. 前置对象与原文守卫 ─────────────────────────────────────────────────────
DO $guard$
DECLARE
  r record;
BEGIN
  IF to_regclass('app_core.character_continuations') IS NULL
     OR to_regprocedure('app_core.continuation_cover_url(uuid,uuid,uuid)') IS NULL THEN
    RAISE EXCEPTION 'continuations_experience: 先执行 20261222_continuations_app_core.sql';
  END IF;
  IF to_regclass('experience.chat_branch_turns') IS NULL OR to_regclass('experience.story_memories') IS NULL
     OR to_regclass('experience.chat_status_snapshots') IS NULL OR to_regclass('experience.chat_memory_snapshots') IS NULL
     OR to_regclass('experience.session_chat_history') IS NULL OR to_regclass('experience.creator_test_sessions') IS NULL THEN
    RAISE EXCEPTION 'continuations_experience: 缺少前置表';
  END IF;
  -- 直接调用、不改的函数：原文必须是 12-22 采集的版本（接手、发布依赖它们的行为）。
  FOR r IN SELECT * FROM (VALUES
      ('experience.fork_chat_session(uuid,uuid,uuid,uuid)', '21be6edf247f45347f194c45fb92546c'),
      ('experience.get_chat_status(uuid)', 'e725824d8a3a4381768279fdf6931f20'),
      ('experience.get_chat_memory(uuid)', '3b9440fa981f531847ad91ba2affcbe9'),
      ('experience.text_postprocess_bind_enter()', '37d7cf7f29e5a21db3086e436f33d0fb'),
      ('experience.instruction_slot_mode_bind_enter()', 'b7ab2329bef3be123af1733da11cde4f'),
      ('experience.guard_chat_history_postprocess_version()', '29877c6b671ed19075f0a389fcb07bc7'),
      ('experience.guard_chat_history_instruction_slot_modes()', '7b7bd7794ec7656dfa300dfe4be497eb'),
      ('app_core.read_session_character_runtime(uuid,uuid,uuid,boolean)', 'b8461734647c230d4970aaa0eb81d239')
    ) AS t(sig, md5)
  LOOP
    IF to_regprocedure(r.sig) IS NULL
       OR (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure(r.sig)) IS DISTINCT FROM r.md5 THEN
      RAISE EXCEPTION 'continuations_experience: % 原文已变化，先核对再改', r.sig;
    END IF;
  END LOOP;
  -- 要打补丁的函数：未打时必须是原文；已打（重跑）时认标记，补丁段自行跳过。
  FOR r IN SELECT * FROM (VALUES
      ('experience.list_chat_session_groups(uuid,uuid,boolean,integer,integer)', '83e267cb70a02529b33e41af9a2bb0e2'),
      ('experience.chat_folder_summary(uuid)', '48f1b9546ed8bd64a4d038acf0fa70be'),
      ('experience.list_chat_message_page(uuid,uuid,integer,integer)', '5c3ec32a77eaa83585d0422cad3e070b')
    ) AS t(sig, md5)
  LOOP
    IF to_regprocedure(r.sig) IS NULL THEN
      RAISE EXCEPTION 'continuations_experience: 缺少 %', r.sig;
    END IF;
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = to_regprocedure(r.sig)) IS DISTINCT FROM r.md5
       AND (SELECT strpos(prosrc, 'continuation_seed_sessions') FROM pg_proc WHERE oid = to_regprocedure(r.sig)) = 0 THEN
      RAISE EXCEPTION 'continuations_experience: % 原文已变化，先核对再改', r.sig;
    END IF;
  END LOOP;
END
$guard$;

-- ── 1. 快照与种子会话 ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS experience.continuation_snapshots (
  character_id uuid NOT NULL,
  sharer_user_id uuid NOT NULL,
  turn_count integer NOT NULL,
  memory_content text,
  memory_prompt_version text,
  memory_model text,
  status_text text,
  status_template_source text,
  status_anchor_turn integer,
  memory_bar_snapshot jsonb,
  memory_bar_chars integer,
  memory_bar_prompt_version integer,
  memory_bar_anchor_turn integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT continuation_snapshots_pkey PRIMARY KEY (character_id),
  CONSTRAINT continuation_snapshots_character_fkey FOREIGN KEY (character_id)
    REFERENCES app_core.characters(id) ON DELETE CASCADE,
  CONSTRAINT continuation_snapshots_sharer_fkey FOREIGN KEY (sharer_user_id)
    REFERENCES app_core.users(id) ON DELETE CASCADE,
  CONSTRAINT continuation_snapshots_turn_count_check CHECK (turn_count BETWEEN 1 AND 500),
  CONSTRAINT continuation_snapshots_memory_check CHECK (
    memory_content IS NULL OR (btrim(memory_content) <> '' AND char_length(memory_content) <= 20000)),
  CONSTRAINT continuation_snapshots_status_check CHECK (
    (status_text IS NULL AND status_template_source IS NULL AND status_anchor_turn IS NULL)
    OR (char_length(status_text) BETWEEN 1 AND 16000 AND status_template_source IN ('card', 'player')
        AND status_anchor_turn BETWEEN 1 AND turn_count)),
  CONSTRAINT continuation_snapshots_memory_bar_check CHECK (
    (memory_bar_snapshot IS NULL AND memory_bar_chars IS NULL AND memory_bar_prompt_version IS NULL
     AND memory_bar_anchor_turn IS NULL)
    OR (jsonb_typeof(memory_bar_snapshot) = 'object' AND octet_length(memory_bar_snapshot::text) <= 32768
        AND memory_bar_chars BETWEEN 0 AND 4000 AND memory_bar_prompt_version BETWEEN 1 AND 1000
        AND memory_bar_anchor_turn BETWEEN 1 AND turn_count))
);
CREATE INDEX IF NOT EXISTS continuation_snapshots_sharer_idx ON experience.continuation_snapshots (sharer_user_id);
COMMENT ON TABLE experience.continuation_snapshots IS
  '续章快照（E，不可变）：发布那一刻的长期记忆、状态栏、记忆栏，名字已换成 {{user}}。只由 app_core.publish_continuation 写；'
  '分享者注销时级联删除（已接手的会话有自己的种子副本，不受影响）。';
COMMENT ON COLUMN experience.continuation_snapshots.status_anchor_turn IS '状态栏锚在快照第几轮（早于快照首轮的记为 1）';
COMMENT ON COLUMN experience.continuation_snapshots.memory_bar_anchor_turn IS '记忆栏锚在快照第几轮（早于快照首轮的记为 1）';

CREATE TABLE IF NOT EXISTS experience.continuation_snapshot_turns (
  character_id uuid NOT NULL,
  turn_index integer NOT NULL,
  source_turn_index integer NOT NULL,
  user_input text NOT NULL,
  assistant_reply text NOT NULL,
  model text NOT NULL,
  postprocess_version integer,
  choice_rules_mode text,
  rich_reply_metadata jsonb,
  CONSTRAINT continuation_snapshot_turns_pkey PRIMARY KEY (character_id, turn_index),
  CONSTRAINT continuation_snapshot_turns_snapshot_fkey FOREIGN KEY (character_id)
    REFERENCES experience.continuation_snapshots(character_id) ON DELETE CASCADE,
  CONSTRAINT continuation_snapshot_turns_turn_check CHECK (turn_index BETWEEN 1 AND 500 AND source_turn_index >= 1),
  CONSTRAINT continuation_snapshot_turns_reply_check CHECK (btrim(assistant_reply) <> '')
);
COMMENT ON TABLE experience.continuation_snapshot_turns IS
  '续章快照原文（E，不可变）：记忆压缩点之后的轮次（叠加改写、名字已换 {{user}}），按快照轮次 1..n。随快照删除。';
COMMENT ON COLUMN experience.continuation_snapshot_turns.source_turn_index IS '在分享者会话里是第几轮（本地编号，只作锚点换算和溯源）';
COMMENT ON COLUMN experience.continuation_snapshot_turns.postprocess_version IS
  '原文的文本后处理版本（soft ref → app_core.text_postprocess_versions），接手时原样带到种子，显示与分享者一致';

CREATE TABLE IF NOT EXISTS experience.continuation_seed_sessions (
  session_id uuid NOT NULL,
  continuation_character_id uuid NOT NULL,
  seed_turns integer NOT NULL,
  hidden_through_turn integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT continuation_seed_sessions_pkey PRIMARY KEY (session_id),
  CONSTRAINT continuation_seed_sessions_session_fkey FOREIGN KEY (session_id)
    REFERENCES experience.chat_sessions(id) ON DELETE CASCADE,
  CONSTRAINT continuation_seed_sessions_character_fkey FOREIGN KEY (continuation_character_id)
    REFERENCES app_core.characters(id) ON DELETE CASCADE,
  CONSTRAINT continuation_seed_sessions_turns_check CHECK (
    seed_turns BETWEEN 1 AND 500 AND hidden_through_turn >= 0 AND hidden_through_turn < seed_turns)
);
CREATE INDEX IF NOT EXISTS continuation_seed_sessions_character_idx
  ON experience.continuation_seed_sessions (continuation_character_id);
COMMENT ON TABLE experience.continuation_seed_sessions IS
  '续章种子会话（S）：接手时给接手者建的隐藏会话，存快照轮次；可见会话是它的普通分支。只由 experience.fork_continuation 写；'
  '随会话级联。种子会话不进对话列表与任何统计（读者用 NOT EXISTS 排除，同 creator_test）。';
COMMENT ON COLUMN experience.continuation_seed_sessions.hidden_through_turn IS
  '种子第 1..hidden_through_turn 轮对接手者隐藏（= seed_turns − 公开轮数）；分支多少层都按原行追溯';

ALTER TABLE experience.continuation_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE experience.continuation_snapshot_turns ENABLE ROW LEVEL SECURITY;
ALTER TABLE experience.continuation_seed_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON experience.continuation_snapshots, experience.continuation_snapshot_turns,
  experience.continuation_seed_sessions FROM PUBLIC, anon, authenticated, service_role;

-- ── 2. 名字替换 ─────────────────────────────────────────────────────────────
-- p_names 须已按长度降序。原有的 {{user}}/{{char}} 宏和换出来的名字都先放成私用区占位符，全部换完再还原：
-- 名字叫 user、或是别的名字的一部分时，不会把宏或已经换好的 {{user}} 拆坏。
CREATE OR REPLACE FUNCTION experience.mask_continuation_text(p_text text, p_names text[])
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_text text := p_text;
  v_name text;
BEGIN
  IF v_text IS NULL OR p_names IS NULL OR cardinality(p_names) = 0 THEN
    RETURN v_text;
  END IF;
  v_text := replace(replace(v_text, '{{user}}', chr(57344)), '{{char}}', chr(57345));
  FOREACH v_name IN ARRAY p_names LOOP
    v_text := replace(v_text, v_name, chr(57344));
  END LOOP;
  RETURN replace(replace(v_text, chr(57344), '{{user}}'), chr(57345), '{{char}}');
END;
$function$;

-- 只换 jsonb 里的字符串值，不动键名。
CREATE OR REPLACE FUNCTION experience.mask_continuation_jsonb(p_value jsonb, p_names text[])
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_out jsonb;
BEGIN
  CASE jsonb_typeof(p_value)
    WHEN 'string' THEN
      RETURN to_jsonb(experience.mask_continuation_text(p_value #>> '{}', p_names));
    WHEN 'object' THEN
      SELECT COALESCE(jsonb_object_agg(e.key, experience.mask_continuation_jsonb(e.value, p_names)), '{}'::jsonb)
        INTO v_out FROM jsonb_each(p_value) AS e;
      RETURN v_out;
    WHEN 'array' THEN
      SELECT COALESCE(jsonb_agg(experience.mask_continuation_jsonb(e.value, p_names) ORDER BY e.ord), '[]'::jsonb)
        INTO v_out FROM jsonb_array_elements(p_value) WITH ORDINALITY AS e(value, ord);
      RETURN v_out;
    ELSE
      RETURN p_value;
  END CASE;
END;
$function$;

-- ── 3. 故事总轮数 ─────────────────────────────────────────────────────────────
-- story_turns：沿分支链累加偏移（与 get_chat_status 的血缘递归同口径），追到种子会话时再加上该续章
-- 发布时的总轮数减去种子轮数。own_turns：会话所在的卡是续章时，减去那张续章发布时的总轮数（接手后自己聊的）；
-- 按会话的卡判断而不是按血缘，血缘断了只会少算，不会放宽「再聊 100 轮」。
CREATE OR REPLACE FUNCTION experience.session_story_turns(p_session_id uuid)
RETURNS TABLE(story_turns integer, own_turns integer)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
  WITH RECURSIVE lineage(session_id, depth, turn_shift) AS (
    SELECT p_session_id, 0, 0
    UNION ALL
    SELECT s.branch_source_session_id, l.depth + 1, l.turn_shift + fork.shift
    FROM lineage AS l
    JOIN experience.chat_sessions AS s ON s.id = l.session_id
    CROSS JOIN LATERAL (
      SELECT s.branch_source_turn_index - count(*)::integer AS shift
      FROM experience.chat_branch_turns AS bt WHERE bt.session_id = s.id
    ) AS fork
    WHERE s.branch_source_session_id IS NOT NULL AND l.depth < 20
  ),
  root AS (
    SELECT l.session_id, l.turn_shift FROM lineage AS l ORDER BY l.depth DESC LIMIT 1
  ),
  story AS (
    SELECT GREATEST(
             (SELECT max(h.turn_index) FROM experience.chat_history AS h WHERE h.session_id = p_session_id),
             (SELECT max(b.turn_index) FROM experience.chat_branch_turns AS b WHERE b.session_id = p_session_id),
             0)
           + root.turn_shift
           + COALESCE((SELECT cc.story_turns - seed.seed_turns
                       FROM experience.continuation_seed_sessions AS seed
                       JOIN app_core.character_continuations AS cc ON cc.character_id = seed.continuation_character_id
                       WHERE seed.session_id = root.session_id), 0) AS n
    FROM root
  )
  SELECT story.n::integer,
         (story.n - COALESCE((SELECT cc.story_turns
                              FROM experience.chat_sessions AS s
                              JOIN app_core.character_continuations AS cc ON cc.character_id = s.character_id
                              WHERE s.id = p_session_id), 0))::integer
  FROM story;
$function$;

-- 消息是否是续章的隐藏轮：原行在某个种子会话里、且轮次 ≤ hidden_through_turn。改写、删除、开分支前调用。
CREATE OR REPLACE FUNCTION experience.is_hidden_continuation_message(p_message_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
  SELECT EXISTS (
    SELECT 1 FROM experience.chat_history AS h
    JOIN experience.continuation_seed_sessions AS seed ON seed.session_id = h.session_id
    WHERE h.id = p_message_id AND h.turn_index <= seed.hidden_through_turn);
$function$;

-- ── 4. 发布 ─────────────────────────────────────────────────────────────────
-- p_settings：后端按分享者勾选组装的设定（形状见 character_continuations.settings_snapshot 注释）；
-- p_names：分享者的名字（故事名、TG 名、用户名），这里再去重、过滤一次；p_sharer_name：写进卡行 creator 的昵称。
CREATE OR REPLACE FUNCTION app_core.publish_continuation(
  p_user_id uuid, p_session_id uuid, p_request_id uuid,
  p_title text, p_description text, p_cover_asset_id uuid,
  p_exposed_turns integer, p_recommended_model_id text,
  p_settings jsonb, p_names text[], p_sharer_name text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
SET statement_timeout TO '5s'
SET lock_timeout TO '3s'
AS $function$
DECLARE
  v_existing app_core.character_continuations;
  v_session experience.chat_sessions;
  v_source app_core.character_continuations;
  v_base app_core.characters;
  v_story integer;
  v_own integer;
  v_last record;
  v_memory record;
  v_status record;
  v_bar record;
  v_from integer;
  v_names text[];
  v_title text := NULLIF(btrim(p_title), '');
  v_description text := COALESCE(btrim(p_description), '');
  v_sharer_name text := COALESCE(left(btrim(p_sharer_name), 60), '');
  v_settings jsonb;
  v_runtime jsonb;
  v_cover text;
  v_character_id uuid;
  v_turn_count integer;
  v_memory_content text;
BEGIN
  IF p_user_id IS NULL OR p_session_id IS NULL OR p_request_id IS NULL
     OR p_exposed_turns IS NULL OR p_exposed_turns NOT IN (1, 4, 6)
     OR (v_title IS NOT NULL AND char_length(v_title) > 20)
     OR char_length(v_description) > 60
     OR (p_recommended_model_id IS NOT NULL AND char_length(p_recommended_model_id) NOT BETWEEN 1 AND 200)
     OR p_settings IS NULL OR jsonb_typeof(p_settings) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_settings) AS k WHERE k NOT IN ('card', 'play'))
     OR (p_settings ? 'card' AND (jsonb_typeof(p_settings -> 'card') <> 'object'
         OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_settings -> 'card') AS k
                    WHERE k NOT IN ('character_notes', 'persona', 'status_bar_detail', 'memory_request', 'reply_guide_off'))))
     OR (p_settings ? 'play' AND (jsonb_typeof(p_settings -> 'play') <> 'object'
         OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_settings -> 'play') AS k
                    WHERE k NOT IN ('reply_styles', 'word_count', 'drive_mode', 'narrative_person', 'prose')))) THEN
    RAISE EXCEPTION 'invalid continuation input' USING ERRCODE = '22023';
  END IF;

  -- 同一分享者的发布串行：幂等重放靠这把锁和 (sharer, request_id) 唯一键。
  PERFORM pg_advisory_xact_lock(hashtextextended('continuation-publish:' || p_user_id::text, 0));
  SELECT * INTO v_existing FROM app_core.character_continuations
  WHERE sharer_user_id = p_user_id AND share_request_id = p_request_id;
  IF FOUND THEN
    IF v_existing.source_session_id IS DISTINCT FROM p_session_id THEN
      RAISE EXCEPTION 'continuation request identity conflict' USING ERRCODE = 'P0409';
    END IF;
    RETURN (SELECT jsonb_build_object('character_id', c.id, 'name', c.name, 'story_turns', v_existing.story_turns,
              'exposed_turns', v_existing.exposed_turns, 'status', v_existing.status)
            FROM app_core.characters AS c WHERE c.id = v_existing.character_id);
  END IF;

  SELECT * INTO v_session FROM experience.chat_sessions
  WHERE id = p_session_id AND user_id = p_user_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM experience.continuation_seed_sessions WHERE session_id = p_session_id) THEN
    RAISE EXCEPTION 'chat session not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_session.creator_test THEN
    RAISE EXCEPTION 'creator test sessions cannot be shared' USING ERRCODE = 'P0422', HINT = 'test_session';
  END IF;

  -- 续章再分享：底卡写最初那张（奖励只分一层，40% 归底卡作者）。
  SELECT * INTO v_source FROM app_core.character_continuations WHERE character_id = v_session.character_id;
  IF FOUND AND v_source.status = 'taken_down' THEN
    RAISE EXCEPTION 'continuation unavailable' USING ERRCODE = 'P0404';
  END IF;
  SELECT * INTO v_base FROM app_core.characters WHERE id = COALESCE(v_source.base_character_id, v_session.character_id);
  IF NOT FOUND OR NOT app_core.can_discover_character(v_base.id) THEN
    RAISE EXCEPTION 'base card is not public' USING ERRCODE = 'P0422', HINT = 'card_not_public';
  END IF;

  SELECT t.story_turns, t.own_turns INTO v_story, v_own FROM experience.session_story_turns(p_session_id) AS t;
  IF v_story < 40 THEN
    RAISE EXCEPTION 'continuation needs more turns' USING ERRCODE = 'P0422', HINT = 'turns_not_enough',
      DETAIL = (40 - v_story)::text;
  END IF;
  IF v_source.character_id IS NOT NULL AND v_own < 100 THEN
    RAISE EXCEPTION 'continuation needs more own turns' USING ERRCODE = 'P0422', HINT = 'own_turns_not_enough',
      DETAIL = (100 - v_own)::text;
  END IF;

  -- 接手者从最后一轮接着聊：它必须是完整的回复。
  SELECT h.turn_index, h.status, h.assistant_reply INTO v_last FROM experience.session_chat_history AS h
  WHERE h.session_id = p_session_id ORDER BY h.turn_index DESC LIMIT 1;
  IF v_last.turn_index IS NULL OR v_last.status <> 'success' OR btrim(COALESCE(v_last.assistant_reply, '')) = '' THEN
    RAISE EXCEPTION 'last turn is incomplete' USING ERRCODE = 'P0422', HINT = 'last_turn_incomplete';
  END IF;

  v_cover := app_core.continuation_cover_url(p_user_id, p_cover_asset_id, v_base.id);
  -- 分享者就是底卡作者时，会话绑定的是作者自己的草稿：只发布审核过的内容（卡行），草稿不能借续章绕过审核。
  IF EXISTS (SELECT 1 FROM app_core.character_creations WHERE character_id = v_base.id AND owner_user_id = p_user_id) THEN
    v_runtime := app_core.read_character_runtime(v_base.id, NULL, false);
  ELSE
    v_runtime := app_core.read_session_character_runtime(v_session.character_id, p_user_id, p_session_id, false);
  END IF;
  IF v_runtime IS NULL OR jsonb_typeof(v_runtime) <> 'object' THEN
    RAISE EXCEPTION 'character unavailable' USING ERRCODE = 'P0404';
  END IF;
  -- 状态栏上线前的版本里没有状态栏：和读取时的回落一致，用底卡现在这份。
  IF jsonb_typeof(v_runtime -> 'status_bar') IS DISTINCT FROM 'object' AND v_base.status_bar_detail IS NOT NULL THEN
    v_runtime := v_runtime || jsonb_build_object('status_bar', v_base.status_bar_detail);
  END IF;

  SELECT array_agg(n ORDER BY char_length(n) DESC, n) INTO v_names
  FROM (SELECT DISTINCT btrim(x) AS n FROM unnest(COALESCE(p_names, '{}'::text[])) AS x) AS names
  WHERE char_length(n) >= 2 AND n !~ '["''\\{}]'
    AND n IS DISTINCT FROM btrim(v_base.name) AND n IS DISTINCT FROM btrim(v_runtime ->> 'name');

  -- 设定：只换字符串值；替换会让文本变长，按各列上限截断，保证接手时能原样写进设定行和人设。
  v_settings := experience.mask_continuation_jsonb(p_settings, v_names);
  IF jsonb_typeof(v_settings #> '{card,character_notes}') = 'string' THEN
    v_settings := jsonb_set(v_settings, '{card,character_notes}', to_jsonb(left(v_settings #>> '{card,character_notes}', 1000)));
  END IF;
  IF jsonb_typeof(v_settings #> '{card,memory_request}') = 'string' THEN
    v_settings := jsonb_set(v_settings, '{card,memory_request}',
      COALESCE(to_jsonb(NULLIF(left(btrim(v_settings #>> '{card,memory_request}'), 300), '')), 'null'::jsonb));
  END IF;
  IF jsonb_typeof(v_settings #> '{card,persona}') = 'object' THEN
    IF btrim(COALESCE(v_settings #>> '{card,persona,name}', '')) = ''
       OR btrim(COALESCE(v_settings #>> '{card,persona,description}', '')) = '' THEN
      RAISE EXCEPTION 'invalid continuation persona' USING ERRCODE = '22023';
    END IF;
    v_settings := jsonb_set(v_settings, '{card,persona}', jsonb_build_object(
      'name', left(btrim(v_settings #>> '{card,persona,name}'), 20),
      'description', left(btrim(v_settings #>> '{card,persona,description}'), 800)));
  END IF;
  IF jsonb_typeof(v_settings #> '{play,prose}') = 'string' THEN
    v_settings := jsonb_set(v_settings, '{play,prose}',
      COALESCE(to_jsonb(NULLIF(left(btrim(v_settings #>> '{play,prose}'), 2500), '')), 'null'::jsonb));
  END IF;

  -- 卡行也存一份运行内容（不按会话读卡的地方：工具箱里的作者回复要求、状态栏样式），角色名仍以版本为准。
  INSERT INTO app_core.characters (name, description, avatar_url, creator, tags, first_mes,
    personality, scenario, mes_example, system_prompt, post_history_instructions, character_persona_and_style,
    status_bar_detail, reply_guide)
  VALUES (COALESCE(v_title, left(btrim(v_base.name), 40) || ' · 第 ' || v_story || ' 轮'),
          v_description, v_cover, v_sharer_name, v_base.tags, '',
          COALESCE(v_runtime ->> 'personality', ''), COALESCE(v_runtime ->> 'scenario', ''),
          COALESCE(v_runtime ->> 'mes_example', ''), COALESCE(v_runtime ->> 'system_prompt', ''),
          COALESCE(v_runtime ->> 'post_history_instructions', ''), v_runtime ->> 'character_persona_and_style',
          CASE WHEN jsonb_typeof(v_runtime -> 'status_bar') = 'object' THEN v_runtime -> 'status_bar' END,
          v_runtime ->> 'reply_guide')
  RETURNING id INTO v_character_id;

  -- 续章自己的不可变版本：运行内容照抄会话绑定的版本（官方卡按绑定口径从卡行读），角色名仍是底卡角色。
  -- 不带开场白：接手者从公开的几轮接着看，开场白放在最前面会和中间的剧情接不上（前情由记忆交代）。
  INSERT INTO app_core.character_versions (character_id, audience, source_revision, runtime, presentation)
  SELECT c.id, 'published', 1, v_runtime || jsonb_build_object('first_mes', ''),
         jsonb_build_object('name', c.name, 'description', c.description, 'avatar_url', c.avatar_url, 'tags', c.tags,
           'creator', c.creator, 'first_mes', '', 'creator_notes', '')
  FROM app_core.characters AS c WHERE c.id = v_character_id;

  INSERT INTO app_core.character_continuations (
    character_id, base_character_id, sharer_user_id, source_session_id, exposed_turns, story_turns,
    recommended_model_id, settings_snapshot, share_request_id)
  VALUES (v_character_id, v_base.id, p_user_id, p_session_id, p_exposed_turns, v_story,
          NULLIF(btrim(p_recommended_model_id), ''), v_settings, p_request_id);

  -- 长期记忆取「至少留出最后 6 轮原文」的最新一版，原文从它的覆盖点之后取（最多 500 轮），两者不重叠。
  SELECT m.covered_end_turn, m.content, m.prompt_version, m.model INTO v_memory
  FROM experience.story_memories AS m
  WHERE m.session_id = p_session_id AND m.covered_end_turn <= v_last.turn_index - 6
  ORDER BY m.version DESC LIMIT 1;
  v_from := COALESCE(v_memory.covered_end_turn, 0) + 1;
  IF v_memory.content IS NOT NULL THEN
    -- 种子里轮次从 1 重新编号，原 (T…) 标号会错，和开分支一样去掉。
    v_memory_content := NULLIF(left(btrim(regexp_replace(experience.mask_continuation_text(v_memory.content, v_names),
      '[ \t]*[(（]T[0-9]+([ \t]*[-~–—,，、][ \t]*T?[0-9]+)*[)）]', '', 'g')), 20000), '');
  END IF;

  INSERT INTO experience.continuation_snapshots (
    character_id, sharer_user_id, turn_count, memory_content, memory_prompt_version, memory_model)
  VALUES (v_character_id, p_user_id, 1, v_memory_content,
          CASE WHEN v_memory_content IS NOT NULL THEN v_memory.prompt_version END,
          CASE WHEN v_memory_content IS NOT NULL THEN v_memory.model END);

  INSERT INTO experience.continuation_snapshot_turns (
    character_id, turn_index, source_turn_index, user_input, assistant_reply, model,
    postprocess_version, choice_rules_mode, rich_reply_metadata)
  SELECT v_character_id, row_number() OVER (ORDER BY picked.turn_index)::integer, picked.turn_index,
         experience.mask_continuation_text(picked.user_input, v_names),
         experience.mask_continuation_text(picked.assistant_reply, v_names),
         picked.model, picked.postprocess_version, raw.choice_rules_mode,
         experience.mask_continuation_jsonb(picked.rich_reply_metadata, v_names)
  FROM (
    SELECT h.id, h.turn_index, h.user_input, h.assistant_reply, h.model, h.postprocess_version, h.rich_reply_metadata
    FROM experience.session_chat_history AS h
    WHERE h.session_id = p_session_id AND h.turn_index BETWEEN v_from AND v_last.turn_index
      AND h.status = 'success' AND btrim(COALESCE(h.assistant_reply, '')) <> ''
    ORDER BY h.turn_index DESC LIMIT 500
  ) AS picked
  JOIN experience.chat_history AS raw ON raw.id = picked.id;
  GET DIAGNOSTICS v_turn_count = ROW_COUNT;
  IF v_turn_count < p_exposed_turns THEN
    RAISE EXCEPTION 'continuation needs more turns' USING ERRCODE = 'P0422', HINT = 'turns_not_enough',
      DETAIL = (p_exposed_turns - v_turn_count)::text;
  END IF;

  -- 状态栏、记忆栏：取会话当前生效的那条，锚点换算成快照轮次（早于快照首轮的锚在第 1 轮）。
  SELECT s.status_text, s.template_source, s.anchor_turn_index INTO v_status FROM experience.get_chat_status(p_session_id) AS s;
  SELECT m.memory_snapshot, m.anchor_turn_index, snap.memory_chars, snap.prompt_version INTO v_bar
  FROM experience.get_chat_memory(p_session_id) AS m
  JOIN experience.chat_memory_snapshots AS snap ON snap.id = m.snapshot_id;

  UPDATE experience.continuation_snapshots AS cs SET
    turn_count = v_turn_count,
    status_text = CASE WHEN v_status.status_text IS NOT NULL
                       THEN left(experience.mask_continuation_text(v_status.status_text, v_names), 16000) END,
    status_template_source = CASE WHEN v_status.status_text IS NOT NULL THEN v_status.template_source END,
    status_anchor_turn = CASE WHEN v_status.status_text IS NOT NULL THEN
      (SELECT GREATEST(COALESCE(max(t.turn_index), 1), 1) FROM experience.continuation_snapshot_turns AS t
       WHERE t.character_id = v_character_id AND t.source_turn_index <= v_status.anchor_turn_index) END,
    memory_bar_snapshot = CASE WHEN v_bar.memory_snapshot IS NOT NULL
                               THEN experience.mask_continuation_jsonb(v_bar.memory_snapshot, v_names) END,
    memory_bar_chars = CASE WHEN v_bar.memory_snapshot IS NOT NULL THEN v_bar.memory_chars END,
    memory_bar_prompt_version = CASE WHEN v_bar.memory_snapshot IS NOT NULL THEN v_bar.prompt_version END,
    memory_bar_anchor_turn = CASE WHEN v_bar.memory_snapshot IS NOT NULL THEN
      (SELECT GREATEST(COALESCE(max(t.turn_index), 1), 1) FROM experience.continuation_snapshot_turns AS t
       WHERE t.character_id = v_character_id AND t.source_turn_index <= v_bar.anchor_turn_index) END
  WHERE cs.character_id = v_character_id;

  RETURN (SELECT jsonb_build_object('character_id', c.id, 'name', c.name, 'story_turns', v_story,
            'exposed_turns', p_exposed_turns, 'status', 'public')
          FROM app_core.characters AS c WHERE c.id = v_character_id);
END;
$function$;

-- ── 5. 接手 ─────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION experience.fork_continuation(p_user_id uuid, p_character_id uuid, p_request_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
SET statement_timeout TO '5s'
SET lock_timeout TO '3s'
AS $function$
DECLARE
  v_existing record;
  v_cont app_core.character_continuations;
  v_snapshot experience.continuation_snapshots;
  v_version_id uuid;
  v_seed_id uuid;
  v_last_id uuid;
  v_branch jsonb;
  v_branch_id uuid;
  v_card jsonb;
  v_base_pref app_core.user_character_preferences;
  v_persona_id uuid;
  v_persona_disabled boolean;
BEGIN
  IF p_user_id IS NULL OR p_character_id IS NULL OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'invalid continuation fork input' USING ERRCODE = '22023';
  END IF;
  -- 和开分支同一把用户锁：限流、幂等重放与 fork_chat_session 一致。
  PERFORM pg_advisory_xact_lock(hashtextextended('conversation-branch:' || p_user_id::text, 0));

  SELECT s.*, seed.continuation_character_id AS seed_character_id INTO v_existing
  FROM experience.chat_sessions AS s
  LEFT JOIN experience.continuation_seed_sessions AS seed ON seed.session_id = s.branch_source_session_id
  WHERE s.user_id = p_user_id AND s.branch_request_id = p_request_id;
  IF FOUND THEN
    IF v_existing.seed_character_id IS DISTINCT FROM p_character_id THEN
      RAISE EXCEPTION 'continuation fork identity conflict' USING ERRCODE = 'P0409';
    END IF;
    IF v_existing.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'continuation fork no longer available' USING ERRCODE = 'P0422';
    END IF;
    RETURN (SELECT to_jsonb(s) FROM experience.chat_sessions AS s WHERE s.id = v_existing.id);
  END IF;

  SELECT * INTO v_cont FROM app_core.character_continuations WHERE character_id = p_character_id FOR SHARE;
  IF NOT FOUND
     OR NOT (app_core.can_discover_character(p_character_id)
             OR (v_cont.sharer_user_id = p_user_id AND v_cont.status <> 'taken_down')) THEN
    RAISE EXCEPTION 'continuation unavailable' USING ERRCODE = 'P0404';
  END IF;
  SELECT * INTO v_snapshot FROM experience.continuation_snapshots WHERE character_id = p_character_id;
  SELECT id INTO v_version_id FROM app_core.character_versions
  WHERE character_id = p_character_id AND audience = 'published' AND source_revision = 1;
  IF v_snapshot.character_id IS NULL OR v_version_id IS NULL THEN
    RAISE EXCEPTION 'continuation unavailable' USING ERRCODE = 'P0404';
  END IF;

  -- 种子会话：绑定续章版本，写入快照轮次（保留原文本后处理版本与选项槽位，需进入开轮包装函数同一道闸）。
  INSERT INTO experience.chat_sessions (user_id, character_id, character_version_id)
  VALUES (p_user_id, p_character_id, v_version_id) RETURNING id INTO v_seed_id;
  INSERT INTO experience.continuation_seed_sessions (session_id, continuation_character_id, seed_turns, hidden_through_turn)
  VALUES (v_seed_id, p_character_id, v_snapshot.turn_count, v_snapshot.turn_count - v_cont.exposed_turns);

  PERFORM experience.text_postprocess_bind_enter();
  PERFORM experience.instruction_slot_mode_bind_enter();
  INSERT INTO experience.chat_history (
    user_id, model, user_input, assistant_reply, character_id, status, session_id, turn_index, revision,
    postprocess_version, choice_rules_mode, rich_reply_metadata)
  SELECT p_user_id, t.model, t.user_input, t.assistant_reply, p_character_id, 'success', v_seed_id, t.turn_index, 0,
         t.postprocess_version, t.choice_rules_mode, t.rich_reply_metadata
  FROM experience.continuation_snapshot_turns AS t
  WHERE t.character_id = p_character_id
  ORDER BY t.turn_index;

  IF v_snapshot.memory_content IS NOT NULL THEN
    INSERT INTO experience.story_memories (session_id, version, content, covered_end_turn, prompt_version, model)
    VALUES (v_seed_id, 1, v_snapshot.memory_content, 0, v_snapshot.memory_prompt_version, v_snapshot.memory_model);
  END IF;
  IF v_snapshot.status_text IS NOT NULL THEN
    INSERT INTO experience.chat_status_snapshots (
      session_id, user_id, anchor_history_id, anchor_turn_index, status_text, template_source, trigger)
    SELECT v_seed_id, p_user_id, h.id, h.turn_index, v_snapshot.status_text, v_snapshot.status_template_source, 'auto'
    FROM experience.chat_history AS h WHERE h.session_id = v_seed_id AND h.turn_index = v_snapshot.status_anchor_turn;
  END IF;
  IF v_snapshot.memory_bar_snapshot IS NOT NULL THEN
    INSERT INTO experience.chat_memory_snapshots (
      session_id, user_id, anchor_history_id, anchor_turn_index, memory_snapshot, memory_chars, trigger, prompt_version)
    SELECT v_seed_id, p_user_id, h.id, h.turn_index, v_snapshot.memory_bar_snapshot, v_snapshot.memory_bar_chars,
           'auto', v_snapshot.memory_bar_prompt_version
    FROM experience.chat_history AS h WHERE h.session_id = v_seed_id AND h.turn_index = v_snapshot.memory_bar_anchor_turn;
  END IF;

  -- 可见会话 = 种子最后一轮开出的普通分支；记忆、状态栏、记忆栏按现有分支规则继承。
  SELECT id INTO v_last_id FROM experience.chat_history WHERE session_id = v_seed_id AND turn_index = v_snapshot.turn_count;
  v_branch := experience.fork_chat_session(p_user_id, v_seed_id, v_last_id, p_request_id);
  v_branch_id := (v_branch ->> 'id')::uuid;
  UPDATE experience.chat_sessions AS s SET title = c.name
  FROM app_core.characters AS c WHERE s.id = v_branch_id AND c.id = p_character_id;

  INSERT INTO app_core.character_access_grants (user_id, character_id) VALUES (p_user_id, p_character_id)
  ON CONFLICT DO NOTHING;

  -- 接手者在这张续章上还没有设定行时写一行：分享者带了的用分享者的，没带的用接手者自己在底卡上的（D1）。
  IF NOT EXISTS (SELECT 1 FROM app_core.user_character_preferences
                 WHERE user_id = p_user_id AND character_id = p_character_id) THEN
    v_card := COALESCE(v_cont.settings_snapshot -> 'card', '{}'::jsonb);
    SELECT * INTO v_base_pref FROM app_core.user_character_preferences
    WHERE user_id = p_user_id AND character_id = v_cont.base_character_id;
    IF jsonb_typeof(v_card -> 'persona') = 'object' THEN
      INSERT INTO app_core.user_personas (user_id, name, description, is_default, scoped_character_id)
      VALUES (p_user_id, v_card #>> '{persona,name}', v_card #>> '{persona,description}', false, p_character_id)
      ON CONFLICT (user_id, scoped_character_id) WHERE scoped_character_id IS NOT NULL DO NOTHING;
      SELECT id INTO v_persona_id FROM app_core.user_personas
      WHERE user_id = p_user_id AND scoped_character_id = p_character_id;
      v_persona_disabled := false;
    ELSIF v_card ? 'persona' THEN
      v_persona_disabled := true;
    ELSE
      v_persona_id := v_base_pref.persona_id;
      v_persona_disabled := COALESCE(v_base_pref.persona_disabled, false);
    END IF;
    INSERT INTO app_core.user_character_preferences (
      user_id, character_id, character_notes, persona_id, persona_disabled, status_bar_detail, memory_request, reply_guide_off)
    VALUES (
      p_user_id, p_character_id,
      CASE WHEN v_card ? 'character_notes' THEN COALESCE(v_card ->> 'character_notes', '')
           ELSE COALESCE(v_base_pref.character_notes, '') END,
      v_persona_id, v_persona_disabled,
      CASE WHEN v_card ? 'status_bar_detail' THEN NULLIF(v_card -> 'status_bar_detail', 'null'::jsonb)
           ELSE v_base_pref.status_bar_detail END,
      CASE WHEN v_card ? 'memory_request' THEN NULLIF(v_card ->> 'memory_request', '')
           ELSE v_base_pref.memory_request END,
      CASE WHEN v_card ? 'reply_guide_off' THEN COALESCE((v_card ->> 'reply_guide_off')::boolean, false)
           ELSE COALESCE(v_base_pref.reply_guide_off, false) END);
  END IF;

  RETURN (SELECT to_jsonb(s) FROM experience.chat_sessions AS s WHERE s.id = v_branch_id);
END;
$function$;

-- ── 6. 现有读取排除种子会话、跳过隐藏轮（按锚点精确替换，每处恰好命中一次，替换后核对 md5）─────────
DO $patch$
DECLARE
  r record;
  v_oid oid;
  v_src text;
BEGIN
  FOR r IN SELECT * FROM (VALUES
      ('experience.list_chat_session_groups(uuid,uuid,boolean,integer,integer)',
       '83e267cb70a02529b33e41af9a2bb0e2',
       E'    WHERE s.user_id = p_user_id AND s.deleted_at IS NULL AND s.message_count > 0 AND NOT s.creator_test\n      AND (p_folder_id IS NULL',
       E'    WHERE s.user_id = p_user_id AND s.deleted_at IS NULL AND s.message_count > 0 AND NOT s.creator_test\n      AND NOT EXISTS (SELECT 1 FROM experience.continuation_seed_sessions seed WHERE seed.session_id = s.id)\n      AND (p_folder_id IS NULL',
       '7ff00bce1e8629bc920822caceaaf836'),
      ('experience.chat_folder_summary(uuid)',
       '48f1b9546ed8bd64a4d038acf0fa70be',
       E'    WHERE s.user_id = p_user_id AND s.deleted_at IS NULL AND s.message_count > 0 AND NOT s.creator_test\n    GROUP BY s.folder_id',
       E'    WHERE s.user_id = p_user_id AND s.deleted_at IS NULL AND s.message_count > 0 AND NOT s.creator_test\n      AND NOT EXISTS (SELECT 1 FROM experience.continuation_seed_sessions seed WHERE seed.session_id = s.id)\n    GROUP BY s.folder_id',
       'ffe03441b9192daa80a789dd1f6dd6ce'),
      ('experience.list_chat_message_page(uuid,uuid,integer,integer)',
       '5c3ec32a77eaa83585d0422cad3e070b',
       E'       WHERE own.session_id=p_session_id AND own.turn_index=b.turn_index)\n   ORDER BY b.turn_index DESC LIMIT p_turn_limit+1',
       E'       WHERE own.session_id=p_session_id AND own.turn_index=b.turn_index)\n     AND NOT EXISTS(SELECT 1 FROM experience.continuation_seed_sessions seed\n       WHERE seed.session_id=source.session_id AND source.turn_index<=seed.hidden_through_turn)\n   ORDER BY b.turn_index DESC LIMIT p_turn_limit+1',
       'e35a07f11b34cd93e9c87bc8a4f1c48c')
    ) AS t(sig, old_md5, anchor, replacement, new_md5)
  LOOP
    v_oid := to_regprocedure(r.sig);
    SELECT prosrc INTO v_src FROM pg_proc WHERE oid = v_oid;
    IF strpos(v_src, 'continuation_seed_sessions') > 0 THEN
      CONTINUE;
    END IF;
    IF md5(v_src) IS DISTINCT FROM r.old_md5
       OR (length(v_src) - length(replace(v_src, r.anchor, ''))) <> length(r.anchor) THEN
      RAISE EXCEPTION 'continuations_experience: % 锚点不是恰好一处', r.sig;
    END IF;
    EXECUTE replace(pg_get_functiondef(v_oid), r.anchor, r.replacement);
    IF (SELECT md5(prosrc) FROM pg_proc WHERE oid = v_oid) IS DISTINCT FROM r.new_md5 THEN
      RAISE EXCEPTION 'continuations_experience: % 替换后 md5 为 %，与预期不符', r.sig,
        (SELECT md5(prosrc) FROM pg_proc WHERE oid = v_oid);
    END IF;
  END LOOP;
END
$patch$;

-- ── 7. 函数权限 ───────────────────────────────────────────────────────────────
REVOKE ALL ON FUNCTION
  experience.mask_continuation_text(text, text[]),
  experience.mask_continuation_jsonb(jsonb, text[])
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION
  experience.session_story_turns(uuid),
  experience.is_hidden_continuation_message(uuid),
  app_core.publish_continuation(uuid, uuid, uuid, text, text, uuid, integer, text, jsonb, text[], text),
  experience.fork_continuation(uuid, uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  experience.session_story_turns(uuid),
  experience.is_hidden_continuation_message(uuid),
  app_core.publish_continuation(uuid, uuid, uuid, text, text, uuid, integer, text, jsonb, text[], text),
  experience.fork_continuation(uuid, uuid, uuid)
  TO service_role;

COMMIT;
