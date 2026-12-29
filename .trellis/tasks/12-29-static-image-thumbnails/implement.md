# Execution Plan：静态 WebP 缩略图替代 Supabase Storage Image Transformations

## 执行顺序

1. **数据库迁移与登记表**
   - 新增 `packages/shared/migrations/20261229_static_image_thumbnails.sql`（含结构化文件头、`BEGIN; SET LOCAL lock_timeout = '5s';`、幂等 `ADD COLUMN IF NOT EXISTS`）。
   - 更新 `docs/db/registry.yaml` 中 `app_core.character_cover_assets` 与 `media_plaza.image_plaza_artifacts` 的备注。
   - 运行 `pnpm lint:migrations`、`pnpm lint:db-contract`。
2. **安装 `sharp` 并实现共享缩略图工具**
   - 在 `packages/backend` 添加 `sharp` 依赖。
   - 实现 `packages/backend/src/lib/image-thumbnail.ts`（封面 `360×480 cover top q72` WebP、广场 `≤720w q75` WebP、路径/URL 转换辅助）。
3. **Backend 三桶读写改造**
   - `packages/backend/src/features/creator/covers.ts`：上传双写 `thumb_storage_path`（失败降级 `null` + warn）、读取改为单次批量 `createSignedUrls`（移除 `transform`）。
   - `packages/backend/src/features/image-plaza/storage.ts`、`repository-model.ts`、`repository-work.ts`、`repository-worker.ts`、`seed-import.ts`：生成/种子导入双写缩略图并回写 `thumb_storage_path`（不改计费 RPC）、feed 改批量 `createSignedUrls`（移除 `transform`）、删除同步清理缩略图。
   - `packages/backend/src/routes/admin-supabase-proxy.ts`、`scripts/import-character.ts`、`routes/characters.ts`：`character-assets` 上传双写 `thumbs/...webp`，列表读取改写为 `thumbs/...webp`（带 `CHARACTER_ASSETS_STATIC_THUMBS_ENABLED` 开关，默认开启）。
   - `packages/backend/src/platform/config.ts`：集中读取 `CHARACTER_ASSETS_STATIC_THUMBS_ENABLED`（不散落 `process.env`）。
   - `packages/backend/src/scripts/backfill-image-thumbnails.ts` & `packages/backend/package.json`：实现幂等可断点续跑的存量回填脚本。
   - 同步更新既有受影响的后端单元测试（`covers.test.ts`、`repository.list-works.test.ts`、`settlement.test.ts`、`characters.test.ts`）。
4. **Frontend 三端一致改造**
   - `packages/frontend/src/lib/supabase-image.ts`：移除 `/storage/v1/render/image/public/` 改写，识别 `/object/sign/character-covers/thumbs/` 6h 缓存窗口，提供 `fallbackOriginalPublicImageUrl`。
   - `packages/frontend/src/components/characters/character-cover-image.tsx`：对 `character-assets/thumbs/*.webp` 的 404 增加一次自动回落原图。
   - 同步更新既有受影响的前端单元测试（`supabase-image.test.ts`、`lobby-recommendation-state.test.ts`）。
5. **质量与契约验证**
   - 跑 `pnpm lint:migrations`、`pnpm lint:raw-sql`、`pnpm lint:db-contract`、`pnpm lint:backend-logging`、`pnpm lint:complexity`、`pnpm lint:legacy`。
   - 跑 `@miniapp/backend` typecheck + 受影响单测、`@miniapp/frontend` typecheck + 受影响单测。
   - 跑 `sharp` 真实图片压缩验证与回填脚本 `--dry-run` 校验。
   - 确认日志规划门禁与三端/玩法助手门禁全部通过。

## 失败路径验证清单

- 缩略图生成失败（损坏字节/非图数据）：上传路径捕获并记 warn，降级 `thumb_storage_path = null` 不阻断主上传与原图保存。
- `thumb_storage_path` 为 `NULL`（未回填历史行）：`covers.ts` 与 `repository-work.ts` 自动回落签发 `storage_path` 原图，不报错不裂图。
- `character-assets` 缩略图 404：前端 `CharacterCoverImage` 自动回退原图 URL 再加载；原图也失败才置错误态。
- 批量签名部分/全部失败：保留既有降级日志与错误边界，不吞数据库 5xx。
- 回填脚本单条下载/转码/上传失败：记录失败项继续下一条，重跑仅处理剩余 `NULL`/缺失项。

## 验收命令

```bash
pnpm lint:migrations
pnpm lint:raw-sql
pnpm lint:db-contract
pnpm lint:backend-logging
pnpm lint:complexity
pnpm lint:legacy
pnpm --filter @miniapp/backend typecheck
pnpm --filter @miniapp/backend test -- src/features/creator/covers.test.ts src/features/image-plaza/repository.list-works.test.ts src/features/image-plaza/settlement.test.ts src/routes/characters.test.ts
pnpm --filter @miniapp/frontend typecheck
pnpm --filter @miniapp/frontend test -- src/lib/supabase-image.test.ts src/lib/lobby-recommendation-state.test.ts
```

## 回滚点

- 数据库：`20261229_static_image_thumbnails.sql` 只加两个可空列，不破坏旧代码；如必须移除，另写收缩迁移 `DROP COLUMN IF EXISTS`。
- 应用层：`git revert` 应用提交或设 `CHARACTER_ASSETS_STATIC_THUMBS_ENABLED=0` 即可立即回退。
