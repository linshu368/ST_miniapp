# 执行计划：系统冷启动与首屏打开 P95 优化

## 1. 实施前准备（基线已锁真）

1. 已通过 Grafana Cloud MCP（`ea3213527545.grafana.net`，2026-12-16 22:00–2026-12-17 22:00 CST，24h）采集真实生产基线并回填至 `prd.md` 与 `task.json.meta.mobile_performance`（Web 与 Android 独立壳近 7 天 0 样本已按规范如实标注，不补零或推测）。

## 2. 实施步骤

### Phase 1：后端 `/api/auth/session` 与 `/api/characters/recommendation` 热路径提速

1. 改造 `packages/backend/src/lib/user.ts`：
   - 将 `enterUser`（`traffic.enter_user`）与 `findUserCreatedAt` 等热路径查询迁至 `packages/backend/src/lib/db.ts` 直连，保持 5s 超时、60s 身份缓存与 `identityInflight` 并发合并语义不变。
   - 核对并运行既有后端用户/鉴权单测，确保返回字段类型（含 `total_round` 数值化）与异常语义完全一致。
2. 改造 `packages/backend/src/features/product-auth/renewal.ts`（及 `middleware/product-auth.ts` / `repository.ts` 必要只读字段传递）：
   - 当产品会话在 24h 内已续期（剩余寿命与目标到期时间差 < 24h）时跳过重复写库，超过 24h 才同步续期并写 `Set-Cookie`。
   - 补充/运行产品鉴权单测，验证：24h 内重复请求不写库、超 24h 正常续期、续期失败降级放行并打 `warn` 日志、401 失效会话仍清理 Cookie。
3. 排查 `/api/characters/recommendation`（24h 服务端 P95 `898ms`，为首屏最慢后端接口）热路径中是否存在串行 DB/REST 调用，可安全并行或迁直连 `db.ts` 时一并收敛。

### Phase 2：前端三端首包瘦身、Preconnect 与骨架对齐

1. 修改 `packages/frontend/src/app/providers.tsx`：
   - 将 `CreatorAssistantHost`、`PlayerAssistantHost` 改为 `dynamic(..., { ssr: false })` + 安全 fallback，并在 `businessReady && (backgroundReady || assistantOpen)` 时挂载，确保首屏零加载开销且用户极早期手动点开时仍即时响应。
2. 修改 `packages/frontend/src/web/main.tsx` 与 `packages/frontend/vite.web.config.ts`：
   - 为 `<ProductAuthGate>` 传入 `pending` 骨架（非 `/auth/*` 路由复用 `EntryShell`）。
   - 在 `vite.web.config.ts` 的 `transformIndexHtml` 注入 API origin `<link rel="preconnect" crossOrigin="anonymous">`（对齐 Next 端 `layout.tsx`），减少 Web/Android 第一跳冷连接耗时。
   - 将 `DeferredEntryEffects` 改为 `lazy`，将 `bindFirstTokenReportRecovery` 改为 `afterFirstScreen().then(() => import(...))` 延迟加载。
   - 核查 Web（Vercel web 项目）与 Android（Capacitor 构建）的 `NEXT_PUBLIC_GRAFANA_*` 公开遥测配置，确认发布后可采集 `context_surface=web/android` 真实样本。

### Phase 3：消除「认证 → 首屏内容（`/chats` 与 `/characters`）」串行等待

1. 在 `packages/frontend/src/lib/api/characters.ts` 暴露 `prefetchPublicLobbyHead(queryClient)`（复用 `characterKeys.publicHead()` 与 `fetchCharacters('recommended', ..., true)`，纯公开 `credentials: 'omit'`，已有未过期缓存时不重复发请求）。
2. 在 `packages/frontend/src/components/auth/product-auth-gate.tsx` 检测到当前落点为 `/` 或 `/characters` 时，与 `useProductSession` 并行触发 `prefetchPublicLobbyHead`；针对头号冷启入口 `/chats`（占冷启 80%+，Android `st_page_launch` P95 `12822ms`），在严守「未验签不渲染私有内容、切号重载兜底」前提下，评估在 TG 端已有 `rawInitData` 时并行预热 `/api/v1/conversations`。
3. 核对 `packages/frontend/src/lib/api/lobby-recommendations.ts` 在公开头已就绪/在途时的衔接，避免重复请求或首屏列表二次跳变。

### Phase 4：全量验证与三端回归

1. 自动化检查：
   - `pnpm --filter @miniapp/backend typecheck`
   - `pnpm --filter @miniapp/backend test`
   - `pnpm --filter @miniapp/frontend typecheck`
   - `pnpm --filter @miniapp/frontend test`
   - `pnpm --filter @miniapp/frontend build`
   - `pnpm --filter @miniapp/frontend build:web`
   - `pnpm lint:backend-logging`
   - `pnpm lint:complexity`
   - Trellis 门禁脚本（`logging_planning_gate.py`、`surface_policy_gate.py`、`player_assistant_docs_gate.py`）
2. 失败路径与安全边界验证：
   - `GET /api/auth/session` 返回 401（坏 Cookie 自动清除并进入 Web 游客态）、503（展示重试按钮，不泄漏私有页面）。
   - `renewProductSession` 抛错时仍成功返回 200 并记录 `auth.session.renew_failed`。
   - `prefetchPublicLobbyHead` 失败时页面正常回退到既有重试/推荐逻辑，无未捕获异常。
   - 用户冷启后立刻点击 AI玩法助手入口，抽屉正常唤起不卡死。
3. UI / 端回归：
   - 运行 `pnpm test:ui --grep "@roleplay|@web-auth|@navigation"`。
   - 核查 Telegram MiniApp、Web（游客 + 登录态）、Android Capacitor 壳首屏加载与网络瀑布图。
