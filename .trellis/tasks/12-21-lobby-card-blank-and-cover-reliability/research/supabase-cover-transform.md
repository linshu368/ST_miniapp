# Supabase 套餐与创作者公开封面 360×480 缩略图化调研

- 调研时间：2026-12-21（CST）
- 调研目标：确认当前生产与测试环境的 Supabase 套餐是否已开启 Storage Image Transformations（特别是私有桶 `character-covers` 的签名缩略图 `/storage/v1/render/image/sign/`），评估 `360×480` 缩略图化的 SDK 兼容性、成本模型与落地约束。

## 1. 结论摘要

1. **套餐能力已具备（生产 + 测试均已开启）**：实测探测生产项目与测试项目的 `/storage/v1/render/image/public/` 和 `/storage/v1/render/image/sign/` 均已进入对象检索/JWT 校验阶段，未返回 Free Plan / 禁用状态的 `FeatureNotEnabled` / `403`；且生产 `image-plaza` 模块已在稳定使用私有桶签名缩略图。
2. **SDK 关键限制（`@supabase/storage-js@2.107.0`）**：
   - `createSignedUrl(path, expiresIn, { transform })`（单条签名）**支持 `transform`**，会向 `POST /storage/v1/object/sign/{bucket}/{path}` 发送 `{ expiresIn, transform }` 并返回 `/storage/v1/render/image/sign/...?token=...`。
   - `createSignedUrls(paths, expiresIn, options)`（批量签名，当前 [covers.ts](../../../../packages/backend/src/features/creator/covers.ts) 第 82 行所用）**不支持 `transform`**——经检查已安装依赖 `node_modules/.pnpm/@supabase+storage-js@2.107.0/node_modules/@supabase/storage-js/dist/index.mjs`，该方法仅发送 `{ expiresIn, paths }`，完全忽略 `options.transform`。
3. **计费模型与可控性**：
   - Supabase Pro 及以上套餐启用 Image Transformations，包含 **100 张源图 / 计费周期**，超出后按 **$5 / 1,000 张源图 / 月** 计费。
   - 计费按**当月被转换的不重复源图文件数（origin images）**计算，不按请求次数、也不按转换规格数重复计费；固定单一规格 `{ width: 360, height: 480, resize: 'cover', quality: 68 }` 配合长 TTL + 进程内签名缓存可最大化 CDN 命中率且避免额外源图浪费。

## 2. 实测与代码证据

### 2.1 线上与测试环境只读探测结果

| 环境       | 项目域名                                   | 探测端点                                                                                                                        | 实际响应                                                                                            | 结论                               |
| ---------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Production | `https://wbtsfzozlmurljvglhpn.supabase.co` | `GET /storage/v1/render/image/public/character-assets/nonexistent.png?width=360&height=480&resize=cover&quality=68`             | `400 {"statusCode":"404","error":"not_found","message":"Object not found","code":"NoSuchKey"}`      | Public Image Transformation 已启用 |
| Production | `https://wbtsfzozlmurljvglhpn.supabase.co` | `GET /storage/v1/render/image/sign/character-covers/nonexistent.jpg?token=invalid&width=360&height=480&resize=cover&quality=68` | `400 {"statusCode":"400","error":"InvalidJWT","message":"Invalid Compact JWS","code":"InvalidJWT"}` | Signed Image Transformation 已启用 |
| Test       | `https://zoqelpfhurwehlvypryl.supabase.co` | 同上两个端点                                                                                                                    | 与 Production 完全一致（`NoSuchKey` / `InvalidJWT`）                                                | Test 环境同样已启用                |

> 注：遵守 `AGENTS.md` 数据库规范，未读取任何业务表行数据，仅对不存在路径发起只读 HTTP 探测。

### 2.2 仓库内已有生产先例（`image-plaza`）

- [packages/backend/src/features/image-plaza/storage.ts](../../../../packages/backend/src/features/image-plaza/storage.ts) 第 26 行与第 193–251 行：
  - 已公开作品图使用 `SHARED_WORK_IMAGE_URL_TTL_SECONDS = 24 * 60 * 60`（24 小时）+ 进程内 `signedUrlCache` + `signedUrlInflight` 单飞去重 + 提前刷新余量。
  - [packages/backend/src/features/image-plaza/repository-work.ts](../../../../packages/backend/src/features/image-plaza/repository-work.ts) 第 90–93 行：在 feed 列表路径调用 `signSharedWorkImagePath(artifact.storage_path, { width: 720, quality: 72 })`，走的是 `createSignedUrl(..., { transform })`。
