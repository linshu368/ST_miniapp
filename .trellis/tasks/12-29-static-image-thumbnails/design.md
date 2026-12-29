# Technical Design：静态 WebP 缩略图替代 Supabase Storage Image Transformations

## 1. 复用调研（规划门禁 1）

已检索现有模块与 helper：

- `packages/backend/src/features/creator/covers.ts`：现有角色私有封面上传、缓存与签名逻辑；原 `resolvePublicCreatorCoverUrls` 因 `createSignedUrls` 不支持 `transform` 而被迫使用 6 并发单条签名与 >24 条原图降级，本次直接扩展并简化为批量 `createSignedUrls`。
- `packages/backend/src/features/image-plaza/storage.ts` & `repository-work.ts` & `repository-worker.ts` & `seed-import.ts`：已有 `validatePlazaImage`、`signedUrlCache`、`signSharedWorkImagePath`、`deletePlazaImage`、`assertPlazaPath`；直接复用其缓存与路径校验，新增批量签名与缩略图双写。
- `packages/backend/src/routes/admin-supabase-proxy.ts` & `scripts/import-character.ts` & `routes/characters.ts`：现有 `character-assets` 上传与大厅 URL 解析入口，直接扩展。
- `packages/frontend/src/lib/supabase-image.ts` & `components/characters/character-cover-image.tsx`：统一承载 Supabase 图片 URL 分类、过期窗口判断与大厅封面展示，直接在此处收口。
- `packages/backend/src/features/image-plaza/video-media.ts`：已有 `ffmpeg` 子进程封装，但不复用它处理静态图片，原因：`ffmpeg` 每次拉起 OS 子进程耗时长（~150–300ms）、处理 EXIF 旋转与 `cover + top` 裁剪复杂且依赖本地环境安装 `ffmpeg`；采用 `sharp`（v0.33+ prebuilt optionalDependencies）单图 ~15–30ms 且与 `Dockerfile.backend` 的 `node:22-bookworm-slim` + `--ignore-scripts` 兼容。

## 2. 数据库坐标与契约（`docs/db/CONTRACT.md`）

新增单份迁移 `packages/shared/migrations/20261229_static_image_thumbnails.sql`：

- `app_core.character_cover_assets.thumb_storage_path text NULL`
  - 坐标：`app_core` × `E`（实体资产属性），权威写入方：`backend/src/features/creator/covers.ts`（及一次性回填脚本）。
  - 生命周期：随封面资产行永久存在；新行与 `storage_path` 同时写入，历史未回填行 `NULL`。
- `media_plaza.image_plaza_artifacts.thumb_storage_path text NULL`
  - 坐标：`media_plaza` × `E`（实体资产属性），权威写入方：`backend/src/features/image-plaza/`（及一次性回填脚本）。
  - 生命周期：随产物行永久存在；新生成行在结算后回写，历史未回填行 `NULL`。
- 锁与容量：两张表均为小表（生产估算 1,024 行 / 8,079 行），`ADD COLUMN IF NOT EXISTS thumb_storage_path text` 在 PostgreSQL 11+ 为纯元数据操作，不重写表，使用 `BEGIN; SET LOCAL lock_timeout = '5s'; ... COMMIT;` 幂等执行；无需新增索引或改 RLS/ACL（沿用表级权限）。
- 不改动 `billing.settle_image_plaza_generation` 或 `media_plaza.import_image_plaza_seed_work` 等现有 RPC，避免影响计费链路。

## 3. 架构与数据流

### 3.1 共享缩略图生成（`packages/backend/src/lib/image-thumbnail.ts`）

- `generateCoverThumbnail(bytes: Buffer)`:
  - `sharp(bytes, { failOn: 'none', limitInputPixels: 67_108_864 }).rotate().resize(360, 480, { fit: 'cover', position: 'top' }).webp({ quality: 72 }).toBuffer({ resolveWithObject: true })`
- `generatePlazaFeedThumbnail(bytes: Buffer)`:
  - `sharp(bytes, { failOn: 'none', limitInputPixels: 67_108_864 }).rotate().resize({ width: 720, withoutEnlargement: true }).webp({ quality: 75 }).toBuffer({ resolveWithObject: true })`
