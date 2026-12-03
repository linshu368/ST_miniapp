-- domain: features（免费畅聊）
-- 运营给某个用户手动延长免费畅聊（2026-12-03 用户定）：一次延长记一行，来源、操作人、原因都留痕。
-- 起点由后端用畅聊开放判定算好传入（此刻已开放且首尾相接的畅聊结束时间，含之前的手动延长），
-- 函数取 greatest(now(), 传入值) 为开始，开始 + 小时数为结束；畅聊开放判定按 [开始, 结束) 读取。
-- 坐标：features × E 实体；权威写入模块 backend/src/features/free-zone/manual-extend.ts（service_role）；
-- 保留：永久（运营手工操作，行数极小）。不碰钱包、不动其他表。
--
-- 发布：TEST → 生产执行本文件 → 发布后端 → 运营 CLI 使用。旧后端不认识新表，先执行无影响。
-- 重跑：IF NOT EXISTS / CREATE OR REPLACE。
-- 验证：bash scripts/test-free-chat-grants-migration.sh
-- 回滚（后端未发布前）：
--   DROP FUNCTION features.grant_free_chat_manual(uuid,integer,timestamptz,text,text);
--   DROP TABLE features.free_chat_grants;
-- 已有记录存在时不回滚表，forward-fix。

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $guard$
BEGIN
  IF to_regclass('app_core.users') IS NULL THEN
    RAISE EXCEPTION '缺少 app_core.users，请确认目标库';
  END IF;
END $guard$;

CREATE TABLE IF NOT EXISTS features.free_chat_grants (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES app_core.users(id) ON DELETE CASCADE,
  starts_at   TIMESTAMPTZ NOT NULL,
  ends_at     TIMESTAMPTZ NOT NULL,
  hours       INTEGER NOT NULL,
  operator    TEXT NOT NULL,
  reason      TEXT,
  granted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT free_chat_grants_window_check CHECK (ends_at > starts_at),
  CONSTRAINT free_chat_grants_hours_check CHECK (hours BETWEEN 1 AND 720)
);
CREATE INDEX IF NOT EXISTS free_chat_grants_user_ends_idx
  ON features.free_chat_grants (user_id, ends_at DESC);
ALTER TABLE features.free_chat_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON features.free_chat_grants FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON features.free_chat_grants TO service_role;
COMMENT ON TABLE features.free_chat_grants IS
  '运营手动给用户延长的免费畅聊，一次一行；开始接在当时已有畅聊之后（顺延叠加），畅聊开放判定按 [starts_at, ends_at) 读取';
COMMENT ON COLUMN features.free_chat_grants.operator IS '操作人（运营平台 CLI 登录名）';

CREATE OR REPLACE FUNCTION features.grant_free_chat_manual(
  p_user_id UUID,
  p_hours INTEGER,
  p_extend_from TIMESTAMPTZ,
  p_operator TEXT,
  p_reason TEXT
) RETURNS TABLE (starts_at TIMESTAMPTZ, ends_at TIMESTAMPTZ)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $fn$
DECLARE
  v_starts TIMESTAMPTZ;
  v_ends TIMESTAMPTZ;
BEGIN
  IF p_hours IS NULL OR p_hours < 1 OR p_hours > 720 THEN
    RAISE EXCEPTION 'p_hours 必须在 1..720' USING ERRCODE = '22023';
  END IF;
  IF p_extend_from IS NOT NULL AND p_extend_from > now() + INTERVAL '62 days' THEN
    RAISE EXCEPTION 'p_extend_from 过远' USING ERRCODE = '22023';
  END IF;
  IF coalesce(btrim(p_operator), '') = '' THEN
    RAISE EXCEPTION 'p_operator 不能为空' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM app_core.users u WHERE u.id = p_user_id) THEN
    RAISE EXCEPTION '用户不存在' USING ERRCODE = 'P0002';
  END IF;

  v_starts := GREATEST(now(), COALESCE(p_extend_from, now()));
  v_ends := v_starts + make_interval(hours => p_hours);
  INSERT INTO features.free_chat_grants (user_id, starts_at, ends_at, hours, operator, reason)
  VALUES (p_user_id, v_starts, v_ends, p_hours, btrim(p_operator), NULLIF(btrim(coalesce(p_reason, '')), ''));
  RETURN QUERY SELECT v_starts, v_ends;
END;
$fn$;
COMMENT ON FUNCTION features.grant_free_chat_manual(uuid,integer,timestamptz,text,text) IS
  '运营手动延长免费畅聊：开始 = greatest(now(), 后端算好的当前畅聊结束时间)，每次调用新增一行（不幂等，是有意的）';
REVOKE ALL ON FUNCTION features.grant_free_chat_manual(uuid,integer,timestamptz,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION features.grant_free_chat_manual(uuid,integer,timestamptz,text,text) TO service_role;

COMMIT;
