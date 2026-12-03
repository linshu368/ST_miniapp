# 技术设计：多端与多身份观测字段改造

## 1. 复用调研

- **端注册源**：复用 `packages/shared/src/api/client-policy.ts` 的 `CLIENT_SURFACES`（不新建平行枚举）。
- **后端日志上下文**：复用 `packages/backend/src/platform/observability/business-context.ts`（`BusinessFields`、`safeBusinessFields`、`withoutBusinessIds`）与 `context.ts`（ALS `bindBusinessContext`），所有 HTTP/业务/子 span 日志自动继承。
- **后端 HTTP 入口**：复用 `packages/backend/src/platform/observability/http.ts`（`registerHttpObservation` `onRequest`）和 `packages/backend/src/lib/cors.ts`（`allowedHeaders`）。
- **后端认证中间件**：复用 `packages/backend/src/middleware/auth.ts` 与 `packages/backend/src/middleware/product-auth.ts`。
- **前端遥测与 Sentry**：复用 `packages/frontend/src/lib/perf/env-tags.ts`、`grafana-schema.ts`、`packages/frontend/src/lib/sentry/{initialize,client}.ts`、`packages/frontend/src/lib/policy/defaults.ts`（`currentClientSurface()`）和 `packages/frontend/src/components/auth/product-auth-gate.tsx`。

## 2. 可靠性与隐私边界

- **低基数约束**：`client_surface` 仅接受 `OBSERVABLE_SURFACES` 白名单，`auth_method` 仅接受 `AUTH_METHODS` 白名单，非法请求头统一归一化为推断值或 `'unknown'`，防止外部伪造导致指标高基数爆炸。
- **PII 防护**：绝不记录邮箱明文、initData、Cookie 或 Session Token；邮箱用户的 Sentry `user.id` 仅使用内部 UUID。
- **失败隔离**：Sentry / Faro 绑定全部受现有 `try/catch` 与客户端就绪守卫保护，绝不影响业务请求。

## 3. 演进与兼容性

- `bindBackendUserContext` 保留对旧位置参数签名的兼容重载或平滑升级，不破坏既有调用方。
- 不改数据库表与 Grafana 看板 JSON；新增字段为日志/遥测附加维度，完全向后兼容。
- 后续新增客户端时，仅需按 `.trellis/spec/guides/surface-policy-planning.md` 扩充 `CLIENT_SURFACES`，本套观测白名单自动生效。
