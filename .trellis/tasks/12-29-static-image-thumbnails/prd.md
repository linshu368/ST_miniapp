# PRD：静态 WebP 缩略图替代 Supabase Storage Image Transformations

## 背景与目标

生产 Supabase 账单显示，计费周期仅过去约 5 天，`Storage Image Transformations` 已产生 \$10.00（突破 1,100 张去重原图），且随公开角色封面与图片广场（存量约 8,079 张作品图）持续浏览，月费用将不断阶梯跳档（\$5 / 1,000 张）。

本任务目标：

1. 彻底停用所有运行路径上的 Supabase Storage Image Transformations（`/storage/v1/render/image/*`），将该项月费降至 \$0。
2. 保持三端（Telegram / Web / Android）大厅、作者主页、创作者数据与图片广场的首图加载性能不退化，且保留原图供详情页、下载与聊天背景使用。
3. 为 3 个涉及桶（`character-assets`、`character-covers`、`image-plaza`）的全部存量资源提供幂等、可断点续跑的回填脚本与零裂图切换方案。

## 需求范围

1. **后端缩略图生成（`sharp`）**：
   - 新增共享图片缩略图工具，使用 `sharp` 将原图压缩为 WebP 静态缩略图：
     - 角色封面档（`character-covers`、`character-assets`）：`360×480`，`fit: 'cover'`，`position: 'top'`，`quality: 72`。
     - 图片广场列表档（`image-plaza`）：宽 ≤ `720`，保持宽高比且不放大（`withoutEnlargement: true`），`quality: 75`。
   - 新上传路径自动生成并上传静态缩略图，不覆盖或修改原图：
     - 创作者封面上传（`createCreatorCoverAsset`）
     - 图片广场生成入库（`uploadPlazaImage` 的 `attempts` 命名空间）与种子导入（`uploadSeedPlazaImage`）
     - 运营台角色头像上传（`POST /api/admin/character-assets/:characterId`）与本地导入脚本（`scripts/import-character.ts`）
2. **数据库结构扩展**：
   - 为 `app_core.character_cover_assets` 与 `media_plaza.image_plaza_artifacts` 增加可空列 `thumb_storage_path text`，用于精确记录静态缩略图对象路径并在未回填/失败时安全回落原图。
   - 不改 `app_core.characters` 表结构，`character-assets` 公开桶采用 `thumbs/<原相对路径去后缀>.webp` 路径约定。
3. **后端读取与签名路径**：
   - 移除所有对 Supabase Storage `{ transform }` 参数的传递。
   - `character-covers` 公开列表封面改用单次批量 `createSignedUrls` 签发 `COALESCE(thumb_storage_path, storage_path)`（保留 24h TTL 与 12h 进程内缓存）。
   - `image-plaza` feed 列表改用批量 `createSignedUrls` 签发 `thumb_storage_path ?? storage_path`（24h TTL 与进程内缓存）；详情页与 studio 保持原图。
   - `character-assets` 公开列表封面返回 `thumbs/<原路径>.webp`；详情页与聊天背景保持原图。
4. **前端清理与容错（三端一致）**：
   - `supabasePublicImageUrl` / `supabasePublicImageSrcSet` 不再改写为 `/storage/v1/render/image/public/`。
   - `isExpiredSignedAvatarUrl` 识别 `/object/sign/character-covers/thumbs/`，保持 6 小时前端缓存窗口不退化为 45 分钟。
   - 大厅封面组件在 `character-assets/thumbs/*.webp` 加载失败（404）时自动回退一次到原图 URL，确保零裂图。
5. **存量资源回填脚本**：
   - 提供支持 `--bucket character-assets | character-covers | image-plaza`、`--dry-run`、`--limit`、`--concurrency` 的幂等回填脚本，仅走 `/storage/v1/object/` 读写，不触发任何 Image Transformation 计费。

## 非目标与约束

- 不引入新外部存储或新 CDN（继续存于现有 Supabase Storage 桶）。
- 不修改或删除任何现有原图。
- 不修改计费或结算数据库 RPC（`billing.settle_image_plaza_generation`、`media_plaza.import_image_plaza_seed_work`）。
- 仅在用户明确要求范围内更新受影响的既有测试，不擅自改变无关模块或用户工作区未提交文件。

## 验收标准

1. 代码库运行路径（`packages/backend/src`、`packages/frontend/src`）不再构造或请求 `/storage/v1/render/image/`，不再向 Supabase Storage 传 `transform`。
2. 迁移文件符合仓库规范并通过 `pnpm lint:migrations`、`pnpm lint:raw-sql`、`pnpm lint:db-contract`、`pnpm lint:backend-logging`、`pnpm lint:complexity`。
3. 后端与前端 typecheck 及既有相关单测全部通过；`sharp` 缩略图生成、上传双写与降级、批量签名、前端回退逻辑均有验证。
4. 存量回填脚本支持按桶幂等执行、断点续跑与 `--dry-run`，实测可处理 3 个桶并在无原图或单条损坏时安全跳过并汇总失败项。
5. 上线并完成回填后，生产 `edge_logs` 中 `/storage/v1/render/image/` 请求量趋近于 0，大厅与图片广场首图正常渲染、无 404 裂图。
