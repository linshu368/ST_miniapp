-- 续章（20261222_continuations_*.sql）的本地验证底座（只用于一次性隔离本地库，不连任何远端）。
-- 前置加载顺序：creator_reward_no_secondary_baseline.sql → 20261216_creator_reward_no_secondary.sql
--   → wish_bounty_baseline.sql → 20261219_wish_bounty.sql → 本文件。
-- 本文件补齐会话、分支、记忆/状态栏快照、人设、玩家偏好、访问授权、一次性标记的现行结构：
-- 生产 2026-12-22 只读采集的列、默认值、CHECK、外键、索引、触发器、视图与函数原文。
-- 函数 prosrc md5 与生产一致（scripts/test-continuations-migration.sh 核对）；与本功能无关的列、
-- 触发器（预留释放等）省略。文本后处理版本表只留本功能用到的列。

-- ── app_core：角色卡 ────────────────────────────────────────────────

ALTER TABLE app_core.characters
  ADD COLUMN creator_notes text NOT NULL DEFAULT '',
  ADD COLUMN updated_at timestamp without time zone NOT NULL DEFAULT timezone('Asia/Shanghai'::text, now()),
  ADD COLUMN alternate_greetings jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN character_book jsonb,
  ADD COLUMN character_version text NOT NULL DEFAULT '',
  ADD COLUMN creator text NOT NULL DEFAULT '',
  ADD COLUMN extensions jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN first_mes text NOT NULL DEFAULT '',
  ADD COLUMN mes_example text NOT NULL DEFAULT '',
  ADD COLUMN personality text NOT NULL DEFAULT '',
  ADD COLUMN post_history_instructions text NOT NULL DEFAULT '',
  ADD COLUMN scenario text NOT NULL DEFAULT '',
  ADD COLUMN spec text NOT NULL DEFAULT 'chara_card_v2',
  ADD COLUMN spec_version text NOT NULL DEFAULT '2.0',
  ADD COLUMN system_prompt text NOT NULL DEFAULT '',
  ADD COLUMN tags jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN raw_card jsonb,
  ADD COLUMN is_test boolean NOT NULL DEFAULT false,
  ADD COLUMN card_hash text,
  ADD COLUMN character_persona_and_style text,
  ADD COLUMN status_bar_detail jsonb,
  ADD COLUMN reply_guide text;

ALTER TABLE app_core.character_creations
  ADD COLUMN draft jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN draft_runtime jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN cover_asset_id uuid,
  ADD COLUMN review_status text NOT NULL DEFAULT 'not_submitted',
  ADD COLUMN review_message text,
  ADD COLUMN revision integer NOT NULL DEFAULT 1,
  ADD COLUMN submitted_revision integer,
  ADD COLUMN published_revision integer,
  ADD COLUMN submission jsonb,
  ADD COLUMN last_mutation jsonb,
  ADD COLUMN updated_at timestamp with time zone NOT NULL DEFAULT now(),
  ADD COLUMN deleted_at timestamp with time zone;
-- 生产 draft/draft_runtime 无默认值；这里给默认值只为让本地造数少写两列，不影响被测逻辑。

ALTER TABLE app_core.character_listings
  ADD COLUMN sort_order integer NOT NULL DEFAULT 0,
  ADD COLUMN last_listed_at timestamp with time zone,
  ADD COLUMN updated_at timestamp with time zone NOT NULL DEFAULT now();

-- 心愿底座里的版本表是简化版：照生产补 runtime/presentation、唯一键、CHECK，外键改回 RESTRICT。
ALTER TABLE app_core.character_versions
  ADD COLUMN runtime jsonb NOT NULL,
  ADD COLUMN presentation jsonb NOT NULL,
  ALTER COLUMN source_revision DROP DEFAULT,
  DROP CONSTRAINT character_versions_character_id_fkey,
  ADD CONSTRAINT character_versions_character_id_fkey FOREIGN KEY (character_id) REFERENCES app_core.characters(id) ON DELETE RESTRICT,
  ADD CONSTRAINT character_versions_audience_check CHECK ((audience = ANY (ARRAY['owner'::text, 'published'::text]))),
  ADD CONSTRAINT character_versions_source_revision_check CHECK ((source_revision > 0)),
  ADD CONSTRAINT character_versions_character_id_audience_source_revision_key UNIQUE (character_id, audience, source_revision),
  ADD CONSTRAINT character_versions_id_character_id_key UNIQUE (id, character_id);

CREATE TABLE app_core.character_cover_assets (
  id uuid NOT NULL,
  owner_user_id uuid NOT NULL,
  storage_path text NOT NULL,
  mime_type text NOT NULL,
  byte_size integer NOT NULL,
  width integer NOT NULL,
  height integer NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT character_cover_assets_pkey PRIMARY KEY (id),
  CONSTRAINT character_cover_assets_storage_path_key UNIQUE (storage_path),
  CONSTRAINT character_cover_assets_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES app_core.users(id) ON DELETE RESTRICT,
  CONSTRAINT character_cover_assets_byte_size_check CHECK (((byte_size >= 1) AND (byte_size <= 20971520))),
  CONSTRAINT character_cover_assets_height_check CHECK (((height >= 1) AND (height <= 8192))),
  CONSTRAINT character_cover_assets_width_check CHECK (((width >= 1) AND (width <= 8192))),
  CONSTRAINT character_cover_assets_mime_type_check CHECK ((mime_type = ANY (ARRAY['image/png'::text, 'image/jpeg'::text, 'image/webp'::text])))
);

CREATE TABLE app_core.character_access_grants (
  user_id uuid NOT NULL,
  character_id uuid NOT NULL,
  granted_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT character_access_grants_pkey PRIMARY KEY (user_id, character_id),
  CONSTRAINT character_access_grants_character_id_fkey FOREIGN KEY (character_id) REFERENCES app_core.characters(id) ON DELETE CASCADE,
  CONSTRAINT character_access_grants_user_id_fkey FOREIGN KEY (user_id) REFERENCES app_core.users(id) ON DELETE CASCADE
);

-- ── app_core：玩家人设与偏好 ───────────────────────────────────────

CREATE TABLE app_core.user_personas (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  name text NOT NULL,
  description text NOT NULL,
  is_default boolean NOT NULL DEFAULT false,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT user_personas_pkey PRIMARY KEY (id),
  CONSTRAINT user_personas_user_id_id_key UNIQUE (user_id, id),
  CONSTRAINT user_personas_user_fkey FOREIGN KEY (user_id) REFERENCES app_core.users(id) ON DELETE CASCADE,
  CONSTRAINT user_personas_name_check CHECK (((char_length(btrim(name)) >= 1) AND (char_length(btrim(name)) <= 20))),
  CONSTRAINT user_personas_description_check CHECK (((char_length(btrim(description)) >= 1) AND (char_length(btrim(description)) <= 800)))
);
CREATE UNIQUE INDEX user_personas_one_default_idx ON app_core.user_personas USING btree (user_id) WHERE is_default;

CREATE TABLE app_core.user_character_preferences (
  user_id uuid NOT NULL,
  character_id uuid NOT NULL,
  character_notes text NOT NULL DEFAULT '',
  persona_id uuid,
  persona_disabled boolean NOT NULL DEFAULT false,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  status_bar_detail jsonb,
  memory_request text,
  reply_guide_off boolean NOT NULL DEFAULT false,
  CONSTRAINT user_character_preferences_pkey PRIMARY KEY (user_id, character_id),
  CONSTRAINT user_character_preferences_character_fkey FOREIGN KEY (character_id) REFERENCES app_core.characters(id) ON DELETE CASCADE,
  CONSTRAINT user_character_preferences_user_fkey FOREIGN KEY (user_id) REFERENCES app_core.users(id) ON DELETE CASCADE,
  CONSTRAINT user_character_preferences_persona_fkey FOREIGN KEY (user_id, persona_id) REFERENCES app_core.user_personas(user_id, id) ON DELETE SET NULL (persona_id),
  CONSTRAINT user_character_preferences_notes_check CHECK ((char_length(character_notes) <= 1000)),
  CONSTRAINT user_character_preferences_persona_exclusive_check CHECK ((NOT (persona_disabled AND (persona_id IS NOT NULL)))),
  CONSTRAINT user_character_preferences_memory_request_check CHECK (((memory_request IS NULL) OR ((char_length(memory_request) >= 1) AND (char_length(memory_request) <= 300)))),
  CONSTRAINT user_character_preferences_status_bar_detail_check CHECK (((status_bar_detail IS NULL) OR ((jsonb_typeof(status_bar_detail) = 'object'::text) AND (octet_length((status_bar_detail)::text) <= 65536))))
);

CREATE OR REPLACE FUNCTION app_core.is_valid_reply_style_preferences(p_value jsonb)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT CASE WHEN jsonb_typeof(p_value) IS DISTINCT FROM 'object' THEN false
    ELSE (
      SELECT count(*) <= 64 AND coalesce(bool_and(
        key ~ '^style-[a-z0-9][a-z0-9-]{0,58}$' AND jsonb_typeof(value) = 'boolean'
      ), true)
      FROM jsonb_each(p_value)
    )
  END
