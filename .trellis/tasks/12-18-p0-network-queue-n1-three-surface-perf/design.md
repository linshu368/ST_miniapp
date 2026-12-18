# 技术设计：三端首屏队列、/chats N+1、CORS 预检与连接池并发治理

## 1. 复用调研

| 已有实现                                          | 位置                                                                        | 决策                   | 理由                                                                                                                                                |
| ------------------------------------------------- | --------------------------------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `queryRestShapedRows` / `callDbFunction`          | `packages/backend/src/lib/db.ts`                                            | **复用**               | 已封装直连 Postgres（Supavisor）且输出与 PostgREST 同形，可直接迁移 `ChatFolderRepository`、`ChatSessionRepository` 与 `getStoryName`，零映射改动。 |
| `resolvePublicCreatorCoverUrls`                   | `packages/backend/src/features/creator/covers.ts`                           | **复用**               | 已在 `6cdb7d788` 迁移为直连 Postgres 批量查封面路径 + 批量签名缓存，可直接用于为会话列表批量补齐角色头像 URL。                                      |
| `useConversationGroupsQuery` / `conversationKeys` | `packages/frontend/src/lib/api/conversation-folders.ts`, `conversations.ts` | **复用并对齐预热 key** | 修正 `product-auth-gate.tsx` 直接预取 `/chats` 实际消费的 `groups` / `pages` queryKey，避免新增平行缓存。                                           |
| `detectRuntimeClientSurface` / `detectClientOs`   | `packages/frontend/src/lib/policy/defaults.ts`, `lib/perf/env-tags.ts`      | **复用**               | 已有准确的三端与 OS 检测，直接补入 `mobilePlatformGroup()` 与 `navigationQuietWindow`，无需新建平台识别器。                                         |
| `usePageReady` / `markCriticalSettled`            | `packages/frontend/src/lib/perf/page-ready.ts`, `lib/entry-phase.ts`        | **复用**               | 全站统一页面就绪上报协议，直接接入 `/novels` 与阅读页。                                                                                             |

## 2. 核心设计方案

### 2.1 Wave 0 修复（释放 `5379dc369` / `29c329b05` 真实收益）

1. **修复 `ChatMessageBubble` 流式 `React.memo` 失效**：
   - [use-chat-voice.ts](../../../packages/frontend/src/hooks/use-chat-voice.ts)：用 `useCallback` + 必要 `useRef` 稳定 `load`、`generate` 与返回值对象，避免每次渲染生成新函数引用。
   - [use-conversation-turn.ts](../../../packages/frontend/src/hooks/use-conversation-turn.ts)：引入 `messagesRef.current = messages`，`runTurn` 内部读取 `messagesRef.current.at(-1)` 并从 `useCallback` 依赖移除 `messages`，切断 `runTurn -> guard.runTurn -> handleChoice -> onMessageChoice` 的每帧级联变化。
   - [chat-page-footer.tsx](../../../packages/frontend/src/components/chat/chat-page-footer.tsx)：将 `onGenerate` 改为接受 `messageId` 的稳定回调，由子组件内部调用，消除渲染期 `() => onGenerateVoice(message.id)` 内联闭包。
2. **修复 `ProductAuthGate` `/chats` 冷启预热失配**：
   - [product-auth-gate.tsx](../../../packages/frontend/src/components/auth/product-auth-gate.tsx)：核对 `/chats` 默认分组偏好（`readConversationListMode()`），对齐预取 `conversationKeys.groups('all')`（或 `pages`），且预热逻辑需在 `/api/auth/session` 标记为 `critical` 后执行，绝不抢占认证槽位。

### 2.2 消灭 `/chats` N+1 + 列表仓库迁直连 Postgres

1. **共享契约（向后兼容增量）**：
   - [packages/shared/src/api/conversations.ts](../../../packages/shared/src/api/conversations.ts)：在 `ChatSession` 新增可选字段：
     - `character_name?: string | null;`
     - `character_avatar_url?: string | null;`
