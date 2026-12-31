-- 20261228_advanced_cards*.sql 本地演练底座：2026-12-28 生产相关表的现行列与函数原文（只取结构，无数据）。
-- 函数原文取自生产只读查询，演练脚本会核对 md5。大厅、续章等无关对象只留最小替身。
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role BYPASSRLS; END IF;
END $$;
CREATE SCHEMA app_core;
CREATE SCHEMA experience;
GRANT USAGE ON SCHEMA app_core, experience TO service_role, authenticated;
CREATE TABLE app_core.users (id uuid PRIMARY KEY, origin_surface text NOT NULL DEFAULT 'telegram', created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE app_core.characters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text NOT NULL, description text NOT NULL DEFAULT '',
  avatar_url text NOT NULL DEFAULT '', creator_notes text NOT NULL DEFAULT '',
  created_at timestamp(6) NOT NULL DEFAULT now(), updated_at timestamp(6) NOT NULL DEFAULT now(),
  alternate_greetings jsonb NOT NULL DEFAULT '[]', character_book jsonb, character_version text NOT NULL DEFAULT '',
  creator text NOT NULL DEFAULT '', extensions jsonb NOT NULL DEFAULT '{}', first_mes text NOT NULL DEFAULT '',
  mes_example text NOT NULL DEFAULT '', personality text NOT NULL DEFAULT '', post_history_instructions text NOT NULL DEFAULT '',
  scenario text NOT NULL DEFAULT '', spec text NOT NULL DEFAULT 'chara_card_v2', spec_version text NOT NULL DEFAULT '2.0',
  system_prompt text NOT NULL DEFAULT '', tags jsonb NOT NULL DEFAULT '[]', raw_card jsonb,
  is_test boolean NOT NULL DEFAULT false, card_hash text, character_persona_and_style text,
  status_bar_detail jsonb, reply_guide text);
CREATE TABLE app_core.character_listings (
  character_id uuid PRIMARY KEY REFERENCES app_core.characters(id) ON DELETE CASCADE, enabled boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0, archived_at timestamp, last_listed_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now());
CREATE FUNCTION app_core.fixture_create_listing() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN INSERT INTO app_core.character_listings(character_id) VALUES (NEW.id); RETURN NEW; END $$;
CREATE TRIGGER fixture_create_listing AFTER INSERT ON app_core.characters FOR EACH ROW EXECUTE FUNCTION app_core.fixture_create_listing();
CREATE TABLE app_core.character_cover_assets (
  id uuid PRIMARY KEY, owner_user_id uuid NOT NULL REFERENCES app_core.users(id), storage_path text NOT NULL,
  mime_type text NOT NULL, byte_size integer NOT NULL, width integer NOT NULL, height integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE app_core.character_creations (
  character_id uuid PRIMARY KEY REFERENCES app_core.characters(id) ON DELETE CASCADE,
  owner_user_id uuid NOT NULL REFERENCES app_core.users(id), draft jsonb NOT NULL, draft_runtime jsonb NOT NULL,
  cover_asset_id uuid REFERENCES app_core.character_cover_assets(id), state text NOT NULL DEFAULT 'draft',
  visibility text NOT NULL DEFAULT 'private', review_status text NOT NULL DEFAULT 'not_submitted', review_message text,
  revision integer NOT NULL DEFAULT 1, submitted_revision integer, published_revision integer, approved_revision integer,
  submission jsonb, last_mutation jsonb, created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(), deleted_at timestamptz);
CREATE TABLE app_core.character_access_grants (
  user_id uuid NOT NULL, character_id uuid NOT NULL, granted_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, character_id));
CREATE TABLE app_core.character_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), character_id uuid NOT NULL REFERENCES app_core.characters(id) ON DELETE RESTRICT,
  audience text NOT NULL CHECK (audience IN ('owner','published')), source_revision integer NOT NULL CHECK (source_revision > 0),
  runtime jsonb NOT NULL, presentation jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (character_id, audience, source_revision), UNIQUE (id, character_id));