- 路径辅助：
  - `toCoverThumbPath(storagePath)` → `thumbs/${stripExt(storagePath)}.webp`
  - `toPlazaThumbPath(storagePath)` → `thumbs/${stripExt(storagePath)}.webp`
  - `toCharacterAssetThumbUrl(publicUrl)` / `toCharacterAssetThumbPath(storagePath)`：识别 `/storage/v1/object/public/<bucket>/<relPath>`（且非 `thumbs/`），转换为 `thumbs/<relPathWithoutExt>.webp` 并保留原 query 参数（如 `?v=...`）。

### 3.2 三个桶的读写细节

1. **`character-covers`**（[covers.ts](file:///d:/codeReposity/wq/ST_miniapp/packages/backend/src/features/creator/covers.ts)）：
   - 写入：`createCreatorCoverAsset` 上传原图后生成并上传 `thumbPath = thumbs/${userId}/${input.id}/${uuid}.webp`；若缩略图生成或上传失败，记录 warn 日志并令 `thumbPath = null`（不阻断封面创建）；写入 `character_cover_assets` 时带 `thumb_storage_path: thumbPath`；DB 失败补偿时清理原图与缩略图。
   - 读取：`resolvePublicCreatorCoverUrls` 查 `select id, storage_path, thumb_storage_path from app_core.character_cover_assets where id = any(${misses}::uuid[])`，目标路径取 `a.thumb_storage_path || a.storage_path`，使用单次 `createSignedUrls(paths, 86_400)` 批量签名（按 chunk ≤ 100 批保护大请求），写入 `publicThumbSigned` 缓存（12h TTL）；`resolveCreatorCoverUrl` 仍签原图 `storage_path`（60m TTL）。

2. **`image-plaza`**（[storage.ts](file:///d:/codeReposity/wq/ST_miniapp/packages/backend/src/features/image-plaza/storage.ts)、[repository-work.ts](file:///d:/codeReposity/wq/ST_miniapp/packages/backend/src/features/image-plaza/repository-work.ts)、[repository-worker.ts](file:///d:/codeReposity/wq/ST_miniapp/packages/backend/src/features/image-plaza/repository-worker.ts)、[seed-import.ts](file:///d:/codeReposity/wq/ST_miniapp/packages/backend/src/features/image-plaza/seed-import.ts)）：
   - 写入：`uploadPlazaImage`（当 `namespace === 'attempts'`）与 `uploadSeedPlazaImage` 生成并上传 `thumbStoragePath = thumbs/${stripExt(storagePath)}.webp`（失败降级 `thumbStoragePath: null` + warn 日志）；结算 RPC 成功后，以 best-effort `UPDATE media_plaza.image_plaza_artifacts SET thumb_storage_path = $1 WHERE ...` 写入，失败记 warn 不回滚已结算作品。
   - 删除：`deletePlazaImage(path, thumbPath?)` 支持同时删除缩略图；`assertPlazaPath` 放行 `thumbs/image-plaza/...webp`。
   - 读取：`repository-work.ts` 查 `select id, storage_path, thumb_storage_path from media_plaza.image_plaza_artifacts ...`；`options.feedImages === true` 时取 `artifact.thumb_storage_path ?? artifact.storage_path`，调用新增批量签名 `signSharedWorkImagePaths(paths)`（命中进程内缓存直接返回，miss 合并单次 `createSignedUrls(missing, 86_400)`，彻底移除 `transform`）；详情页与 studio 仍走原图 `storage_path`。

3. **`character-assets`**（[admin-supabase-proxy.ts](file:///d:/codeReposity/wq/ST_miniapp/packages/backend/src/routes/admin-supabase-proxy.ts)、[import-character.ts](file:///d:/codeReposity/wq/ST_miniapp/scripts/import-character.ts)、[routes/characters.ts](file:///d:/codeReposity/wq/ST_miniapp/packages/backend/src/routes/characters.ts)）：
   - 写入：运营台上传 `characters/platform_${characterId}.png` 与 `import-character.ts` 导入时，同步生成并 `upsert: true` 上传 `thumbs/characters/platform_${characterId}.webp`（失败降级 warn，不阻断原图上传）。
   - 读取：`resolvePublicCharacterAvatarUrls` 对公开 `character-assets` URL 改写为 `thumbs/...webp`（受环境变量 `CHARACTER_ASSETS_STATIC_THUMBS_ENABLED` 默认开启控制，方便灰度/快速回退；详情页 `resolveCharacterDisplayAvatarUrl` 返回原图）。

4. **前端三端一致适配（`packages/frontend`）**：
   - [supabase-image.ts](file:///d:/codeReposity/wq/ST_miniapp/packages/frontend/src/lib/supabase-image.ts)：
     - `supabasePublicImageUrl` 直接透传 `source`（不再改写 `/render/image/public/`）；`supabasePublicImageSrcSet` 返回 `undefined`。
     - 新增 `fallbackOriginalPublicImageUrl(url)`：将 `/storage/v1/object/public/character-assets/thumbs/<path>.webp`（若加载 404）还原为原图候选 `.png`，供 `CharacterCoverImage` 兜底。
     - `isExpiredSignedAvatarUrl` 将 `/storage/v1/object/sign/character-covers/thumbs/` 与旧 `/storage/v1/render/image/sign/` 同等视为 6 小时窗口（`THUMB_SIGNED_AVATAR_MAX_AGE_MS`）。
   - [character-cover-image.tsx](file:///d:/codeReposity/wq/ST_miniapp/packages/frontend/src/components/characters/character-cover-image.tsx)：当 `avatarUrl` 为 `character-assets/thumbs/*.webp` 且触发 `onError` 时，先自动降级一次到原图 URL，原图也失败再置 `imageFailed`。

## 4. 可靠性设计（规划门禁 2）

- **超时**：所有 Storage 上传、下载与批量签名均保持既有显式超时（6s–15s）；`sharp` 设 `limitInputPixels: 67_108_864`（8192×8192）防大图内存放大（decompression bomb）。
- **重试与幂等**：缩略图生成为纯 CPU 计算不重试；回填脚本按 `thumb_storage_path IS NULL` 或已存在集合跳过，上传使用 `upsert: true`，天然幂等且可断点续跑。
- **并发与隔离**：`covers.ts` 与 `image-plaza/storage.ts` 保留进程内单飞与有界 LRU 缓存上限，批量签名按每批 ≤ 100 切分防单次请求过大；回填脚本通过受控并发池（默认 6）执行。
- **降级与补偿**：缩略图生成/上传失败降级为 `thumb_storage_path = null` 并回落原图，绝不阻塞主上传、结算或展示；前端对公开桶缩略图 404 自动回落原图。
- **限流与容量**：不新增 API 限流；额外存储约 ~535 MB（远低于 Pro 100 GB 额度）；回填下载 Egress 约 5–10 GB（远低于 Pro 250 GB 额度）。
- **可观测性**：复用现有 Pino logger，新增受控 warn/info 摘要事件（不记录签名 token、图片字节或用户隐私）。

## 5. 最小充分方案（规划门禁 3）

- 新增运行文件仅 1 个共享工具（`packages/backend/src/lib/image-thumbnail.ts`）、1 份迁移（`20261229_static_image_thumbnails.sql`）、1 个回填脚本（`packages/backend/src/scripts/backfill-image-thumbnails.ts`）。
- 拒绝的过度设计：不引入 Cloudflare R2 / Cloudflare Images、不做多尺寸响应式 `srcSet` 变体（每类仅 1 个固定尺寸 WebP）、不改动计费 RPC、不建异步缩略图任务队列表（同步生成仅 ~20ms，失败回落原图，历史靠一次性脚本补齐）。

## 6. 演进、发布顺序与回滚（规划门禁 4）

1. **先库后码（TEST → 生产）**：通过 GitHub Actions `Database Migration` 执行 `20261229_static_image_thumbnails.sql`。
2. **先发前端、再切后端公开桶缩略图 URL**（或后端部署时先 `CHARACTER_ASSETS_STATIC_THUMBS_ENABLED=0`，待回填完成且前端已发再切 `1`）：避免旧前端把 `thumbs/*.webp` 再改写成 `/render/image/public/thumbs/*.webp`。
3. **执行回填脚本**：先 TEST 跑完抽验，再生产跑 `character-assets` → `character-covers` → `image-plaza`（优先按热门 `initial_feed_order` 顺序）。
4. **回滚策略**：原图与原列完整保留，任意阶段发现异常只需回滚应用代码或关闭 `CHARACTER_ASSETS_STATIC_THUMBS_ENABLED=0`，无需删列或数据回滚。
