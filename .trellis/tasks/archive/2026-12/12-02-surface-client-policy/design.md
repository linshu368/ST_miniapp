# 可插拔多端策略机制与规划门禁 — 技术设计

## 1. 复用调研

| 现有模块/文件                                                                       | 现状                                                                                                                                            | 决策（复用 / 扩展 / 不复用理由）                                                                                                |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared/src/api/client-policy.ts`                                          | 已定义 `ClientSurfaceSchema` (`telegram` \| `web`) 与 `ClientPolicySchema`（含 `authentication`、`web_checkout`、`telegram_identity_required`） | **扩展**：在原文件保留既有字段兼容，新增 `CLIENT_SURFACES`、`TabId`、`RouteId`、`FeatureId`、`navigation`、`routes`、`features` |
| `packages/backend/src/routes/client-policy.ts`                                      | 已实现 `GET /api/client-policy`、`ETag`、`Cache-Control: public, max-age=30, must-revalidate`、`client_policy.resolve` 观测事件                 | **复用并瘦身**：路由保留不变，解析逻辑下沉至 `features/client-policy/resolve-policy.ts`                                         |
| `packages/backend/src/platform/runtime-config.ts` & `features/product-auth/oidc.ts` | 已提供 `getProductAuthConfig()`、`getWebPaymentConfig()`、`isDramaEnabled()`、`oidcConfig()`                                                    | **复用**：由 `plugins/env-capabilities.ts` 统一读取，不新增散落的 `process.env`                                                 |
| `packages/frontend/src/lib/api/client-policy.ts`                                    | 已有 `useClientPolicy(surface)` React Query hook（`staleTime: 30_000`、`auth: 'public'`）                                                       | **复用**：作为服务端策略唯一拉取入口，由 `useEffectivePolicy()` 封装消费                                                        |
| `packages/frontend/src/lib/auth/session.ts`                                         | 已有 `isTelegramHost()`、`hasTelegramIdentity()`、`useProductAuth`                                                                              | **复用为底层信号**：仅由 `lib/policy/` 读取宿主与会话方式，业务组件不再直接调用做展示分支                                       |
| `packages/frontend/src/components/nav/bottom-nav-shell.tsx`                         | `NAV_ITEMS` 写死 5 项，`ActivePill` 写死 `w-[calc(20%-10px)]`                                                                                   | **扩展**：抽取 `TAB_REGISTRY`，按策略 `navigation.tabs` 动态渲染并计算 pill 宽度                                                |
| `packages/frontend/src/app/(main)/layout.tsx` & `src/web/routes.ts`                 | Mini App 与 Web 共用页面组件与外层壳                                                                                                            | **扩展**：接入 `RoutePolicyGuard` 统一执行路由级策略                                                                            |
| `.trellis/scripts/mobile_performance_gate.py` & `logging_planning_gate.py`          | 已有 `task.py create` 默认 `pending`、`task.py start` 校验阻断及单元测试模式                                                                    | **复用模式**：按完全一致的契约与无副作用校验方式实现 `surface_policy_gate.py`                                                   |

## 2. 架构与文件结构

```text
packages/shared/src/api/
└── client-policy.ts                     # 单一端注册源 CLIENT_SURFACES + 契约 Schema + 类型导出

packages/backend/src/
├── features/client-policy/
│   ├── config/
│   │   ├── base.ts                      # 各端公共默认策略基线
│   │   ├── telegram.ts                  # Telegram Mini App 差异配置
│   │   ├── web.ts                       # Web/H5 差异配置
│   │   └── index.ts                     # SURFACE_CONFIGS: Record<ClientSurface, SurfacePolicyConfig>
│   ├── plugins/
│   │   ├── types.ts                     # PolicyContext / PolicyPlugin
│   │   ├── env-capabilities.ts          # 叠加环境变量与能力就绪度
│   │   └── index.ts                     # POLICY_PLUGINS 执行链（后续接 Admin 只需追加 plugin）
│   └── resolve-policy.ts                # 按端装配 + 依次执行 plugins + 校验输出
└── routes/
    └── client-policy.ts                 # GET /api/client-policy（保持 @frontend-ready: true）

packages/frontend/src/
├── lib/policy/
│   ├── defaults.ts                      # Record<ClientSurface, ClientPolicy> 保守缺省值
│   ├── route-map.ts                     # pathname -> RouteId 映射
│   ├── use-effective-policy.ts          # 服务端 Policy + 本地默认 + Session 身份合并
│   ├── use-feature.ts                   # useFeature(featureId)
│   └── feature-gate.tsx                 # <FeatureGate id="..." fallback={...} />
├── components/nav/
│   ├── tab-registry.ts                  # TAB_REGISTRY: Record<TabId, TabMeta>
│   └── bottom-nav-shell.tsx             # 动态 TabBar + 自适应 ActivePill
└── components/policy/
    ├── route-policy-guard.tsx           # 路由守卫（allow / redirect / placeholder）
    └── surface-unavailable-view.tsx     # 统一不可用/引导占位页

