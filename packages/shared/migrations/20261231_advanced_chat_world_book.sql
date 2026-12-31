-- Domain: experience（大世界卡：玩家给这段对话单独加的世界书）
-- 设计：.trellis/tasks/12-28-advanced-card/design.md §2.5。
--
-- 做什么：
--   1. 新表 experience.advanced_chat_world_books：一段对话最多一行，条目整份存。没有行 = 没加过。
--      不并进 advanced_chat_settings：在跑的旧后端按固定的列严格校验那一整行，加列会让所有大世界卡对话打不开；
--      条目也比其余设置大得多，存一项模型参数时不该连它一起重写。
--   2. 唯一写入口 experience.save_advanced_chat_world_book。
--   3. 开分支时和其余设置一起带过去（与春水一致）。
-- 前置：20261228_advanced_chat_settings.sql。
-- 执行：TEST → 生产；先库后码，新后端读对话时会连这张表。只加不改旧数据。
-- 回滚：先回滚后端，再把 inherit_advanced_chat_settings 换回 20261228_advanced_chat_settings.sql 里的原文，然后
--   DROP FUNCTION experience.save_advanced_chat_world_book(uuid,uuid,jsonb); DROP TABLE experience.advanced_chat_world_books;
-- 验证：bash scripts/test-advanced-card-migration.sh
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

CREATE TABLE experience.advanced_chat_world_books (
  session_id uuid NOT NULL,
  entries_detail jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT advanced_chat_world_books_pkey PRIMARY KEY (session_id),
  CONSTRAINT advanced_chat_world_books_session_fkey FOREIGN KEY (session_id)
    REFERENCES experience.chat_sessions(id) ON DELETE CASCADE,
  CONSTRAINT advanced_chat_world_books_entries_check CHECK (
    jsonb_typeof(entries_detail) = 'array' AND char_length(entries_detail::text) <= 300000)
);
COMMENT ON TABLE experience.advanced_chat_world_books IS
  '大世界卡对话里玩家自己加的世界书，一段对话最多一行，没有行就只用卡里的。只由 experience.save_advanced_chat_world_book 写，开分支时一起复制。';
COMMENT ON COLUMN experience.advanced_chat_world_books.entries_detail IS
  '条目数组，结构同卡的 world_book（AdvancedWorldBookEntry）；拼提示词时接在卡的条目后面，再一起按顺序数字排。';
ALTER TABLE experience.advanced_chat_world_books ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON experience.advanced_chat_world_books FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON experience.advanced_chat_world_books TO service_role;

CREATE FUNCTION experience.save_advanced_chat_world_book(p_user_id uuid, p_session_id uuid, p_entries jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $fn$
BEGIN
  IF jsonb_typeof(p_entries) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'invalid advanced chat world book' USING ERRCODE = '22023';
  END IF;
  -- 和 save_advanced_chat_settings 锁同一行：两次保存排队，不会互相盖掉
  PERFORM 1 FROM experience.chat_sessions s
    JOIN app_core.character_creations cr ON cr.character_id = s.character_id AND cr.card_format = 'advanced'
   WHERE s.id = p_session_id AND s.user_id = p_user_id AND s.deleted_at IS NULL
     FOR UPDATE OF s;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'chat session not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_entries = '[]'::jsonb THEN
    DELETE FROM experience.advanced_chat_world_books WHERE session_id = p_session_id;
  ELSE
    INSERT INTO experience.advanced_chat_world_books (session_id, entries_detail) VALUES (p_session_id, p_entries)
    ON CONFLICT (session_id) DO UPDATE SET entries_detail = excluded.entries_detail, updated_at = now();
  END IF;
  RETURN p_entries;
END
$fn$;
COMMENT ON FUNCTION experience.save_advanced_chat_world_book(uuid, uuid, jsonb) IS
  '整份替换这段对话的世界书，空数组就是清空。只认自己的、没删除的大世界卡对话。';
REVOKE ALL ON FUNCTION experience.save_advanced_chat_world_book(uuid, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION experience.save_advanced_chat_world_book(uuid, uuid, jsonb) TO service_role;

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
  RETURN NULL;
END
$fn$;

COMMIT;
