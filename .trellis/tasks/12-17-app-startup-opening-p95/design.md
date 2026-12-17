# 技术设计：系统冷启动与首屏打开 P95 优化

## 1. 复用调研

| 已检索代码                                  | 位置                                                                         | 决策                                      | 理由                                                                                                                                                                                 |
| ------------------------------------------- | ---------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `callDbFunction` / `queryRestShapedRows`    | `packages/backend/src/lib/db.ts`                                             | **复用直连基础设施**                      | 仓库既有 Postgres 直连层，绕开 Supabase REST + Cloudflare 约 300ms 链路抖动；`AGENTS.md` §4 明确要求存量 `getDomainDb` 改到哪迁到哪。                                                |
| `getOrCreateDbUser` / `enterUser`           | `packages/backend/src/lib/user.ts`                                           | **原地迁移底层调用至 `db.ts`**            | 保留现有 60s `identityCache`、in-flight 去重和 5s 超时语义，仅把 `getDomainDb('traffic').rpc('enter_user', ...)` 等改为 `callDbFunction` 直连，零上游调用方改动。                    |
| `renewSessionOnUse` / `renewProductSession` | `packages/backend/src/features/product-auth/renewal.ts`, `repository.ts`     | **复用并增加安全续期窗口阈值**            | 当前每次 `GET /api/auth/session` 都同步写库续期；若会话剩余有效期远大于阈值（如距离到期仍超过 7 天或最近已续期），无需在首屏阻塞路径重复写 DB。                                      |
| `EntryShell` / `useEntryBackgroundReady`    | `packages/frontend/src/components/nav/entry-shell.tsx`, `lib/entry-phase.ts` | **复用到 Web/Android 入口与 TG 助手延后** | 已有完整的三阶段分波机制（critical → enrich → background）与首屏骨架组件，直接复用于 `web/main.tsx` 与 `providers.tsx`，不新增新骨架或调度器。                                       |
| `usePublicLobbyHead` / `fetchCharacters`    | `packages/frontend/src/lib/api/characters.ts`, `lobby-recommendations.ts`    | **复用公开头缓存与 React Query 预热**     | 大厅公开头请求本身 `credentials: 'omit'`（不依赖登录态），且已有 `characterKeys.publicHead()` 缓存与 450ms 对冲机制，可安全在冷启早期并行预热并被 `useLobbyDiscoveryFeed` 无缝命中。 |
| `observeStartupShell` / `PagePerfTracker`   | `packages/frontend/src/lib/perf/startup-timing.ts`, `PagePerfTracker.tsx`    | **完全复用，不改口径**                    | 已有 `startup.shell_ready.duration`、`startup.stage.duration` 与 `st_page_navigation` / `st_page_critical_visual`，确保优化前后指标同口径可比。                                      |

## 2. 核心设计方案

### 2.1 后端 `GET /api/auth/session` 热路径提速（直连 DB + 续期节流）

1. **`packages/backend/src/lib/user.ts` 迁直连 DB**：
   - 将 `enterUser`（`traffic.enter_user`）、`findUserCreatedAt`（`app_core.users`）等认证热路径查询从 `getDomainDb` 迁至 `packages/backend/src/lib/db.ts`（`callDbFunction` / `prisma` / `queryRestShapedRows`，全限定表名），保留 `USER_READ_TIMEOUT_MS = 5_000` 超时与原有返回结构。
   - 不改写任何 SQL 函数定义，不产生数据库迁移；保留 60s 内存身份缓存与 in-flight 并发合并。
2. **`packages/backend/src/features/product-auth/renewal.ts` 续期写库节流**：
   - 检查 `requireProductAuth` 已加载的会话 `expiresAt`（或在 `repository.ts` 验证会话时顺带返回的过期时间）：当会话剩余寿命仍充裕（例如距目标滑动到期日差值小于 24 小时，即 24h 内已续期过）时，直接跳过 DB `UPDATE` 与 `Set-Cookie` 重写，避免每次打开页面都在首屏第一跳同步写库。
   - 当会话确需续期（距上次续期 ≥ 24h）时，照常执行 `renewProductSession` 并下发最新 `Set-Cookie`，保持「30 天滑动续期 / 1 年上限」契约完全不变；失败时仍记录 `warn(auth.session.renew_failed, { err })` 并放行本次读。