CREATE TABLE app_core.character_continuations (
  character_id uuid PRIMARY KEY, base_character_id uuid, sharer_user_id uuid, status text);
CREATE FUNCTION app_core.can_discover_character(p_character_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE TABLE experience.chat_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL, character_id uuid NOT NULL,
  deleted_at timestamptz, branch_source_session_id uuid, character_version_id uuid, creator_test boolean NOT NULL DEFAULT false,
  branch_inherited_turns integer NOT NULL DEFAULT 0, context_window_start_turn integer NOT NULL DEFAULT 1,
  FOREIGN KEY (character_version_id, character_id) REFERENCES app_core.character_versions(id, character_id) ON DELETE RESTRICT);
CREATE TABLE experience.chat_history (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), session_id uuid REFERENCES experience.chat_sessions(id),
  user_id uuid, model text, user_input text, assistant_reply text, character_id uuid, status text, turn_index integer, revision integer);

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

CREATE OR REPLACE FUNCTION app_core.guard_character_version_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN RAISE EXCEPTION 'character versions are immutable' USING ERRCODE='55000'; END $function$;

CREATE OR REPLACE FUNCTION app_core.mutate_creator_character(p_user_id uuid, p_character_id uuid, p_action text, p_expected_revision integer, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE r app_core.character_creations; next_revision integer; cover uuid; mutation jsonb;
BEGIN
 IF p_user_id IS NULL OR p_character_id IS NULL OR p_action NOT IN ('create','save','publish','visibility','delete') OR p_payload IS NULL THEN
   RAISE EXCEPTION 'invalid creator mutation' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('creator:'||p_character_id::text,0));
 IF p_action='create' THEN
   SELECT * INTO r FROM app_core.character_creations WHERE character_id=p_character_id;
   IF FOUND THEN
     IF r.owner_user_id<>p_user_id OR r.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'character unavailable' USING ERRCODE='P0404'; END IF;
     RETURN to_jsonb(r);
   END IF;
   IF EXISTS(SELECT 1 FROM app_core.characters WHERE id=p_character_id) THEN RAISE EXCEPTION 'character unavailable' USING ERRCODE='P0404'; END IF;
   IF (SELECT count(*) FROM app_core.character_creations WHERE owner_user_id=p_user_id AND created_at>now()-interval '1 hour')>=30 THEN
     RAISE EXCEPTION 'creation rate limit' USING ERRCODE='P0429';
   END IF;
   cover:=(p_payload->>'cover_asset_id')::uuid;
   IF cover IS NOT NULL AND NOT EXISTS(SELECT 1 FROM app_core.character_cover_assets WHERE id=cover AND owner_user_id=p_user_id) THEN
     RAISE EXCEPTION 'cover unavailable' USING ERRCODE='P0404';
   END IF;
   INSERT INTO app_core.characters(id,name) VALUES(p_character_id,'');
   UPDATE app_core.character_listings SET enabled=true,sort_order=2147483647,updated_at=now() WHERE character_id=p_character_id;
   INSERT INTO app_core.character_creations(character_id,owner_user_id,draft,draft_runtime,cover_asset_id)
   VALUES(p_character_id,p_user_id,p_payload->'draft',p_payload->'runtime',cover) RETURNING * INTO r;
   RETURN to_jsonb(r);
 END IF;
 PERFORM 1 FROM app_core.characters WHERE id=p_character_id FOR UPDATE;
 SELECT * INTO r FROM app_core.character_creations WHERE character_id=p_character_id FOR UPDATE;
 IF NOT FOUND OR r.owner_user_id<>p_user_id THEN RAISE EXCEPTION 'character unavailable' USING ERRCODE='P0404'; END IF;
 IF p_action='delete' THEN
   -- Soft delete: hidden from its owner and every public entry, while grant holders keep the
   -- published version. No revision check: deleting does not depend on the draft content.
   IF r.deleted_at IS NULL THEN
     UPDATE app_core.character_creations SET visibility='private',review_status='not_submitted',review_message=NULL,
       submitted_revision=NULL,approved_revision=NULL,submission=NULL,revision=r.revision+1,last_mutation=NULL,
       deleted_at=now(),updated_at=now()
     WHERE character_id=p_character_id RETURNING * INTO r;
   END IF;
   RETURN to_jsonb(r);
 END IF;
 IF r.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'character unavailable' USING ERRCODE='P0404'; END IF;
 -- Idempotency is the client intent. A server preset asset update must not change a replay.
 mutation:=jsonb_build_object('action',p_action,'expected_revision',p_expected_revision,'payload',p_payload-'runtime'-'review');
 IF r.last_mutation=mutation THEN RETURN to_jsonb(r); END IF;
 IF p_expected_revision IS NULL OR r.revision<>p_expected_revision THEN RAISE EXCEPTION 'revision conflict' USING ERRCODE='P0409'; END IF;
 next_revision:=r.revision+1;
 IF p_action='save' THEN
   cover:=(p_payload->>'cover_asset_id')::uuid;
   IF cover IS NOT NULL AND NOT EXISTS(SELECT 1 FROM app_core.character_cover_assets WHERE id=cover AND owner_user_id=p_user_id) THEN
     RAISE EXCEPTION 'cover unavailable' USING ERRCODE='P0404';
   END IF;
   r.draft:=p_payload->'draft'; r.draft_runtime:=p_payload->'runtime'; r.cover_asset_id:=cover;
   -- Edits invalidate the pending review. Approved runtime itself is intentionally untouched.
   r.review_status:='not_submitted'; r.review_message:=NULL; r.submission:=NULL; r.submitted_revision:=NULL;
 ELSE
   IF p_payload->>'visibility' NOT IN ('private','public') THEN RAISE EXCEPTION 'invalid visibility' USING ERRCODE='22023'; END IF;
   IF p_action='visibility' AND r.state<>'ready' THEN RAISE EXCEPTION 'publish first' USING ERRCODE='22023'; END IF;
   IF p_action='publish' OR p_payload->>'visibility'='public' THEN
     IF r.cover_asset_id IS NULL OR btrim(coalesce(r.draft->>'name',''))='' OR btrim(coalesce(r.draft->>'description',''))=''
       OR btrim(coalesce(r.draft->>'opening',''))='' OR jsonb_array_length(r.draft->'tags')=0
       OR (btrim(coalesce(r.draft->>'background',''))='' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(r.draft->'backgroundFiles') f WHERE btrim(coalesce(f->>'content',''))<>'')) THEN
       RAISE EXCEPTION 'required fields missing' USING ERRCODE='22023';
     END IF;
   END IF;
   r.visibility:=p_payload->>'visibility';
   IF r.visibility='public' THEN
     r.state:='ready'; r.review_status:='pending'; r.review_message:=NULL;
     r.submitted_revision:=next_revision;
     r.submission:=jsonb_build_object('draft',r.draft,'runtime',r.draft_runtime,'cover_asset_id',r.cover_asset_id);
     -- Only the trusted backend may attach a validated AI result. Old backends keep pending.
     IF p_payload ? 'review' THEN
       IF jsonb_typeof(p_payload->'review') IS DISTINCT FROM 'object' THEN
         RAISE EXCEPTION 'invalid creator review result' USING ERRCODE='22023';
       END IF;
       IF (SELECT count(*) FROM jsonb_object_keys(p_payload->'review'))<>2
         OR jsonb_typeof(p_payload->'review'->'approved') IS DISTINCT FROM 'boolean'
         OR p_payload->'review'->'approved'<>'true'::jsonb
         OR jsonb_typeof(p_payload->'review'->'reason') IS DISTINCT FROM 'string'
         OR btrim(p_payload->'review'->>'reason')=''
         OR char_length(p_payload->'review'->>'reason')>1000 THEN
         RAISE EXCEPTION 'invalid creator review result' USING ERRCODE='22023';
       END IF;
       r.review_status:='approved'; r.approved_revision:=next_revision;
       r.submission:=r.submission||jsonb_build_object('review',p_payload->'review');
     END IF;
   ELSE
     r.review_status:='not_submitted'; r.review_message:=NULL; r.submitted_revision:=NULL; r.submission:=NULL;
     r.approved_revision:=NULL;
   END IF;
   -- AI-reviewed publication updates only the card; existing conversation snapshots stay immutable.
   IF (r.visibility='public' AND r.review_status='approved')
     OR (p_action='publish' AND r.visibility='private') OR r.published_revision IS NULL THEN
     UPDATE app_core.characters SET name=r.draft_runtime->>'name',description=r.draft_runtime->>'description',
       first_mes=r.draft_runtime->>'first_mes',system_prompt=r.draft_runtime->>'system_prompt',status_bar_detail=r.draft_runtime->'status_bar',reply_guide=r.draft_runtime->>'reply_guide',tags=r.draft->'tags',
       avatar_url=CASE WHEN r.cover_asset_id IS NULL THEN '' ELSE 'creator-cover:'||r.cover_asset_id::text END,
       updated_at=now() WHERE id=p_character_id;
     UPDATE app_core.character_listings SET last_listed_at=now(),updated_at=now()
       WHERE character_id=p_character_id AND r.visibility='public' AND r.review_status='approved'
         AND (SELECT approved_revision IS NULL FROM app_core.character_creations WHERE character_id=p_character_id);
     r.state:='ready'; r.published_revision:=next_revision;
     IF r.visibility='private' OR r.review_status<>'approved' THEN r.approved_revision:=NULL; END IF;
   END IF;
 END IF;
 UPDATE app_core.character_creations SET draft=r.draft,draft_runtime=r.draft_runtime,cover_asset_id=r.cover_asset_id,
 state=r.state,visibility=r.visibility,review_status=r.review_status,review_message=r.review_message,
 revision=next_revision,submitted_revision=r.submitted_revision,published_revision=r.published_revision,
 approved_revision=r.approved_revision,submission=r.submission,last_mutation=mutation,updated_at=now()
 WHERE character_id=p_character_id RETURNING * INTO r;
 RETURN to_jsonb(r);