2. **后端直连迁出 `getDomainDb` 并内联角色摘要**：
   - [ChatFolderRepository.ts](../../../packages/backend/src/infrastructure/repositories/ChatFolderRepository.ts)：将 `listGroups`（`experience.list_chat_session_groups`）与 `summary`（`experience.chat_folder_summary`）改走 `callDbFunction` 直连 Postgres（消除 250ms 超时与 Cloudflare 300ms 抖动冲突）。
   - [ChatSessionRepository.ts](../../../packages/backend/src/infrastructure/repositories/ChatSessionRepository.ts)：将 `listSessions` 改走 `queryRestShapedRows` 直连 Postgres。
   - [MiniappUserSettingsRepository.ts](../../../packages/backend/src/infrastructure/repositories/MiniappUserSettingsRepository.ts)：将 `getStoryName` 合并为单条 `LEFT JOIN` 直连 SQL（`app_core.users` + `app_core.user_preferences`）。
   - 新增批量摘要辅助函数 `enrichSessionsWithCharacterSummary(sessions, log)`：一次直连查询批量按 `character_id`（及 `character_version_id` 对应的 `app_core.character_versions`）读取 `name` 与 `avatar_url`，调用已有 `resolvePublicCreatorCoverUrls` 解析签名头像，回填至 `ChatSession.character_name` / `character_avatar_url`。缺失角色时填 `null`，不阻断列表返回。
3. **前端消费内联摘要**：
   - [use-session-character.ts](../../../packages/frontend/src/components/conversations/use-session-character.ts)：若 `session.character_name` 已存在（新后端），直接返回 `{ name: session.character_name, avatar_url: session.character_avatar_url ?? null }` 并设置 `useCharacterQuery(..., { enabled: false })`；仅在旧后端缺字段且大厅缓存未命中时才兜底发请求。

### 2.3 客户端并发帽、优先级、离页取消与 CORS Simple Request 瘦身

1. **分端并发帽（[request-concurrency.ts](../../../packages/frontend/src/lib/api/request-concurrency.ts)）**：
   - 根据运行时宿主自适应：`telegram` 设为 `maxInFlight = 4`（`nonCriticalLimit = 3`）；`web` / `android`（HTTP/2）设为 `maxInFlight = 6`（`nonCriticalLimit = 4`）。
2. **优先级纠偏（[client.ts](../../../packages/frontend/src/lib/api/client.ts) 及各 API hook）**：
   - 升为 `critical`：`GET /api/auth/session`、`POST /api/wallet/checkin`（用户点击签到，占全站 `action_stall` 75%）、`GET /api/creators/:id/characters`、`GET /api/novels/feed`、`GET /api/novels/:id`、`GET /api/novels/:id/chapters/:no`、`GET /api/favorites`。
   - 降为 `background`：`client-policy`、`age-gate` GET、`ota-updater`、`growth/*`、`community/entry`、`invite/entry-status`、`bio-link/check`（同步补 `signal`）、`wallet/checkin` GET、`vip/status`、`payment/plans`、`characters/social`、`v1/voice/config`（改 `staleTime: 30_000`，已有完成/变更主动 `invalidate`）、`v1/conversations/:id/voice`。
   - **消除 `/api/characters/social` 增量前缀重复请求**：[character-social.ts](../../../packages/frontend/src/lib/api/character-social.ts) 的 `useCharacterSocialsQuery` 在分批前过滤已存在且未过期的 `characterSocialKeys.social(id)`（或按固定增量切片请求，不再随渐进渲染 `4→8→12→16` 重拉前缀）。
   - **压降 `/chats` 1.63s LOAF**：对 `ConversationRow` 加 `React.memo`，并将编辑/菜单交互状态（`useSessionRowActions` / `useDismissableMenu`）惰性化或收口至父级单实例，避免 20 行同时挂载重 hook 与重复计算。
   - `useGrowthPromptsQuery` 超时从 `5000ms` 调整为 `8000ms`（或与队列解耦），消除排队即超时。
   - `useClientPolicy` `staleTime` 从 `30_000` 提至 `300_000`（5 分钟）；扩充 `useRouteQueryIsolation` 离页取消非粘性页面查询。
3. **降低 CORS `OPTIONS` 预检（[client.ts](../../../packages/frontend/src/lib/api/client.ts)）**：
   - 对 `method === 'GET'` 且 **不带 `X-Init-Data`** 的公开读（`auth === 'public'`，如 `/api/client-policy`、`/api/characters`）与 Web/Android Cookie 简单 GET：不发送自定义 `X-Request-Id` 与 `X-Client-Surface` 头（`surface` 仅在非 GET 或已传 `X-Init-Data` 时附带；后端 `httpBusinessFields` 已有 Origin/query 兜底，且响应头继续返回服务端生成的 `X-Request-Id` / `X-Trace-Id`）。
   - 严格保持后端 `cors.ts` Origin 白名单校验与 `credentials: true` 不变；所有 POST/PUT/PATCH/DELETE 及带 `X-Init-Data` 的请求照常携带完整头并经过预检。