$function$
;

CREATE TABLE app_core.user_preferences (
  user_id uuid NOT NULL,
  pref_word_count text,
  pref_show_options boolean NOT NULL DEFAULT true,
  pref_custom_instructions text,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  selected_model_id text,
  pref_voice_id text,
  pref_voice_playback_rate numeric NOT NULL DEFAULT 1.0,
  pref_show_status boolean NOT NULL DEFAULT true,
  pref_show_memory boolean NOT NULL DEFAULT true,
  pref_reply_styles jsonb NOT NULL DEFAULT '{}'::jsonb,
  pref_drive_mode text,
  pref_narrative_person text,
  pref_story_name text,
  CONSTRAINT user_preferences_pkey PRIMARY KEY (user_id),
  CONSTRAINT user_preferences_user_id_fkey FOREIGN KEY (user_id) REFERENCES app_core.users(id) ON DELETE CASCADE,
  CONSTRAINT user_preferences_pref_drive_mode_check CHECK (((pref_drive_mode IS NULL) OR (pref_drive_mode ~ '^[a-z][a-z0-9-]{0,31}$'::text))),
  CONSTRAINT user_preferences_pref_narrative_person_check CHECK (((pref_narrative_person IS NULL) OR (pref_narrative_person ~ '^[a-z][a-z0-9-]{0,31}$'::text))),
  CONSTRAINT user_preferences_pref_reply_styles_check CHECK (app_core.is_valid_reply_style_preferences(pref_reply_styles)),
  CONSTRAINT user_preferences_pref_story_name_check CHECK (((pref_story_name IS NULL) OR ((pref_story_name = btrim(pref_story_name)) AND ((char_length(pref_story_name) >= 1) AND (char_length(pref_story_name) <= 16))))),
  CONSTRAINT user_preferences_pref_voice_playback_rate_check CHECK (((pref_voice_playback_rate >= 0.5) AND (pref_voice_playback_rate <= 2.0))),
  CONSTRAINT user_preferences_pref_word_count_nonempty_check CHECK (((pref_word_count IS NULL) OR (char_length(TRIM(BOTH FROM pref_word_count)) > 0)))
);

CREATE TABLE app_core.user_reply_styles (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  name text NOT NULL,
  instructions text NOT NULL,
  is_enabled boolean NOT NULL DEFAULT true,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  deleted_at timestamp with time zone,
  CONSTRAINT user_reply_styles_pkey PRIMARY KEY (id),
  CONSTRAINT user_reply_styles_user_id_fkey FOREIGN KEY (user_id) REFERENCES app_core.users(id) ON DELETE CASCADE,
  CONSTRAINT user_reply_styles_name_check CHECK (((name = btrim(name)) AND ((char_length(name) >= 1) AND (char_length(name) <= 5)))),
  CONSTRAINT user_reply_styles_instructions_check CHECK (((instructions = btrim(instructions)) AND ((char_length(instructions) >= 1) AND (char_length(instructions) <= 300))))
);
CREATE INDEX user_reply_styles_active_idx ON app_core.user_reply_styles USING btree (user_id, created_at, id) WHERE (deleted_at IS NULL);

-- ── experience：会话与消息 ─────────────────────────────────────────

CREATE TABLE experience.chat_folders (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  name text NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT chat_folders_pkey PRIMARY KEY (id),
  CONSTRAINT chat_folders_user_id_key UNIQUE (user_id, id),
  CONSTRAINT chat_folders_user_name_key UNIQUE (user_id, name),
  CONSTRAINT chat_folders_user_fkey FOREIGN KEY (user_id) REFERENCES app_core.users(id) ON DELETE CASCADE,
  CONSTRAINT chat_folders_name_check CHECK (((name = btrim(name)) AND ((char_length(name) >= 1) AND (char_length(name) <= 12))))
);

ALTER TABLE experience.chat_sessions
  ADD COLUMN title text,
  ADD COLUMN last_message_at timestamp with time zone,
  ADD COLUMN last_message_preview text,
  ADD COLUMN message_count integer NOT NULL DEFAULT 0,
  ADD COLUMN updated_at timestamp with time zone NOT NULL DEFAULT now(),
  ADD COLUMN context_window_start_turn integer NOT NULL DEFAULT 1,
  ADD COLUMN pinned_at timestamp with time zone,
  ADD COLUMN branch_source_session_id uuid,
  ADD COLUMN branch_source_turn_index integer,
  ADD COLUMN branch_source_message_id uuid,
  ADD COLUMN branch_request_id uuid,
  ADD COLUMN character_version_id uuid,
  ADD COLUMN folder_id uuid,
  ADD COLUMN creator_test boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT chat_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES app_core.users(id) ON DELETE CASCADE,
  ADD CONSTRAINT chat_sessions_character_id_fkey FOREIGN KEY (character_id) REFERENCES app_core.characters(id) ON DELETE RESTRICT,
  ADD CONSTRAINT chat_sessions_branch_source_session_fkey FOREIGN KEY (branch_source_session_id) REFERENCES experience.chat_sessions(id) ON DELETE SET NULL,
  ADD CONSTRAINT chat_sessions_character_version_fkey FOREIGN KEY (character_version_id, character_id) REFERENCES app_core.character_versions(id, character_id) ON DELETE RESTRICT,
  ADD CONSTRAINT chat_sessions_folder_fkey FOREIGN KEY (user_id, folder_id) REFERENCES experience.chat_folders(user_id, id) ON DELETE SET NULL (folder_id),
  ADD CONSTRAINT chat_sessions_context_window_start_turn_check CHECK ((context_window_start_turn >= 1)),
  ADD CONSTRAINT chat_sessions_branch_shape_check CHECK ((((branch_inherited_turns = 0) AND (branch_source_session_id IS NULL) AND (branch_source_turn_index IS NULL) AND (branch_source_message_id IS NULL) AND (branch_request_id IS NULL)) OR (((branch_inherited_turns >= 1) AND (branch_inherited_turns <= 1000)) AND (branch_source_turn_index IS NOT NULL) AND (branch_source_turn_index >= 1) AND (branch_source_message_id IS NOT NULL) AND (branch_request_id IS NOT NULL))));
CREATE INDEX chat_sessions_character_version_idx ON experience.chat_sessions USING btree (character_version_id) WHERE (character_version_id IS NOT NULL);
CREATE INDEX idx_chat_sessions_branch_created ON experience.chat_sessions USING btree (user_id, created_at) WHERE (branch_request_id IS NOT NULL);
CREATE INDEX idx_chat_sessions_character_id_id ON experience.chat_sessions USING btree (character_id, id);
CREATE INDEX idx_chat_sessions_user_character_recent ON experience.chat_sessions USING btree (user_id, character_id, last_message_at DESC NULLS LAST) WHERE (deleted_at IS NULL);
CREATE INDEX idx_chat_sessions_user_folder_recent ON experience.chat_sessions USING btree (user_id, folder_id, pinned_at DESC NULLS LAST, last_message_at DESC NULLS LAST, created_at DESC) WHERE ((deleted_at IS NULL) AND (folder_id IS NOT NULL));
CREATE INDEX idx_chat_sessions_user_pinned_recent ON experience.chat_sessions USING btree (user_id, pinned_at DESC NULLS LAST, last_message_at DESC NULLS LAST, created_at DESC) WHERE (deleted_at IS NULL);
CREATE INDEX idx_chat_sessions_user_recent ON experience.chat_sessions USING btree (user_id, last_message_at DESC NULLS LAST) WHERE (deleted_at IS NULL);
CREATE UNIQUE INDEX chat_sessions_one_live_creator_test ON experience.chat_sessions USING btree (user_id, character_id) WHERE (creator_test AND (deleted_at IS NULL));
CREATE UNIQUE INDEX uq_chat_sessions_branch_request ON experience.chat_sessions USING btree (user_id, branch_request_id) WHERE (branch_request_id IS NOT NULL);

ALTER TABLE experience.chat_history
  ADD COLUMN model text NOT NULL,
  ADD COLUMN user_input text NOT NULL,
  ADD COLUMN postprocess_version integer,
  ADD COLUMN choice_rules_mode text,
  ADD COLUMN rich_reply_metadata jsonb,
  ADD COLUMN drive_mode text,
  ADD CONSTRAINT chat_history_user_id_fkey FOREIGN KEY (user_id) REFERENCES app_core.users(id) ON DELETE CASCADE,
  ADD CONSTRAINT chat_history_character_id_fkey FOREIGN KEY (character_id) REFERENCES app_core.characters(id) ON DELETE SET NULL,
  ADD CONSTRAINT chat_history_session_id_fkey FOREIGN KEY (session_id) REFERENCES experience.chat_sessions(id) ON DELETE SET NULL,
  ADD CONSTRAINT chat_history_turn_index_check CHECK (((turn_index IS NULL) OR (turn_index > 0))),
  ADD CONSTRAINT chat_history_revision_check CHECK (((revision IS NULL) OR (revision >= 0))),
  ADD CONSTRAINT chat_history_postprocess_version_check CHECK (((postprocess_version IS NULL) OR (postprocess_version > 0))),
  ADD CONSTRAINT chat_history_choice_rules_mode_check CHECK (((choice_rules_mode IS NULL) OR (choice_rules_mode = ANY (ARRAY['full'::text, 'concise'::text, 'off'::text])))),
  ADD CONSTRAINT chat_history_drive_mode_check CHECK (((drive_mode IS NULL) OR (drive_mode ~ '^[a-z][a-z0-9-]{0,31}$'::text)));
