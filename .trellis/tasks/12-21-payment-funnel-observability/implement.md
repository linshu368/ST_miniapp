# 执行计划：`payment-funnel-observability`

## 1. 实施步骤

1. **共享契约（`packages/shared`）**：
   - 新增 `packages/shared/src/api/payment-telemetry.ts`（定义阶段/拉起形态/结果枚举与 `PaymentClientTelemetryRequestSchema`），在 `packages/shared/src/api/payment.ts` 与 `packages/shared/src/index.ts` 导出。
2. **后端 OTLP + Sentry 统一埋点与 `POST /api/payment/telemetry`**：
   - 扩展 `packages/backend/src/infrastructure/payment/payment-checkout-bridge-token.ts`：向后兼容增加可选 `createdAt` (`c`) 与 `productType` (`p`)，并在 `inspectToken` 返回 `paymentType`、`productType`、`createdAt`；
   - 扩展 `packages/backend/src/lib/engineering-observability.ts` 并新增 `packages/backend/src/lib/payment-telemetry.ts`（封装 Prometheus Histogram/Counter、Loki `payment.stage` OTLP log、Sentry Metrics & warn log、UA 解析 `os`、有界去重防刷）；
   - 在 `packages/backend/src/routes/payment.ts` 注册 `POST /api/payment/telemetry`，并在 `POST /api/payment/orders`、`GET /api/payment/bridge`、桥接解包回调中接入 `observePaymentStage` / `observePaymentDegrade`；
   - 在 `packages/backend/src/routes/payment-callbacks.ts` 接入三端 `return_page` 与 `e2e_to_return` 埋点；
   - 在 `packages/backend/src/features/payment/usecases/PaymentSettlement.ts` 接入服务端权威 `e2e_to_paid` 埋点；
   - 在 `packages/backend/src/routes/payment-bridge-scripts.ts` 与 `payment-bridge-page.ts` 注入零依赖轻量 `sendBeacon` 客户端节点埋点（`bridge_to_cashier`、`stalled`、`blocked`、`manual_tap`、`bridge_resume`）。
3. **前端系统页埋点（Faro + Sentry，区分 `telegram`/`web`/`android` 三端）**：
   - 更新 `packages/frontend/src/lib/perf/grafana-schema.ts` 白名单（注册 `payment.stage` / `payment.e2e` 与 `payment_type` / `product_type` / `launch_mode` 枚举）；
   - 新增 `packages/frontend/src/lib/perf/payment-timing.ts` 统一封装 Faro + `Sentry.metrics` 上报；
   - 扩展 `packages/frontend/src/lib/payment/open-storage.ts` 保存建单点击时间与渠道/商品类型；
   - 在 `packages/frontend/src/app/(main)/profile/recharge/page.tsx`、`packages/frontend/src/app/(main)/vip/page.tsx` 与 `packages/frontend/src/app/(main)/profile/recharge/[orderId]/page.tsx` 埋点 ① `order_create`、④ `app_resume_confirm`、⑤ `e2e_to_paid`。
4. **配套 Grafana 看板创建**：
   - 使用 Grafana Cloud MCP 在 `支付专项`（`folderUid: fv75k2`）创建 `st-payment-funnel-latency` 看板，支持 `payment_type` / `surface` / `os` / `product_type` 变量筛选，并验证看板 JSON 与查询语法。

## 2. 验证命令与检查清单

```bash
pnpm --filter @miniapp/shared test
pnpm -r typecheck
pnpm --filter @miniapp/backend test -- src/routes/payment.test.ts src/routes/payment-bridge-scripts.test.ts src/infrastructure/payment/payment-checkout-bridge.test.ts src/lib/engineering-observability.test.ts
pnpm --filter @miniapp/frontend test -- src/lib/perf/grafana.test.ts src/lib/utils/payment.test.ts
pnpm --filter @miniapp/frontend lint
pnpm --filter @miniapp/frontend build:web
pnpm --filter @miniapp/frontend build:android
pnpm lint:complexity
pnpm lint:backend-logging
```

### 覆盖的失败路径与人工场景

- `POST /api/payment/telemetry`：非法/过期票据返回 `410`/`400`、非法枚举被 Schema 拒绝、超大 payload 被 `bodyLimit` 拒绝、重复上报被幂等去重不放大计数；
- 旧版无 `c`/`p` 字段的 `BridgeTicket` 仍可正常解码并由 `expiresAt - ttlMs` 推算建单时间；
- 遥测 exporter 未启用或抛异常时，下单、中转、回跳、入账主流程 100% 不受影响；
- 上线后在 Grafana `st-payment-funnel-latency` 看板按 `payment_type=alipay/wxpay` 与 `surface=telegram/web/android` 分别验证 4 个节点耗时、漏斗与单笔 Loki `order_key` 轨迹完整可见，并在 Sentry 核对 `payment.stage.duration` 指标入库。
