-- domain: features + app_core（官方社群入群奖励收尾）
-- 入群奖励改发免费畅聊（20261202_community_join_free_chat.sql）之后，删掉不再有人调用的发星尘入口：
--   1. features.grant_community_join_reward(uuid,text,text,integer,bigint)；
--   2. app_core.runtime_config 里的 miniapp_official_community_reward_credits（只有旧函数和旧后端读它）。
-- 已发的 500 星尘记录（community_reward_claims.reward_credits、钱包流水）是历史事实，不动。
--
-- 发布：**在调用新函数的后端部署成功、确认不需要回滚之后**执行（回滚到旧后端需要旧函数）。
-- 守卫：新函数不存在、或还有别的函数 / 视图提到旧函数名，就整体拒绝。
-- 重跑：对象不存在即跳过。
-- 验证：bash scripts/test-community-join-free-chat-migration.sh
-- 回滚：从 20260911_billing_grant_bonus_credits.sql 取回旧函数原文重建，并补回配置行（value 500）。

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

DO $guard$
BEGIN
  IF to_regprocedure('features.grant_community_join_free_chat(uuid,text,text,integer,timestamptz,bigint)') IS NULL THEN
    RAISE EXCEPTION '缺少 features.grant_community_join_free_chat，请先执行 20261202_community_join_free_chat.sql';
  END IF;
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    WHERE p.prosrc ILIKE '%grant_community_join_reward%'
      AND p.oid IS DISTINCT FROM to_regprocedure('features.grant_community_join_reward(uuid,text,text,integer,bigint)')
  ) OR EXISTS (
    SELECT 1 FROM pg_views v WHERE v.definition ILIKE '%grant_community_join_reward%'
  ) THEN
    RAISE EXCEPTION '还有函数或视图引用 grant_community_join_reward，拒绝删除';
  END IF;
END $guard$;

DROP FUNCTION IF EXISTS features.grant_community_join_reward(UUID,TEXT,TEXT,INTEGER,BIGINT);
DELETE FROM app_core.runtime_config WHERE key = 'miniapp_official_community_reward_credits';

COMMIT;
