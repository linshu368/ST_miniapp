# 执行计划：支付续付刷新上游单号与旧单替代管理

## 阶段划分

1. **迁移与共享契约**
   - 编写 `packages/shared/migrations/20261227_payment_order_retry_superseded.sql`（含 preflight、幂等 DDL、ACL 授权、视图追加列与回滚说明）。
   - 更新 `docs/db/registry.yaml`。
   - 更新 `packages/shared/src/api/payment.ts`（`PaymentOrderStatus`、`PaymentOrder`、`RetryPaymentOrderRequest`、`RetryPaymentOrderData`）。
2. **后端实现**
   - 扩展 `MiniappPaymentOrderRepository`（`supersedeOrder`、`listByUser` 隐藏 `superseded`、`toPaymentOrder` 映射、`PaymentOperationEventInput`）。
   - 扩展 `PaymentSettlement.ts`（`reconcileWithGateway` 支持 `force` 与 `superseded`；`settlePaidOrder` 支持 `superseded` 迟到入账并输出 `payment.settle.superseded_order_paid`）。
   - 扩展 `RechargeUseCase.ts`（新增 `retryOrder()`，含链式追踪、实查防重付、快照继承、CAS 替代与事件记录）。
   - 扩展 `routes/payment.ts`（注册 `POST /api/payment/orders/:id/retry`）与 `lib/payment-telemetry.ts`（Loki `retry_of_order_key`）。
   - 更新 `PaymentCallbackReport.ts` 及单测、`PaymentSettlement.test.ts`、`RechargeUseCase.test.ts`、`routes/payment.test.ts`。
3. **前端实现与 AI 玩法助手同步**
   - `packages/frontend/src/lib/api/payment.ts`：新增 `useRetryPaymentOrderMutation`。
   - `packages/frontend/src/lib/utils/payment.ts`：`orderStatusLabel` 支持 `superseded`。
   - `packages/frontend/src/lib/payment/use-payment-retry-guard.ts` & `ContinuePaymentDialog`：继续支付改调 `/retry`，保留「查看原订单状态」防重付入口。
   - `packages/frontend/src/app/(main)/profile/recharge/[orderId]/page.tsx`、`order-status-views.tsx`、`payment-return-guidance.tsx`：待付页「继续支付」与「换渠道支付」改调 `/retry`；访问 `superseded` 旧单页自动跳新单。
   - 同步更新 `packages/backend/src/features/player-assistant/manual/05-faq-and-support/index.md`（Q18）与 `manifest.json`。
4. **Grafana 看板同步**
   - 更新 `docs/grafana/st-payment-ops.json`。
   - 通过 Grafana Cloud MCP 同步更新 `st-payment-ops` 与 `st-payment-funnel-latency`。
5. **验证矩阵**
   - 失败路径：旧单已付（返回 `already_paid`）、旧单已过期/失败（409）、旧单已被替代（自动链式追踪）、并发续付（CAS 互斥）、上游建单失败（旧单维持 `pending` 不被误作废）、已替代旧单迟到付款（正常入账 + error 告警）。
   - 可执行命令：
     - `pnpm --filter @miniapp/shared test && pnpm --filter @miniapp/shared typecheck`
     - `pnpm --filter @miniapp/backend typecheck && pnpm --filter @miniapp/backend test -- src/features/payment/ src/routes/payment.test.ts`
     - `pnpm --filter @miniapp/frontend typecheck && pnpm --filter @miniapp/frontend test -- src/lib/utils/payment.test.ts src/lib/payment/`
     - `pnpm --filter @miniapp/admin typecheck`
     - `pnpm lint:complexity && pnpm lint:backend-logging && pnpm lint:db-contract && pnpm lint:raw-sql`
   - 人工/真机验收：TEST 执行迁移后，分别用微信与支付宝在手机端发起下单 → 在钱包内取消返回 → 点「继续支付」及「换渠道支付」确认不再报「订单已存在」，且旧单变 `superseded`、Grafana 看板数据自洽。