END $function$;

CREATE OR REPLACE FUNCTION experience.bind_creator_character_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE s experience.chat_sessions; c app_core.characters; cr app_core.character_creations;
 version_id uuid; v_source_revision integer; v_audience text; runtime jsonb; presentation jsonb;
BEGIN
 IF NEW.session_id IS NULL THEN RETURN NEW; END IF;
 SELECT * INTO s FROM experience.chat_sessions WHERE id=NEW.session_id FOR UPDATE;
 IF NOT FOUND OR s.character_version_id IS NOT NULL OR s.creator_test THEN RETURN NEW; END IF;
 -- Core mutations lock character then creation. Holding the character share lock across both
 -- reads makes prompt and cover/title a consistent version, even during concurrent approval.
 SELECT * INTO c FROM app_core.characters WHERE id=s.character_id FOR SHARE;
 SELECT * INTO cr FROM app_core.character_creations WHERE character_id=s.character_id FOR SHARE;
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF NOT app_core.can_use_character(s.user_id,s.character_id) THEN RAISE EXCEPTION 'character unavailable' USING ERRCODE='P0404'; END IF;
 runtime:=jsonb_build_object('id',c.id,'name',c.name,'description',c.description,'personality',c.personality,
   'scenario',c.scenario,'first_mes',c.first_mes,'mes_example',c.mes_example,'system_prompt',c.system_prompt,
   'post_history_instructions',c.post_history_instructions,'character_persona_and_style',c.character_persona_and_style,'status_bar',c.status_bar_detail,'reply_guide',c.reply_guide);
 presentation:=jsonb_build_object('name',c.name,'description',c.description,'avatar_url',c.avatar_url,'tags',c.tags,
   'creator',c.creator,'first_mes',c.first_mes,'creator_notes',c.creator_notes);
 IF cr.owner_user_id=s.user_id THEN
   v_audience:='owner'; v_source_revision:=cr.revision; runtime:=runtime||cr.draft_runtime;
   presentation:=presentation||jsonb_build_object('name',cr.draft->>'name','description',cr.draft->>'description',
     'tags',cr.draft->'tags','first_mes',cr.draft->>'opening',
     'avatar_url',CASE WHEN cr.cover_asset_id IS NULL THEN '' ELSE 'creator-cover:'||cr.cover_asset_id::text END);
 ELSE
   v_audience:='published'; v_source_revision:=cr.published_revision;
 END IF;
 IF v_source_revision IS NULL THEN RAISE EXCEPTION 'character unavailable' USING ERRCODE='P0404'; END IF;
 INSERT INTO app_core.character_versions(character_id,audience,source_revision,runtime,presentation)
 VALUES(s.character_id,v_audience,v_source_revision,runtime,presentation) ON CONFLICT DO NOTHING RETURNING id INTO version_id;
 IF version_id IS NULL THEN
   SELECT v.id INTO version_id FROM app_core.character_versions v WHERE v.character_id=s.character_id AND v.audience=v_audience AND v.source_revision=v_source_revision;
 END IF;
 UPDATE experience.chat_sessions SET character_version_id=version_id WHERE id=s.id;
 RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION experience.inherit_creator_character_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
 IF NEW.branch_source_session_id IS NOT NULL THEN
   SELECT s.character_version_id INTO NEW.character_version_id FROM experience.chat_sessions s
   WHERE s.id=NEW.branch_source_session_id AND s.user_id=NEW.user_id AND s.character_id=NEW.character_id;
   IF NOT FOUND THEN RAISE EXCEPTION 'branch source unavailable' USING ERRCODE='P0404'; END IF;
 END IF;
 RETURN NEW;
