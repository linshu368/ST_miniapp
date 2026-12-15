-- Domain: app_core, experience（放宽状态栏 25 项 / 5000 字上限配套的数据库列长度 CHECK 约束）
--
-- 做什么 / 为什么：
--   状态栏模板上限已提升至最多 25 项、整套定义最多 5000 字（每项另含最多 300 字开局值 init）。
--   UTF-8 下 5000 字中文定义加 25 项 init 与 JSON 结构在 Postgres jsonb::text 中可达 ~18–25 KB，
--   超出 20261119_status_bar_v2.sql 按旧 12 项 / 3000 字设定的 16384 字节 CHECK；同时多人物重复组
--   叠加 25 项时的单次快照文本上界也一并对齐放宽：
--   1. app_core.characters.characters_status_bar_detail_check：octet_length 上限 16384 → 65536（64 KB）；
--   2. app_core.user_character_preferences.user_character_preferences_status_bar_detail_check：
--      octet_length 上限 16384 → 65536（64 KB）；
--   3. experience.chat_status_snapshots.chat_status_snapshots_text_check：
--      char_length(status_text) 上限 8000 → 16000。
--
-- 前置：
--   依赖 20261119_status_bar_v2.sql（上述三张表与三条命名 CHECK 约束已存在）。
--
-- 执行：
--   TEST → 生产（需确认）。采用两段短事务：
--   - 事务 1：DROP + ADD CONSTRAINT ... NOT VALID，仅元数据更新（毫秒级 ACCESS EXCLUSIVE），
--     不扫表，且提交后立即对所有新写入生效；新约束严格宽于旧约束，存量行 100% 天然满足；
--   - 事务 2：VALIDATE CONSTRAINT（仅持 SHARE UPDATE EXCLUSIVE，不阻塞线上并发读写）并核验 convalidated。
--   支持幂等重放；与应用代码发布顺序双向兼容。
--
-- 回滚（另写迁移，不改本文件；仅当确认无 >16384 字节模板及 >8000 字快照时可缩回，否则优先保留放宽约束）：
--   先核对：
--     SELECT count(*) FROM app_core.characters WHERE octet_length(status_bar_detail::text) > 16384;
--     SELECT count(*) FROM app_core.user_character_preferences WHERE octet_length(status_bar_detail::text) > 16384;
--     SELECT count(*) FROM experience.chat_status_snapshots WHERE char_length(status_text) > 8000;
--   均为 0 后以相同 NOT VALID + VALIDATE CONSTRAINT 模式将阈值改回 16384 / 16384 / 8000。
--
-- 验证：
--   pnpm lint:migrations && pnpm lint:db-contract；事务 2 内自检三条约束均存在、convalidated = true 且阈值正确。

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

DO $migrate$
DECLARE
  v_char_def text;
  v_pref_def text;
  v_snap_def text;