CREATE INDEX idx_chat_history_session ON experience.chat_history USING btree (session_id, created_at DESC) WHERE (session_id IS NOT NULL);
CREATE INDEX idx_chat_history_session_current ON experience.chat_history USING btree (session_id, turn_index, revision DESC) WHERE ((session_id IS NOT NULL) AND (turn_index IS NOT NULL));

CREATE TABLE experience.chat_branch_turns (
  session_id uuid NOT NULL,
  turn_index integer NOT NULL,
  source_history_id uuid NOT NULL,
  CONSTRAINT chat_branch_turns_pkey PRIMARY KEY (session_id, turn_index),
  CONSTRAINT chat_branch_turns_session_fkey FOREIGN KEY (session_id) REFERENCES experience.chat_sessions(id) ON DELETE CASCADE,
  CONSTRAINT chat_branch_turns_source_history_fkey FOREIGN KEY (source_history_id) REFERENCES experience.chat_history(id) DEFERRABLE INITIALLY DEFERRED,
  CONSTRAINT chat_branch_turns_turn_index_check CHECK (((turn_index >= 1) AND (turn_index <= 1000)))
);
CREATE INDEX idx_chat_branch_turns_source_history ON experience.chat_branch_turns USING btree (source_history_id);

CREATE TABLE experience.chat_message_overrides (
  session_id uuid NOT NULL,
  message_id uuid NOT NULL,
  role text NOT NULL,
  content text,
  deleted boolean NOT NULL DEFAULT false,
  version integer NOT NULL,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT chat_message_overrides_pkey PRIMARY KEY (session_id, message_id, role),
  CONSTRAINT chat_message_overrides_session_id_fkey FOREIGN KEY (session_id) REFERENCES experience.chat_sessions(id) ON DELETE CASCADE,
  CONSTRAINT chat_message_overrides_message_id_fkey FOREIGN KEY (message_id) REFERENCES experience.chat_history(id) ON DELETE CASCADE,
  CONSTRAINT chat_message_overrides_role_check CHECK ((role = ANY (ARRAY['user'::text, 'assistant'::text]))),
  CONSTRAINT chat_message_overrides_version_check CHECK ((version > 0)),
  CONSTRAINT chat_message_overrides_check CHECK (((deleted AND (content IS NULL)) OR ((NOT deleted) AND (btrim(content) <> ''::text) AND (content IS NOT NULL)))),
  CONSTRAINT chat_message_overrides_check1 CHECK (((content IS NULL) OR (length(content) <=
CASE
    WHEN (role = 'user'::text) THEN 8000
    ELSE 65536
END)))
);

CREATE TABLE experience.chat_message_likes (
  session_id uuid NOT NULL,
  message_id uuid NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT chat_message_likes_pkey PRIMARY KEY (session_id, message_id),
  CONSTRAINT chat_message_likes_session_fkey FOREIGN KEY (session_id) REFERENCES experience.chat_sessions(id) ON DELETE CASCADE,
  CONSTRAINT chat_message_likes_message_fkey FOREIGN KEY (message_id) REFERENCES experience.chat_history(id) ON DELETE CASCADE
);

CREATE TABLE experience.story_memories (
  session_id uuid NOT NULL,
  version integer NOT NULL,
  content text NOT NULL,
  covered_end_turn integer NOT NULL,
  prompt_version text,
  model text,
  input_tokens integer,
  output_tokens integer,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT story_memories_pkey PRIMARY KEY (session_id, version),
  CONSTRAINT story_memories_session_id_fkey FOREIGN KEY (session_id) REFERENCES experience.chat_sessions(id) ON DELETE CASCADE,
  CONSTRAINT story_memories_content_check CHECK (((btrim(content) <> ''::text) AND (length(content) <= 20000))),
  CONSTRAINT story_memories_covered_end_turn_check CHECK ((covered_end_turn >= 0)),
  CONSTRAINT story_memories_input_tokens_check CHECK (((input_tokens IS NULL) OR (input_tokens >= 0))),
  CONSTRAINT story_memories_output_tokens_check CHECK (((output_tokens IS NULL) OR (output_tokens >= 0))),
  CONSTRAINT story_memories_model_check CHECK (((model IS NULL) OR (length(model) <= 200))),
  CONSTRAINT story_memories_prompt_version_check CHECK (((prompt_version IS NULL) OR (length(prompt_version) <= 100))),
  CONSTRAINT story_memories_version_check CHECK ((version >= 1))
);

CREATE TABLE experience.chat_status_snapshots (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL,
  user_id uuid NOT NULL,
  anchor_history_id uuid NOT NULL,
  anchor_turn_index integer NOT NULL,
  status_text text NOT NULL,
  template_source text NOT NULL,
  trigger text NOT NULL,
  replaces_id uuid,
  discarded_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT chat_status_snapshots_pkey PRIMARY KEY (id),
  CONSTRAINT chat_status_snapshots_session_fkey FOREIGN KEY (session_id) REFERENCES experience.chat_sessions(id) ON DELETE CASCADE,
  CONSTRAINT chat_status_snapshots_user_fkey FOREIGN KEY (user_id) REFERENCES app_core.users(id) ON DELETE CASCADE,
  CONSTRAINT chat_status_snapshots_anchor_fkey FOREIGN KEY (anchor_history_id) REFERENCES experience.chat_history(id) ON DELETE CASCADE,
  CONSTRAINT chat_status_snapshots_replaces_fkey FOREIGN KEY (replaces_id) REFERENCES experience.chat_status_snapshots(id) ON DELETE SET NULL,
  CONSTRAINT chat_status_snapshots_source_check CHECK ((template_source = ANY (ARRAY['card'::text, 'player'::text]))),
  CONSTRAINT chat_status_snapshots_text_check CHECK (((char_length(status_text) >= 1) AND (char_length(status_text) <= 16000))),
  CONSTRAINT chat_status_snapshots_trigger_check CHECK ((trigger = ANY (ARRAY['auto'::text, 'manual'::text]))),
  CONSTRAINT chat_status_snapshots_turn_check CHECK (((anchor_turn_index >= 1) AND (anchor_turn_index <= 100000)))
);
CREATE INDEX chat_status_snapshots_anchor_idx ON experience.chat_status_snapshots USING btree (anchor_history_id);
CREATE INDEX chat_status_snapshots_session_idx ON experience.chat_status_snapshots USING btree (session_id, anchor_turn_index DESC, created_at DESC) WHERE (discarded_at IS NULL);
CREATE UNIQUE INDEX chat_status_snapshots_active_anchor_idx ON experience.chat_status_snapshots USING btree (session_id, anchor_history_id) WHERE (discarded_at IS NULL);

CREATE TABLE experience.chat_memory_snapshots (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL,
  user_id uuid NOT NULL,
  anchor_history_id uuid NOT NULL,
  anchor_turn_index integer NOT NULL,
  memory_snapshot jsonb NOT NULL,
  memory_chars integer NOT NULL,
  trigger text NOT NULL,
  prompt_version integer NOT NULL,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT chat_memory_snapshots_pkey PRIMARY KEY (id),
  CONSTRAINT chat_memory_snapshots_session_fkey FOREIGN KEY (session_id) REFERENCES experience.chat_sessions(id) ON DELETE CASCADE,
  CONSTRAINT chat_memory_snapshots_user_fkey FOREIGN KEY (user_id) REFERENCES app_core.users(id) ON DELETE CASCADE,
  CONSTRAINT chat_memory_snapshots_anchor_fkey FOREIGN KEY (anchor_history_id) REFERENCES experience.chat_history(id) ON DELETE CASCADE,
  CONSTRAINT chat_memory_snapshots_chars_check CHECK (((memory_chars >= 0) AND (memory_chars <= 4000))),
  CONSTRAINT chat_memory_snapshots_prompt_version_check CHECK (((prompt_version >= 1) AND (prompt_version <= 1000))),
  CONSTRAINT chat_memory_snapshots_snapshot_check CHECK (((jsonb_typeof(memory_snapshot) = 'object'::text) AND (octet_length((memory_snapshot)::text) <= 32768))),
  CONSTRAINT chat_memory_snapshots_trigger_check CHECK ((trigger = ANY (ARRAY['auto'::text, 'manual'::text]))),
  CONSTRAINT chat_memory_snapshots_turn_check CHECK (((anchor_turn_index >= 1) AND (anchor_turn_index <= 100000)))
);
CREATE INDEX chat_memory_snapshots_anchor_idx ON experience.chat_memory_snapshots USING btree (anchor_history_id);
CREATE INDEX chat_memory_snapshots_session_idx ON experience.chat_memory_snapshots USING btree (session_id, anchor_turn_index DESC, created_at DESC);
CREATE UNIQUE INDEX chat_memory_snapshots_anchor_uidx ON experience.chat_memory_snapshots USING btree (session_id, anchor_history_id);

