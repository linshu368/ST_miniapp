-- Domain: admin（运营托管配置：新增状态栏 AI 设计师 System Prompt key）
--
-- 做什么 / 为什么：
--   将状态栏 AI 设计师（创作者建卡、玩家工具箱、运营批量生成共用）的 System Prompt
--   接入运营平台托管配置 `creator_status_bar_prompt`（纯文本，UTF-16 上限 20000 字符），
--   支持运营直接通过网页后台或 mijing-admin CLI 草稿、diff、发布与回滚。
--   依据 docs/db/CONTRACT.md §3.4，仅向 admin.managed_config_keys 登记元数据行，不改通用校验函数。
--
-- 前置：
--   依赖 20261211_managed_config_key_validators.sql（admin.managed_config_keys 具备
--   value_kind / max_text_chars / validator 三列，且 admin.validate_managed_config_value 已改为表驱动分发）。
--
-- 执行：
--   TEST → 生产（需确认）。无表结构改动、无长锁；代码先于或晚于迁移发布均可兼容（未发布配置时后端回退代码默认模板）。
--
-- 回滚（另写迁移，不改本文件）：
--   UPDATE admin.managed_config_keys
--     SET retired_at = now(), value_kind = NULL, max_text_chars = NULL, validator = NULL
--     WHERE config_key = 'creator_status_bar_prompt';
--   DELETE FROM app_core.runtime_config WHERE key = 'creator_status_bar_prompt';
--
-- 验证：
--   pnpm lint:migrations && pnpm lint:db-contract；事务内通过 admin.validate_managed_config_value 自检合法/空白/JSON/超长与 UTF-16 边界。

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
    RAISE EXCEPTION 'creator_status_bar_prompt: missing prerequisite migration 20261211_managed_config_key_validators.sql';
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
  'creator_status_bar_prompt',
  'operations_config',
  'text',
  20000,
  NULL,
  '状态栏 AI 设计师 System Prompt（创作者建卡、玩家工具箱、运营批量生成共用）：纯文本，JSON 输出协议与结构/语义校验由代码固定'
)
ON CONFLICT (config_key) DO UPDATE
SET managed_via = EXCLUDED.managed_via,
    retired_at = NULL,
    value_kind = EXCLUDED.value_kind,
    max_text_chars = EXCLUDED.max_text_chars,
    validator = EXCLUDED.validator,
    note = EXCLUDED.note;

-- 事务内自检：合法文本通过；空白、JSON、超长（含代理对 UTF-16 边界）均报 22023
DO $verify$
BEGIN
  PERFORM admin.validate_managed_config_value(
    'creator_status_bar_prompt',
    NULL,
    '你是角色卡的状态栏设计师。'
  );

  BEGIN
    PERFORM admin.validate_managed_config_value('creator_status_bar_prompt', NULL, U&'\3000 ');
    RAISE EXCEPTION 'creator_status_bar_prompt: blank text accepted';
  EXCEPTION WHEN sqlstate '22023' THEN NULL;
  END;

  BEGIN
    PERFORM admin.validate_managed_config_value('creator_status_bar_prompt', '{}'::jsonb, NULL);
    RAISE EXCEPTION 'creator_status_bar_prompt: json value accepted';
  EXCEPTION WHEN sqlstate '22023' THEN NULL;
  END;

  BEGIN
    PERFORM admin.validate_managed_config_value(
      'creator_status_bar_prompt',
      NULL,
      repeat('栏', 20001)
    );
    RAISE EXCEPTION 'creator_status_bar_prompt: over-long text accepted';
  EXCEPTION WHEN sqlstate '22023' THEN NULL;
  END;

  BEGIN
    PERFORM admin.validate_managed_config_value(
      'creator_status_bar_prompt',
      NULL,
      repeat(U&'\+01F600', 10001)
    );
    RAISE EXCEPTION 'creator_status_bar_prompt: over-long UTF-16 emoji text accepted';
  EXCEPTION WHEN sqlstate '22023' THEN NULL;
  END;
END
$verify$;

COMMIT;
