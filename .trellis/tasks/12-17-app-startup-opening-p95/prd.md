# PRD：系统冷启动与首屏打开 P95 优化

## 1. 背景与问题

系统需要系统性压缩 **Telegram MiniApp、Web、Android（Capacitor 壳）三端** 的冷启动外壳就绪耗时与首屏业务内容可见 P95，在不破坏现有鉴权安全、多端策略和正常业务交互的前提下，消除首屏关键路径上的冗余串行等待与首包开销。

经现有前后端源码排查，关键瓶颈集中在以下 4 处：

1. **认证与首屏数据完全串行**：[product-auth-gate.tsx](../../../packages/frontend/src/components/auth/product-auth-gate.tsx) 在 `GET /api/auth/session` 返回前始终阻塞子页面挂载，导致公开大厅首屏请求必须完整等待一次 `/api/auth/session` 网络往返 + DB 读写后才发出。
2. **后端 `/api/auth/session` 热路径存在高延迟 REST 访问与每次必写库续期**：
   - [user.ts](../../../packages/backend/src/lib/user.ts) 的 `enterUser`（`traffic.enter_user`）与用户信息查询仍走 `getDomainDb`（Supabase REST 经 Cloudflare，链路劣化时单次多 ~300ms），尚未迁至 `lib/db.ts` 直连。
   - [product-auth.ts](../../../packages/backend/src/routes/product-auth.ts) 对 Web/Android 会话每次冷启都同步 `await renewSessionOnUse(...)` 写库更新过期时间，阻塞首屏第一个关键接口返回。
3. **TG 端 `Providers` 首包提前引入并挂载非首屏全局助手**：[providers.tsx](../../../packages/frontend/src/app/providers.tsx) 静态 import `CreatorAssistantHost` 与 `PlayerAssistantHost` 并在 `businessReady` 立刻挂载，未像 [web/main.tsx](../../../packages/frontend/src/web/main.tsx) 那样延迟到 `backgroundReady` 懒加载。
4. **Web / Android 独立 SPA 首屏体验与分包滞后**：[web/main.tsx](../../../packages/frontend/src/web/main.tsx) 未给 `<ProductAuthGate>` 传入 `EntryShell` 骨架（冷启期间仅显示纯文本「正在确认登录状态…」），且静态引入了 `DeferredEntryEffects` 与 `bindFirstTokenReportRecovery`。

## 2. 需求目标

1. **三端同步收益（Telegram / Web / Android）**：
   - 压缩首屏关键 JS 解析/执行体积与非首屏模块抢占。
   - 压缩后端 `GET /api/auth/session` 响应耗时（直连 DB + 续期写库节流），降低三端首屏第一跳 RTT。
   - 消除认证与公开大厅首屏之间的不必要串行空等，并提升 Web/Android 冷启骨架与分包一致性。
2. **严守安全、鉴权与正常使用零回归**：
   - 私有数据（会话列表、余额、VIP、收藏、站内信、创作者数据）仍严格等待 `ProductAuthGate` 确认会话后才读取；Web 游客模式、邮箱/TG 登录、账号切换自动重载、401 自动清坏 Cookie（`clearRejectedSession`）行为 100% 保持不变。
   - 支付回跳（`PaymentReturnRedirect`）、`AgeGateHost`、多端路由守卫（`RoutePolicyGuard`）与 AI 玩法助手/写卡助手原有出现时机与交互不受影响。
   - 保持现有文案、视觉风格、安全区与 API 契约不变（零数据库迁移、零破坏性契约变更）。

## 3. 范围与非目标

- **在范围内**：
  - `packages/frontend`：`providers.tsx` 懒加载/延后非首屏宿主组件、`web/main.tsx` 补齐 `EntryShell` 骨架与延迟加载非首屏模块、`ProductAuthGate` 期间安全并行预热公开大厅头（不暴露私人态）、评估并调优大厅推荐首屏 `450ms` 对冲阈值。
  - `packages/backend`：`lib/user.ts` 热路径（`enterUser` / `findUserCreatedAt` / `getOrCreateDbUserRecord`）按 `AGENTS.md` §4 迁至 `lib/db.ts` 直连 Postgres；`features/product-auth/renewal.ts` 对高频重复打开做安全节流（避免每次冷启同步写库阻塞首屏）。
- **不在范围内**：
  - 不做数据库 Schema 迁移、不改写历史 migration、不改变 `/api/auth/session` 响应 DTO 契约。
  - 不调整 AI玩法助手功能说明（已与用户确认）。
  - 不修改角色卡长会话内部渲染逻辑（由 `12-17-chat-long-session-render-perf` 单独交付）。

## 4. Android / iOS / Web 性能 P95 门禁（2026-12-16 22:00–2026-12-17 22:00 CST，Grafana Cloud 生产 24h 实测）

