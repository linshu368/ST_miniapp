-- Domain: experience / billing / features / admin（数据库重组收尾清理，用户 11-30 确认）
-- 11-30 生产只读核对：下列对象没有函数、视图、定时任务、权限策略或代码引用。
--
-- 1. 删 experience.chat_message_images：聊天配图 9-29 关闭、11-19 下线后留下的只读归档（生产 274 行，最后写入 9-29），
--    API 角色已无权限；扣费以 billing.wallet_ledger 为准，流水不动。
--    这张表有 4 个外键指向热表（users / chat_sessions / chat_history / wallet_ledger），删外键要短暂拿被引用表的排他锁。
--    所以先逐个删外键（每个一个事务，只锁归档表和一张被引用表，不同时持有多张热表的锁），最后删表。
-- 2. 删 3 个没有调用方的函数（pg_stat_statements 10-23 起 0 次）：
--    billing.deduct_wallet_credits(uuid,numeric)：ST 时代直接改余额、不记流水的旧扣费入口，service_role 仍可调用；
--    features.get_character_favorite_counts(uuid[])；admin.validate_platform_preset_payload(jsonb)。
-- 3. 删 billing.usage_charges.quote_expires_at：6b-1a 建表时的预留列，从未写入（生产 49 万行全空），无索引 / 约束 / 代码引用。
--
-- 锁：每个 DDL 单独一个 DO 块，lock_timeout 1 秒，拿不到锁等 2 秒重试（最多 10 次），排在后面的请求最多多等 1 秒。
--   全表守卫（usage_charges 全空检查，约 460MB 顺序扫描）只拿共享锁，放在第一个块，不在任何排他锁里。
-- 存储桶 miniapp-chat-images（114 个对象）不能用 SQL 删，迁移执行后经 Storage 接口清空并删除。
-- TEST 与生产不同构：对象不存在就跳过；守卫不满足就在第一个块报错，什么都不删。
--
-- Verify: bash scripts/test-db-reorg-cleanup-1130.sh
-- Release: TEST -> Production。不需要发布后端：没有代码读写这些对象。
-- Rollback: 删除不可逆。表数据按 Supabase 每日备份恢复；3 个函数的 11-30 生产原文（pg_get_functiondef）在
--   scripts/test-db-reorg-cleanup-1130.sh 的夹具里，原样执行即可重建（授权：deduct_wallet_credits 与
--   get_character_favorite_counts 授 service_role）；列可 ALTER TABLE billing.usage_charges ADD COLUMN quote_expires_at timestamptz 加回（从未有值）。

-- ── 守卫：全部检查通过才往下删 ───────────────────────────────────────────
DO $cleanup_guard$
DECLARE
  v_names CONSTANT text[] := ARRAY[
    'chat_message_images', 'deduct_wallet_credits', 'get_character_favorite_counts',
    'validate_platform_preset_payload', 'quote_expires_at'];
  v_name text;
  v_refs text;
