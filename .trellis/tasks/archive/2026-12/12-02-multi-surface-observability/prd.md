# 多端与多身份观测字段改造（Grafana/Sentry/日志）

## Requirements

1. **单一端注册源驱动**：观测维度直接复用 `@miniapp/shared` 的 `CLIENT_SURFACES`（当前 `['telegram', 'web']`），新增 `OBSERVABLE_SURFACES = [...CLIENT_SURFACES, 'unknown']`、`AUTH_METHODS = ['telegram_init_data', 'telegram_oidc', 'email', 'anonymous']` 及请求头常量 `CLIENT_SURFACE_HEADER = 'x-client-surface'`；后续接入新端时只需扩充 `CLIENT_SURFACES` 一处，观测白名单自动同步。
2. **前后端端标识透传与校验**：
   - 前端 `apiClient` 统一发送 `X-Client-Surface` 请求头；后端 CORS `allowedHeaders` 放行该头。
   - 后端 `registerHttpObservation` 在 `onRequest` 阶段按白名单解析 `client_surface`（合法头优先，兜底按 `X-Init-Data` → `telegram`、`__Host-st_session` → `web`，其余 → `unknown`）。
3. **后端日志字段兼容多身份与多端**：
   - `BusinessFields` 新增低基数非 PII 字段 `client_surface` 与 `auth_method`。
   - `requireTelegramAuth` 绑定 `auth_method: 'telegram_init_data'` 与 `telegram_user_id`；`requireProductAuth` 按 session 方法绑定 `user_id`、`auth_method`（`'email'` 或 `'telegram_oidc'`）及（仅 Telegram 身份时）`telegram_user_id`。
   - `withoutBusinessIds()` 继续剥离 `user_id` / `telegram_user_id`，保留低基数 `client_surface` 与 `auth_method`。
4. **Grafana / Faro 端维度统一**：
   - `getMetricDimensions()` 对所有端统一输出 `surface` 与 `os`（不再只在 `web` 端输出）。
   - `grafana-schema.ts` 的 `ENUMS.surface` 直接引用 `CLIENT_SURFACES`。
5. **Sentry 前后端多端与多身份对齐**：
   - 前端启动打 `surface`、`os` 标签；`ProductAuthGate` 在登录态确认后同步 `auth_method` 与内部 `user.id`（Telegram 身份附加 `telegram_user_id`），未登录或退出时标记 `auth_method: 'anonymous'` 且清空 user。
   - 后端 `bindRequestSentryContext` 打 `client_surface` 标签；`bindBackendUserContext` 兼容无 `telegramUserId` 的邮箱用户（优先使用内部 `userId` UUID，附加 `auth_method` 与 `client_surface` 标签）。
6. **范围边界（已与用户确认）**：
   - 不修改现有 `docs/grafana/*.json` 看板文件。
   - 不修改数据库表结构（不新增 migration）。

## Acceptance Criteria

- [ ] Shared 导出 `OBSERVABLE_SURFACES`、`AUTH_METHODS`、`CLIENT_SURFACE_HEADER` 及解析 helper，所有包 typecheck 通过。
- [ ] Backend HTTP 终态日志与业务日志在 `telegram_init_data`、`telegram_oidc`、`email`、匿名/webhook 场景下均携带准确 `client_surface` 与 `auth_method`，且邮箱用户不输出伪 `telegram_user_id` 或邮箱明文。
- [ ] Backend Sentry 与 Frontend Sentry 均携带 `surface` / `client_surface` 与 `auth_method`，兼容邮箱用户与 Telegram 用户。
- [ ] Frontend Faro `getMetricDimensions()` 在 `telegram` 与 `web` 两端均输出 `surface` 与 `os`，且 `ENUMS.surface` 来自 `CLIENT_SURFACES`。
- [ ] `pnpm -r typecheck`、`pnpm lint:backend-logging`、`pnpm lint:complexity`、相关单测（shared / backend observability & auth / frontend perf & sentry）全部通过。
