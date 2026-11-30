-- domain: experience（会话长期记忆：重新排队卡住的压缩任务，一次性数据修正）
--
-- 背景（2026-11-30）：第三版篇幅控制只控住了未过八成的档案；过八成的会话并入连续超长，
--   连续 5 次失败后任务转 failed，只有用户继续聊天抬高目标时才被唤醒。
--   12:41 部署 #1285（亲密 / 偏好 / 要求也新详旧略、守护降到一半，接近上限先整理）、12:42 发布 prompt v5 之后，
--   45 分钟里这些会话一次都没被处理。用户定：现在重新排队，尽快看到新版本的效果。
--
-- 本迁移只做一件事：把失败中的任务（pending / failed 且 last_error 不为空、会话未删除）重新排到马上执行，
--   attempts 清零、last_error 清空、next_attempt_at = now()。running 的行不动。不改结构、不碰档案内容。
-- 幂等：重跑只会把届时仍在失败中的任务再排一次。
-- 回滚：无需回滚；最坏情况是多跑一轮压缩（失败仍按 2→60 分钟退避，连续 5 次再转 failed）。
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $rearm$
DECLARE
  v_count integer;
BEGIN
  UPDATE experience.story_memory_jobs j
  SET status = 'pending', attempts = 0, last_error = NULL, next_attempt_at = now(), updated_at = now()
  FROM experience.chat_sessions s
  WHERE s.id = j.session_id
    AND s.deleted_at IS NULL
    AND j.status IN ('pending', 'failed')
    AND j.last_error IS NOT NULL;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RAISE NOTICE 'story memory jobs re-armed: %', v_count;
END
$rearm$;

-- 收尾校验：本事务开始前就有的失败记录都已重新排队（running 的除外）。
DO $post$
BEGIN
  IF EXISTS (
    SELECT 1 FROM experience.story_memory_jobs j
    JOIN experience.chat_sessions s ON s.id = j.session_id
    WHERE s.deleted_at IS NULL AND j.status IN ('pending', 'failed') AND j.last_error IS NOT NULL
      -- worker 在本事务执行期间新记下的失败（updated_at 晚于本事务开始）不算漏改
      AND j.updated_at < now()
  ) THEN
    RAISE EXCEPTION 'postflight: failed story memory jobs remain';
  END IF;
END
$post$;
COMMIT;
