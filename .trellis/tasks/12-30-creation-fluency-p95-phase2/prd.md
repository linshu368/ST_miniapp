# 创作板块页面与按钮 P95 优化（二期）

## 1. 背景与前置条件

本任务为一期（`12-30-creation-fluency-p95-phase1`）的后续演进，专门处理需要**轻量共享 API 契约扩展、跨组件路由协同或数据库执行计划深挖**的长尾瓶颈：

- **前置条件**：一期上线并回收连续 24~48h 三端生产数据（`st-fluency-android` / `st-fluency-web` / `st-fluency-telegram` + Prometheus）后，回填一期后基线，仅针对仍有明显长尾的子项实施，避免过度设计。
- **零影响红线**：继续严格隔离在创作板块与图片 Studio 入口，绝不影响项目首开（`st_page_launch`）、公共连接池与其他模块；所有共享契约变更必须向后兼容旧版 Android APK 与未升级 OTA。

## 2. 需求范围（二期候选清单，按一期实测按需启用）

### 2.1 合并「保存并发布」单次原子请求（治理 `creator_publish`）

- **现状痛点**：前端 [use-character-editor-submit.ts](../../../packages/frontend/src/components/creation/use-character-editor-submit.ts) 点击发布仍需串行执行 `POST/PATCH save` + `POST publish` 两次完整 HTTP 往返（弱网双倍 RTT）。
- **目标**：在 `packages/shared` 中向后兼容扩展发布契约（或新增单次原子「保存并发布」入口），把「保存最新草稿 + 发布/关联悬赏」合并为 **1 次 HTTP 请求**，保留现有 revision CAS、幂等与 409/422 错误语义；旧版拆分的 `save` + `publish` 接口完整保留。

### 2.2 试聊 `test-session` 响应附带首屏会话消息（治理 `/chat/:id/test`）

- **现状痛点**：进入 `/chat/:id/test` 需先 `POST /api/creator/characters/:id/test-session` 拿 `sessionId`，再串行请求 `GET /api/v1/conversations/:sessionId`（客户端 P95 1.3~1.7s）。
- **目标**：在 `OpenCreatorTestSessionData` 中新增可选字段（如 `conversation` / 初始首屏消息快照），前端 `onSuccess` 直接写入 React Query `conversationKeys.detail(session.id)` 缓存，砍掉进页后的串行详情请求；旧客户端忽略新增字段无影响。

### 2.3 图片与视频入口乐观跳转 Studio（治理 `create_conversation`）

- **现状痛点**：`/creation` 点击「图片与视频」（[image-studio-entry.tsx](../../../packages/frontend/src/components/creation/image-studio-entry.tsx)）必须先等 `POST /api/image-plaza/conversations` 返回 ID 后才 `router.push('/create/studio/:id')`，导致 `navigate` 类动作 P95 在 TG 端高达 2.3s~3.7s、App 端 963ms（远超 300ms 预算）。
- **目标**：点击后立即导航进入 Studio 空态草稿视图（如 `/create/studio/new` 或等效无阻塞态），在展示输入框与模型配置的同时后台异步/按需创建会话，完成后无缝替换 URL 为真实 `conversation.id`；同时兼顾从影像广场进入与返回 `/creation` 路径。

### 2.4 封面上传二进制直传（治理弱网 `creator_upload_cover`）

- **现状痛点**：`POST /api/creator/covers` 当前通过 JSON `image_base64` 传输，体积膨胀 33% 且有较大 JSON 序列化开销。
- **目标**：视一期并发上传后的实测 P95 决定——若弱网上传仍 >1.5s，则在 `POST /api/creator/covers` 增加 `multipart/form-data` 二进制通道（继续兼容既有 JSON base64 格式给旧版 APK/OTA），消除 33% 体积膨胀。

### 2.5 `/creation/data` 冷查询 SQL / 索引与默认周期深度治理

- **现状痛点**：一期 SWR 解决热查询后，若高产作者首次进入 `/creation/data` 的 `period='all'` 冷查询在真实库仍 >1.0s：
- **目标**：
  1. 在只读生产/影子库对 `analytics-query.ts` 跑 `EXPLAIN (ANALYZE, BUFFERS)`，定位全历史扫描瓶颈；
  2. 如确认缺索引，严格按 `docs/db/CONTRACT.md` 评估并发建索引（`CREATE INDEX CONCURRENTLY`，绝不往 `chat_history` 等热表加附属列，单文件手工 `TEST → PROD`）；
  3. 同步评估是否将默认展示周期从 `all` 调整为 `30d`（需产品/用户拍板，若调整则同步评估 AI 玩法助手手册）。

## 3. 验收标准

- [ ] 开工前已回填一期上线后 24~48h 的三端真实基线，明确二期启用与裁撤的子项。
- [ ] 所有共享契约变更均已跑通 `@miniapp/shared` 单测及 `frontend`、`backend`、`admin` 全消费者 typecheck，并验证向后兼容旧版客户端。
- [ ] 目标指标（上线后 24~48h 同口径复测）：
  - `creator_publish`：三端 P95 ≤ 900ms；
  - `create_conversation`（`/creation`）：三端 P95 ≤ 300ms；
  - `/chat/:id/test`：三端 P95 ≤ 1,200ms；
  - `/creation/data` 冷查询与整体 P95 ≤ 1,000ms。
- [ ] 首开（`st_page_launch`）、非创作页面 P95 无劣化，Prisma `pool_timeout` 保持 0。