CREATE TABLE experience.creator_test_sessions (
  session_id uuid NOT NULL,
  runtime_snapshot jsonb NOT NULL,
  presentation_snapshot jsonb NOT NULL,
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT creator_test_sessions_pkey PRIMARY KEY (session_id),
  CONSTRAINT creator_test_sessions_session_id_fkey FOREIGN KEY (session_id) REFERENCES experience.chat_sessions(id) ON DELETE CASCADE,
  CONSTRAINT creator_test_sessions_runtime_snapshot_check CHECK ((jsonb_typeof(runtime_snapshot) = 'object'::text)),
  CONSTRAINT creator_test_sessions_presentation_snapshot_check CHECK ((jsonb_typeof(presentation_snapshot) = 'object'::text))
);

-- ── features：一次性 UI 标记 ───────────────────────────────────────

CREATE TABLE features.user_marks (
  user_id uuid NOT NULL,
  mark_key text NOT NULL,
  count integer NOT NULL DEFAULT 0,
  first_at timestamp with time zone,
  last_at timestamp with time zone,
  last_action text,
  last_action_at timestamp with time zone,
  created_at timestamp with time zone NOT NULL DEFAULT now(),
  updated_at timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT user_marks_pkey PRIMARY KEY (user_id, mark_key),
  CONSTRAINT user_marks_user_id_fkey FOREIGN KEY (user_id) REFERENCES app_core.users(id) ON DELETE CASCADE,
  CONSTRAINT user_marks_count_check CHECK ((count >= 0)),
  CONSTRAINT user_marks_last_action_check CHECK (((last_action IS NULL) OR (last_action ~ '^[a-z][a-z_]{0,31}$'::text))),
  CONSTRAINT user_marks_mark_key_check CHECK ((mark_key ~ '^[a-z][a-z0-9_]{0,31}\.[a-z][a-z0-9_]{0,31}$'::text))
);

-- ── 视图：会话当前消息（自有轮 + 分支继承轮）─────────────────────────

CREATE VIEW experience.session_chat_history AS
 SELECT h.id,
    h.user_id,
    h.model,
        CASE
            WHEN u.deleted THEN ''::text
            ELSE COALESCE(u.content, h.user_input)
        END AS user_input,
        CASE
            WHEN a.deleted THEN NULL::text
            ELSE COALESCE(a.content, h.assistant_reply)
        END AS assistant_reply,
    h.character_id,
    h.status,
    h.deduction_rate,
    h.created_at,
    h.llm_finish_reason,
    h.llm_charge_id,
    h.session_id,
    h.turn_index,
    h.revision,
    h.postprocess_version,
    h.rich_reply_metadata,
    false AS is_inherited,
    (EXISTS ( SELECT 1
           FROM experience.chat_message_likes l
          WHERE ((l.session_id = h.session_id) AND (l.message_id = h.id)))) AS liked,
    COALESCE(u.deleted, false) AS user_deleted,
    COALESCE(a.deleted, false) AS assistant_deleted,
    COALESCE(u.version, 0) AS user_edit_version,
    COALESCE(a.version, 0) AS assistant_edit_version
   FROM ((( SELECT DISTINCT ON (c.session_id, c.turn_index) c.id,
            c.user_id,
            c.model,
            c.user_input,
            c.assistant_reply,
            c.character_id,
            c.status,
            uc.charged_credits AS deduction_rate,
            c.created_at,
            c.llm_finish_reason,
            c.llm_charge_id,
            c.session_id,
            c.turn_index,
            c.revision,
            c.postprocess_version,
            c.rich_reply_metadata
           FROM (experience.chat_history c
             LEFT JOIN billing.usage_charges uc ON ((uc.id = c.llm_charge_id)))
          WHERE ((c.session_id IS NOT NULL) AND (c.turn_index IS NOT NULL) AND (c.revision IS NOT NULL))
          ORDER BY c.session_id, c.turn_index, c.revision DESC) h
     LEFT JOIN experience.chat_message_overrides u ON (((u.session_id = h.session_id) AND (u.message_id = h.id) AND (u.role = 'user'::text))))
     LEFT JOIN experience.chat_message_overrides a ON (((a.session_id = h.session_id) AND (a.message_id = h.id) AND (a.role = 'assistant'::text))))
UNION ALL
 SELECT h.id,
    s.user_id,
    h.model,
        CASE
            WHEN u.deleted THEN ''::text
            ELSE COALESCE(u.content, h.user_input)
        END AS user_input,
        CASE
            WHEN a.deleted THEN NULL::text
            ELSE COALESCE(a.content, h.assistant_reply)
        END AS assistant_reply,
    s.character_id,
    h.status,
    NULL::numeric AS deduction_rate,
    h.created_at,
    h.llm_finish_reason,
    NULL::uuid AS llm_charge_id,
    inherited.session_id,
    inherited.turn_index,
    h.revision,
    h.postprocess_version,
    h.rich_reply_metadata,
    true AS is_inherited,
    (EXISTS ( SELECT 1
           FROM experience.chat_message_likes l
          WHERE ((l.session_id = inherited.session_id) AND (l.message_id = h.id)))) AS liked,
    COALESCE(u.deleted, false) AS user_deleted,
    COALESCE(a.deleted, false) AS assistant_deleted,
    COALESCE(u.version, 0) AS user_edit_version,
    COALESCE(a.version, 0) AS assistant_edit_version
   FROM ((((experience.chat_branch_turns inherited
     JOIN experience.chat_sessions s ON ((s.id = inherited.session_id)))
     JOIN experience.chat_history h ON (((h.id = inherited.source_history_id) AND (h.user_id = s.user_id) AND (h.character_id = s.character_id))))
     LEFT JOIN experience.chat_message_overrides u ON (((u.session_id = inherited.session_id) AND (u.message_id = h.id) AND (u.role = 'user'::text))))
     LEFT JOIN experience.chat_message_overrides a ON (((a.session_id = inherited.session_id) AND (a.message_id = h.id) AND (a.role = 'assistant'::text))))
  WHERE (NOT (EXISTS ( SELECT 1
           FROM experience.chat_history own
          WHERE ((own.session_id = inherited.session_id) AND (own.turn_index = inherited.turn_index)))));