BEGIN
  IF to_regclass('app_core.characters') IS NULL
     OR to_regclass('app_core.user_character_preferences') IS NULL
     OR to_regclass('experience.chat_status_snapshots') IS NULL THEN
    RAISE EXCEPTION 'status_bar_25_limits_alignment: prerequisite tables missing';
  END IF;

  SELECT pg_get_constraintdef(oid) INTO v_char_def
  FROM pg_constraint
  WHERE conrelid = 'app_core.characters'::regclass
    AND conname = 'characters_status_bar_detail_check';
  IF v_char_def IS NULL THEN
    RAISE EXCEPTION 'status_bar_25_limits_alignment: characters_status_bar_detail_check missing';
  ELSIF position('16384' IN v_char_def) > 0 THEN
    ALTER TABLE app_core.characters
      DROP CONSTRAINT characters_status_bar_detail_check,
      ADD CONSTRAINT characters_status_bar_detail_check CHECK (
        status_bar_detail IS NULL
        OR (
          jsonb_typeof(status_bar_detail) IN ('object', 'null')
          AND octet_length(status_bar_detail::text) <= 65536
        )
      ) NOT VALID;
  ELSIF position('65536' IN v_char_def) = 0 THEN
    RAISE EXCEPTION 'status_bar_25_limits_alignment: unexpected characters_status_bar_detail_check: %', v_char_def;
  END IF;

  SELECT pg_get_constraintdef(oid) INTO v_pref_def
  FROM pg_constraint
  WHERE conrelid = 'app_core.user_character_preferences'::regclass
    AND conname = 'user_character_preferences_status_bar_detail_check';
  IF v_pref_def IS NULL THEN
    RAISE EXCEPTION 'status_bar_25_limits_alignment: user_character_preferences_status_bar_detail_check missing';
  ELSIF position('16384' IN v_pref_def) > 0 THEN
    ALTER TABLE app_core.user_character_preferences
      DROP CONSTRAINT user_character_preferences_status_bar_detail_check,
      ADD CONSTRAINT user_character_preferences_status_bar_detail_check CHECK (
        status_bar_detail IS NULL
        OR (
          jsonb_typeof(status_bar_detail) = 'object'
          AND octet_length(status_bar_detail::text) <= 65536
        )
      ) NOT VALID;
  ELSIF position('65536' IN v_pref_def) = 0 THEN
    RAISE EXCEPTION 'status_bar_25_limits_alignment: unexpected user_character_preferences_status_bar_detail_check: %', v_pref_def;
  END IF;

  SELECT pg_get_constraintdef(oid) INTO v_snap_def
  FROM pg_constraint
  WHERE conrelid = 'experience.chat_status_snapshots'::regclass
    AND conname = 'chat_status_snapshots_text_check';
  IF v_snap_def IS NULL THEN
    RAISE EXCEPTION 'status_bar_25_limits_alignment: chat_status_snapshots_text_check missing';
  ELSIF position('8000' IN v_snap_def) > 0 THEN
    ALTER TABLE experience.chat_status_snapshots
      DROP CONSTRAINT chat_status_snapshots_text_check,
      ADD CONSTRAINT chat_status_snapshots_text_check CHECK (
        char_length(status_text) BETWEEN 1 AND 16000
      ) NOT VALID;
  ELSIF position('16000' IN v_snap_def) = 0 THEN
    RAISE EXCEPTION 'status_bar_25_limits_alignment: unexpected chat_status_snapshots_text_check: %', v_snap_def;
  END IF;
END
$migrate$;

COMMIT;

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';

ALTER TABLE app_core.characters
  VALIDATE CONSTRAINT characters_status_bar_detail_check;
ALTER TABLE app_core.user_character_preferences
  VALIDATE CONSTRAINT user_character_preferences_status_bar_detail_check;
ALTER TABLE experience.chat_status_snapshots
  VALIDATE CONSTRAINT chat_status_snapshots_text_check;

DO $verify$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'app_core.characters'::regclass
      AND conname = 'characters_status_bar_detail_check'
      AND convalidated
      AND position('65536' IN pg_get_constraintdef(oid)) > 0
      AND position('16384' IN pg_get_constraintdef(oid)) = 0
  ) THEN
    RAISE EXCEPTION 'status_bar_25_limits_alignment: characters_status_bar_detail_check verify failed';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'app_core.user_character_preferences'::regclass
      AND conname = 'user_character_preferences_status_bar_detail_check'
      AND convalidated
      AND position('65536' IN pg_get_constraintdef(oid)) > 0
      AND position('16384' IN pg_get_constraintdef(oid)) = 0
  ) THEN
    RAISE EXCEPTION 'status_bar_25_limits_alignment: user_character_preferences_status_bar_detail_check verify failed';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'experience.chat_status_snapshots'::regclass
      AND conname = 'chat_status_snapshots_text_check'
      AND convalidated
      AND position('16000' IN pg_get_constraintdef(oid)) > 0
      AND position('8000' IN pg_get_constraintdef(oid)) = 0
  ) THEN
    RAISE EXCEPTION 'status_bar_25_limits_alignment: chat_status_snapshots_text_check verify failed';
  END IF;
END
$verify$;

COMMIT;