.trellis/
├── spec/guides/
│   ├── surface-policy-planning.md       # 规范 + 「新增端接入 4 步清单」
│   └── cross-layer-thinking-guide.md    # 增加多端策略检查项
└── scripts/
    ├── surface_policy_gate.py           # ACTIVE_SURFACES = ("telegram", "web")
    ├── common/task_store.py             # create 时写入 meta.surface_policy(mode="pending")
    └── task.py                          # start 前校验 surface_policy_gate

AGENTS.md                                # 第 2 节新增第 8 条「多端归属与策略门禁」
```

## 3. 契约与策略细节

### 3.1 共享契约（向后兼容扩展）

- 保留 `schema_version: 1` 及既有字段 `authentication`、`web_checkout`、`telegram_identity_required`，在同一响应体中以向后兼容方式新增：
  - `navigation: { tabs: TabId[], default_tab: TabId, center_tab: TabId | null }`
  - `routes: Partial<Record<RouteId, { access: 'allow' | 'redirect' | 'placeholder', redirect_to?: string, reason?: string }>>`
  - `features: Record<FeatureId, { state: 'enabled' | 'hidden' | 'disabled' | 'redirect_telegram', reason?: string }>`
- 首批纳入管理的受控枚举：
  - `CLIENT_SURFACES = ['telegram', 'web'] as const`
  - `TAB_IDS = ['dramas', 'chats', 'characters', 'creation', 'profile'] as const`
  - `ROUTE_IDS = ['auth', 'characters', 'chats', 'dramas', 'creation', 'profile', 'profile_invite', 'profile_recharge', 'vip', 'wishes'] as const`
  - `FEATURE_IDS = ['auth.email', 'auth.telegram', 'payment.checkout', 'profile.account_switch', 'profile.community', 'profile.invite', 'drama.entry'] as const`

### 3.2 身份约束叠加（前端纯函数）

- 服务端 `GET /api/client-policy` 保持纯公开（不读 Cookie/initData），确保 ETag 与缓存有效。
- 前端 `useEffectivePolicy()` 读取 `useProductAuth((s) => s.session)`：
  - 当 `!hasTelegramIdentity()`（Web 纯邮箱账号）时，自动将 `profile.community`、`profile.invite` 覆写为 `{ state: 'redirect_telegram', reason: '入群、邀请和 Bot 专属活动需要 Telegram 账号。可退出后使用 Telegram 登录，邮箱账号的数据会独立保留。' }`，并同步把 `routes.profile_invite` 覆写为 `placeholder`。
  - 这样既保持了公共缓存，又消除了组件内散落的 `hasTelegramIdentity()` 分支。

### 3.3 后续新增端的纯增量扩展契约（4 步防漏）

1. `packages/shared/src/api/client-policy.ts` 的 `CLIENT_SURFACES` 追加新端标识；
2. `packages/backend/src/features/client-policy/config/` 新增 `<surface>.ts` 并挂入 `SURFACE_CONFIGS: Record<ClientSurface, ...>`（漏配编译期报错）；
3. `packages/frontend/src/lib/policy/defaults.ts` 补齐 `SURFACE_DEFAULT_POLICIES: Record<ClientSurface, ...>`（漏配编译期报错）并在宿主检测返回该端标识；
4. `.trellis/scripts/surface_policy_gate.py` 的 `ACTIVE_SURFACES` 与 `surface-policy-planning.md` 同步追加新端。

## 4. 可靠性与最小充分设计

- **超时 / 重试 / 降级**：`GET /api/client-policy` 纯内存计算无外部 I/O；前端复用 `useClientPolicy`（`retry: false`、`staleTime: 30_000`），加载中或请求失败时降级到 `SURFACE_DEFAULT_POLICIES[surface]`，不阻塞首屏、不暴露受限入口。
- **并发与缓存**：`ETag` 基于序列化策略 SHA256 计算；公开响应不含任何用户/敏感字段；切换账号时 `useEffectivePolicy` 随 `session` 响应式重算。
- **事务 / 幂等 / 限流 / 容量**：纯读配置与前端展示策略，无写库、无事务/补偿需求。
- **可观测性**：复用现有 `GET /api/client-policy` 的 `client_policy.resolve` 事件与 HTTP 终态，仅记录 `surface`、`schema_version`、`revision`、`duration_ms`、`outcome`，不记录任何用户信息。
- **拒绝的过度设计**：
  - 本期不建规则表达式引擎、不建 DB 策略表、不接 Admin UI，待有运营热更需求时再以单个 `PolicyPlugin` 接入 `app_core.runtime_config`。
  - 不提前生成空的 `android.ts` 文件，仅通过 `Record<ClientSurface, ...>` 保证扩展时编译期强校验。

## 5. 演进与恢复

- **发布顺序**：单 PR 内先保证 `shared` 向后兼容扩展（保留 `schema_version=1` 与原字段），再发布 Backend，再发布 Frontend（Mini App + Web）；无数据库迁移。
- **旧客户端兼容**：老版本前端只读 `authentication` / `web_checkout` / `telegram_identity_required`（注意前端 `ClientPolicySchema.parse` 此前为 `.strict()`，因此同仓库前后端一起发布，且 Backend 兼容响应字段同步更新；若独立发布需确认先发兼容新字段的前端或保持 `schema_version` 一致）。
- **回滚**：无 DB 变更，直接回退应用部署即可；Trellis 门禁脚本独立，若发现误判可仅回退门禁校验调用。