BEGIN
  FOREACH v_name IN ARRAY v_names LOOP
    SELECT string_agg(p.oid::regprocedure::text, ', ') INTO v_refs
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
      AND p.proname <> v_name
      AND p.prosrc ~ ('\m' || v_name || '\M');
    IF v_refs IS NOT NULL THEN
      RAISE EXCEPTION 'cleanup: function(s) still mention %: %', v_name, v_refs;
    END IF;

    SELECT string_agg(c.oid::regclass::text, ', ') INTO v_refs
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind IN ('v', 'm') AND n.nspname NOT IN ('pg_catalog', 'information_schema')
      AND pg_get_viewdef(c.oid) ~ ('\m' || v_name || '\M');
    IF v_refs IS NOT NULL THEN
      RAISE EXCEPTION 'cleanup: view(s) still mention %: %', v_name, v_refs;
    END IF;

    -- 两层 IF：没装 pg_cron 的库（TEST）不能在同一条件里提到 cron.job。
    IF to_regclass('cron.job') IS NOT NULL THEN
      EXECUTE 'SELECT string_agg(jobname, '', '') FROM cron.job WHERE command ~ $1'
        INTO v_refs USING '\m' || v_name || '\M';
      IF v_refs IS NOT NULL THEN
        RAISE EXCEPTION 'cleanup: cron job(s) still mention %: %', v_name, v_refs;
      END IF;
    END IF;
  END LOOP;

  IF to_regclass('experience.chat_message_images') IS NOT NULL THEN
    -- 11-19 下线后不应再有写入。
    IF EXISTS (
      SELECT 1 FROM experience.chat_message_images
      WHERE created_at >= timestamptz '2026-11-20 00:00+08' OR updated_at >= timestamptz '2026-11-20 00:00+08'
    ) THEN
      RAISE EXCEPTION 'cleanup: chat_message_images was written after the 11-19 retirement, refusing';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = to_regclass('billing.usage_charges') AND attname = 'quote_expires_at' AND NOT attisdropped
  ) THEN
    IF EXISTS (SELECT 1 FROM billing.usage_charges WHERE quote_expires_at IS NOT NULL) THEN
      RAISE EXCEPTION 'cleanup: billing.usage_charges.quote_expires_at has values, refusing';
    END IF;
  END IF;

  RAISE NOTICE 'cleanup: guards passed';
END
$cleanup_guard$;

-- ── 1. 聊天配图归档表：逐个删外键，再删表 ─────────────────────────────────
DO $cleanup_fk_user$
DECLARE
  v_con CONSTANT text := 'chat_message_images_user_id_fkey';
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('experience.chat_message_images') AND conname = v_con
  ) THEN
    RAISE NOTICE 'cleanup: % already gone', v_con;
    RETURN;
  END IF;
  PERFORM set_config('lock_timeout', '1s', true);
  FOR v_try IN 1 .. 10 LOOP
    BEGIN
      EXECUTE format('ALTER TABLE experience.chat_message_images DROP CONSTRAINT %I', v_con);
      RAISE NOTICE 'cleanup: % dropped (try %)', v_con, v_try;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      RAISE NOTICE 'cleanup: % lock busy (try %)', v_con, v_try;
      PERFORM pg_sleep(2);
    END;
  END LOOP;
  RAISE EXCEPTION 'cleanup: % could not get the lock after 10 tries, rerun later', v_con;
END
$cleanup_fk_user$;

DO $cleanup_fk_session$
DECLARE
  v_con CONSTANT text := 'chat_message_images_session_id_fkey';
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('experience.chat_message_images') AND conname = v_con
  ) THEN
    RAISE NOTICE 'cleanup: % already gone', v_con;
    RETURN;
  END IF;
  PERFORM set_config('lock_timeout', '1s', true);
  FOR v_try IN 1 .. 10 LOOP
    BEGIN
      EXECUTE format('ALTER TABLE experience.chat_message_images DROP CONSTRAINT %I', v_con);
      RAISE NOTICE 'cleanup: % dropped (try %)', v_con, v_try;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      RAISE NOTICE 'cleanup: % lock busy (try %)', v_con, v_try;
      PERFORM pg_sleep(2);
    END;
  END LOOP;
  RAISE EXCEPTION 'cleanup: % could not get the lock after 10 tries, rerun later', v_con;
END
$cleanup_fk_session$;

DO $cleanup_fk_message$
DECLARE
  v_con CONSTANT text := 'chat_message_images_message_id_fkey';
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('experience.chat_message_images') AND conname = v_con
  ) THEN
    RAISE NOTICE 'cleanup: % already gone', v_con;
    RETURN;
  END IF;
  PERFORM set_config('lock_timeout', '1s', true);
  FOR v_try IN 1 .. 10 LOOP
    BEGIN
      EXECUTE format('ALTER TABLE experience.chat_message_images DROP CONSTRAINT %I', v_con);
      RAISE NOTICE 'cleanup: % dropped (try %)', v_con, v_try;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      RAISE NOTICE 'cleanup: % lock busy (try %)', v_con, v_try;
      PERFORM pg_sleep(2);
    END;
  END LOOP;
  RAISE EXCEPTION 'cleanup: % could not get the lock after 10 tries, rerun later', v_con;
