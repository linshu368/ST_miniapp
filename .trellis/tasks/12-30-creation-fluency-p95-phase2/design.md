# 技术设计：创作板块页面与按钮 P95 优化（二期）

## 1. 设计前提与数据门禁

- 本设计基于一期（`12-30-creation-fluency-p95-phase1`）完成后仍可能残留的**跨网络 RTT 与协议层开销**提前规划；
- **实际开工前必须回填一期 24~48h 线上实测**：若某子项在一期已达标（例如 `creator_upload_cover` 并发上传后 P95 已落到 ≤800ms），则二期直接跳过该子项，遵循「不为假设中的需求搭框架」。

## 2. 候选子项技术方案

### 2.1 单次原子「保存并发布」（`creator_publish`）

- **契约（`packages/shared/src/api/creator-characters.ts`）**：
  - 方案 A（推荐，最小变更）：扩展 `PublishCreatorCharacterSchema` 允许可选携带 `draft` 与 `cover_asset_id`（新卡允许以 `id` 幂等建卡后直接发布），或新增 `POST /api/creator/characters/:id/save-and-publish`（保留原 `POST /save` 与 `POST /publish` 完整兼容旧客户端）。
  - 后端在单次请求内完成：① 校验 draft 与必填字段；② 直连执行保存+发布原子写入（复用 `app_core.mutate_creator_character` 或同事务内短语句，严禁在事务中做外部审核/网络调用）；③ 如带 `wish_id` 且发布公开，在发布提交后再执行 `linkPublishedWish`（保持「发布已持久化，悬赏失败不回滚发布」既有语义）。
- **收益**：消除 1 次完整 HTTP RTT 与一次冗余序列校验，再砍掉 300~600ms。

### 2.2 试聊 `test-session` 返回首屏会话详情（`/chat/:id/test`）

- **契约（`packages/shared/src/api/creator-test.ts`）**：
  - `OpenCreatorTestSessionData` 新增可选字段 `messages` / `conversation`（与 `GET /api/v1/conversations/:id` 返回结构复用同一 shared 类型）。
- **后端**：`openCreatorTestSession` 完成后，同一次请求里直接通过直连短 SQL 读取该试聊段首屏消息（一段最多 8 轮，行数极小 <20 行，耗时 <15ms）一并返回。
- **前端**：`useOpenCreatorTestSessionMutation` 的 `onSuccess` 直接 `client.setQueryData(conversationKeys.detail(data.session.id), ...)`（替代原有 `invalidateQueries` 触发的二次请求），实现进试聊页 **1 次 HTTP 即 ready**。

### 2.3 图片与视频入口乐观跳转 Studio（`create_conversation`）

- **前端路由与状态**：
  - 支持 `/create/studio/new`（或由 `ImageStudioEntry` 立即跳入无 `id` 的 Studio 草稿态），页面挂载即立即可交互（渲染输入框、比例、模型配置，配置由 `prefetchImagePlazaConfig` 提供）。
  - 后台静默调用 `POST /api/image-plaza/conversations`（或在用户点击「生成」前确保完成建会话并 `router.replace('/create/studio/' + id, { scroll: false })`）。
  - 注意同步兼容 `rememberStudioReturn('/creation')` 与 `completePendingRouteActions('/create/studio/:id')`，并核对 Android Web / Next.js 两套路由表（`packages/frontend/src/app/` 与 `packages/frontend/src/web/`）一致。

### 2.4 封面上传 `multipart/form-data` 二进制直传（条件触发）

- **仅当一期实测 `creator_upload_cover` P95 仍 >1.2s 时启用**：
  - `POST /api/creator/covers` 按 `Content-Type` 同时支持 `multipart/form-data`（二进制 `Blob` + `id` 字段）与既有 `application/json`（`image_base64`，兼容旧版 APK）。
  - 前端 `prepareCoverImage` 直接输出 `Blob` 走 `FormData`，省去 `FileReader` Base64 转换、33% 体积膨胀与大字符串 JSON 序列化。

### 2.5 `/creation/data` 冷查询索引 / 默认周期评估（条件触发）

- **仅当一期 SWR + 去冗余物化后冷查询仍 >1.0s 时启用**：
  1. 先对 `analytics-query.ts` 在真实库执行只读 `EXPLAIN (ANALYZE, BUFFERS)`，定位耗时占比最高的具体表（`experience.chat_history` / `billing.character_creator_rewards` / `features.character_comments`）。
  2. 若确需加索引，遵守 `docs/db/CONTRACT.md`：
     - 仅做 `CREATE INDEX CONCURRENTLY`，绝不往热表加附属列；
     - 迁移文件放 `packages/shared/migrations/`，同步更新 `docs/db/registry.yaml` 与 `registry-digest.md`，写明回滚语句，手工按 `TEST → PROD` 执行。
  3. 若属于高产作者 `period='all'` 天然全历史扫描上限，向产品提出默认切 `30d` 方案由用户拍板。

## 3. 连接池与隔离约束

- 继续沿用一期全部连接池红线：不增大 `connection_limit`、不在事务内做 Storage/外部请求、不触碰首开（`st_page_launch`）与其他模块路由。
- 若二期引入新索引迁移，必须单文件独立执行、避开业务高峰并验证锁等待时间。

## 4. 兼容与回滚

- **向后兼容**：所有后端接口均同时兼容新旧请求/响应格式；先发后端、再发前端（Vercel / Android OTA）。
- **回滚**：前端可独立回滚至旧版契约调用；后端如未动迁移可直接回滚部署；若含索引迁移，回滚仅需 `DROP INDEX CONCURRENTLY`。