-- ── 函数（生产原文）────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION app_core.can_use_character(p_user_id uuid, p_character_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT EXISTS(SELECT 1 FROM app_core.character_listings l LEFT JOIN app_core.character_creations cr ON cr.character_id=l.character_id
 WHERE l.character_id=p_character_id AND l.enabled AND l.archived_at IS NULL AND (
 cr.character_id IS NULL OR cr.owner_user_id=p_user_id OR
 (cr.state='ready' AND ((cr.visibility='public' AND cr.approved_revision IS NOT NULL) OR
 EXISTS(SELECT 1 FROM app_core.character_access_grants g WHERE g.character_id=l.character_id AND g.user_id=p_user_id)))))
$function$
;
CREATE OR REPLACE FUNCTION app_core.delete_user_persona(p_user_id uuid, p_persona_id uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_deleted integer;
BEGIN
  IF p_user_id IS NULL OR p_persona_id IS NULL THEN
    RAISE EXCEPTION 'user id and persona id are required' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('app_core.user_personas:' || p_user_id::text, 0));
  -- 选用它的角色卡由复合外键 ON DELETE SET NULL (persona_id) 自动回到"跟随默认"。
  DELETE FROM app_core.user_personas WHERE id = p_persona_id AND user_id = p_user_id;
  GET DIAGNOSTICS v_deleted = ROW_COUNT;
  RETURN v_deleted > 0;
END;
$function$
;
CREATE OR REPLACE FUNCTION app_core.get_character_prompt_settings(p_user_id uuid, p_character_id uuid)
 RETURNS TABLE(character_notes text, persona_description text, reply_guide_off boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET statement_timeout TO '3s'
AS $function$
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
$function$
;
CREATE OR REPLACE FUNCTION app_core.guard_character_version_immutable()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN RAISE EXCEPTION 'character versions are immutable' USING ERRCODE='55000'; END $function$
;
CREATE OR REPLACE FUNCTION app_core.read_session_character_runtime(p_character_id uuid, p_user_id uuid, p_session_id uuid, p_opening_only boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE result jsonb;
BEGIN
 result:=app_core.read_session_character_version(p_character_id,p_user_id,p_session_id,false);
 IF result IS NULL THEN RETURN app_core.read_character_runtime(p_character_id,p_user_id,p_opening_only); END IF;
 IF p_opening_only THEN RETURN jsonb_build_object('name',result->'name','first_mes',result->'first_mes'); END IF;
 RETURN result;
END $function$
;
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
    SELECT count(*) INTO v_count FROM app_core.user_personas WHERE user_id = p_user_id;
    IF v_count >= 10 THEN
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
$function$
;
CREATE OR REPLACE FUNCTION app_core.tf_characters_ensure_listing()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  BEGIN
    INSERT INTO app_core.character_listings (character_id) VALUES (NEW.id)
    ON CONFLICT (character_id) DO NOTHING;
    RETURN NULL;
  END;
  $function$
;
CREATE OR REPLACE FUNCTION experience.get_chat_status(p_session_id uuid)
 RETURNS TABLE(snapshot_id uuid, status_text text, anchor_turn_index integer, trigger text, template_source text, created_at timestamp with time zone, can_undo boolean)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  WITH RECURSIVE lineage(session_id, depth, turn_limit, turn_shift) AS (
    SELECT p_session_id, 0, NULL::integer, 0
    UNION ALL
    SELECT s.branch_source_session_id, l.depth + 1,
           LEAST(s.branch_source_turn_index, l.turn_limit + fork.shift),
           l.turn_shift + fork.shift
    FROM lineage AS l
    JOIN experience.chat_sessions AS s ON s.id = l.session_id
    CROSS JOIN LATERAL (
      SELECT s.branch_source_turn_index - count(*)::integer AS shift
      FROM experience.chat_branch_turns AS bt WHERE bt.session_id = s.id
    ) AS fork
    WHERE s.branch_source_session_id IS NOT NULL AND l.depth < 20
  ),
  own_path AS (
    SELECT h.id, h.turn_index FROM experience.session_chat_history AS h WHERE h.session_id = p_session_id
  ),
  candidates AS (
    SELECT snap.id, snap.status_text, snap.trigger, snap.template_source, snap.created_at,
           own_path.turn_index AS local_turn, 0 AS depth
    FROM experience.chat_status_snapshots AS snap
    JOIN own_path ON own_path.id = snap.anchor_history_id
    WHERE snap.session_id = p_session_id AND snap.discarded_at IS NULL
    UNION ALL
    SELECT snap.id, snap.status_text, snap.trigger, snap.template_source, snap.created_at,
           snap.anchor_turn_index - l.turn_shift, l.depth
    FROM lineage AS l
    JOIN experience.chat_status_snapshots AS snap ON snap.session_id = l.session_id
    WHERE l.depth > 0 AND snap.discarded_at IS NULL
      AND snap.anchor_turn_index <= l.turn_limit
      AND (snap.anchor_turn_index - l.turn_shift < 1
           OR snap.anchor_history_id IN (SELECT own_path.id FROM own_path))
  )
  SELECT c.id, c.status_text, c.local_turn, c.trigger, c.template_source, c.created_at, c.depth = 0
  FROM candidates AS c
  ORDER BY c.local_turn DESC, c.depth, c.created_at DESC
  LIMIT 1;
$function$
;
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
END $function$
;
CREATE OR REPLACE FUNCTION experience.tf_refresh_chat_session_stats_from_history()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_session_id uuid := NEW.session_id;
BEGIN
  IF v_session_id IS NULL THEN RETURN NULL; END IF;
  UPDATE experience.chat_sessions AS s
  SET message_count = stats.message_count, last_message_at = stats.last_at,
      last_message_preview = stats.preview, updated_at = now()
  FROM (
    WITH current_turns AS (
      SELECT turn_index, user_input, assistant_reply, created_at, user_deleted, assistant_deleted
      FROM experience.session_chat_history WHERE session_id = v_session_id
    )
    SELECT COALESCE(sum((NOT user_deleted)::integer+(NOT assistant_deleted)::integer),0)::integer AS message_count, max(created_at) AS last_at,
      (SELECT left(btrim(regexp_replace(COALESCE(NULLIF(assistant_reply, ''), user_input), '\s+', ' ', 'g')), 120)
       FROM current_turns WHERE NOT user_deleted OR NOT assistant_deleted ORDER BY turn_index DESC LIMIT 1) AS preview
    FROM current_turns
  ) AS stats WHERE s.id = v_session_id;
  RETURN NULL;
END;
$function$
;

CREATE OR REPLACE FUNCTION app_core.read_character_runtime(p_character_id uuid, p_user_id uuid, p_opening_only boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE c app_core.characters; cr app_core.character_creations; result jsonb;
BEGIN
 SELECT * INTO c FROM app_core.characters WHERE id=p_character_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'character unavailable' USING ERRCODE='P0404'; END IF;
 SELECT * INTO cr FROM app_core.character_creations WHERE character_id=p_character_id;
 IF FOUND THEN
   IF NOT app_core.can_use_character(p_user_id,p_character_id) THEN RAISE EXCEPTION 'character unavailable' USING ERRCODE='P0404'; END IF;
 END IF;
 result:=jsonb_build_object('id',c.id,'name',c.name,'description',c.description,'personality',c.personality,
   'scenario',c.scenario,'first_mes',c.first_mes,'mes_example',c.mes_example,'system_prompt',c.system_prompt,
   'post_history_instructions',c.post_history_instructions,'character_persona_and_style',c.character_persona_and_style,'status_bar',c.status_bar_detail,'reply_guide',c.reply_guide);
 IF cr.owner_user_id=p_user_id THEN result:=result||cr.draft_runtime; END IF;
 IF p_opening_only THEN RETURN jsonb_build_object('name',result->'name','first_mes',result->'first_mes'); END IF;
 RETURN result;
END $function$;

CREATE OR REPLACE FUNCTION app_core.read_session_character_version(p_character_id uuid, p_user_id uuid, p_session_id uuid, p_presentation boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE s experience.chat_sessions; v app_core.character_versions;
BEGIN
 SELECT * INTO s FROM experience.chat_sessions WHERE id=p_session_id AND user_id=p_user_id AND character_id=p_character_id AND deleted_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'session unavailable' USING ERRCODE='P0404'; END IF;
 IF s.creator_test THEN
  IF NOT app_core.can_use_character(p_user_id,p_character_id) THEN RAISE EXCEPTION 'character unavailable' USING ERRCODE='P0404'; END IF;
  RETURN (SELECT CASE WHEN p_presentation THEN t.presentation_snapshot ELSE t.runtime_snapshot END
          FROM experience.creator_test_sessions t WHERE t.session_id=s.id);
 END IF;
 IF s.character_version_id IS NULL THEN RETURN NULL; END IF;
 IF NOT app_core.can_use_character(p_user_id,p_character_id) THEN RAISE EXCEPTION 'character unavailable' USING ERRCODE='P0404'; END IF;
 SELECT * INTO v FROM app_core.character_versions WHERE id=s.character_version_id AND character_id=p_character_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'character version unavailable' USING ERRCODE='P0404'; END IF;
 RETURN CASE WHEN p_presentation THEN v.presentation ELSE v.runtime END;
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

CREATE OR REPLACE FUNCTION experience.chat_folder_summary(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET statement_timeout TO '3s'
AS $function$
  WITH counts AS (
    SELECT s.folder_id, count(*)::int AS n
    FROM experience.chat_sessions s
    WHERE s.user_id = p_user_id AND s.deleted_at IS NULL AND s.message_count > 0 AND NOT s.creator_test
    GROUP BY s.folder_id
  )
  SELECT jsonb_build_object(
    'all', COALESCE((SELECT sum(n) FROM counts), 0)::int,
    'ungrouped', COALESCE((SELECT n FROM counts WHERE folder_id IS NULL), 0),
    'folders', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object('id', f.id, 'name', f.name, 'session_count', COALESCE(c.n, 0), 'created_at', f.created_at)
        ORDER BY f.created_at, f.id
      )
      FROM experience.chat_folders f
      LEFT JOIN counts c ON c.folder_id = f.id
      WHERE f.user_id = p_user_id
    ), '[]'::jsonb)
  );
$function$;

CREATE OR REPLACE FUNCTION experience.fork_chat_session(p_user_id uuid, p_source_session_id uuid, p_message_id uuid, p_request_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET statement_timeout TO '5s'
AS $function$
DECLARE
  v_source experience.chat_sessions%ROWTYPE;
  v_existing experience.chat_sessions%ROWTYPE;
  v_branch experience.chat_sessions%ROWTYPE;
  v_anchor record;
  v_memory record;
  v_from integer;
  v_count integer;
  v_memory_content text;
BEGIN
  IF p_user_id IS NULL OR p_source_session_id IS NULL OR p_message_id IS NULL
     OR p_request_id IS NULL THEN
    RAISE EXCEPTION 'invalid branch input' USING ERRCODE = '22023';
  END IF;

  -- Namespace-scoped user lock serializes creation rate/replay without reading
  -- another business domain. Source ownership below also rejects missing users.
  IF EXISTS (SELECT 1 FROM experience.chat_sessions WHERE id = p_source_session_id AND creator_test) THEN
    RAISE EXCEPTION 'creator test sessions cannot branch' USING ERRCODE = 'P0422';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('conversation-branch:' || p_user_id::text, 0));

  SELECT * INTO v_existing FROM experience.chat_sessions
  WHERE user_id = p_user_id AND branch_request_id = p_request_id;
  IF FOUND THEN
    IF v_existing.branch_source_session_id IS DISTINCT FROM p_source_session_id
       OR v_existing.branch_source_message_id IS DISTINCT FROM p_message_id THEN
      RAISE EXCEPTION 'branch request identity conflict' USING ERRCODE = 'P0409';
    END IF;
    IF v_existing.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'branch no longer available' USING ERRCODE = 'P0422';
    END IF;
    RETURN to_jsonb(v_existing);
  END IF;

  SELECT * INTO v_source FROM experience.chat_sessions
  WHERE id = p_source_session_id AND user_id = p_user_id AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'chat session not found' USING ERRCODE = 'P0002'; END IF;

  SELECT turn_index, assistant_reply INTO v_anchor FROM experience.session_chat_history
  WHERE session_id = p_source_session_id AND id = p_message_id
    AND status = 'success' AND btrim(COALESCE(assistant_reply, '')) <> '';
  IF NOT FOUND THEN RAISE EXCEPTION 'branch message is not a completed current reply' USING ERRCODE = 'P0422'; END IF;

  IF (SELECT count(*) FROM experience.chat_sessions
      WHERE user_id = p_user_id AND branch_request_id IS NOT NULL
        AND created_at >= now() - interval '1 minute') >= 10 THEN
    RAISE EXCEPTION 'branch creation rate exceeded' USING ERRCODE = 'P0429';
  END IF;

  INSERT INTO experience.chat_sessions (
    user_id, character_id, title, branch_source_session_id, branch_source_turn_index,
    branch_source_message_id, branch_inherited_turns, branch_request_id,
    message_count, last_message_at, last_message_preview
  ) VALUES (
    p_user_id, v_source.character_id,
    '分支 · ' || left(regexp_replace(COALESCE(NULLIF(btrim(v_source.title), ''), '新的对话'), '^分支 · ', ''), 55),
    p_source_session_id, v_anchor.turn_index, p_message_id, 1, p_request_id,
    0, now(), left(btrim(regexp_replace(v_anchor.assistant_reply, '\s+', ' ', 'g')), 120)
  ) RETURNING * INTO v_branch;

  -- Branches may anchor anywhere. Only a memory version that ends before the anchor
  -- is safe to inherit; everything after it up to the anchor is inherited as text.
  SELECT version, covered_end_turn, content, prompt_version, model INTO v_memory
  FROM experience.story_memories
  WHERE session_id = p_source_session_id AND covered_end_turn < v_anchor.turn_index
  ORDER BY version DESC LIMIT 1;
  v_from := CASE WHEN FOUND THEN v_memory.covered_end_turn + 1 ELSE 1 END;

  INSERT INTO experience.chat_branch_turns(session_id, turn_index, source_history_id)
  SELECT v_branch.id, row_number() OVER (ORDER BY picked.turn_index)::integer, picked.id
  FROM (
    SELECT id, turn_index FROM experience.session_chat_history
    WHERE session_id = p_source_session_id
      AND turn_index BETWEEN v_from AND v_anchor.turn_index
    ORDER BY turn_index DESC LIMIT 500
  ) AS picked;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  IF v_count < 1 THEN RAISE EXCEPTION 'branch has no context' USING ERRCODE = 'P0422'; END IF;

  -- Freeze message overrides with the inherited history references.
  INSERT INTO experience.chat_message_overrides(session_id,message_id,role,content,deleted,version,updated_at)
  SELECT v_branch.id,o.message_id,o.role,o.content,o.deleted,o.version,o.updated_at
  FROM experience.chat_message_overrides o
  JOIN experience.chat_branch_turns b ON b.session_id=v_branch.id AND b.source_history_id=o.message_id
  WHERE o.session_id=p_source_session_id;

  -- Turn numbers restart at 1 in the branch, so source (T…) labels would be wrong.
  IF v_memory.version IS NOT NULL THEN
    v_memory_content := btrim(regexp_replace(
      v_memory.content, '[ \t]*[(（]T[0-9]+([ \t]*[-~–—,，、][ \t]*T?[0-9]+)*[)）]', '', 'g'));
    IF v_memory_content <> '' THEN
      INSERT INTO experience.story_memories (
        session_id, version, content, covered_end_turn, prompt_version, model
      ) VALUES (v_branch.id, 1, v_memory_content, 0, v_memory.prompt_version, v_memory.model);
    END IF;
  END IF;

  UPDATE experience.chat_sessions SET branch_inherited_turns = v_count,
    message_count = (SELECT sum((NOT user_deleted)::integer+(NOT assistant_deleted)::integer)
                     FROM experience.session_chat_history WHERE session_id=v_branch.id)
  WHERE id = v_branch.id RETURNING * INTO v_branch;
  RETURN to_jsonb(v_branch);
END;
$function$;

CREATE OR REPLACE FUNCTION experience.get_chat_memory(p_session_id uuid)
 RETURNS TABLE(snapshot_id uuid, memory_snapshot jsonb, anchor_turn_index integer, trigger text, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  WITH RECURSIVE lineage(session_id, depth, turn_limit, turn_shift) AS (
    SELECT p_session_id, 0, NULL::integer, 0
    UNION ALL
    SELECT s.branch_source_session_id, l.depth + 1,
           LEAST(s.branch_source_turn_index, l.turn_limit + fork.shift),
           l.turn_shift + fork.shift
    FROM lineage AS l
    JOIN experience.chat_sessions AS s ON s.id = l.session_id
    CROSS JOIN LATERAL (
      SELECT s.branch_source_turn_index - count(*)::integer AS shift
      FROM experience.chat_branch_turns AS bt WHERE bt.session_id = s.id
    ) AS fork
    WHERE s.branch_source_session_id IS NOT NULL AND l.depth < 20
  ),
  own_path AS (
    SELECT h.id, h.turn_index FROM experience.session_chat_history AS h WHERE h.session_id = p_session_id
  ),
  candidates AS (
    SELECT snap.id, snap.memory_snapshot, snap.trigger, snap.created_at,
           own_path.turn_index AS local_turn, 0 AS depth
    FROM experience.chat_memory_snapshots AS snap
    JOIN own_path ON own_path.id = snap.anchor_history_id
    WHERE snap.session_id = p_session_id
    UNION ALL
    SELECT snap.id, snap.memory_snapshot, snap.trigger, snap.created_at,
           snap.anchor_turn_index - l.turn_shift, l.depth
    FROM lineage AS l
    JOIN experience.chat_memory_snapshots AS snap ON snap.session_id = l.session_id
    WHERE l.depth > 0
      AND snap.anchor_turn_index <= l.turn_limit
      AND (snap.anchor_turn_index - l.turn_shift < 1
           OR snap.anchor_history_id IN (SELECT own_path.id FROM own_path))
  )
  SELECT c.id, c.memory_snapshot, c.local_turn, c.trigger, c.created_at
  FROM candidates AS c
  ORDER BY c.local_turn DESC, c.depth, c.created_at DESC
  LIMIT 1;
$function$;

CREATE OR REPLACE FUNCTION experience.list_chat_session_groups(p_user_id uuid, p_folder_id uuid, p_ungrouped boolean, p_limit integer, p_offset integer)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET statement_timeout TO '3s'
AS $function$
  WITH base AS (
    SELECT s.*
    FROM experience.chat_sessions s
    WHERE s.user_id = p_user_id AND s.deleted_at IS NULL AND s.message_count > 0 AND NOT s.creator_test
      AND (p_folder_id IS NULL OR s.folder_id = p_folder_id)
      AND (NOT COALESCE(p_ungrouped, false) OR s.folder_id IS NULL)
  ), ranked AS (
    SELECT b.*,
      row_number() OVER (
        PARTITION BY b.character_id
        ORDER BY b.last_message_at DESC NULLS LAST, b.created_at DESC, b.id
      ) AS group_rank,
      count(*) OVER (PARTITION BY b.character_id)::int AS group_size,
      max(b.pinned_at) OVER (PARTITION BY b.character_id) AS group_pinned_at
    FROM base b
  ), leads AS (
    SELECT * FROM ranked WHERE group_rank = 1
  ), page AS (
    SELECT * FROM leads
    ORDER BY group_pinned_at DESC NULLS LAST, last_message_at DESC NULLS LAST, created_at DESC, id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100)
    OFFSET GREATEST(COALESCE(p_offset, 0), 0)
  )
  SELECT jsonb_build_object(
    'groups', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'session', to_jsonb(p) - 'group_rank' - 'group_size' - 'group_pinned_at',
          'session_count', p.group_size,
          'pinned_at', p.group_pinned_at
        )
        ORDER BY p.group_pinned_at DESC NULLS LAST, p.last_message_at DESC NULLS LAST, p.created_at DESC, p.id
      )
      FROM page p
    ), '[]'::jsonb),
    'total', (SELECT count(*) FROM leads)::int
  );
