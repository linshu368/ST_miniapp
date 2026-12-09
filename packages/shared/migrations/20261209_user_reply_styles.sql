-- domain: app_core（用户自己加的回复风格）
-- 回复风格开放用户自己加标签（2026-12-09 用户定）：每人最多 5 个，像预设标签一样开关，可改可删。
-- 只有「具体要求」instructions 喂给模型（拼进主体模板「用户手写要求」，接在文风偏好后面）；name 只是标签上显示的字，不喂。
-- 删除只写 deleted_at，记录保留，用来统计用户想要什么风格。
-- 坐标：app_core × E 实体；权威写入模块 backend/src/infrastructure/repositories/UserReplyStylesRepository.ts（service_role）；
-- 读者：每轮生成准备（MiniappUserSettingsRepository.readGenerationConfig）、GET /api/v1/generation-config、运营按需只读汇总。
-- 保留：永久（每人至多 5 个在用，软删除行随用户删除级联）。不跨域。
--
-- 上限：create_user_reply_style 按人取事务级建议锁后再数，两个请求同时提交也不会超过 5 个；
--       超过时抛 SQLSTATE P0409（后端映射 409）。修改、软删除是单行 UPDATE，不需要函数。
--
-- 发布：TEST → 生产执行本文件 → 发布后端 → 发布前端。旧后端不认识新表，先执行无影响。
-- 重跑：IF NOT EXISTS / CREATE OR REPLACE / 约束按名判断。
-- 验证：bash scripts/test-user-reply-styles-migration.sh
-- 回滚（先回退后端）：
--   DROP FUNCTION app_core.create_user_reply_style(uuid,text,text);
--   DROP TABLE app_core.user_reply_styles;
-- 已有用户数据时优先 forward-fix，不删表。

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $guard$
BEGIN
  IF to_regclass('app_core.users') IS NULL THEN
    RAISE EXCEPTION '缺少 app_core.users，请确认目标库';
  END IF;
END $guard$;

CREATE TABLE IF NOT EXISTS app_core.user_reply_styles (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       UUID NOT NULL REFERENCES app_core.users(id) ON DELETE CASCADE,
  name          TEXT NOT NULL,
  instructions  TEXT NOT NULL,
  is_enabled    BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at    TIMESTAMPTZ
);

DO $constraints$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'app_core.user_reply_styles'::regclass AND conname = 'user_reply_styles_name_check'
  ) THEN
    ALTER TABLE app_core.user_reply_styles
      ADD CONSTRAINT user_reply_styles_name_check
      CHECK (name = btrim(name) AND char_length(name) BETWEEN 1 AND 5);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'app_core.user_reply_styles'::regclass AND conname = 'user_reply_styles_instructions_check'
  ) THEN
    ALTER TABLE app_core.user_reply_styles
      ADD CONSTRAINT user_reply_styles_instructions_check
      CHECK (instructions = btrim(instructions) AND char_length(instructions) BETWEEN 1 AND 300);
  END IF;
END
$constraints$;

-- 在用的标签按创建先后读（每轮准备、偏好接口）；软删除的不进索引
CREATE INDEX IF NOT EXISTS user_reply_styles_active_idx
  ON app_core.user_reply_styles (user_id, created_at, id)
  WHERE deleted_at IS NULL;

ALTER TABLE app_core.user_reply_styles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON app_core.user_reply_styles FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON app_core.user_reply_styles TO service_role;

COMMENT ON TABLE app_core.user_reply_styles IS
  '用户自己加的回复风格标签（每人最多 5 个在用）；开着的 instructions 喂给模型（用户手写要求），name 只用于显示；删除只写 deleted_at，记录保留';
COMMENT ON COLUMN app_core.user_reply_styles.name IS '标签上显示的名字（1–5 字）；用户不填时后端取 instructions 前 5 个字；不喂给模型';
COMMENT ON COLUMN app_core.user_reply_styles.instructions IS '具体要求原文（1–300 字），开着时原样拼进主体模板「用户手写要求」';
COMMENT ON COLUMN app_core.user_reply_styles.is_enabled IS '是否开着；关掉的不喂给模型';
COMMENT ON COLUMN app_core.user_reply_styles.deleted_at IS '用户删除时间；非 NULL 不再显示、不再喂给模型、不占 5 个名额';

CREATE OR REPLACE FUNCTION app_core.create_user_reply_style(
  p_user_id UUID,
  p_name TEXT,
  p_instructions TEXT
) RETURNS app_core.user_reply_styles
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $fn$
DECLARE
  v_row app_core.user_reply_styles;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'p_user_id 不能为空' USING ERRCODE = '22023';
  END IF;
  -- 同一个人的新建排队执行，先数再插，不会因并发超过 5 个
  PERFORM pg_advisory_xact_lock(hashtext('app_core.user_reply_styles:' || p_user_id::text));
  IF (
    SELECT count(*) FROM app_core.user_reply_styles s
    WHERE s.user_id = p_user_id AND s.deleted_at IS NULL
  ) >= 5 THEN
    RAISE EXCEPTION 'user_reply_style_limit' USING ERRCODE = 'P0409';
  END IF;
  INSERT INTO app_core.user_reply_styles (user_id, name, instructions)
  VALUES (p_user_id, p_name, p_instructions)
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$fn$;
COMMENT ON FUNCTION app_core.create_user_reply_style(uuid,text,text) IS
  '新建一个自己加的回复风格：按人加事务级建议锁后检查在用数量，达到 5 个抛 P0409 user_reply_style_limit';
REVOKE ALL ON FUNCTION app_core.create_user_reply_style(uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_core.create_user_reply_style(uuid,text,text) TO service_role;

COMMIT;
