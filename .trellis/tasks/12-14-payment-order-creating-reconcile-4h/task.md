# 任务分解（Task）

- [x] 1. 编写向前兼容 SQL migration `packages/shared/migrations/20261214_payment_order_creating_and_4h_reconcile.sql`
- [x] 2. 更新 `docs/db/registry.yaml` 与 `docs/architecture/payment.md`
- [x] 3. 扩展 `packages/shared/src/api/payment.ts` 状态契约并更新 `packages/frontend` 订单状态穷尽分支与 `open-storage`
- [x] 4. 改造 `EpayPaymentGateway.ts` 与 `MiniappPaymentOrderRepository.ts`（`creating`、`merchant_pid`、`acceptGatewayOrder`、`enqueueReconciliation`、列表过滤）
- [x] 5. 改造 `RechargeUseCase.ts`、`PaymentSettlement.ts`、`PaymentReconciliation.ts`（60s / 4h / `creating` 收敛）、`PaymentCallbackReport.ts`
- [x] 6. 更新既有测试覆盖正常路径与失败路径（拒单不入队、超时入队、`creating` 查单未付转 `pending`/`expired`、1 分钟/4 小时参数、列表过滤 `creating`）
- [x] 7. 运行 `shared` / `backend` / `frontend` 测试、跨包 `typecheck`、`lint:backend-logging`、`lint:complexity`、`lint:db-contract`
