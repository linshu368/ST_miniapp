# 任务分解

- [x] `packages/shared`：新增 `payment-telemetry.ts` 共享阶段/渠道/拉起形态枚举与 `POST /api/payment/telemetry` 校验 Schema 并导出
- [x] `packages/backend`：向后兼容扩展 `BridgeTicket`（携带 `createdAt` / `productType`），封装 `payment-telemetry.ts`（Grafana OTLP Prometheus+Loki & Sentry Metrics/Logs）并接入 `engineering-observability.ts`
- [x] `packages/backend`：新增限流防刷的 `POST /api/payment/telemetry`，在建单、桥接解包、中转页、三端回跳页与结算确认接入分段和端到端埋点，在中转页脚本注入零依赖 `sendBeacon` 探针
- [x] `packages/frontend`：扩展 `grafana-schema.ts` 与 `open-storage.ts`，新增 `payment-timing.ts`，在充值页、VIP 页与订单确认页接入 Faro + Sentry 节点 ①、④、⑤ 埋点（区分三端）
- [x] Grafana Cloud：在 `支付专项`（`fv75k2`）创建配套看板 `st-payment-funnel-latency`（漏斗、四节点 P50/P95、E2E、降级归因与 Loki 轨迹表，支持分渠道/分三端/分 OS 筛选）
- [x] 运行全量验证（`shared` 测试、全仓 `typecheck`、`backend`/`frontend` 相关单测、`frontend lint/build:web/build:android`、`lint:complexity`、`lint:backend-logging`）
