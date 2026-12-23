-- Domain: admin（运营托管配置：新增对话页生图「改画面」提示词 key）
--
-- 玩家看过图后写一句话重画时，单独用一份提示词把这句话展开成画面词，和「写画面词」分开调。
-- 只向 admin.managed_config_keys 登记一行，不改表结构、不改已有数据、无长锁。
--
-- 前置：20261222_chat_reply_images.sql（同功能的另外三个 key）。
-- 发布：TEST → 生产；先迁移再部署后端、运营平台。没有发布这份提示词时，后端按原来的写法重画。
-- 重跑：ON CONFLICT 覆盖为同样的值。
-- 验证：事务内自检正常文本通过、空白文本报 22023。
-- 回滚（另写迁移）：UPDATE admin.managed_config_keys SET retired_at = now(), value_kind = NULL,
--   max_text_chars = NULL, validator = NULL WHERE config_key = 'chat_image_redraw_prompt';
--   DELETE FROM app_core.runtime_config WHERE key = 'chat_image_redraw_prompt';

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $preflight$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM admin.managed_config_keys WHERE config_key = 'chat_image_writer_prompt') THEN
    RAISE EXCEPTION 'chat_image_redraw_prompt: missing prerequisite migration 20261222_chat_reply_images.sql';
  END IF;
END
$preflight$;

INSERT INTO admin.managed_config_keys (config_key, managed_via, value_kind, max_text_chars, validator, note)
VALUES
  ('chat_image_redraw_prompt', 'operations_config', 'text', 12000, NULL,
   '对话页生图：「改画面」提示词，接在写画面词后面；没有发布时按写画面词里的规则重画')
ON CONFLICT (config_key) DO UPDATE
SET managed_via = EXCLUDED.managed_via, retired_at = NULL, value_kind = EXCLUDED.value_kind,
    max_text_chars = EXCLUDED.max_text_chars, validator = EXCLUDED.validator, note = EXCLUDED.note;

DO $verify$
BEGIN
  PERFORM admin.validate_managed_config_value('chat_image_redraw_prompt', NULL, '这次是改画面。');
  BEGIN
    PERFORM admin.validate_managed_config_value('chat_image_redraw_prompt', NULL, U&'\3000 ');
    RAISE EXCEPTION 'chat_image_redraw_prompt: blank text accepted';
  EXCEPTION WHEN sqlstate '22023' THEN NULL;
  END;
END
$verify$;

COMMIT;
