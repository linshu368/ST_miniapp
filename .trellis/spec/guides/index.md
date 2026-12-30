# 跨层与多端

## 跨层改动

从界面一路走到数据库再走回来：界面 → shared 契约 → 路由 → feature → 仓储 → 数据库 → 返回 → 界面。容易漏的是：

- 空值、未登录、余额不足、上游失败、数据库 5xx，每一种界面上看到什么。5xx 应该能重试，业务拒绝要说清原因。
- 默认值只在一层定，别前后端各写一份。
- 旧网页和旧安卓包拿到新响应会怎样。

## 多端

三端（Telegram、Web、Android）的差异都收在策略层，业务组件里不散落 `isTelegramHost()`。

- 功能开关用 `useFeature` / `<FeatureGate>`，路由用 `RoutePolicyGuard`，底部导航读 `policy.navigation`，都在 `packages/frontend/src/lib/policy/` 一带。
- 服务端来源是 `packages/backend/src/features/client-policy/`：`config/base.ts` 加各端覆盖，再过插件。这是公开接口，不读 Cookie 和 initData；和登录身份有关的限制由前端叠加。
- 加功能开关：在 `FEATURE_IDS` 登记并给 `.default({ state: 'hidden' })`，再从 `routes/client-policy.ts` 的旧版本响应里剔除。旧前端对开关列表严格校验，多一个就整份解析失败，连登录方式和支付开关都拿不到。
- 加一个新端：shared 的 `CLIENT_SURFACES` → 后端 `config/<端>.ts` 并注册 → 前端 `defaults.ts`。漏了哪处编译会报错。
