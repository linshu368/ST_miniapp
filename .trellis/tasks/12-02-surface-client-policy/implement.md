# 可插拔多端策略机制与规划门禁 — 实施与验证计划

## 1. 实施阶段

1. **Phase 1：Shared 契约扩展**
   - 更新 `packages/shared/src/api/client-policy.ts`：定义 `CLIENT_SURFACES`、`TAB_IDS`、`ROUTE_IDS`、`FEATURE_IDS`、`FeatureDecisionSchema`、`RoutePolicySchema` 与扩展后的 `ClientPolicySchema`；保留原 `authentication`、`web_checkout`、`telegram_identity_required` 字段。
   - 同步更新 `packages/ui-tests/fixtures/product-auth.ts` 中 `/api/client-policy` 的 fixture 返回形状，避免 UI 测试因 Zod 校验失败。
2. **Phase 2：Backend 可插拔配置与插件管线**
   - 新增 `packages/backend/src/features/client-policy/config/{base,telegram,web,index}.ts`、`plugins/{types,env-capabilities,index}.ts`、`resolve-policy.ts`。
   - 精简 `packages/backend/src/routes/client-policy.ts` 调用 `resolveClientPolicy()`，保持 `@frontend-ready: true`、`ETag`、`Cache-Control` 与 `client_policy.resolve` 事件。
3. **Phase 3：Frontend 统一消费层 + 动态 TabBar + 路由守卫**
   - 新增 `packages/frontend/src/lib/policy/{defaults,route-map,use-effective-policy,use-feature,feature-gate}.ts(x)`。
   - 抽取 `packages/frontend/src/components/nav/tab-registry.ts`，改造 `bottom-nav-shell.tsx` 支持按 `policy.navigation.tabs` 动态渲染和 `ActivePill` 自适应宽度。
   - 新增 `packages/frontend/src/components/policy/{route-policy-guard,surface-unavailable-view}.tsx` 并接入 `MainLayout` 与 Web 外层壳。
   - 迁移现有散落判断：`email-auth-screen.tsx`、`account-actions.tsx`、`profile-services-section.tsx`、`community.ts`、`invite.ts`。
4. **Phase 4：Trellis 多端归属规划门禁与规范**
   - 新增 `.trellis/spec/guides/surface-policy-planning.md` 并更新 `AGENTS.md`、`.trellis/spec/guides/cross-layer-thinking-guide.md`。
   - 新增 `.trellis/scripts/surface_policy_gate.py`，接入 `.trellis/scripts/common/task_store.py` 与 `.trellis/scripts/task.py`。
   - 补充门禁脚本单元测试 `scripts/test_surface_policy_gate.py`（验证 `pending` 阻断、`required` 缺端/占位拒绝、`not_applicable` 校验、`task.py start` 失败无副作用）。

## 2. 失败路径与边界验证

- **接口降级**：`/api/client-policy` 返回 500 或网络中断时，前端使用 `SURFACE_DEFAULT_POLICIES[surface]`，页面正常渲染且受限功能保持保守关闭。
- **非法 surface / schema_version**：`GET /api/client-policy?surface=unknown` 返回既有 `400 BAD_REQUEST`，记录一次 HTTP 终态。
- **手输受限路由 URL**：当某路由策略为 `redirect` 时自动跳转 `redirect_to`；为 `placeholder` 时展示统一占位页且不触发该页私有查询。
- **动态 TabBar 数量变化**：3/4/5 个 Tab 时，`ActivePill` 宽度与偏移量对齐、无横向溢出、隐藏列表 `isBottomNavHidden` 行为不变。
- **邮箱账号切换**：纯邮箱账号访问个人中心不发 `community` / `invite` 请求；退出切回 Telegram 账号后自动恢复展示。
- **门禁阻断**：`surface_policy` 为 `pending`、缺 `telegram`/`web` 任一端、`confirmed_with_user` 为 `false`、`scope` 为 `single_surface` 但受影响清单全空时，`task.py start` 返回非零且不修改 `task.json` 状态。

## 3. 可执行验证命令

```bash
# Shared 契约与全仓类型检查
pnpm --filter @miniapp/shared test
pnpm -r typecheck

# Backend 测试与日志/复杂度检查
pnpm --filter @miniapp/backend exec vitest run src/routes/client-policy.test.ts src/features/client-policy
pnpm lint:backend-logging
pnpm lint:complexity

# Frontend 测试、lint 与双端构建
pnpm --filter @miniapp/frontend typecheck
pnpm --filter @miniapp/frontend lint
pnpm --filter @miniapp/frontend build
pnpm --filter @miniapp/frontend build:web

# Trellis 门禁单元测试与本任务自检
python -m unittest discover -s scripts -p test_surface_policy_gate.py
python .trellis/scripts/surface_policy_gate.py --task .trellis/tasks/12-02-surface-client-policy
python .trellis/scripts/logging_planning_gate.py --task .trellis/tasks/12-02-surface-client-policy

# UI 回归（Web 认证与个人中心）
pnpm test:ui:web
```

## 4. 人工回归场景

- Web 端登录页（邮箱 + Telegram 登录按钮按策略显隐）、个人中心（退出按钮可见、邮箱账号显示 TG 专属提示且无报错请求）、直链访问受限路由的引导行为。
- Telegram Mini App 端确认退出按钮隐藏、原有 5 Tab / 导航高亮动画及入群/邀请入口无回归。
