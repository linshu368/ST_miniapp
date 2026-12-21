# PRD：客服消息代理接口延迟飙升治理

## 1. 背景与线上实证（2026-12-21 Grafana 48h）

- **`/api/support/messages` 延迟大幅恶化**：
  - 后端 Prometheus P95 从 **`1,850ms`**（12-16~12-18 基线）飙升至 **`8,601ms`（+364.9%）**，P50 **`138ms`**（基线 `250ms`）。
  - **关键对比**：P50 仅 `138ms` 而 P95 高达 `8.6s`，高度符合 **长尾上游慢请求（图片上传/Vercel 冷启/超时等待）** 特征。
  - 前端 `support` API 组 `st_api_total` P95 **`3,368ms`**，排队 `st_api_queue` P95 **`2,277ms`**（N=1,479）。
- **源码现状（已定位）**：
  1. [support.ts](../../../packages/backend/src/routes/support.ts#L119-L175)：`proxyToCs` 已记录 `support.proxy.completed`（含 `identityMs`、`upstreamMs`、`totalMs`），且 `GET /api/support/messages` 与 `POST /api/support/messages` 共享该代理逻辑。
  2. [cs-service.ts](../../../packages/backend/src/lib/cs-service.ts#L7-L9)：文本请求超时 `CS_SERVICE_TIMEOUT_MS = 5_000`，**带图片请求超时 `CS_SERVICE_IMAGE_TIMEOUT_MS = 20_000`**（`ST_cs_platform` 部署在 Vercel，冷启 + 图片 base64 下载/上传 Storage 极易拉高 P95）。
  3. [support.ts](../../../packages/backend/src/routes/support.ts#L134)：每次代理请求均调用 `getOrCreateDbUser(telegramUser)`，需确认 `identityMs` 是否受额外查库拖累。
  4. Prometheus 指标按 `route` 聚合时未区分 `GET /api/support/messages`（读消息）与 `POST /api/support/messages`（发文本/带图），导致带图上传耗时掩盖纯文本读写健康度。

## 2. 需求目标与范围

- **在范围内**：
  - `packages/backend/src/routes/support.ts`、`packages/backend/src/lib/cs-service.ts`
  - 只读排查独立仓库 `ST_cs_platform` 对应接口与 Vercel 冷启/Storage 耗时（如发现问题另在 `ST_cs_platform` 跟进）。
- **不在范围内**：
  - 不改动本仓库与 `ST_cs_platform` 之间既有 HTTP 信封与状态码透传契约。
  - 不在本仓库直接修改 `ST_cs_platform` 代码（跨仓库独立发版）。

## 3. 验收标准

1. **定性与收敛**：
   - 基于 `support.proxy.completed` 日志拆分并量化 `identityMs` vs `upstreamMs`、以及 `messages.read` vs `messages.send`（纯文本 vs 带图）。
   - `GET /api/support/messages`（以及纯文本 `POST`）服务端 P95 **`≤1,500ms`**；若 `8.6s` 全由带图请求造成，需在观测口径中拆分 `messages.send_image` 并优化前端图片压缩/上传超时降级体验。
2. **质量门禁**：
   - `pnpm --filter @miniapp/backend typecheck`、`pnpm --filter @miniapp/backend test`（含 `support-cs-proxy.test.ts`）、`pnpm lint:backend-logging`、`pnpm lint:complexity`。
