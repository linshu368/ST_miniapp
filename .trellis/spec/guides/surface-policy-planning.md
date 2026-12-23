# 多端策略规划与扩展规范（Surface Policy Planning）

本文档定义了多端客户端策略的规划门禁、声明契约以及新增端（如后续 `android` / `ios`）的标准接入清单。

## 1. AI 规划阶段必问项

凡涉及页面路由、功能入口/按钮、底部 TabBar、认证、支付、社区/邀请或其他用户可见功能的任务，**在写代码或执行 `task.py start` 之前，AI 必须先向用户明确确认**：

1. **归属范围**：这是**所有活跃端共有**（`shared_all`）、**各端都有但表现/入口不同**（`per_surface_diff`），还是**某一端独立功能**（`single_surface`）？
2. **非启用端表现**：若存在端差异，在非启用端是隐藏入口（`hidden`）、置灰禁用（`disabled`）、跳转其他页面/端（`redirect`），还是展示不可用占位页（`placeholder`）？
3. **身份维度约束**：是否额外依赖 Telegram 身份（例如 Web 端邮箱登录用户不能用、需引导切换 Telegram 登录）？

确认结果必须写入 `task.json.meta.surface_policy`，且设置 `confirmed_with_user: true`；纯后端脚本、数据库内部维护、纯文档或不影响客户端行为的任务，可填写 `mode: "not_applicable"` 并写明具体理由。

## 2. `task.json.meta.surface_policy` 契约

当前活跃端：`telegram`、`web`、`android`（与 `packages/shared/src/api/client-policy.ts` 的 `CLIENT_SURFACES` 保持一致）。

### 2.1 `required` 示例

```json
"surface_policy": {
  "schema_version": 1,
  "mode": "required",
  "scope": "per_surface_diff",
  "surfaces": {
    "telegram": "enabled",
    "web": "hidden"
  },
  "confirmed_with_user": true,
  "affected_tabs": [],
  "affected_routes": ["profile_invite"],
  "affected_features": ["profile.invite"],
  "identity_constraints": "仅 Telegram 身份可用；Web 端邮箱登录用户降级为 redirect_telegram 提示",
  "notes": "已与用户确认本期仅开放给 Telegram 端与 Telegram 登录用户"
}
```

字段约束：

- `schema_version`: 必须为整数 `1`。
- `mode`: `"required"` 或 `"not_applicable"`；`"pending"` 会被 `task.py start` 与门禁脚本阻断。
- `scope`: `"shared_all"` | `"per_surface_diff"` | `"single_surface"`。
- `surfaces`: 必须覆盖全部活跃端（`telegram`、`web`、`android`），每项取值限定 `"enabled"` | `"hidden"` | `"disabled"` | `"redirect"` | `"placeholder"`。当 `scope == "single_surface"` 时，活跃端中必须既有 `"enabled"` 也有非 `"enabled"`。
- `confirmed_with_user`: 必须为布尔值 `true`。
- `affected_tabs` / `affected_routes` / `affected_features`: 字符串数组（无重复、无占位词）；当 `scope != "shared_all"` 时，三者至少一项非空。
- `identity_constraints` / `notes`: 非空具体说明，禁止 `TBD` / `TODO` / `待定` 等占位词。

### 2.2 `not_applicable` 示例

```json
"surface_policy": {
  "schema_version": 1,
  "mode": "not_applicable",
  "reason": "仅修改后端计费对账脚本与文档，不涉及任何客户端页面、路由、TabBar 或功能入口"
}
```

### 2.3 门禁校验命令

```bash
python .trellis/scripts/surface_policy_gate.py --task .trellis/tasks/<task-dir>
python .trellis/scripts/surface_policy_gate.py --base origin/dev
```

## 3. 代码落位与消费约定

- **禁止在业务组件散落 `isTelegramHost()` / `hasTelegramIdentity()` 判断功能开关**，统一消费策略层：
  - 功能开关：`useFeature(id)` 或 `<FeatureGate id="..." />`（位于 `packages/frontend/src/lib/policy/`）
  - 路由守卫：`RoutePolicyGuard`（挂载在 `packages/frontend/src/app/(main)/layout.tsx`）
  - 底部 TabBar：`BottomNav` -> `BottomNavShell` 读取 `policy.navigation` + `TAB_REGISTRY`
- **服务端单一真源**：`GET /api/client-policy?surface=...` 经 `packages/backend/src/features/client-policy/resolve-policy.ts` 装配：
  1. `config/base.ts` + `config/<surface>.ts`（仓库配置文件）
  2. `plugins/index.ts` 插件管线（当前包含 `envCapabilitiesPlugin`；后续接 Admin / `app_core.runtime_config` 只需追加一个 `runtimeConfigPlugin`，前端零改动）
  3. 新增功能开关（`FEATURE_IDS`）：契约里给 `.default({ state: 'hidden' })`，并在 `routes/client-policy.ts` 的版本 2 响应里剔除。版本 2 的旧前端（已打开的网页、安卓旧包）对开关列表严格校验，多一个就整份解析失败，Web / Android 会拿不到登录方式和支付开关
  4. 公开接口不读 Cookie/initData，保留 `ETag` 与 `Cache-Control: public`；登录态约束（如邮箱登录 vs Telegram 登录）由前端 `useEffectivePolicy()` 叠层收敛。

## 4. 新增客户端（如未来 `android` / `ios`）4 步接入清单

1. **契约层**：在 `packages/shared/src/api/client-policy.ts` 的 `CLIENT_SURFACES` 追加新端名（如 `'android'`）；前端 Faro（`ENUMS.surface`）、Sentry、后端日志（`OBSERVABLE_SURFACES`）与 `X-Client-Surface` 头白名单将自动同步，无需逐处维护。
2. **后端配置层**：新增 `packages/backend/src/features/client-policy/config/<surface>.ts` 并在 `config/index.ts` 的 `SURFACE_POLICY_CONFIGS` 注册（`Record<ClientSurface, ...>` 会在编译期强约束，漏配直接报 TS 错误）。
3. **前端默认兜底层**：在 `packages/frontend/src/lib/policy/defaults.ts` 补充 `currentClientSurface()` 宿主识别与 `SURFACE_DEFAULT_POLICIES` 默认条目（同样由 `Record<ClientSurface, ClientPolicy>` 编译期兜底）。
4. **门禁层**：在 `.trellis/scripts/surface_policy_gate.py` 的 `ACTIVE_SURFACES` 追加新端名，并补充对应测试用例。
