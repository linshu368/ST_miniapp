-- domain: features（TG 私信授权状态 + 阶段 3 Bot 沉默召回发送记录）
-- 阶段 3（激活 → 沉浸）实验 2026-12-10-bot-silence-recall 基础设施：
-- 1. features.bot_pm_permissions：记录 TG 用户 allows_write_to_pm 状态及第 5 轮原生弹窗结果，
--    不往 app_core.users 热表加附属列；
-- 2. features.bot_silence_recall_deliveries：按 (experiment_key, user_id) 主键做强幂等，
--    记录对照组保留、发送成功或 403/400 失败状态，多副本并发下每人每实验至多处理一次。
-- 坐标：两表均为 features × S 状态；权威写入模块分别为
--   backend/src/features/growth/pm-permission.ts 与 backend/src/features/growth/bot-silence-recall.ts（service_role）。
-- 保留：永久（随 app_core.users 删除级联）。
--
-- 发布：TEST → 生产执行本文件 → 发布后端 → 发布前端。旧后端不认识新表，先执行无影响。
-- 重跑：IF NOT EXISTS / 约束按名判断。
-- 回滚（先回退后端）：
--   DROP TABLE IF EXISTS features.bot_silence_recall_deliveries;
--   DROP TABLE IF EXISTS features.bot_pm_permissions;

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $guard$
BEGIN
  IF to_regclass('app_core.users') IS NULL THEN
    RAISE EXCEPTION '缺少 app_core.users，请确认目标库';
  END IF;
END $guard$;

CREATE TABLE IF NOT EXISTS features.bot_pm_permissions (
  user_id            UUID PRIMARY KEY REFERENCES app_core.users(id) ON DELETE CASCADE,
  allows_write_to_pm BOOLEAN NOT NULL,
  source             TEXT NOT NULL,
  prompt_result      TEXT,
  prompted_at        TIMESTAMPTZ,
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $pm_constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'features.bot_pm_permissions'::regclass
      AND conname = 'telegram_pm_permissions_source_check'
  ) THEN
    ALTER TABLE features.bot_pm_permissions
      ADD CONSTRAINT telegram_pm_permissions_source_check
      CHECK (source IN ('init_data', 'write_access_prompt', 'send_403'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'features.bot_pm_permissions'::regclass
      AND conname = 'telegram_pm_permissions_prompt_result_check'
  ) THEN
    ALTER TABLE features.bot_pm_permissions
      ADD CONSTRAINT telegram_pm_permissions_prompt_result_check
      CHECK (prompt_result IS NULL OR prompt_result IN ('allowed', 'cancelled', 'failed'));
  END IF;
END
$pm_constraints$;

CREATE INDEX IF NOT EXISTS telegram_pm_permissions_allowed_idx
  ON features.bot_pm_permissions (user_id)
  WHERE allows_write_to_pm = true;

ALTER TABLE features.bot_pm_permissions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON features.bot_pm_permissions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON features.bot_pm_permissions TO service_role;

COMMENT ON TABLE features.bot_pm_permissions IS
  'Telegram 私信（Bot sendMessage）可触达状态；由 initData 同步、第 5 轮原生 requestWriteAccess 回调及 403 回写维护';

CREATE TABLE IF NOT EXISTS features.bot_silence_recall_deliveries (
  experiment_key      TEXT NOT NULL,
  user_id             UUID NOT NULL REFERENCES app_core.users(id) ON DELETE CASCADE,
  variant             TEXT NOT NULL,
  character_id        UUID,
  character_name      TEXT,
  rounds_at_trigger   INTEGER NOT NULL,
  silence_minutes     INTEGER NOT NULL,
  status              TEXT NOT NULL,
  telegram_message_id BIGINT,
  error_code          INTEGER,
  error_detail        TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at             TIMESTAMPTZ,
  PRIMARY KEY (experiment_key, user_id)
);

DO $recall_constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'features.bot_silence_recall_deliveries'::regclass
      AND conname = 'bot_silence_recall_deliveries_variant_check'
  ) THEN
    ALTER TABLE features.bot_silence_recall_deliveries
      ADD CONSTRAINT bot_silence_recall_deliveries_variant_check
      CHECK (variant IN ('control', 'treatment'));
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'features.bot_silence_recall_deliveries'::regclass
      AND conname = 'bot_silence_recall_deliveries_status_check'
  ) THEN
    ALTER TABLE features.bot_silence_recall_deliveries
      ADD CONSTRAINT bot_silence_recall_deliveries_status_check
      CHECK (status IN ('control_holdout', 'pending', 'sent', 'forbidden_403', 'chat_not_found', 'error'));
  END IF;
END
$recall_constraints$;

CREATE INDEX IF NOT EXISTS bot_silence_recall_deliveries_created_idx
  ON features.bot_silence_recall_deliveries (experiment_key, created_at DESC);

ALTER TABLE features.bot_silence_recall_deliveries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON features.bot_silence_recall_deliveries FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON features.bot_silence_recall_deliveries TO service_role;

COMMENT ON TABLE features.bot_silence_recall_deliveries IS
  '阶段 3 Bot 沉默召回实验发送与对照保留记录；(experiment_key, user_id) 主键保证每人每实验至多处理一次';

COMMIT;
