-- Domain: features + admin + storage
-- 2026 年终回顾：每人一行的个人数字、素材桶、开关配置。设计：.trellis/tasks/12-23-year-review/design.md。
--
--   1. features.year_review_snapshots（D）：截至 cutoff_at 的几个数字，后台任务逐人算好，打开时只读一行。
--      唯一写入者 backend/src/features/year-review/repository.ts。只有计数和日期，不存角色、会话或任何内容。
--      total_chars 只用来换算书名。favorite_rounds = 0 表示没有可展示的对话。
--   2. 公开桶 year-review：视频、音乐、字体和清单，对所有人一样，不含个人信息。
--   3. admin.managed_config_keys 登记 year_review_config；没发布过配置时功能关闭。
--
-- 前置：features、admin.managed_config_keys、admin.validate_json_object_config(jsonb,text) 已存在。
-- 执行：TEST → 生产；先库后码。旧后端不读这些对象，先执行无影响。
-- 重跑：每一步已完成即跳过。
-- 回滚：运营平台把 year_review_config.enabled 关掉即停用；表和桶保留无害，活动结束后另写迁移删除。
-- 验证：执行后核对表结构、service_role 权限、匿名角色读不到表，公开桶地址可访问。

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $preflight$
BEGIN
  IF to_regclass('app_core.users') IS NULL OR to_regclass('admin.managed_config_keys') IS NULL
     OR to_regprocedure('admin.validate_json_object_config(jsonb,text)') IS NULL THEN
    RAISE EXCEPTION 'year_review: prerequisite objects missing';
  END IF;
END
$preflight$;

CREATE TABLE IF NOT EXISTS features.year_review_snapshots (
  user_id          uuid PRIMARY KEY REFERENCES app_core.users(id) ON DELETE CASCADE,
  cutoff_at        timestamptz NOT NULL,
  joined_rank      integer NOT NULL,
  first_chat_date  date NULL,
  total_chars      bigint NOT NULL,
  character_count  integer NOT NULL,
  favorite_rounds  integer NOT NULL,
  memory_count     integer NOT NULL,
  built_at         timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT year_review_snapshots_counts_check CHECK (
    joined_rank >= 1 AND total_chars >= 0 AND character_count >= 0 AND favorite_rounds >= 0 AND memory_count >= 0),
  CONSTRAINT year_review_snapshots_first_date_check CHECK (favorite_rounds = 0 OR first_chat_date IS NOT NULL)
);
COMMENT ON TABLE features.year_review_snapshots IS
  '2026 年终回顾的个人数字（D，可由对话重算）：截至 cutoff_at，后台任务逐人写入；只有计数和日期，不含任何内容';

ALTER TABLE features.year_review_snapshots ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON features.year_review_snapshots FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON features.year_review_snapshots TO service_role;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('year-review', 'year-review', true, 52428800,
        ARRAY['video/mp4', 'audio/mp4', 'font/woff2', 'image/jpeg', 'application/json'])
ON CONFLICT (id) DO NOTHING;

INSERT INTO admin.managed_config_keys (config_key, managed_via, value_kind, max_text_chars, validator, note)
VALUES ('year_review_config', 'operations_config', 'json', NULL, 'admin.validate_json_object_config(jsonb,text)',
        '2026 年终回顾：开关、素材清单地址、数据截止与下载/开放/关闭时间')
ON CONFLICT (config_key) DO UPDATE
SET managed_via = EXCLUDED.managed_via, retired_at = NULL, value_kind = EXCLUDED.value_kind,
    max_text_chars = EXCLUDED.max_text_chars, validator = EXCLUDED.validator, note = EXCLUDED.note;

COMMIT;
