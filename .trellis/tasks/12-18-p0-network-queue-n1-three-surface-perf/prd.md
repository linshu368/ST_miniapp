# PRD：三端首屏队列、/chats N+1、CORS 预检与连接池并发治理（含 Wave 0 止血）

## 1. 背景与线上实证（Grafana + Sentry 48h 生产数据）

基于 2026-12-16 11:30–2026-12-18 11:30 CST 生产环境 Grafana + Sentry 48h 实测，以及对已合入最新 `main` 的 `feat_web_android`（`797868ffc`）源码审计，当前系统打开 P95 恶化与三端并发风险由以下 **5 类 P0 根因**主导：

1. **Wave 0 既有未合入提交中的 2 处失效点**：
   - `5379dc369` 虽然给 `ChatMessageBubble` 加了 `React.memo`，但 `useChatVoice` 的 `load`/`generate` 未 memo、`useConversationTurn` 的 `runTurn` 依赖 `messages` 数组，导致流式每帧仍 100% 击穿气泡 `memo`（Sentry 实测 `/chat/:id` LOAF P95 达 `930ms`，点击 INP P95 达 `391ms`）。
   - `29c329b05` 在 `ProductAuthGate` 为 `/chats` 新增的冷启预热使用了 `['conversations','list','all']`（而 `/chats` 实际读 `groups`/`pages`），造成 100% cache miss 且与未标 `critical` 的 `/api/auth/session` 抢占仅有的 2 个 `normal` 槽位。
2. **`/chats` 列表 N+1 详情请求风暴（头号队列杀手）**：
   - 80%+ 冷启动落在 `/chats`（Android `st_page_launch` P95 `12,399ms`、213 次 stall；Sentry `pageload` P95 `20,109ms`、LOAF P95 `1,634ms`）。
   - 因 `/api/v1/conversations/groups` 与 `/api/v1/conversations` 未返回角色名/头像，`useSessionCharacter` 在无大厅缓存时并发打出最多 20 个 `GET /api/characters/:id?session_id=...`，48h 造成 `12,755` 次后端命中、`3,863` 次前端 abort、`1,001` 次后端 4xx（Sentry `api.request_failed` 前 15 名几乎全是该路径、`slow_request` 榜首 355 次），并把 2 槽队列堵死 4–5 秒。
3. **跨站 CORS `OPTIONS` 预检占全站请求 37%（48h `99,848` 次）**：
   - `apiClientOnce` 对所有请求（含公开 GET 与 Web Cookie 简单 GET）无条件添加 `X-Request-Id`、`X-Client-Surface`，触发每唯一 URL 一次完整 `OPTIONS` RTT；叠加冷启 TLS 握手导致 `/api/auth/session` 后端仅 `72ms`、客户端 `headers` P95 却高达 `3,146ms`。
4. **前端并发帽过严 + 优先级错配 + `/novels` 假卡死 + Android 策略缺失**：
   - 三端固定 `maxInFlight = 3`（非 critical 仅 2 槽）且超时从入队起算，导致 `st_api_queue` P95 普遍 `3.1s–5.05s`，`/api/growth/prompts` 48h 超时 **244 次（11.5%，Sentry `api.request_failed` 榜首 258 次）**。
   - `/novels` 与 `/novels/:id/read` 未接 `usePageReady` / `markCriticalSettled()`，48h 产生 **295 次假 `st_page_stall`** 与 `0` 条 `ready`。
   - Android `backgroundRoutePrefetchLimit = 1` 导致 `/profile` 永不预取（挂载仅 `28ms`，但点击→挂载耗时 `4.55s`，总导航 P95 `4,573ms`）；Android 独立 APK 上 `getTelegramPlatform()` 返回 `'unknown'` 导致所有 Android 策略与静默窗完全不生效，且加载 `/growth-api/sdk.js` 必 404。
5. **Web / Android 三端放量下 Prisma 连接池耗尽风险（`connection_limit = 10` / DB `max_connections = 60`）**：
   - `readProductSession`（Web/Android 每请求必查）与 `runtime-config.ts` 均无跨请求 TTL 缓存与 single-flight，单页 6 路并发请求瞬间占掉 6/10 连接池槽位。