END $function$;

CREATE FUNCTION experience.guard_chat_session_idle(p_session_id uuid, p_stale_after_seconds integer) RETURNS void LANGUAGE sql AS $$ $$;
CREATE OR REPLACE FUNCTION experience.start_chat_history_turn(p_session_id uuid, p_user_content text, p_model text, p_stale_after_seconds integer DEFAULT 120, p_max_context_turns integer DEFAULT 75, p_retain_context_turns integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_session experience.chat_sessions%ROWTYPE;
  v_turn_index INTEGER;
  v_history_id UUID;
  v_window_start INTEGER;
BEGIN
  IF p_session_id IS NULL
     OR btrim(COALESCE(p_user_content, '')) = ''
     OR btrim(COALESCE(p_model, '')) = '' THEN
    RAISE EXCEPTION 'invalid start_chat_history_turn input' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_session
  FROM experience.chat_sessions
  WHERE id = p_session_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'chat session not found: %', p_session_id USING ERRCODE = 'P0002';
  END IF;

  PERFORM experience.guard_chat_session_idle(p_session_id, p_stale_after_seconds);

  SELECT COALESCE(max(turn_index), 0) + 1 INTO v_turn_index
  FROM experience.chat_history
  WHERE session_id = p_session_id AND turn_index IS NOT NULL;

  v_turn_index := GREATEST(v_turn_index, v_session.branch_inherited_turns + 1);

  v_window_start := GREATEST(COALESCE(v_session.context_window_start_turn, 1), 1);

  INSERT INTO experience.chat_history (
    user_id, model, user_input, assistant_reply, character_id,
    status, session_id, turn_index, revision
  ) VALUES (
    v_session.user_id, p_model, p_user_content, NULL, v_session.character_id,
    'streaming', p_session_id, v_turn_index, 0
  )
  RETURNING id INTO v_history_id;

  RETURN jsonb_build_object(
    'turn_index', v_turn_index,
    'history_id', v_history_id,
    'revision', 0,
    'context_window_start_turn', v_window_start
  );
END;
$function$;

-- 真实视图还叠加了改写、删除和分支继承；这里只留重新生成函数要读的列
ALTER TABLE experience.chat_history ADD COLUMN test_user_deleted boolean NOT NULL DEFAULT false;
CREATE VIEW experience.session_chat_history AS
  SELECT DISTINCT ON (session_id, turn_index) id, session_id, turn_index, revision, assistant_reply,
    CASE WHEN test_user_deleted THEN '' ELSE user_input END AS user_input, test_user_deleted AS user_deleted,
    false AS assistant_deleted
  FROM experience.chat_history ORDER BY session_id, turn_index, revision DESC;
CREATE OR REPLACE FUNCTION experience.start_chat_history_regeneration(p_session_id uuid, p_turn_index integer DEFAULT NULL::integer, p_model text DEFAULT NULL::text, p_stale_after_seconds integer DEFAULT 120, p_max_context_turns integer DEFAULT 75, p_retain_context_turns integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_session experience.chat_sessions%ROWTYPE;
  v_last_turn INTEGER;
  v_user_content TEXT;
  v_revision INTEGER;
  v_history_id UUID;
  v_window_start INTEGER;
BEGIN
  IF p_session_id IS NULL OR btrim(COALESCE(p_model, '')) = '' THEN
    RAISE EXCEPTION 'invalid start_chat_history_regeneration input' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_session
  FROM experience.chat_sessions
  WHERE id = p_session_id AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'chat session not found: %', p_session_id USING ERRCODE = 'P0002';
  END IF;

  PERFORM experience.guard_chat_session_idle(p_session_id, p_stale_after_seconds);

  SELECT GREATEST(COALESCE(max(turn_index), 0), v_session.branch_inherited_turns) INTO v_last_turn
  FROM experience.chat_history
  WHERE session_id = p_session_id AND turn_index IS NOT NULL;

  IF v_last_turn < 1 OR (p_turn_index IS NOT NULL AND p_turn_index <> v_last_turn) THEN
    RAISE EXCEPTION 'only the last turn can be regenerated' USING ERRCODE = '55000';
  END IF;

  SELECT user_input, revision INTO v_user_content, v_revision
  FROM experience.session_chat_history
  WHERE session_id = p_session_id AND turn_index = v_last_turn
  ORDER BY revision DESC
  LIMIT 1;

  IF NOT FOUND OR btrim(COALESCE(v_user_content, '')) = '' THEN
    RAISE EXCEPTION 'turn % has no user input to regenerate from', v_last_turn
      USING ERRCODE = '55000';
  END IF;

  v_window_start := GREATEST(COALESCE(v_session.context_window_start_turn, 1), 1);

  SELECT GREATEST(COALESCE(max(revision), -1), v_revision) + 1 INTO v_revision
  FROM experience.chat_history
  WHERE session_id = p_session_id AND turn_index = v_last_turn;

  INSERT INTO experience.chat_history (
    user_id, model, user_input, assistant_reply, character_id,
    status, session_id, turn_index, revision
  ) VALUES (
    v_session.user_id, p_model, v_user_content, NULL, v_session.character_id,
    'streaming', p_session_id, v_last_turn, v_revision
  )
  RETURNING id INTO v_history_id;

  RETURN jsonb_build_object(
    'turn_index', v_last_turn,
    'history_id', v_history_id,
    'revision', v_revision,
    'user_content', v_user_content,
    'context_window_start_turn', v_window_start
  );
END;
$function$;

GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app_core TO service_role;
GRANT SELECT ON ALL TABLES IN SCHEMA app_core TO service_role;
CREATE TRIGGER character_versions_immutable BEFORE UPDATE OR DELETE ON app_core.character_versions
  FOR EACH ROW EXECUTE FUNCTION app_core.guard_character_version_immutable();
CREATE TRIGGER bind_creator_character_version BEFORE INSERT ON experience.chat_history
  FOR EACH ROW EXECUTE FUNCTION experience.bind_creator_character_version();
CREATE TRIGGER inherit_creator_character_version BEFORE INSERT ON experience.chat_sessions
  FOR EACH ROW EXECUTE FUNCTION experience.inherit_creator_character_version();