- 官方角色卡使用公开桶 `character-assets`，前端 [packages/frontend/src/lib/supabase-image.ts](../../../../packages/frontend/src/lib/supabase-image.ts) 第 15–34 行已在线上稳定将其改写为 `/storage/v1/render/image/public/...?width=360&height=480&resize=cover&quality=68`，但对 `/storage/v1/object/sign/` 路径原样返回。

### 2.3 `@supabase/storage-js@2.107.0` SDK 源码核对

- `createSignedUrl(path, expiresIn, options)`：检测 `options.transform` 非空对象时，向 `${url}/object/sign/${_path}` 发送 `{ expiresIn, transform: options.transform }`。
- `createSignedUrls(paths, expiresIn, options)`：向 `${url}/object/sign/${bucketId}` 固定发送 `{ expiresIn, paths }`，**不会传递 `transform`**。

## 3. 创作者公开封面 360×480 缩略图化方案对比

| 方案                                                                                                     | 做法                                                                                                                                                                                                                                                                                                                          | 优点                                                                                                                                                                                                                     | 缺点 / 风险                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **方案 1（推荐）**：大厅列表用 `createSignedUrl(..., { transform })` + 有界并发 + 单飞 + 长 TTL 进程缓存 | 公开大厅列表调用 `resolvePublicCreatorCoverUrls` 时，为每个未命中缓存的 `storage_path` 签发 `24h` TTL、`{ width: 360, height: 480, resize: 'cover', quality: 68 }` 的签名缩略图，进程内缓存 `12h`（确保下发剩余寿命 `>= 12h`），并发上限 `6` + 单飞去重；详情页 `resolveCreatorCoverUrl` 仍保留原图签名（支持全屏放大查看）。 | 零 DB/Bucket 迁移；直接复用现有 `character-covers` 私有桶与 Supabase 已有能力；详情全屏查看仍是清晰原图；热命中后 0 次上游 HTTP；签名余量从 5 分钟提升至 `>= 12` 小时；大厅图体积从最高 2MB/1024px 降为 360×480 缩略图。 | 进程冷启后首次全量列表（`GET /api/characters`）若有大量未缓存创作者封面，需并发调用多次单条 `createSignedUrl`（需控制总超时预算 + 降级回退批量原图 `createSignedUrls`，防止冷启超时）。 |
| **方案 2**：直调 Storage REST `POST /object/sign/{bucket}` 传 `paths + transform`                        | 绕过 SDK 手写批量签名 HTTP 请求                                                                                                                                                                                                                                                                                               | 若 Storage 服务端支持批量 `transform`，单次往返即可完成                                                                                                                                                                  | 绕过官方 SDK 封装且需实测目标 Supabase Storage 版本是否真的按批量 `transform` 签 JWT，后续升级兼容性无保障，且受 `lint:backend-logging` transport 约束需额外维护。                      |
| **方案 3**：公开上架时将封面拷贝到公开桶并生成缩略图                                                     | 审核发布时复制到公开桶，直接走 `/render/image/public/`                                                                                                                                                                                                                                                                        | 彻底免签名、永久缓存                                                                                                                                                                                                     | 涉及存量数据回填、下架/转私密/删除时的对象清理与同步、以及 DB/Storage 契约变更，改动面远超最小充分原则。                                                                                |

### 推荐策略（结合方案 1 的冷启安全兜底）

- **首屏头卡（`loadLobbyHeadCards`，最多 12 张卡）**：直接走方案 1（最多 12 张卡，并发 6 只需 1–2 轮往返，且绝大多数命中进程内 `12h` 缓存），稳定产出 `360×480` 缩略图 + `>= 12h` 剩余寿命。
- **全量目录（`GET /api/characters`）**：复用同一份 `signedLobbyThumbCache`（按 `assetId` 缓存，TTL 24h / 进程缓存 12h）；若一次请求的冷缓存 miss 数量超过阈值（例如 `> 24` 张，通常仅发生在副本刚重启的第一次全量列表请求），先用批量 `createSignedUrls(..., 24h)` 兜底保低延迟，同时异步限量预热缩略图缓存，避免首次全量列表被大量单条签名拖慢。
- **详情页（`GET /api/characters/:id`）**：继续使用独立的原图签名缓存（`resolveCreatorCoverUrl`，不含 `360×480` transform），保证 [character-detail-sheet.tsx](../../../../packages/frontend/src/components/characters/character-detail-sheet.tsx) 打开全屏预览 [character-cover-viewer.tsx](../../../../packages/frontend/src/components/characters/character-cover-viewer.tsx) 时仍是高清原图。
