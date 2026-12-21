# PRD：CORS 预检占比 36.4% 进一步压缩治理

## 1. 背景与线上实证（2026-12-21 Grafana 48h）

- **现状**：
  - `12-18` 上线公开 GET 与 `/api/auth/session`（无 `initData`）降级 Simple GET 后，后端 `unmatched`（主要为 `OPTIONS` 预检）总量从 `100,571` 降至 **`75,658`**（-24.8%），但**占全站标准 HTTP 请求（`208,007`）的比例仍高达 `36.4%`**（仅下降 1.3 个百分点）。
- **源码根因（已定位）**：
  1. [client.ts](../../../packages/frontend/src/lib/api/client.ts#L282-L290)：`simpleCorsGet` 要求 `!initData`，而当前线上 **100% 流量来自 Telegram MiniApp**，`initData` 永远存在，导致 `X-Init-Data` + `X-Request-Id` + `X-Client-Surface` 触发跨站预检。
  2. [cors.ts](../../../packages/backend/src/lib/cors.ts#L90)：虽然已设 `maxAge: 7200`（2h），但浏览器 CORS 预检缓存按 **`(Origin, 完整 URL 含 query string, Method, Request Headers)`** 精确分键（且 iOS Safari/WebKit 上限仅 `600s`），因此所有带动态 query 或路径 ID 的接口（如 `/api/characters/:id?session_id=...`、`/api/conversations/:id/status`）每次变化都重发一次完整 `OPTIONS` RTT。

## 2. 需求目标与范围

- **在范围内**：
  - 量化 `OPTIONS` 预检Top 路由来源（是 `X-Init-Data` 跨站调用、动态 query、还是 `sentry-trace`/`baggage`）。
  - 评估并设计两类可选方案（选最小充分且安全合规者落地）：
    - **方案 A（推荐优先）**：扩大 Web/Android Cookie 简单 GET 覆盖面 + **Telegram MiniApp 公开只读接口（`/api/characters`、`latest-badge`、`client-policy`、`text-postprocess/versions`、`payment/plans` 游客态等）切 `auth: 'public'` 不带 `X-Init-Data` / `X-Request-Id` / `X-Client-Surface`**，直接降为 CORS Simple Request。
    - **方案 B（中长期结构化）**：对高频带鉴权 API 评估 **同源 Vercel Rewrite / Cloudflare Worker 边缘反代**（消除跨站本身，预检直降 **0%**），需先核算代理延迟与 Railway 鉴权/IP 透传成本。
  - 确保不削弱现有 Origin 白名单与 CSRF/CORS 防护。
- **不在范围内**：
  - 不允许放宽 `allowed()` 源白名单或移除 `X-Init-Data` 服务端验签。
  - 不允许移除全站 `POST`/`PATCH`/`DELETE` 的写安全校验。

## 3. 验收标准

1. **量化目标**：
   - 先输出 `OPTIONS` Top 15 路由分布与触发头分析（验证是否包含 `X-Request-Id` / `X-Init-Data` / `sentry-trace`）。
   - 落地方案 A 后，**公开读接口预检归零**，`unmatched` 占比由 **`36.4% → ≤20%`**（若推进方案 B 同源反代则目标 `≤5%`）。
2. **安全与质量门禁**：
   - 跨站非法 Origin 仍被 `cors.ts` 403 拒绝。
   - `pnpm --filter @miniapp/frontend typecheck`、`pnpm --filter @miniapp/frontend test`、`pnpm --filter @miniapp/backend test`。