6. **高频冗余请求与交互队列阻塞（Sentry `action_stall` & `slow_request` 补充实证）**：
   - **签到动作卡顿占全站 `action_stall` 的 75%（30/40 次）**：`POST /api/wallet/checkin` 未标 `critical`，在 `/profile` 9–10 个次要请求齐射时被堵在 2 槽队列后。
   - **`/api/characters/social` 48h 高达 `14,721` 次（全站第 5 大流量）**：`useCharacterSocialsQuery` 按渐进渲染增长的 `ids`（`4→8→12→16`）生成全新 batch key，每次加载更多都把前面已缓存的角色重复再查一遍，且走 `normal` 优先级抢占队列。
   - **`voice`（520 次 `slow_request`）与 `bio-link/check`（160 次 `slow_request`）**：`useVoiceConfigQuery`/`useSessionVoiceQuery` 为 `staleTime: 0` + `normal`；`useBioLinkStatusQuery` 无 `signal` + `normal`。
   - **`/chats` 主线程冻结（Sentry `2,600` 次 LOAF，P95 `1,634ms`）**：高出 `/chat/:id`（`930ms`），需同步排查并削减会话列表首屏同步渲染与每行 hook 挂载开销。

## 2. 需求目标

1. **Wave 0 止血**：修复 `ChatMessageBubble` 流式 `memo` 失效与 `ProductAuthGate` `/chats` 预热失配，确保流式输出期间历史气泡 0 重渲染。
2. **彻底消灭 `/chats` N+1**：会话列表/分组接口直连 Postgres 并内联返回角色名与头像，冷启 `/chats` 时 `GET /api/characters/:id` 触发次数降至 **0**。
3. **压降客户端排队与 CORS 预检**：按端放宽并发帽、重排核心/后台优先级、扩充离页请求取消，并将公开 GET 及不依赖自定义头的简单 GET 降级为 CORS Simple Request，显著减少 `OPTIONS` 预检。
4. **修复 `/novels` 观测与 Android 三端体验短板**：补齐 `/novels` 与阅读页 `usePageReady`；修复 Android APK 平台识别、`/growth-api/sdk.js` 404、过晚 `warmApiConnection()` 及 `/profile` 预取策略。
5. **加固三端连接池底座**：为 `readProductSession` 与 `runtime-config.ts` 增加短 TTL 有界内存缓存与 single-flight（登出/写配置立即失效），防止三端并发击穿 `connection_limit=10`。

## 3. 范围与非目标

- **在范围内**：`packages/shared`（`ChatSession` 增量可选字段）、`packages/backend`（会话分组/列表直连 PG + 内联角色摘要、`readProductSession` 与 `runtime-config` 短缓存、CORS 兼容）、`packages/frontend`（Wave 0 修复、并发帽与优先级、`useSessionCharacter`、简单 GET 预检瘦身、`/novels` 就绪、Android APK 识别与打包清理）。
- **不在范围内**：
  - 不做数据库 Schema 迁移（零 DDL 变更）。
  - 其他后端慢接口（`tag-counts`、`text-postprocess`、`recommendation`、`models/config`、`creator/analytics`、`starter-chips`）归入独立任务 `12-18-backend-hot-queries-direct-pg`。
  - 流式 Markdown 拆段、Faro 延后加载与 Fastify 限流归入 `12-18-chat-streaming-bundle-and-rate-limit`。

## 4. 验收标准

1. **核心指标目标（发布后 24–48h Grafana + Sentry 同口径对照）**：
   - `/chats` 冷启 `st_page_launch` P95：Android `12,399ms → <= 5,500ms`，iOS `9,599ms → <= 4,500ms`。
   - `/profile` Android 站内导航 P95：`4,573ms → <= 1,200ms`。
   - `st_api_queue` P95（`notifications`/`settings`/`character_detail`/`growth` 等）：`3,400–5,050ms → <= 300ms`；`/api/growth/prompts` 超时率 `11.5% → < 1%`。
   - `/chats` 列表触发的 `character_detail` abort/4xx 下降 >90%；全站 `OPTIONS` 预检占比明显下降；`/novels` 假 `st_page_stall` 从 `295` 降至 `< 10` 且 `ready` 正常上报。
2. **功能与安全零回归**：
   - 登出或失效 Cookie 立即清除本地 `readProductSession` 缓存，401 清理 Cookie 与 Web 游客态行为不变；Admin 修改 runtime config 后同进程立即失效缓存。
   - 历史版本锁定会话（`character_version_id != null`）在 `/chats` 列表展示对应版本角色名与头像，缺失角色时优雅回退默认标题/图标不报 500。
   - 三端（Telegram MiniApp / Web / Android APK）构建、类型检查、现有单测与 UI 验收均通过。