$function$;

CREATE OR REPLACE FUNCTION features.touch_user_mark(p_user_id uuid, p_mark_key text, p_at timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS TABLE(count integer, first_at timestamp with time zone, last_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_at timestamptz := COALESCE(p_at, clock_timestamp());
BEGIN
  IF p_user_id IS NULL OR p_mark_key IS NULL THEN
    RAISE EXCEPTION 'user id and mark key are required' USING ERRCODE = '22023';
  END IF;
  -- 一条 upsert 完成计数与水位，多端同时触发不会丢次数；first_at 只在首次写入。
  RETURN QUERY
  INSERT INTO features.user_marks AS m (user_id, mark_key, count, first_at, last_at, created_at, updated_at)
  VALUES (p_user_id, p_mark_key, 1, v_at, v_at, clock_timestamp(), clock_timestamp())
  ON CONFLICT (user_id, mark_key) DO UPDATE SET
    count = m.count + 1,
    first_at = COALESCE(m.first_at, EXCLUDED.first_at),
    last_at = GREATEST(m.last_at, EXCLUDED.last_at),
    updated_at = clock_timestamp()
  RETURNING m.count, m.first_at, m.last_at;
END;
$function$;

-- ── 触发器 ─────────────────────────────────────────────────────────

CREATE TRIGGER characters_ensure_listing AFTER INSERT ON app_core.characters FOR EACH ROW EXECUTE FUNCTION app_core.tf_characters_ensure_listing();
CREATE TRIGGER character_versions_immutable BEFORE DELETE OR UPDATE ON app_core.character_versions FOR EACH ROW EXECUTE FUNCTION app_core.guard_character_version_immutable();
CREATE TRIGGER inherit_creator_character_version BEFORE INSERT ON experience.chat_sessions FOR EACH ROW EXECUTE FUNCTION experience.inherit_creator_character_version();
CREATE TRIGGER bind_creator_character_version BEFORE INSERT ON experience.chat_history FOR EACH ROW EXECUTE FUNCTION experience.bind_creator_character_version();
CREATE TRIGGER trg_refresh_chat_session_stats_from_history AFTER INSERT OR UPDATE OF assistant_reply, status ON experience.chat_history FOR EACH ROW WHEN ((new.session_id IS NOT NULL)) EXECUTE FUNCTION experience.tf_refresh_chat_session_stats_from_history();

-- ── 文本后处理版本与选项槽位守卫（chat_history 的 BEFORE 触发器；只有开轮包装函数能写这两列）──

CREATE TABLE app_core.text_postprocess_versions (
  version integer NOT NULL,
  source jsonb NOT NULL,
  schema_version integer NOT NULL,
  policy_version integer NOT NULL,
  published_at timestamp with time zone NOT NULL,
  artifact jsonb,
  CONSTRAINT text_postprocess_versions_pkey PRIMARY KEY (version),
  CONSTRAINT text_postprocess_versions_version_check CHECK ((version > 0)),
  CONSTRAINT text_postprocess_versions_schema_version_check CHECK ((schema_version > 0)),
  CONSTRAINT text_postprocess_versions_policy_version_check CHECK ((policy_version > 0)),
  CONSTRAINT text_postprocess_versions_source_object_check CHECK ((jsonb_typeof(source) = 'object'::text))
);
ALTER TABLE experience.chat_history
  ADD CONSTRAINT chat_history_postprocess_version_fkey FOREIGN KEY (postprocess_version) REFERENCES app_core.text_postprocess_versions(version) ON DELETE RESTRICT;

CREATE OR REPLACE FUNCTION experience.text_postprocess_bind_enter()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  CREATE TEMP TABLE IF NOT EXISTS text_postprocess_bind_guard (
    id integer PRIMARY KEY
  ) ON COMMIT DROP;
  INSERT INTO pg_temp.text_postprocess_bind_guard (id)
  VALUES (1)
  ON CONFLICT (id) DO NOTHING;
END;
$function$;

CREATE OR REPLACE FUNCTION experience.text_postprocess_bind_ok()
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  v_owner name;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(p.proowner)
    INTO v_owner
  FROM pg_catalog.pg_proc AS p
  WHERE p.oid = 'experience.text_postprocess_bind_enter()'::regprocedure;
  RETURN current_user IS NOT DISTINCT FROM v_owner
    AND to_regclass('pg_temp.text_postprocess_bind_guard') IS NOT NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION experience.instruction_slot_mode_bind_enter()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  CREATE TEMP TABLE IF NOT EXISTS instruction_slot_mode_bind_guard (id integer PRIMARY KEY) ON COMMIT DROP;
  INSERT INTO pg_temp.instruction_slot_mode_bind_guard (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
END;
$function$;

CREATE OR REPLACE FUNCTION experience.instruction_slot_mode_bind_ok()
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE v_owner name;
BEGIN
  SELECT pg_catalog.pg_get_userbyid(proc.proowner) INTO v_owner
  FROM pg_catalog.pg_proc AS proc
  WHERE proc.oid = 'experience.instruction_slot_mode_bind_enter()'::regprocedure;
  RETURN current_user IS NOT DISTINCT FROM v_owner
    AND to_regclass('pg_temp.instruction_slot_mode_bind_guard') IS NOT NULL;
END;
$function$;

CREATE OR REPLACE FUNCTION experience.guard_chat_history_postprocess_version()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF TG_OP = 'UPDATE'
     AND NEW.postprocess_version IS NOT DISTINCT FROM OLD.postprocess_version THEN
    RETURN NEW;
  END IF;
  -- 旧 RPC 仍要能插入 NULL；但已经绑定的版本不能被普通 UPDATE 清空。
  IF TG_OP = 'INSERT' AND NEW.postprocess_version IS NULL THEN
    RETURN NEW;
  END IF;
  IF NOT experience.text_postprocess_bind_ok() THEN
    RAISE EXCEPTION 'forbidden: postprocess_version is only written by the start wrapper'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION experience.guard_chat_history_instruction_slot_modes()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
BEGIN
  IF TG_OP = 'INSERT'
     AND NEW.choice_rules_mode IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE'
     AND NEW.choice_rules_mode IS NOT DISTINCT FROM OLD.choice_rules_mode THEN
    RETURN NEW;
  END IF;
  IF NOT experience.instruction_slot_mode_bind_ok() THEN
    RAISE EXCEPTION 'forbidden: instruction slot modes are only written by the current-postprocess start wrappers'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE TRIGGER trg_guard_chat_history_postprocess_version BEFORE INSERT OR UPDATE OF postprocess_version ON experience.chat_history FOR EACH ROW EXECUTE FUNCTION experience.guard_chat_history_postprocess_version();
CREATE TRIGGER trg_guard_chat_history_instruction_slot_modes BEFORE INSERT OR UPDATE OF choice_rules_mode ON experience.chat_history FOR EACH ROW EXECUTE FUNCTION experience.guard_chat_history_instruction_slot_modes();
REVOKE ALL ON FUNCTION experience.text_postprocess_bind_enter(), experience.instruction_slot_mode_bind_enter() FROM PUBLIC;

-- ── 聊天页展示读取（分页函数 list_chat_message_page 及其依赖的两个视图）────────────

CREATE TABLE experience.chat_history_display_metadata (
  history_id uuid NOT NULL,
  request_id text,
  opening_message text,
  CONSTRAINT chat_history_display_metadata_pkey PRIMARY KEY (history_id),
  CONSTRAINT chat_history_display_metadata_history_fkey FOREIGN KEY (history_id) REFERENCES experience.chat_history(id) ON DELETE CASCADE
);
ALTER TABLE experience.chat_generation_requests ADD COLUMN first_token_preview jsonb;

CREATE VIEW experience.chat_history_display AS
 SELECT h.id,
    h.user_id,
    h.model,
    h.user_input,
    h.assistant_reply,
    h.character_id,
    h.status,
    uc.charged_credits AS deduction_rate,
    h.created_at,
    h.llm_finish_reason,
    h.llm_charge_id,
    h.session_id,
    h.turn_index,
    h.revision,
    h.postprocess_version,
    h.rich_reply_metadata,
    r.first_token_preview,
    m.request_id AS display_request_id,
    m.opening_message AS display_opening_message
   FROM (((experience.chat_history h
     LEFT JOIN experience.chat_history_display_metadata m ON ((m.history_id = h.id)))
     LEFT JOIN experience.chat_generation_requests r ON ((r.chat_history_id = h.id)))
     LEFT JOIN billing.usage_charges uc ON ((uc.id = h.llm_charge_id)));

CREATE VIEW experience.session_chat_display AS
 SELECT h.id,
    h.user_id,
    h.model,
        CASE
            WHEN u.deleted THEN ''::text
            ELSE COALESCE(u.content, h.user_input)
        END AS user_input,
        CASE
            WHEN a.deleted THEN NULL::text
            ELSE COALESCE(a.content, h.assistant_reply)
        END AS assistant_reply,
    h.character_id,
    h.status,
    h.deduction_rate,
    h.created_at,
    h.llm_finish_reason,
    h.llm_charge_id,
    h.session_id,
    h.turn_index,
    h.revision,
    h.postprocess_version,
    h.rich_reply_metadata,
    h.first_token_preview,
    false AS is_inherited,
    (EXISTS ( SELECT 1
           FROM experience.chat_message_likes l
          WHERE ((l.session_id = h.session_id) AND (l.message_id = h.id)))) AS liked,
    COALESCE(u.deleted, false) AS user_deleted,
    COALESCE(a.deleted, false) AS assistant_deleted,
    COALESCE(u.version, 0) AS user_edit_version,
    COALESCE(a.version, 0) AS assistant_edit_version,
    h.display_request_id,
    h.display_opening_message
   FROM ((experience.chat_history_display h
     LEFT JOIN experience.chat_message_overrides u ON (((u.session_id = h.session_id) AND (u.message_id = h.id) AND (u.role = 'user'::text))))
     LEFT JOIN experience.chat_message_overrides a ON (((a.session_id = h.session_id) AND (a.message_id = h.id) AND (a.role = 'assistant'::text))))
  WHERE ((h.session_id IS NOT NULL) AND (h.turn_index IS NOT NULL) AND (h.revision IS NOT NULL) AND (NOT (EXISTS ( SELECT 1
           FROM experience.chat_history newer
          WHERE ((newer.session_id = h.session_id) AND (newer.turn_index = h.turn_index) AND (newer.revision > h.revision))))))
UNION ALL
 SELECT h.id,
    s.user_id,
    h.model,
        CASE
            WHEN u.deleted THEN ''::text
            ELSE COALESCE(u.content, h.user_input)
        END AS user_input,
        CASE
            WHEN a.deleted THEN NULL::text
            ELSE COALESCE(a.content, h.assistant_reply)
        END AS assistant_reply,
    s.character_id,
    h.status,
    NULL::numeric AS deduction_rate,
    h.created_at,
    h.llm_finish_reason,
    NULL::uuid AS llm_charge_id,
    b.session_id,
    b.turn_index,
    h.revision,
    h.postprocess_version,
    h.rich_reply_metadata,
    NULL::jsonb AS first_token_preview,
    true AS is_inherited,
    (EXISTS ( SELECT 1
           FROM experience.chat_message_likes l
          WHERE ((l.session_id = b.session_id) AND (l.message_id = h.id)))) AS liked,
    COALESCE(u.deleted, false) AS user_deleted,
    COALESCE(a.deleted, false) AS assistant_deleted,
    COALESCE(u.version, 0) AS user_edit_version,
    COALESCE(a.version, 0) AS assistant_edit_version,
    NULL::text AS display_request_id,
    h.display_opening_message
   FROM ((((experience.chat_branch_turns b
     JOIN experience.chat_sessions s ON ((s.id = b.session_id)))
     JOIN experience.chat_history_display h ON (((h.id = b.source_history_id) AND (h.user_id = s.user_id) AND (h.character_id = s.character_id))))
     LEFT JOIN experience.chat_message_overrides u ON (((u.session_id = b.session_id) AND (u.message_id = h.id) AND (u.role = 'user'::text))))
     LEFT JOIN experience.chat_message_overrides a ON (((a.session_id = b.session_id) AND (a.message_id = h.id) AND (a.role = 'assistant'::text))))
  WHERE (NOT (EXISTS ( SELECT 1
           FROM experience.chat_history own
          WHERE ((own.session_id = b.session_id) AND (own.turn_index = b.turn_index)))));

CREATE OR REPLACE FUNCTION experience.list_chat_message_page(p_user_id uuid, p_session_id uuid, p_before_turn_index integer DEFAULT NULL::integer, p_turn_limit integer DEFAULT 25)
 RETURNS SETOF experience.session_chat_display
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE owner_id uuid; character uuid;
BEGIN
 IF p_user_id IS NULL OR p_session_id IS NULL OR p_turn_limit IS NULL OR p_turn_limit<1 OR p_turn_limit>100
   OR (p_before_turn_index IS NOT NULL AND p_before_turn_index<0) THEN
   RAISE EXCEPTION 'invalid chat page arguments' USING ERRCODE='22023';
 END IF;
 SELECT user_id,character_id INTO owner_id,character FROM experience.chat_sessions
 WHERE id=p_session_id AND user_id=p_user_id AND deleted_at IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'chat session not found' USING ERRCODE='P0002'; END IF;

 RETURN QUERY
 WITH own_turns AS MATERIALIZED (
   SELECT ch.turn_index FROM experience.chat_history ch
   WHERE ch.session_id=p_session_id AND ch.turn_index IS NOT NULL AND ch.revision IS NOT NULL
     AND ch.turn_index<=COALESCE(p_before_turn_index-1,2147483647)
   GROUP BY ch.turn_index ORDER BY ch.turn_index DESC LIMIT p_turn_limit+1
 ), own_keys AS (
   SELECT latest.id,t.turn_index,false AS inherited FROM own_turns t
   CROSS JOIN LATERAL (SELECT ch.id FROM experience.chat_history ch
     WHERE ch.session_id=p_session_id AND ch.turn_index=t.turn_index AND ch.revision IS NOT NULL
     ORDER BY ch.revision DESC LIMIT 1) latest
 ), branch_keys AS (
   SELECT b.source_history_id AS id,b.turn_index,true AS inherited FROM experience.chat_branch_turns b
   JOIN experience.chat_history source ON source.id=b.source_history_id
     AND source.user_id=owner_id AND source.character_id=character
   WHERE b.session_id=p_session_id AND b.turn_index<=COALESCE(p_before_turn_index-1,2147483647)
     AND NOT EXISTS(SELECT 1 FROM experience.chat_history own
       WHERE own.session_id=p_session_id AND own.turn_index=b.turn_index)
   ORDER BY b.turn_index DESC LIMIT p_turn_limit+1
 ), page_keys AS MATERIALIZED (
   SELECT * FROM (SELECT * FROM own_keys UNION ALL SELECT * FROM branch_keys) candidates
   ORDER BY turn_index DESC LIMIT p_turn_limit+1
 )
 SELECT h.id,CASE WHEN k.inherited THEN owner_id ELSE h.user_id END,h.model,
   CASE WHEN u.deleted THEN '' ELSE COALESCE(u.content,h.user_input) END,
   CASE WHEN a.deleted THEN NULL ELSE COALESCE(a.content,h.assistant_reply) END,
   CASE WHEN k.inherited THEN character ELSE h.character_id END,h.status,
   CASE WHEN k.inherited THEN NULL::numeric ELSE h.deduction_rate END,h.created_at,h.llm_finish_reason,
   CASE WHEN k.inherited THEN NULL::uuid ELSE h.llm_charge_id END,p_session_id,k.turn_index,h.revision,
   h.postprocess_version,h.rich_reply_metadata,CASE WHEN k.inherited THEN NULL::jsonb ELSE h.first_token_preview END,
   k.inherited,EXISTS(SELECT 1 FROM experience.chat_message_likes l WHERE l.session_id=p_session_id AND l.message_id=h.id),
   COALESCE(u.deleted,false),COALESCE(a.deleted,false),COALESCE(u.version,0),COALESCE(a.version,0),
   CASE WHEN k.inherited THEN NULL::text ELSE h.display_request_id END,h.display_opening_message
 FROM page_keys k JOIN experience.chat_history_display h ON h.id=k.id
 LEFT JOIN experience.chat_message_overrides u ON u.session_id=p_session_id AND u.message_id=h.id AND u.role='user'
 LEFT JOIN experience.chat_message_overrides a ON a.session_id=p_session_id AND a.message_id=h.id AND a.role='assistant'
 ORDER BY k.turn_index DESC;
END;
$function$;
REVOKE ALL ON FUNCTION experience.list_chat_message_page(uuid,uuid,integer,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION experience.list_chat_message_page(uuid,uuid,integer,integer) TO service_role;

-- ── 权限与 RLS（照生产：函数只给 service_role 执行；表开 RLS、无策略）──────────

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname || '.' || p.proname IN (
      'app_core.can_use_character', 'app_core.can_discover_character', 'app_core.read_character_runtime',
      'app_core.read_session_character_version', 'app_core.read_session_character_runtime',
      'app_core.save_user_persona', 'app_core.delete_user_persona', 'app_core.get_character_prompt_settings',
      'experience.fork_chat_session', 'experience.get_chat_status', 'experience.get_chat_memory',
      'experience.list_chat_session_groups', 'experience.chat_folder_summary', 'features.touch_user_mark')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon, authenticated', r.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', r.sig);
  END LOOP;
END $$;

ALTER TABLE app_core.character_access_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_core.user_character_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_core.user_personas ENABLE ROW LEVEL SECURITY;
ALTER TABLE app_core.user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE experience.chat_branch_turns ENABLE ROW LEVEL SECURITY;
ALTER TABLE experience.chat_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE experience.chat_memory_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE experience.chat_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE experience.chat_status_snapshots ENABLE ROW LEVEL SECURITY;
ALTER TABLE experience.story_memories ENABLE ROW LEVEL SECURITY;
ALTER TABLE features.user_marks ENABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA app_core, experience, features TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON app_core.characters, app_core.user_preferences,
  experience.chat_sessions, experience.chat_history TO service_role;
GRANT SELECT, INSERT, UPDATE ON app_core.user_character_preferences TO service_role;
GRANT SELECT ON app_core.user_personas, experience.session_chat_history, features.user_marks TO service_role;