### 2.2 前端 `Providers`（TG 端）与 `web/main.tsx`（Web / Android 端）首包瘦身与骨架对齐

1. **TG 端 [providers.tsx](../../../packages/frontend/src/app/providers.tsx)**：
   - 将 `CreatorAssistantHost` 与 `PlayerAssistantHost` 从静态 import 改为 `dynamic(..., { ssr: false })`（附 `.catch` 安全兜底，与 `EntryNotificationHost` / `GrowthPromptHost` / `BackgroundReplyHost` 完全一致）。
   - 改为在 `businessReady && backgroundReady` 后再挂载两类助手宿主（对齐 `web/main.tsx` 既有做法）；注意在 `/chat/[characterId]` 中点击工具箱/顶栏「AI玩法助手」时，因 `usePlayerAssistantStore` 状态独立且 `markCriticalSettled()` 在对话就绪时立即触发，抽屉可即时打开；若用户在 `backgroundReady` 极短窗口内（< 1.5s）就主动点击 `open=true`，也可订阅 `usePlayerAssistantStore((s) => s.open)` 提前放行挂载，确保 **0 感知延迟、0 点击失效**。
2. **Web / Android 端 [web/main.tsx](../../../packages/frontend/src/web/main.tsx)**：
   - 为 `<ProductAuthGate pending={<EntryShell pathname={pathname} />}>` 补齐 `EntryShell` 首屏骨架（同步保护 `/auth/*` 路由不误显主壳骨架），并将 `Screen` 的 `Suspense` fallback 对齐轻量骨架。
   - 将 `DeferredEntryEffects` 改为 `lazy(...)`、`bindFirstTokenReportRecovery` 改为 `afterFirstScreen().then(() => import(...))` 动态加载（对齐 `providers.tsx`），减少 Web/Android 首包 JS 体积。

### 2.3 消除「认证 → 公开大厅首屏」串行等待（严守隐私边界）

- **现状**：用户进入 `/` 或 `/characters` 时，`ProductAuthGate` 先发 `GET /api/auth/session`；只有等它返回并写入 store 后，`CharacterGallery` 才挂载并发起大厅请求。
- **方案（最小充分且零隐私泄露）**：
  - **公开大厅预热（`/`、`/characters`）**：在 `ProductAuthGate` 检测到落点为 `/` 或 `/characters` 且本地无未过期大厅头缓存时，与 `GET /api/auth/session` **并行触发一次 `prefetchPublicLobbyHead(queryClient)`**（复用既有 `fetchCharacters('recommended', signal, true)`，请求本身 `credentials: 'omit'`、完全公开、不依赖用户身份、不写任何私人状态）。
  - **头号冷启入口 `/chats` 消除 `auth` + `conversations` 串行（基于 Grafana 实测 `/chats` 占冷启 80%+，Android `st_page_launch` P95=`12822ms`，其中 `auth` 客户端 P95=`3549ms`、`conversations`=`2157ms`）**：
    - 在 Telegram 端（本地已有 `rawInitData` 可随头验签）或已有会话状态确认下，评估在 `ProductAuthGate` 并行触发对话列表/预连接：需严格遵守「未验签前不展示私有内容、不写私人 localStorage」，若用户身份验签后发生跨账号变化仍由 `ProductAuthGate` 整页重载兜底；对于 Web/Android 端则通过提前建立 API origin `<link rel="preconnect">`（补齐 `web/index.html` 与 `vite.web.config.ts` 预连接，避免第一跳 `/api/auth/session` 承担全部 DNS+TLS 抖动）压缩首跳耗时。
  - **后端 `/api/characters/recommendation` 898ms P95 排查与优化**：对照 Grafana 实测（服务端 P95 `898ms`，远高于 `/api/auth/session` 的 `76ms`），在 Phase 1 同步检查推荐接口热路径中是否仍有串行 DB/REST 调用可并行化或迁直连 `db.ts`，直接压低大厅首屏接口尾部延迟。
  - **Web / Android 独立壳 Grafana 遥测对齐**：由于近 7 天 `context_surface=web` / `android` 在 Grafana Loki 样本为 0，在发布检查清单中核查 Web/Android 构建期公开遥测环境变量与 `web/index.html` preconnect，确保发布后能实测三端 P95。

