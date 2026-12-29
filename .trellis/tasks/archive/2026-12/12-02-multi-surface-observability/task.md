# 任务分解

- [x] T1. Shared：在 `packages/shared/src/api/client-policy.ts` 导出 `OBSERVABLE_SURFACES`、`AUTH_METHODS`、`CLIENT_SURFACE_HEADER`、`parseClientSurface`
- [x] T2. Backend：更新 `business-context.ts`、`http-business.ts`、`cors.ts`、`auth.ts`、`product-auth.ts`、`sentry.ts` 及 `sentry.test.ts`
- [x] T3. Frontend：更新 `env-tags.ts`、`grafana-schema.ts`、`drama-media.ts`、`sentry/initialize.ts`、`sentry/client.ts`、`product-auth-gate.tsx`、`lib/api/client.ts` 及 `grafana.test.ts`
- [x] T4. 规范与验证：同步 `.trellis/spec/guides/surface-policy-planning.md` 并在 `shared`/`backend`/`frontend` 跑通 typecheck、logging lint、complexity lint、Web 构建与全部相关单测
