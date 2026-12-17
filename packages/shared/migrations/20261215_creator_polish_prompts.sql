-- Domain: admin（运营托管配置：新增角色卡背景与开场白润色 System Prompt key）
--
-- 做什么 / 为什么：
--   将角色卡建卡页的「背景润色」与「开场白润色」完整 System Prompt 分别接入运营平台托管配置
--   `creator_polish_background_prompt` 与 `creator_polish_opening_prompt`（均为纯文本，UTF-16 上限 20000 字符），
--   支持运营直接通过网页后台或 mijing-admin CLI 独立调试、发布与回滚。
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
--     WHERE config_key IN ('creator_polish_background_prompt', 'creator_polish_opening_prompt');
--   DELETE FROM app_core.runtime_config
--     WHERE key IN ('creator_polish_background_prompt', 'creator_polish_opening_prompt');
--
-- 验证：
--   pnpm lint:migrations && pnpm lint:db-contract；事务内对两个 key 逐一自检合法/空白/JSON/超长与 UTF-16 边界。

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
    RAISE EXCEPTION 'creator_polish_prompts: missing prerequisite migration 20261211_managed_config_key_validators.sql';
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
VALUES
  (
    'creator_polish_background_prompt',
    'operations_config',
    'text',
    20000,
    NULL,
    '角色卡建卡「背景」AI 润色完整 System Prompt（首发与兜底共用）：纯文本，草稿与导入文件拼接结构由代码固定'
  ),
  (
    'creator_polish_opening_prompt',
    'operations_config',
    'text',
    20000,
    NULL,
    '角色卡建卡「开场白」AI 润色完整 System Prompt（首发与兜底共用）：纯文本，草稿与导入文件拼接结构由代码固定'
  )
ON CONFLICT (config_key) DO UPDATE
SET managed_via = EXCLUDED.managed_via,
    retired_at = NULL,
    value_kind = EXCLUDED.value_kind,
    max_text_chars = EXCLUDED.max_text_chars,
    validator = EXCLUDED.validator,
    note = EXCLUDED.note;

-- 事务内自检：两个 key 各自满足合法文本通过；空白、JSON、超长（含代理对 UTF-16 边界）均报 22023
DO $verify$
DECLARE
  v_key text;
BEGIN
  FOREACH v_key IN ARRAY ARRAY[
    'creator_polish_background_prompt',
    'creator_polish_opening_prompt'
  ]
  LOOP
    PERFORM admin.validate_managed_config_value(v_key, NULL, '你是角色卡创作编辑。');

    BEGIN
      PERFORM admin.validate_managed_config_value(v_key, NULL, U&'\3000 ');
      RAISE EXCEPTION '%: blank text accepted', v_key;
    EXCEPTION WHEN sqlstate '22023' THEN NULL;
    END;

    BEGIN
      PERFORM admin.validate_managed_config_value(v_key, '{}'::jsonb, NULL);
      RAISE EXCEPTION '%: json value accepted', v_key;
    EXCEPTION WHEN sqlstate '22023' THEN NULL;
    END;

    BEGIN
      PERFORM admin.validate_managed_config_value(v_key, NULL, repeat('润', 20001));
      RAISE EXCEPTION '%: over-long text accepted', v_key;
    EXCEPTION WHEN sqlstate '22023' THEN NULL;
    END;

    BEGIN
      PERFORM admin.validate_managed_config_value(v_key, NULL, repeat(U&'\+01F600', 10001));
      RAISE EXCEPTION '%: over-long UTF-16 emoji text accepted', v_key;
    EXCEPTION WHEN sqlstate '22023' THEN NULL;
    END;
  END LOOP;
END
$verify$;

COMMIT;