## 3. 可靠性设计

- **超时**：后端 `enterUser` 等直连查询保留 5s 超时（`AbortSignal.timeout` / statement timeout）；前端公开头预取沿用既有 `lobbyRequestTimeoutMs`；不引入无超时外部调用。
- **重试与幂等**：`traffic.enter_user` 天然幂等（`tg_id` 唯一、入口时间只补空值）；`/api/auth/session` 保持 `retry: false` / `transportRetry: false`，避免 401 放大；公开头预取失败静默吞掉，由 `CharacterGallery` 既有错误/重试接管。
- **并发与竞态**：
  - `user.ts` 保留 `identityInflight` 并发去重，多请求同时冷启只打一次 DB。
  - 公开大厅预取复用相同 React Query key（`characterKeys.publicHead()`），不会与 `CharacterGallery` 挂载后的请求重复发包。
  - `PlayerAssistantHost` 在 `backgroundReady || open` 时放行挂载，杜绝用户在首屏 1.5s 内点击入口没反应的竞态。
- **降级与可观测性**：
  - 续期节流不改变到期前续期保障；续期失败仍降级放行并记 `warn(auth.session.renew_failed, { err })`。
  - 完整保留 `startup.shell_ready.duration`、`startup.stage.duration`、`st_page_navigation`、`st_page_critical_visual` 与后端 HTTP 指标，便于发布后按三端（Telegram / Web / Android）同口径验证。

## 4. 最小充分方案与拒绝的过度设计

- **拒绝的方案**：
  1. **拒绝绕过 `ProductAuthGate` 直接挂载私有页面**：会产生未验签前闪现旧账号缓存或大量 401 脏请求，违背安全基线；仅对纯公开、无凭据的大厅头做并行预取是最安全边界。
  2. **拒绝新增 BFF 聚合接口（如 `/api/bootstrap` 把 auth + lobby + policy 绑在一起）**：会破坏 `/api/characters` 的 CDN/公共缓存头与各接口独立错误降级语义，增加跨包契约维护成本。
  3. **拒绝引入 Service Worker 强缓存 HTML**：Telegram WebView 与 Android Capacitor 热更链对 SW 缓存失效极其敏感，易引发白屏/版本卡死事故。

## 5. 演进、兼容与恢复

- **兼容**：零数据库迁移、零共享 API 契约破坏、零环境变量变更；兼容 Telegram MiniApp、Web 浏览器与 Android Capacitor 壳。
- **发布顺序**：
  1. 先登录 Grafana Cloud MCP 采集并记录 Telegram / Web / Android / iOS 与 `/api/auth/session` 的 24h 生产基线；
  2. 单 PR 合入 `dev` → 在 TEST 环境验证三端冷启、登录/游客态、401 清 Cookie 与续期行为 → 合入 `main` 触发前后端发布；
  3. 发布后连续观测 24–48h Grafana 同口径指标。
- **停止条件与回滚**：若 `/api/auth/session` 5xx 升高、Web/Android 出现登录态循环刷新、或任何一端首屏白屏/异常，直接回滚 Railway 后端与 Vercel 前端部署（或 `git revert` 本 PR），无数据迁移回滚成本。
