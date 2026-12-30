-- Domain: app_core（大世界卡：买来的卡由官方发布）
--
-- 做什么：
--   1. advanced_card_drafts 加 purchase_batch，记这张卡是哪一批买来的；mutate_advanced_card 建卡时一并写入，其余行为不变。
--   2. app_core.users 加一个系统用户，官方发布的卡归它。
-- 为什么：卡是分批向不同卖家买的，以后要按批次看玩的人和收入，决定继续买谁的；这些卡不写作者，但库里每张卡必须有归属。
-- 前置：20261228_advanced_cards.sql。
-- 执行：TEST → 生产；先执行再发后端。函数原文对不上就整份中止，可重跑。
-- 回滚：另写迁移，按同样写法换回函数原文，再删列；系统用户名下没有卡时才能删。
-- 验证：bash scripts/test-advanced-card-migration.sh
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE app_core.advanced_card_drafts
  ADD COLUMN IF NOT EXISTS purchase_batch text NULL;
ALTER TABLE app_core.advanced_card_drafts
  DROP CONSTRAINT IF EXISTS advanced_card_drafts_purchase_batch_check,
  ADD CONSTRAINT advanced_card_drafts_purchase_batch_check
    CHECK (purchase_batch ~ '^\d{4}-\d{2}-\d{2}(-\d{1,2})?$');
COMMENT ON COLUMN app_core.advanced_card_drafts.purchase_batch IS
  '采购批次：买卡那天的日期，如 2026-12-30；同一天有第二批写 2026-12-30-2。NULL = 不是买来的。建卡时写一次，玩家和作者都看不到。';

-- 后端 features/creator/official.ts 用同一个 id。没有 tg_id，登录不了，也不发注册礼；注册时间写早，不算进当天新增
INSERT INTO app_core.users(id, origin_surface, created_at)
VALUES ('c0f1c1a1-1230-4000-8000-000000000000', 'official', '2026-01-01 00:00:00+08')
ON CONFLICT (id) DO NOTHING;

DO $$
DECLARE
  v_def text := replace(pg_get_functiondef('app_core.mutate_advanced_card(uuid,uuid,text,integer,jsonb)'::regprocedure), E'\r', '');
  r record;
  v_hits integer;
BEGIN
  IF position('purchase_batch' IN v_def) > 0 THEN
    RETURN;  -- 已改（重跑）
  END IF;
  FOR r IN SELECT * FROM (VALUES
    (1, $p$(p_payload - 'content' - 'raw_import' - 'import_source')$p$,
        $n$(p_payload - 'content' - 'raw_import' - 'import_source' - 'purchase_batch')$n$),
    (2, $p$(character_id, content_detail, import_source, raw_import)$p$,
        $n$(character_id, content_detail, import_source, raw_import, purchase_batch)$n$),
    (3, $p$nullif(p_payload->'raw_import', 'null'::jsonb))$p$,
        $n$nullif(p_payload->'raw_import', 'null'::jsonb), p_payload->>'purchase_batch')$n$)
  ) AS steps(step, old_text, new_text) ORDER BY step LOOP
    v_hits := (length(v_def) - length(replace(v_def, r.old_text, ''))) / length(r.old_text);
    IF v_hits <> 1 THEN
      RAISE EXCEPTION 'mutate_advanced_card step %: expected exactly one match, found %; refusing to rewrite', r.step, v_hits;
    END IF;
    v_def := replace(v_def, r.old_text, r.new_text);
  END LOOP;
  EXECUTE v_def;
END
$$;

COMMIT;
NOTIFY pgrst, 'reload schema';