- 受影响页面：`/`、`/characters`、`/chats`、`/profile`
- 受影响接口：`/api/auth/session`、`/api/characters`、`/api/characters/recommendation`、`/api/v1/conversations`
- **Telegram 端按设备分层基线（`context_surface=telegram`，当前占 100% 生产前端遥测样本）**：
  - 站内/首屏导航 `st_page_navigation` P95：
    - `/characters`：Android 设备 **`2713ms`**（N=175）→ 目标 $\le 2000\text{ms}$；iOS 设备 **`1585ms`**（N=81）→ 目标 $\le 1400\text{ms}$
    - `/chats`：Android 设备 **`1436ms`**（N=197）；iOS 设备 **`1053ms`**（N=77）
    - `/profile`：Android 设备 **`5107ms`**（N=346）；iOS 设备 **`935ms`**（N=115）
  - 冷启动 `st_page_launch` P95（document 起点 → 内容可用）：
    - `/chats`（**头号冷启落点，占 80%+**）：Android **`12822ms`**（P50 `3480ms`，N=290）；iOS **`11002ms`**（P50 `3252ms`，N=95）
    - `/characters`：Android **`7058ms`**（P50 `2936ms`，N=24，低样本）；iOS **`9411ms`**（P50 `2346ms`，N=16，低样本）
  - 首图收敛 `st_page_critical_visual` P95：`/characters` Android **`5169ms`**（N=271）；iOS **`3359ms`**（N=116）
- **Web 端（`context_surface=web`）与 Android 独立壳（`context_surface=android`）基线**：
  - 近 7 天（2026-12-10 ~ 2026-12-17）在 Grafana Cloud Loki 中均为 **0 样本（无可见样本）**，严禁补零或推测。实施阶段需同步核查 Web（Vercel web 项目）与 Android（Capacitor 构建脚本）的 `NEXT_PUBLIC_GRAFANA_*` 公开环境变量配置，打通三端可观测性后再采集首轮基线。
- **关键接口 P95（24h）**：
  - 服务端 Prometheus `st_http_server_duration_seconds`：`/api/characters/recommendation` P95 **`898ms`**（P50 `245ms`，N=284）→ 目标 $\le 450\text{ms}$；`/api/characters` P95 **`442ms`**（P50 `166ms`，N=711）；`/api/v1/conversations` P95 **`206ms`**（P50 `45ms`）；`/api/auth/session` P95 **`76ms`**（P50 `19ms`，N=1814）。
  - 客户端 Loki `st_api_total`（含冷连接 DNS/TCP/TLS/RTT）：`auth`（`/api/auth/session`）Android **`3549ms`** / iOS **`2690ms`**（N=1551）；`conversations` Android **`2157ms`** / iOS **`1959ms`**（N=1667）。
  - **关键归因**：`/api/auth/session` 服务端本身仅 `76ms`，但作为冷启第一跳冷连接在客户端耗去 `2.7s–3.5s` 且严格串行阻塞后续首屏业务请求（`/chats` 的 `/api/v1/conversations` 又耗 `2.1s`），这是冷启动 P95 突破 `7s–12.8s` 的首要根因。
- 数据来源与观测窗口：Grafana Cloud (`ea3213527545.grafana.net`) Loki `grafanacloud-logs` 与 Prometheus `grafanacloud-prom`；发布后观测连续 24–48h 同口径对比。

## 5. 验收标准

1. **性能与构建验收**：
   - 前端首屏入口 bundle 不再静态包含 `CreatorAssistantHost`、`PlayerAssistantHost` 及 Web 端 `DeferredEntryEffects` / `first-token-reports`。
   - 后端 `GET /api/auth/session` 在有效会话热路径不再每次触发同步续期写库，且 `traffic.enter_user` 走 `db.ts` 直连查询（不经过 Supabase REST/Cloudflare）。
   - Web / Android 冷启验签期间立即展示 `EntryShell` 骨架而非纯文本加载提示；大厅入口可在验签同时并行预热公开首屏头，无额外重复请求。
   - 发布后 24–48h 按 Telegram / Web / Android / iOS 核对 `startup.shell_ready.duration`、`/characters` 首屏 P95 与 `/api/auth/session` 耗时改善，且失败/离页占比不上升。
2. **功能零回归验收**：
   - Telegram MiniApp 冷启（含邀请参数 `startapp`、支付回跳 `payment_return`）、Web 游客态、Web 邮箱登录/切号、Android Capacitor 壳冷启与热更均正常。
   - 失效 Cookie 触发 `GET /api/auth/session` 返回 401 时仍正常清理 Cookie 并进入游客态；网络错误仍展示重试页；会话即将到期时仍正常续期并下发新 `Set-Cookie`。
   - 发现大厅、对话列表、「我的」页面在 `backgroundReady` 后 AI玩法助手悬浮球正常出现；创作页写卡助手悬浮球正常出现。
3. **质量门禁**：
   - `pnpm --filter @miniapp/backend typecheck` & `pnpm --filter @miniapp/backend test`
   - `pnpm --filter @miniapp/frontend typecheck` & `pnpm --filter @miniapp/frontend test`
   - `pnpm --filter @miniapp/frontend build` & `pnpm --filter @miniapp/frontend build:web`
   - `pnpm lint:backend-logging` & `pnpm lint:complexity`
   - `pnpm test:ui --grep "@roleplay|@web-auth|@navigation"`