### 2.4 `/novels` 就绪与 Android 体验修复

1. **小说页就绪上报**：[novel-library.tsx](../../../packages/frontend/src/components/novels/novel-library.tsx) 及小说阅读组件接入 `usePageReady` 与 `markCriticalSettled()`。
2. **Android 平台识别与 `/profile` 预取**：
   - [mobile-performance.ts](../../../packages/frontend/src/lib/mobile-performance.ts)：`mobilePlatformGroup()` 在 `tgPlatform === 'unknown'` 时回退检查 `detectRuntimeClientSurface() === 'android'` / `detectClientOs() === 'android'`，使 Android 策略与 `navigationQuietWindow` 在独立 APK 与 Android 浏览器同样生效。
   - 将 Android `backgroundRoutePrefetchLimit` 调为 `2`，确保落地 `/chats` 后空闲窗口串行预取 `/characters` 与 `/profile`；在 `creation-hub.tsx` 与 `character-detail-sheet.tsx` 为 `/creation/data`、`/creators/:id` 补触摸意图预取。
   - [vite.web.config.ts](../../../packages/frontend/vite.web.config.ts) / `web/index.html`：在 `--mode android` 构建中移除 `<script async src="/growth-api/sdk.js">`。
   - [android-shell.ts](../../../packages/frontend/src/lib/native/android-shell.ts)：仅在从后台切回前台且连接冷却时执行 `warmApiConnection()`，冷启挂载时避免与 `/api/auth/session` 重复建连。

### 2.5 三端 Prisma 连接池并发保护

1. **`readProductSession` 短 TTL 单飞缓存（[product-auth/repository.ts](../../../packages/backend/src/features/product-auth/repository.ts)）**：
   - 缓存键：`sha256(rawSessionToken)`（绝不存明文 token），有界容量 `max = 2000`（FIFO/LRU 淘汰），正命中 TTL `10_000ms`（不缓存空/失效结果，保证无效会话与轮换后立刻反映），加 per-key `inflight` Map 合并同页并发 6 路鉴权为 1 次 DB 查询。
   - `revokeSession` 写入成功时立刻删除对应 key；`renewProductSession` 续期时刷新缓存条目的 `expiresAt`。
2. **`runtime-config.ts` 跨请求短 TTL 缓存（[platform/runtime-config.ts](../../../packages/backend/src/platform/runtime-config.ts)）**：
   - 在现有微任务合批基础上增加有界 TTL 缓存（默认 `10_000ms`，配置写入入口/Admin 更新触发本地立即失效；`fetchRuntimeConfigEntryStrict` 保留直读选项但允许非强一致读路径走缓存版）。

## 3. 可靠性设计

- **超时与降级**：直连 Postgres 查询统一带 `AbortSignal.timeout`（列表 3s、摘要 2s、folder summary 保留 500ms 降级预算）；角色摘要查询失败时记 `warn` 并回退无摘要会话列表，绝不阻塞用户看对话列表。
- **并发与幂等**：`readProductSession` 与 `runtime-config` 使用 per-key single-flight 防止缓存击穿惊群；所有变动均为读路径或无副作用调度，不涉及计费/扣款事务。
- **安全与撤销窗口**：`readProductSession` 10s 短缓存意味着极低概率下多副本登出存在 ≤10s 跨副本宽限（本副本登出 0ms 立即失效），属于可接受工程权衡；无效/过期 Cookie 绝不缓存。

## 4. 最小充分方案与拒绝的过度设计

- 不引入 Redis 作为本阶段共享会话缓存（单进程 10s 短缓存 + single-flight 即可解决单页 6 路并发击穿连接池的问题，零新基础设施运维成本）。
- 不为 `/chats` 单独新建聚合接口（在既有 `ChatSession` 增量追加 2 个可选字段即可向后兼容所有端与旧版 APK）。

## 5. 演进、兼容与发布顺序

1. **发布顺序**：`shared` → `backend` 先上线（向后兼容旧前端）→ `frontend`（Next.js MiniApp + Web + Android OTA）上线。
2. **回滚策略**：前端 `useSessionCharacter` 保留对无内联字段的兜底回退，前后端任意一侧均可独立回滚，无数据迁移残留。
