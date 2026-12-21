# 技术设计：支付全链路分段与端到端埋点（Grafana + Sentry）及配套看板

## 1. 复用调研

| 已有资产                 | 文件路径                                                                                     | 决策             | 说明                                                                                                                                                                                                                                                        |
| ------------------------ | -------------------------------------------------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| 后端 OTLP 遥测出口       | `packages/backend/src/lib/engineering-observability.ts`、`engineering-telemetry-exporter.ts` | **直接扩展**     | 已有成熟的 `st_*` Prometheus Histogram/Counter（`explicitBucketBoundaries`）与 `st-miniapp-engineering` Loki OTLP Logger（`boundedLabel` 防高基数、2s 超时、队列上限 256）。直接在其上新增 `observePaymentStage` 与 `observePaymentDegrade`，零新基础设施。 |
| 后端 Sentry 出口         | `packages/backend/src/platform/observability/sentry.ts`、`lib/perf-metrics.ts`               | **直接复用**     | 已有 `Sentry.metrics.distribution` / `count` 与 `sendBackendSentryLog`（自动脱敏）。                                                                                                                                                                        |
| 前端 Grafana Faro 白名单 | `packages/frontend/src/lib/perf/grafana-schema.ts`、`grafana.ts`                             | **直接扩展**     | 已有严格的 `MEASUREMENTS` / `EVENTS` / `ENUMS` 白名单校验与自动注入 `surface` / `os` / `net_type`。只需追加支付专用 measurement/event 与枚举。                                                                                                              |
| 前端支付状态存储         | `packages/frontend/src/lib/payment/open-storage.ts`、`open-created-payment.ts`               | **直接扩展**     | 已有 `persistPaymentOpen` / `readPaymentOpenMeta`，扩展保存 `clickedAt`、`orderCreatedAt`、`paymentType`、`productType` 即可衔接页面下单与回跳系统页。                                                                                                      |
| 无状态桥接票据           | `packages/backend/src/infrastructure/payment/payment-checkout-bridge-token.ts`               | **向后兼容扩展** | `WireTicket` 已包含 `o`(orderId)、`t`(paymentType)、`s`(returnSurface)、`e`(expiresAt)；新增可选短字段 `c`(createdAt ms) 与 `p`(productType `'c'                                                                                                            | 'v'`)，旧票据无缝兼容（未带 `c`时按`expiresAt - ttlMs` 推算）。 |
| 既有支付看板             | Grafana `st-payment-ops`（文件夹 `fv75k2`）                                                  | **保留并互补**   | `st-payment-ops` 面向经营/客服查失败单明细；新建 `st-payment-funnel-latency` 放同一文件夹，专注工程全链路漏斗、分段耗时与渠道/三端对比。                                                                                                                    |

---

## 2. 详细设计

### 2.1 共享契约（`packages/shared/src/api/payment-telemetry.ts`，从 `packages/shared/src/api/payment.ts` 与 `index.ts` 导出）

```ts
export const PAYMENT_TELEMETRY_STAGES = [
  'order_create',
  'create_to_bridge',
  'bridge_unwrap',
  'bridge_to_cashier',
  'return_page',
  'bridge_resume',
  'app_resume_confirm',
  'e2e_to_cashier',
  'e2e_to_return',
  'e2e_to_paid',
] as const;

export const PAYMENT_LAUNCH_MODES = [
  'alipay_wap',
  'alipay_form_fallback',
  'alipay_deeplink',
  'wechat_deeplink',
  'bridge_fallback_kyren',
  'pc_qr',
  'none',
] as const;

export const PAYMENT_TELEMETRY_OUTCOMES = [
  'succeeded',
  'failed',
  'timeout',
  'fallback',
  'stalled',
  'blocked',
  'manual_tap',
  'copied',
] as const;
```

