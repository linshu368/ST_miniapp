-- Domain: experience（对话列表的最近一句）
--
-- 做什么：chat_sessions.last_message_preview 改取玩家看得见的文字，去掉注释、样式块和 HTML 标签；没有 `<` 的回复结果不变。
--   顺带把大世界卡已有对话里露出来的标签重算一次。
-- 为什么：大世界卡的作者常让模型先在 `<!-- -->` 里打草稿，正文也写成 HTML，列表里会露出 `<!--<think>…`。
-- 前置：20261102_chat_message_overrides.sql、20261228_advanced_cards.sql。
-- 执行：TEST → 生产；和应用发布先后无关。函数原文对不上就整份中止，可重跑。
-- 回滚：同样的写法换回原文，再删 experience.chat_preview_text。
-- 验证：bash scripts/test-chat-preview-migration.sh
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

-- 只看前 6000 字：草稿一般几百字，正文开头够用，不为长回复多花时间
CREATE OR REPLACE FUNCTION experience.chat_preview_text(p_text text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path TO 'pg_catalog' AS $$
  SELECT CASE WHEN position('<' IN p_text) = 0 THEN p_text ELSE
    btrim(regexp_replace(regexp_replace(regexp_replace(
      left(p_text, 6000),
      '<!--.*?(?:-->|$)', ' ', 'g'),
      '<style[ >].*?(?:</style>|$)', ' ', 'gi'),
      '</?[a-z][^<>]*(?:>|$)', ' ', 'gi'), E' \t\r\n')
  END
$$;
REVOKE ALL ON FUNCTION experience.chat_preview_text(text) FROM PUBLIC;

DO $$
DECLARE
  v_change record;
  v_def text;
  v_hits integer;
BEGIN
  FOR v_change IN SELECT * FROM (VALUES
    ('experience.tf_refresh_chat_session_stats_from_history()',
     $a$COALESCE(NULLIF(assistant_reply, ''), user_input)$a$,
     $b$COALESCE(NULLIF(experience.chat_preview_text(assistant_reply), ''), user_input)$b$),
    ('experience.change_chat_message(uuid,uuid,uuid,text,text,integer,text)',
     $a$CASE WHEN NOT assistant_deleted AND COALESCE(assistant_reply,'')<>'' THEN assistant_reply ELSE user_input END$a$,
     $b$CASE WHEN NOT assistant_deleted AND COALESCE(experience.chat_preview_text(assistant_reply),'')<>'' THEN experience.chat_preview_text(assistant_reply) ELSE user_input END$b$)
  ) AS t(fn, v_from, v_to)
  LOOP
    v_def := replace(pg_get_functiondef(v_change.fn::regprocedure), E'\r', '');
    CONTINUE WHEN position(v_change.v_to IN v_def) > 0;  -- 已改（重跑）
    v_hits := (length(v_def) - length(replace(v_def, v_change.v_from, ''))) / length(v_change.v_from);
    IF v_hits <> 1 THEN
      RAISE EXCEPTION 'chat preview: expected exactly one match in %, found %; refusing to rewrite', v_change.fn, v_hits;
    END IF;
    EXECUTE replace(v_def, v_change.v_from, v_change.v_to);
  END LOOP;
END
$$;

UPDATE experience.chat_sessions s
SET last_message_preview = (
  SELECT left(btrim(regexp_replace(COALESCE(NULLIF(experience.chat_preview_text(assistant_reply), ''), user_input), '\s+', ' ', 'g')), 120)
  FROM experience.session_chat_history
  WHERE session_id = s.id AND (NOT user_deleted OR NOT assistant_deleted)
  ORDER BY turn_index DESC LIMIT 1)
WHERE s.last_message_preview LIKE '%<%'
  AND EXISTS (SELECT 1 FROM app_core.advanced_card_drafts d WHERE d.character_id = s.character_id);

COMMIT;
