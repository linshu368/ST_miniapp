# 任务分解

## T1. Shared 契约与 Fixture 对齐

- [x] 在 `packages/shared/src/api/client-policy.ts` 定义 `CLIENT_SURFACES = ['telegram', 'web'] as const`、`TabId`、`RouteId`、`FeatureId`、`FeatureDecisionSchema`、`RoutePolicySchema`，并向后兼容扩展 `ClientPolicySchema`
- [x] 同步更新 `packages/ui-tests/fixtures/product-auth.ts` 的 `/api/client-policy` fixture 响应
- [x] 运行 `pnpm --filter @miniapp/shared test` 与 `pnpm -r typecheck`

## T2. Backend 端配置文件与可插拔插件管线

- [x] 创建 `packages/backend/src/features/client-policy/config/{base,telegram,web,index}.ts`
- [x] 创建 `packages/backend/src/features/client-policy/plugins/{types,env-capabilities,index}.ts`
- [x] 创建 `packages/backend/src/features/client-policy/resolve-policy.ts` 并在 `packages/backend/src/routes/client-policy.ts` 接入
- [x] 校验 `GET /api/client-policy` 的 `telegram` / `web` / 非法参数与 `ETag` / `304` 行为（通过既有 `product-auth` 路由测试及 `lint:backend-logging` 回归）

## T3. Frontend 统一策略消费、动态 TabBar 与路由守卫

- [x] 创建 `packages/frontend/src/lib/policy/{defaults,route-map,use-effective-policy,use-feature,feature-gate}.ts(x)`
- [x] 创建 `packages/frontend/src/components/nav/tab-registry.ts` 并改造 `bottom-nav-shell.tsx` 支持动态 Tab 列表与自适应 `ActivePill`
- [x] 创建 `packages/frontend/src/components/policy/{route-policy-guard,surface-unavailable-view}.tsx` 并接入 `MainLayout`（同时覆盖 Next Mini App 与 Web 主路由）
- [x] 将 `account-actions.tsx`、`profile-services-section.tsx`、`community.ts`、`invite.ts` 的端/身份判断收敛到新策略层（`email-auth-screen.tsx` 已通过 `useAuthCapabilities()` -> `useClientPolicy('web')` 对齐）

## T4. Trellis 多端归属规划门禁与文档规范

- [x] 新增 `.trellis/spec/guides/surface-policy-planning.md`（含新增端 4 步清单与门禁字段契约）
- [x] 更新 `AGENTS.md`（规划门禁新增第 8 条）与 `.trellis/spec/guides/cross-layer-thinking-guide.md`
- [x] 新增 `.trellis/scripts/surface_policy_gate.py` 并接入 `task_store.py` 与 `task.py start`
- [x] 编写并运行 `scripts/test_surface_policy_gate.py`

## T5. 全量验证与验收

- [x] 运行 `pnpm -r typecheck`、`pnpm lint:complexity`、`pnpm lint:backend-logging`
- [x] 运行 Frontend `test`、`lint`、`build`、`build:web` 与 Backend `product-auth` 测试
- [x] 已补入 `packages/ui-tests`（`web-policy-custom` 场景 + `@surface-policy` 用例）并跑通 `pnpm test:ui:fixtures`（13/13）与 `pnpm test:ui:web --grep @surface-policy`（6/6，覆盖 390px / 320px / 1440px）