- `PaymentClientTelemetryRequestSchema`（`POST /api/payment/telemetry` 请求体，用于中转页/回跳页 `sendBeacon`）：
  - `t`（必填）：加密 `BridgeTicket`（后端验签后提取可信 `orderId`、`paymentType`、`returnSurface`、`createdAt`、`productType`，**不信任客户端自报业务身份**！）
  - `stage`：仅允许客户端侧阶段（`'bridge_to_cashier' | 'bridge_resume' | 'return_page' | 'e2e_to_cashier'`）
  - `outcome`：白名单枚举
  - `launch_mode`：可选白名单枚举
  - `duration_ms`：可选有限非负整数（上限 `1_800_000` 即 30 分钟，防异常时钟污染 P95）
  - `in_wallet`：可选 `'alipay' | 'wechat' | 'none'`
  - `manual_action`：可选 `'open_btn' | 'app_btn' | 'return_btn' | 'copy_btn' | 'close_btn' | 'none'`

### 2.2 后端统一观测出口（`packages/backend/src/lib/payment-telemetry.ts`）

封装单一入口，避免观测代码散落在支付业务路由中，并保证 `payment.ts` / `payment-callbacks.ts` 严控函数行数（<=120 行）：

1. **`observePaymentStage(input)`**：
   - 同时写入 **Grafana OTLP**（经 `engineering-observability.ts`）与 **Sentry Metrics**：
     - Prometheus Histogram：`st_payment_stage_duration`（`durationMs`，labels：`payment_type`, `surface`, `os`, `product_type`, `stage`, `outcome`, `launch_mode`）
     - Prometheus Counter：`st_payment_stage_total`（同上 labels，用于漏斗转化率与成功率计算）
     - Loki OTLP Log：`payment.stage`（附加脱敏 `order_key = paymentOrderLogKey(orderId).slice(0, 16)` + 受控子字段 `kyren_fetch_ms` / `alipay_redirect_ms` / `reconcile_ms` / `bot_resolve_ms` / `cache_hit` / `reason` / `in_wallet`）
     - Sentry Metrics：`Sentry.metrics.distribution('payment.stage.duration', ms, { unit: 'millisecond', attributes })` 与 `Sentry.metrics.count('payment.stage.total', 1, { attributes })`
2. **`observePaymentDegrade(input)`**：
   - Prometheus Counter：`st_payment_bridge_degrade_total`（labels：`payment_type`, `surface`, `os`, `reason`）
   - Sentry Log：`sendBackendSentryLog('warn', 'payment.bridge.degrade', { payment_type, surface, os, reason, order_key, duration_ms })`
3. **UA 解析 `os` 辅助**：从请求 `User-Agent` 提取有限值 `ios | android | desktop | unknown`（不记录原始 UA）。

### 2.3 五个节点的精确埋点落位

