-- Domain: app_core / media_plaza（角色私有封面与图片广场静态缩略图路径）
--
-- 做什么、为什么：
--   为 app_core.character_cover_assets 与 media_plaza.image_plaza_artifacts 新增可空列
--   thumb_storage_path，用于保存上传时或离线回填生成的静态 WebP 缩略图对象路径，
--   彻底停用 Supabase Storage Image Transformations（/storage/v1/render/image/*）并让
--   大厅封面与图片广场列表改走单次批量 createSignedUrls。
--   两张表均为小表（生产估算 1K / 8K 行），ADD COLUMN IF NOT EXISTS 为纯元数据操作，不重写表。
--   历史未回填行保持 NULL，运行代码通过 COALESCE(thumb_storage_path, storage_path) 安全回落原图。
-- 前置：
--   app_core.character_cover_assets 与 media_plaza.image_plaza_artifacts 已存在。
-- 执行：
--   TEST → 生产；须在部署读取 thumb_storage_path 的新后端代码之前执行（先库后码）。
--   不修改现有计费/种子 RPC（billing.settle_image_plaza_generation / media_plaza.import_image_plaza_seed_work）与表级 RLS/ACL。
-- 回滚：
--   回滚应用代码后本列完全向后兼容，无需立即删列；若需彻底清理，另写收缩迁移执行
--   ALTER TABLE ... DROP COLUMN IF EXISTS thumb_storage_path。
-- 验证：
--   pnpm lint:migrations && pnpm lint:db-contract；TEST 执行后确认两表 information_schema.columns 含 thumb_storage_path text NULL。

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE app_core.character_cover_assets
  ADD COLUMN IF NOT EXISTS thumb_storage_path text;

COMMENT ON COLUMN app_core.character_cover_assets.thumb_storage_path IS
  'Static 360x480 WebP thumbnail path in character-covers bucket; NULL falls back to storage_path.';

ALTER TABLE media_plaza.image_plaza_artifacts
  ADD COLUMN IF NOT EXISTS thumb_storage_path text;

COMMENT ON COLUMN media_plaza.image_plaza_artifacts.thumb_storage_path IS
  'Static <=720w WebP feed thumbnail path in image-plaza bucket; NULL falls back to storage_path.';

COMMIT;
