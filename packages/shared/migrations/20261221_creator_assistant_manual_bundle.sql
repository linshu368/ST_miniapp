-- Domain: admin（运营托管配置：新增写卡助手《秘境角色卡创作手册》热发布包 key）
--
-- 做什么 / 为什么：
--   将写卡助手的《秘境角色卡创作手册》（manifest.json、全部 Markdown 文档、系统提示词与 SVG 图解）
--   接入运营平台托管配置 `creator_assistant_manual_bundle`（JSON 包），
--   支持通过 `pnpm admin creator-manual diff / publish / rollback` 热发布、对比差异与一键回滚，
--   无需再为纯手册迭代开 PR 与重启 Railway 后端（注：若运营平台另行发布了 `creator_assistant_prompt`，
--   聊天时仍优先使用该独立提示词配置）。
--   依据 docs/db/CONTRACT.md §3.4，仅向 admin.managed_config_keys 登记元数据行，不改通用校验函数。
--
-- 前置：
--   依赖 20261211_managed_config_key_validators.sql。
--
-- 执行：
--   TEST → 生产（需确认）。无表结构改动、无长锁；代码先于或晚于迁移发布均可兼容（未发布配置时后端回退代码内置手册）。
--
-- 回滚（另写迁移，不改本文件）：
--   UPDATE admin.managed_config_keys
--     SET retired_at = now(), value_kind = NULL, max_text_chars = NULL, validator = NULL
--     WHERE config_key = 'creator_assistant_manual_bundle';
--   DELETE FROM app_core.runtime_config
--     WHERE key = 'creator_assistant_manual_bundle';
--
-- 验证：
--   pnpm lint:migrations && pnpm lint:db-contract；事务内自检合法 JSON 通过，NULL / null / text_value 均报 22023。

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $preflight$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'admin'
      AND table_name = 'managed_config_keys'
      AND column_name = 'max_text_chars'
  ) THEN
    RAISE EXCEPTION 'creator_assistant_manual_bundle: missing prerequisite migration 20261211_managed_config_key_validators.sql';
  END IF;
END
$preflight$;

INSERT INTO admin.managed_config_keys (
  config_key,
  managed_via,
  value_kind,
  max_text_chars,
  validator,
  note
)
VALUES (
  'creator_assistant_manual_bundle',
  'operations_config',
  'json',
  NULL,
  NULL,
  '写卡助手《秘境角色卡创作手册》热发布完整包（manifest.json、Markdown 文档、提示词与 SVG 图解），由 pnpm admin creator-manual publish 发布'
)
ON CONFLICT (config_key) DO UPDATE
SET managed_via = EXCLUDED.managed_via,
    retired_at = NULL,
    value_kind = EXCLUDED.value_kind,
    max_text_chars = EXCLUDED.max_text_chars,
    validator = EXCLUDED.validator,
    note = EXCLUDED.note;

DO $verify$
BEGIN
  PERFORM admin.validate_managed_config_value(
    'creator_assistant_manual_bundle',
    '{"schema_version":1,"updated_at":"2026-12-21","files":{"manifest.json":"{}","README.md":"# ok"}}'::jsonb,
    NULL
  );

  BEGIN
    PERFORM admin.validate_managed_config_value('creator_assistant_manual_bundle', NULL, NULL);
    RAISE EXCEPTION 'creator_assistant_manual_bundle: NULL jsonb accepted';
  EXCEPTION WHEN sqlstate '22023' THEN NULL;
  END;

  BEGIN
    PERFORM admin.validate_managed_config_value('creator_assistant_manual_bundle', 'null'::jsonb, NULL);
    RAISE EXCEPTION 'creator_assistant_manual_bundle: json null accepted';
  EXCEPTION WHEN sqlstate '22023' THEN NULL;
  END;

  BEGIN
    PERFORM admin.validate_managed_config_value('creator_assistant_manual_bundle', '{}'::jsonb, 'text');
    RAISE EXCEPTION 'creator_assistant_manual_bundle: text_value accepted';
  EXCEPTION WHEN sqlstate '22023' THEN NULL;
  END;
END
$verify$;

COMMIT;
