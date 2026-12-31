-- Domain: admin（运营托管配置：新增「MOD 公开检查」开关 key）
--
-- 大世界卡 MOD 公开前会拦涉及未成年人的色情内容。运营要换成自己的检查时，在运营平台关掉这一道。
-- 只向 admin.managed_config_keys 登记一行，不改表结构、不改已有数据、不写配置值；没发布过就是开着。
--
-- 前置：20261211_managed_config_key_validators.sql。
-- 发布：TEST → 生产；先迁移再部署后端、运营平台。
-- 重跑：ON CONFLICT 覆盖为同样的值。
-- 验证：事务内自检。
-- 回滚（另写迁移）：UPDATE admin.managed_config_keys SET retired_at = now(), value_kind = NULL,
--   max_text_chars = NULL, validator = NULL WHERE config_key = 'card_mod_config';
--   DELETE FROM app_core.runtime_config WHERE key = 'card_mod_config';

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION admin.validate_card_mod_config(p_value jsonb, p_text_value text)
RETURNS void
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog'
AS $fn$
BEGIN
  IF p_text_value IS NOT NULL
     OR jsonb_typeof(p_value) IS DISTINCT FROM 'object'
     OR jsonb_typeof(p_value->'public_review_enabled') IS DISTINCT FROM 'boolean'
     OR p_value - 'public_review_enabled' <> '{}'::jsonb THEN
    RAISE EXCEPTION 'card_mod_config: public_review_enabled must be a boolean' USING ERRCODE = '22023';
  END IF;
END
$fn$;
REVOKE ALL ON FUNCTION admin.validate_card_mod_config(jsonb, text) FROM PUBLIC;

INSERT INTO admin.managed_config_keys (config_key, managed_via, value_kind, max_text_chars, validator, note)
VALUES
  ('card_mod_config', 'operations_config', 'json', NULL, 'admin.validate_card_mod_config(jsonb,text)',
   '大世界卡 MOD：公开前的未成年人内容检查开关；没有发布时是开着')
ON CONFLICT (config_key) DO UPDATE
SET managed_via = EXCLUDED.managed_via, retired_at = NULL, value_kind = EXCLUDED.value_kind,
    max_text_chars = EXCLUDED.max_text_chars, validator = EXCLUDED.validator, note = EXCLUDED.note;

DO $verify$
BEGIN
  PERFORM admin.validate_managed_config_value('card_mod_config', '{"public_review_enabled": true}'::jsonb, NULL);
  BEGIN
    PERFORM admin.validate_managed_config_value('card_mod_config', '{"public_review_enabled": "false"}'::jsonb, NULL);
    RAISE EXCEPTION 'card_mod_config: bad value accepted';
  EXCEPTION WHEN sqlstate '22023' THEN NULL;
  END;
END
$verify$;

COMMIT;