END
$cleanup_fk_message$;

DO $cleanup_fk_ledger$
DECLARE
  v_con CONSTANT text := 'chat_message_images_debit_ledger_id_fkey';
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass('experience.chat_message_images') AND conname = v_con
  ) THEN
    RAISE NOTICE 'cleanup: % already gone', v_con;
    RETURN;
  END IF;
  PERFORM set_config('lock_timeout', '1s', true);
  FOR v_try IN 1 .. 10 LOOP
    BEGIN
      EXECUTE format('ALTER TABLE experience.chat_message_images DROP CONSTRAINT %I', v_con);
      RAISE NOTICE 'cleanup: % dropped (try %)', v_con, v_try;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      RAISE NOTICE 'cleanup: % lock busy (try %)', v_con, v_try;
      PERFORM pg_sleep(2);
    END;
  END LOOP;
  RAISE EXCEPTION 'cleanup: % could not get the lock after 10 tries, rerun later', v_con;
END
$cleanup_fk_ledger$;

-- 生产上外键已全部删掉，这里只锁归档表本身；TEST 若有别名外键，随表一起删（TEST 流量小）。
DO $cleanup_images_table$
BEGIN
  IF to_regclass('experience.chat_message_images') IS NULL THEN
    RAISE NOTICE 'cleanup: chat_message_images already dropped';
    RETURN;
  END IF;
  PERFORM set_config('lock_timeout', '1s', true);
  FOR v_try IN 1 .. 10 LOOP
    BEGIN
      DROP TABLE experience.chat_message_images;
      RAISE NOTICE 'cleanup: chat_message_images dropped (try %)', v_try;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      RAISE NOTICE 'cleanup: chat_message_images lock busy (try %)', v_try;
      PERFORM pg_sleep(2);
    END;
  END LOOP;
  RAISE EXCEPTION 'cleanup: chat_message_images could not get the lock after 10 tries, rerun later';
END
$cleanup_images_table$;

-- ── 2. 无调用方的函数（只锁函数对象本身）─────────────────────────────────
DO $cleanup_functions$
BEGIN
  PERFORM set_config('lock_timeout', '1s', true);
  DROP FUNCTION IF EXISTS billing.deduct_wallet_credits(uuid, numeric);
  DROP FUNCTION IF EXISTS features.get_character_favorite_counts(uuid[]);
  DROP FUNCTION IF EXISTS admin.validate_platform_preset_payload(jsonb);
  RAISE NOTICE 'cleanup: unused functions dropped';
END
$cleanup_functions$;

-- ── 3. usage_charges 的预留空列（只改目录，不重写表）─────────────────────
DO $cleanup_quote_expires_at$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = to_regclass('billing.usage_charges') AND attname = 'quote_expires_at' AND NOT attisdropped
  ) THEN
    RAISE NOTICE 'cleanup: usage_charges.quote_expires_at already dropped';
    RETURN;
  END IF;
  PERFORM set_config('lock_timeout', '1s', true);
  FOR v_try IN 1 .. 10 LOOP
    BEGIN
      ALTER TABLE billing.usage_charges DROP COLUMN quote_expires_at;
      RAISE NOTICE 'cleanup: usage_charges.quote_expires_at dropped (try %)', v_try;
      RETURN;
    EXCEPTION WHEN lock_not_available THEN
      RAISE NOTICE 'cleanup: usage_charges lock busy (try %)', v_try;
      PERFORM pg_sleep(2);
    END;
  END LOOP;
  RAISE EXCEPTION 'cleanup: usage_charges could not get the lock after 10 tries, rerun later';
END
$cleanup_quote_expires_at$;

NOTIFY pgrst, 'reload schema';