1. **节点 ① 页面下单（`order_create`）**：
   - 前端（[recharge/page.tsx](<file:///g:/JobLib/ST_miniapp/packages/frontend/src/app/(main)/profile/recharge/page.tsx>)、[vip/page.tsx](<file:///g:/JobLib/ST_miniapp/packages/frontend/src/app/(main)/vip/page.tsx>)）：点击「确认支付」记录 `clickedAt = Date.now()`，`POST /api/payment/orders` 返回后：
     - 把 `{ clickedAt, orderCreatedAt: Date.now(), paymentType, productType }` 写入 `persistPaymentOpen`；
     - 通过 `recordPaymentFrontendStage('order_create', durationMs, { payment_type, product_type, outcome })` 同时上报 Faro（`st_payment_stage`）+ Sentry Metrics；
   - 后端（[payment.ts](file:///g:/JobLib/ST_miniapp/packages/backend/src/routes/payment.ts) `POST /api/payment/orders`）：建单成功/失败调用 `observePaymentStage({ stage: 'order_create', ... })`（附 `gateway_create_ms`）。
2. **节点 ② 跳中转页拉起收银台（`create_to_bridge`、`bridge_unwrap`、`bridge_to_cashier`、`e2e_to_cashier`）**：
   - 后端 `preparePaymentUrl` / `onSettled`：记录 `stage: 'bridge_unwrap'`（含 `kyren_fetch_ms`、`alipay_redirect_ms`、`wechat_redirect_ms`、`launch_mode`、`wapRedirectReason`）；降级/WAP 解析失败时调 `observePaymentDegrade`；
   - 后端 `GET /api/payment/bridge`：
     - 利用 `ticket.createdAt` 算出 `createToBridgeMs = now - ticket.createdAt` -> 记录 `stage: 'create_to_bridge'`（含 `cache_hit`、`bridge_serve_ms`）；
     - 把 `telemetryUrl: '/api/payment/telemetry'` 与 `token`（已在页面 `statusUrl` 中，无需新增敏感字段）传给桥接脚本；
   - 中转页内嵌脚本（[payment-bridge-scripts.ts](file:///g:/JobLib/ST_miniapp/packages/backend/src/routes/payment-bridge-scripts.ts)）：
     - 使用轻量 `sendTelemetry(payload)`（`navigator.sendBeacon` 优先，`fetch(..., { keepalive: true })` 兜底，失败静默忽略，每个阶段最多发 1 次防重）；
     - 首次触发 `visibilitychange -> hidden` 或 `pagehide` 时上报 `stage: 'bridge_to_cashier'`（`duration_ms = Date.now() - pageLoadedAt`，`outcome: 'succeeded'`），后端收到后同步计算 `e2e_to_cashier = now - ticket.createdAt`；
     - 3000ms 仍停留在前台且非 PC 扫码模式，上报 `stage: 'bridge_to_cashier'`、`outcome: 'stalled'`（微信内置浏览器拦截上报 `outcome: 'blocked'`）；
     - 用户手点「直接唤起支付宝 App」/「立即打开支付宝」记录 `outcome: 'manual_tap'`；从支付宝切回中转页（`wasHidden && visibilityState === 'visible'`）上报 `stage: 'bridge_resume'`。
3. **节点 ③ 回到中转页（`return_page`、`e2e_to_return`）**：
   - 后端 `/api/payment/return`（TG）、`/api/payment/return/web`（Web）、`/api/payment/return/android`（Android）：
     - 查单后（按订单拿到 `payment_type`、`product_type`、`created_at`）统一调用 `observePaymentStage` 记录 `stage: 'return_page'`（`durationMs`、`reconcile_ms`、`bot_resolve_ms`、`in_wallet`、`paid`）与 `stage: 'e2e_to_return'`（`now - order.created_at`）；
     - 回跳 HTML 页（TG 外部/钱包页、Android 外部/钱包页、Web 钱包页）附轻量无认证 beacon（仅传带 HMAC 简签或可选无状态回跳遥测令牌）记录用户点击「打开 Telegram / 返回秘境 App / 复制链接」结果（可选，若无票据则由服务端 `return_page` 已完整覆盖耗时与来源端，避免引入多余签名状态）。
4. **节点 ④ 回到系统页面（`app_resume_confirm`、`e2e_to_paid`）**：
   - 前端 [recharge/[orderId]/page.tsx](<file:///g:/JobLib/ST_miniapp/packages/frontend/src/app/(main)/profile/recharge/[orderId]/page.tsx>)：
     - 识别回跳进入（`?payment=returned` 或 `payment_started=1` 切回前台）：记录 `pageMount → order_loaded` 与 `pageMount → order.status === 'completed'` 为 `stage: 'app_resume_confirm'`；
     - 当 `order.status === 'completed'` 时，若本地存有 `clickedAt`，上报前端 `stage: 'e2e_to_paid'`（`Date.now() - clickedAt`）；
   - 后端结算确认（[PaymentSettlement.ts](file:///g:/JobLib/ST_miniapp/packages/backend/src/features/payment/usecases/PaymentSettlement.ts)）：订单首次进入 `completed` 时由服务端权威计算 `e2e_to_paid = paidAt - order.created_at`，按 `payment_type × surface × product_type` 输出至 `st_payment_stage_duration`，保证跨浏览器/杀进程场景 100% 不丢样本！

### 2.4 `POST /api/payment/telemetry` 安全与防刷设计

- 路径：`POST /api/payment/telemetry`（Fastify `bodyLimit: 2_048` 字节，防止大包攻击）；
- 鉴权：必须提供合法未过期的 `BridgeTicket`（AES-256-GCM 验签解密，无法伪造），直接复用 `bridge.inspectToken(token)`；
- 限流与去重：进程内有界 `Map<string, number>`（最多 4,096 条，按 `orderId:stage:outcome` 去重，同一订单同一阶段结果最多接收 1 次，单 token 总计最多 8 次，超限返回 `204` 静默丢弃，防恶意重放刷爆指标基数）。

### 2.5 配套 Grafana 看板（UID：`st-payment-funnel-latency`）

- 位置：Grafana Cloud 文件夹 `支付专项`（`folderUid: "fv75k2"`），与 `st-payment-ops` 并列；
- 数据源：`grafanacloud-prom`（Prometheus，供漏斗与 P50/P95 聚合）+ `grafanacloud-logs`（Loki，供前端 Faro 补充指标与单笔轨迹下钻）；
- 模板变量：
  - `payment_type`：`alipay` | `wxpay`（多选 + All）
  - `surface`：`telegram` | `web` | `android`（多选 + All）
  - `os`：`ios` | `android` | `desktop` | `unknown`（多选 + All）
  - `product_type`：`credits` | `vip`（多选 + All）
- 看板 4 行布局：
  1. **Row 1 · 全链路转化漏斗（分渠道 & 分三端）**：按 `payment_type` 与 `surface` 展示 7 步转化率与流失对比；
  2. **Row 2 · 四节点独立耗时 P50 / P95**：① 页面下单、② 跳中转页与拉起收银台（含解包分步）、③ 回到中转页、④ 回到系统页确认；
  3. **Row 3 · 端到端总耗时（E2E）**：`下单→拉起收银台`、`下单→回跳中转页`、`下单→到账确认`（按 `payment_type × surface × os` 对比）；
  4. **Row 4 · 卡顿/降级归因与 Loki 单笔轨迹明细**：`st_payment_bridge_degrade_total` 柱图 + `{service_name="st-miniapp-backend"} |= "payment.stage"` 结构化日志表格（可按脱敏 `order_key` 下钻单笔时间轴）。

---

## 3. 可靠性设计

- **隔离与降级**：所有遥测上报均包裹 `try/catch`；客户端 `sendBeacon` 失败或被广告拦截器屏蔽不影响支付跳转；后端 OTLP 队列满（256）或导出超时（2s）直接丢弃遥测，绝不阻塞 HTTP 响应。
- **防高基数**：Prometheus/Faro/Sentry Metrics 标签全为受控有限枚举（`2 × 3 × 4 × 2 × 10 × 8 ≈ <400` 实际活跃组合，远低于 `aggregationCardinalityLimit: 2000`）；`order_key` 只进 Loki 日志与 Sentry context。
- **兼容性**：`BridgeTicket` 新增字段 `c`/`p` 为可选，发版期间旧票据无缝解码。

---

## 4. 最小充分方案

- 复用现有 `engineering-observability.ts`（OTLP）、`grafana.ts`（Faro）、`sentry.ts`（Sentry）、`BridgeTicket`（无状态加密票据），不引入第三方埋点 SDK，不新建数据库表或 migration。
- 通过 Grafana Cloud MCP 直接落盘 `st-payment-funnel-latency` 看板，避免手写手工导入 JSON。

---

## 5. 演进与恢复

- **发布顺序**：可与 Task 1 串联或独立发布；后端先发（含 `/api/payment/telemetry` 与向后兼容 `BridgeTicket`），再发前端（启用 Faro `payment.stage` 与系统页埋点），同步通过 Grafana MCP 创建看板。
- **回滚**：后端/前端直接 `git revert`；若遥测入口异常，可通过限流/去重天然保护，或一键移除前端与中转页 beacon 调用，不影响任何资金与履约链路。
