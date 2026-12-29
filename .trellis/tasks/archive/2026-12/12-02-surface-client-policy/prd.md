# 可插拔多端策略机制与规划门禁

## Goal

建立一套基于仓库配置文件的、可插拔且模块化的多端页面内容与能力策略机制，统一管理功能按钮、页面路由与底部 TabBar 在不同端上的展示与降级行为；当前优先覆盖 `telegram` 与 `web` 两端，并保证后续新增端（如 Android 等）及接入 Admin 托管配置均为纯增量扩展。同步在 Trellis 流程中落地「多端归属与策略规划门禁」，强制后续所有 AI 开发规划先确认功能属于各端共有还是单端独立。

## Requirements

### 1. 共享契约与单一端注册源

- 在 `packages/shared/src/api/client-policy.ts` 中以 `CLIENT_SURFACES = ['telegram', 'web'] as const` 作为唯一端注册源，导出强类型枚举 `ClientSurface`、`TabId`、`RouteId`、`FeatureId`、`FeatureDecision`、`RoutePolicy` 及兼容扩展后的 `ClientPolicy` Zod Schema。
- 保持对现有 `schema_version=1` 字段（`authentication`、`web_checkout`、`telegram_identity_required`）的向后兼容，避免破坏现有客户端或测试。
- 未来接入新端只需扩展 `CLIENT_SURFACES` 并补齐端配置，利用 TypeScript `Record<ClientSurface, ...>` 在编译期防止遗漏。

### 2. 后端配置文件驱动与可插拔插件管线

- 本期不接 Admin 运营后台与数据库 `runtime_config`，采用仓库内版本化配置文件管理各端策略（`base.ts` + `telegram.ts` + `web.ts`），后续接入 Admin 时只需在插件链追加一个 `runtimeConfigPlugin`。
- `GET /api/client-policy` 保持纯公开、不含用户隐私数据，继续使用 `ETag` 与 `Cache-Control: public, max-age=30, must-revalidate`。
- 明确边界：端策略仅负责前端呈现、入口显隐与路由引导，绝不替代后端鉴权与业务守卫。

### 3. 前端声明式消费原语

- 提供 `useEffectivePolicy()`，合并服务端 `ClientPolicy`、本地按端保守缺省值（Fail-Closed）与当前登录态身份约束（`email` vs `telegram`）。
- 提供 `<FeatureGate>` 与 `useFeature(featureId)`，统一处理功能按钮/模块的 `enabled` / `hidden` / `disabled` / `redirect_telegram` 四态，同时联动 React Query `enabled` 避免隐藏功能在后台空发请求。
- 改造底部 TabBar（`BottomNavShell`）为 `TAB_REGISTRY` + `policy.navigation.tabs` 动态过滤与排序渲染，`ActivePill` 宽度按可见 Tab 数量动态计算。
- 新增 `RoutePolicyGuard`，在 Mini App（`MainLayout`）与 Web 外层壳统一拦截受限路由，按策略执行 `allow` / `redirect` / 统一占位页。
- 收敛现有散落在 `email-auth-screen.tsx`、`account-actions.tsx`、`profile-services-section.tsx`、`community.ts`、`invite.ts` 的端/身份判断到新策略层。

### 4. Trellis 多端归属与策略规划门禁

- 新增规范文档 `.trellis/spec/guides/surface-policy-planning.md`，并在 `AGENTS.md` 与 `.trellis/spec/guides/cross-layer-thinking-guide.md` 登记：凡涉及前端页面、路由、TabBar 或功能按钮的新功能/改造，AI 在规划阶段必须先向用户确认「是各端共有还是某一端独立」及不开放端的降级方式。
- 新增门禁脚本 `.trellis/scripts/surface_policy_gate.py`，并在 `task_store.py` 与 `task.py start` 接入 `task.json.meta.surface_policy` 校验：默认 `pending`，缺失或未完成时阻断 `task.py start`；纯后端内部重构/纯文档任务可填写有具体理由的 `not_applicable`。
- 门禁维护单一端清单 `ACTIVE_SURFACES = ("telegram", "web")`，文档中写明后续新增端时的 4 步同步接入清单。

## Constraints

- 严格遵守仓库规则：`frontend` / `backend` / `admin` 之间不得互相导入；单文件 ≤ 500 行、单函数 ≤ 120 行；不新增 `any`；不新增数据库迁移或 Admin 托管配置 key。
- 本期仅支持 `telegram` 与 `web` 两端，不提前建立空的 `android.ts` 等占位端文件。
- 不改变既有 Telegram Mini App 与 Web 的视觉风格与核心交互，确保零回归。

## Acceptance Criteria

- [ ] `packages/shared/src/api/client-policy.ts` 定义单一端注册源与 `navigation` / `routes` / `features` 契约，兼容现有 `schema_version=1` 字段，shared 测试与全仓 `pnpm -r typecheck` 通过。
- [ ] `packages/backend/src/features/client-policy/` 实现 `config/`（`base` / `telegram` / `web`）+ `plugins/`（`env-capabilities`）管线，`GET /api/client-policy` 返回校验通过的完整策略并保留 `ETag` 与观测事件 `client_policy.resolve`。
- [ ] 前端通过 `useEffectivePolicy`、`<FeatureGate>`、`useFeature`、动态 `BottomNavShell`（支持可变 Tab 数量）与 `RoutePolicyGuard` 完成端策略消费，且现有端/身份散落判断收敛完毕，不触发禁用模块的后台请求。
- [ ] 策略接口失败或加载中时，前端回退到按端保守缺省值，不白屏、不闪烁暴露受限入口。
- [ ] `.trellis/scripts/surface_policy_gate.py`、`task_store.py`、`task.py`、`AGENTS.md` 与 `surface-policy-planning.md` 落地并通过单元测试，覆盖 `pending` 阻断、`required` 校验、`not_applicable` 校验与无副作用拒绝。
- [ ] 既有相关测试、typecheck、lint、Mini App 与 Web 构建及 `pnpm lint:complexity`、`pnpm lint:backend-logging` 通过。

## Android/iOS 性能 P95 门禁

- 受影响页面：`/auth/login`、`/characters`、`/chats`、`/dramas`、`/creation`、`/profile` 等挂载 `MainLayout` / `BottomNavShell` / `RoutePolicyGuard` 的主框架页面
- 受影响接口：`GET /api/client-policy`
- Android 页面加载 P95：基线 `null` ms / 目标 `3500` ms
- iOS 页面加载 P95：基线 `null` ms / 目标 `3500` ms
- 接口 P95：基线 `null` ms / 目标 `300` ms
- 数据来源与观测窗口：复用现有 Faro / Grafana / Sentry / Pino 按 `release`、`surface`、`os` 分组；发布后首 24 小时及连续 7 天观测，每组达到 200 样本后评估。
- 发布后验证、无可见样本/低样本及不适用说明：当前尚未建立新策略消费路径的线上 Android/iOS 基线样本，故基线填 `null`（不补零或推测）；本次 `GET /api/client-policy` 仍为纯内存配置解析、无 DB/外部 I/O，且前端使用保守默认值不阻塞首屏渲染。

## Notes

- 本任务为跨包（`shared` + `backend` + `frontend`）+ Trellis 工程门禁改造，配套文档见 `design.md`、`implement.md`、`task.md`。
- 后续接入 Admin 托管配置时，只需在 `plugins/` 追加 `runtime-config.ts` 并在 `packages/admin-client` 登记对应 key，另行建任务处理。
