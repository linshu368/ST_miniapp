# 执行计划（Implement）

## 阶段 1：数据库迁移与登记表

1. 新增 `packages/shared/migrations/20261214_payment_order_creating_and_4h_reconcile.sql`：
   - 扩展 `billing.payment_orders` 状态 CHECK 约束加入 `'creating'`；
   - 新增列 `merchant_pid text` 及注释；
   - 更新触发器函数 `billing.tf_payment_orders_create_reconcile_job` 并挂到 `AFTER INSERT OR UPDATE OF status`；
   - 新增 `billing.enqueue_payment_reconcile_job(p_order_id text)` 并配置 RLS/ACL（仅 `service_role`）；
   - 更新 `billing.claim_payment_reconcile_jobs`（4h 窗口、自动收口超期孤儿 `creating` 为 `failed`、可选 `p_merchant_pid` 过滤）；
   - 更新 `billing.record_payment_reconcile_unpaid`（4h 窗口）；
   - 更新 `billing.complete_payment_order`（允许 `creating` 与 `pending` 原子履约）。
2. 同步更新 `docs/db/registry.yaml` 与 `docs/architecture/payment.md`。

## 阶段 2：Shared 契约与 Frontend 兼容

1. 更新 `packages/shared/src/api/payment.ts`：`PaymentOrderStatus` 与 `PaymentOrderStatusSchema` 增加 `'creating'`。
2. 更新 `packages/frontend/src/lib/utils/payment.ts` 与 `packages/frontend/src/app/(main)/profile/orders/page.tsx`：补齐 `creating` 分支（前端列表由后端过滤，此处保证类型穷尽与防御展示）。

## 阶段 3：Backend 支付链路与对账改造

1. `EpayPaymentGateway.ts`：新增只读 `get merchantPid(): string | null`。
2. `MiniappPaymentOrderRepository.ts`：
   - `MiniappPaymentOrderRow` 增加可选 `merchant_pid?: string | null`；
   - `create` 支持传 `status`（默认 `'creating'`）与 `merchant_pid`；
   - 新增 `acceptGatewayOrder(id, providerTransactionId)`（原子绑单号并将 `creating → pending`）；
   - 新增 `enqueueReconciliation(orderId)`（调用 `enqueue_payment_reconcile_job` RPC）；
   - `attachProviderTransaction` 支持 `creating`（绑单号同时推进 `creating → pending`）；
   - `markFailed` 支持 `status IN ('creating', 'pending')` 且 `provider_transaction_id IS NULL`；
   - `listByUser` 在未传 `status` 时排除 `creating`；
   - `claimDueReconciliations` 支持透传 `merchantPid`。
3. `RechargeUseCase.ts`：
   - 创建订单写 `status: 'creating'` 与 `merchant_pid`；
   - 网关成功后调用 `acceptGatewayOrder`；
   - `outcomeUnknown = true` 时保留 `creating` 并调用 `enqueueReconciliation`（失败兜底记 error 日志不覆盖原错）。
4. `PaymentSettlement.ts`：
   - `reconcileWithGateway` 允许 `creating` / `pending` / `expired`；
   - `settlePaidOrderObserved` 与 `bindProviderReference` 兼容 `creating` 态入账。
5. `PaymentReconciliation.ts`：
   - `RECONCILE_WINDOW_MS = 4 * 60 * 60 * 1000`；
   - `RECONCILE_LOOP_DELAY_MS = 60_000`；
   - `RECONCILE_BASE_DELAY_SECONDS = 60`；
   - 透传 `gateway.merchantPid` 至 `claimDueReconciliations`；
   - 对 `creating` 订单查单返回明确未付且带 `tradeNo` 时，调用 `acceptGatewayOrder` 回填单号并推进 `pending`，若已过 `expires_at` 继续调用 `expirePendingById` 转 `expired`。
6. `PaymentCallbackReport.ts`：补齐 `statusCounts.creating` 统计（兼容新状态机）。
7. `routes/payment.ts`：`PAYMENT_STATUSES` 保持只接受用户可见 4 态，防止查询参数传 `creating`。

## 阶段 4：验证矩阵（覆盖失败路径与跨包消费者）

- 更新既有单元测试：`PaymentReconciliation.test.ts`、`MiniappPaymentOrderRepository.test.ts`、`payment.test.ts`、`PaymentSettlementCollection.test.ts`、`PaymentCallbackReport.test.ts`。
- 执行命令：
  - `pnpm --filter @miniapp/shared test`
  - `pnpm --filter @miniapp/backend test`
  - `pnpm -r typecheck`
  - `pnpm lint:backend-logging`
  - `pnpm lint:complexity`
  - `pnpm lint:db-contract`
- 人工回归与发布核验：
  - 在 Supabase SQL Editor 执行 2026-12-12 12:45 CST 切网关前旧单关闭 SQL；
  - TEST 库执行新 migration 并验证函数签名、触发器、权限与 `creating → pending / failed / completed` 全路径；
  - 生产执行 migration → 部署后端与前端 → 观察 Railway 日志确认 1 分钟查单、4 小时窗口、无跨商户查单噪声。
