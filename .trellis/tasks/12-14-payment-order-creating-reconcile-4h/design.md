# 技术设计：支付链路防干扰改造与 1 分钟查单 / 4 小时对账

## 1. 复用调研

| 现有模块/对象                                                                           | 决策 | 理由                                                                                                                        |
| --------------------------------------------------------------------------------------- | ---- | --------------------------------------------------------------------------------------------------------------------------- |
| `packages/shared/src/api/payment.ts` (`PaymentOrderStatus`, `PaymentOrderStatusSchema`) | 扩展 | 单一契约真源，补充 `'creating'` 联合值，前后端与日报共享                                                                    |
| `packages/backend/src/features/payment/usecases/RechargeUseCase.ts`                     | 扩展 | 复用既有下单编排，仅调整初始状态、成功后状态推进与超时入队                                                                  |
| `packages/backend/src/features/payment/usecases/PaymentReconciliation.ts`               | 扩展 | 调整常量（60s / 4h）、透传 `merchantPid`、补全 `creating` 查单未付收敛                                                      |
| `packages/backend/src/features/payment/usecases/PaymentSettlement.ts`                   | 扩展 | 放宽 `reconcileWithGateway` 与 `bindProviderReference` 兼容 `creating` 态                                                   |
| `packages/backend/src/infrastructure/repositories/MiniappPaymentOrderRepository.ts`     | 扩展 | 新增 `acceptGatewayOrder`、`enqueueReconciliation`，扩展 `create` / `listByUser` / `claimDueReconciliations` / `markFailed` |
| `packages/backend/src/infrastructure/payment/EpayPaymentGateway.ts`                     | 扩展 | 暴露只读 `merchantPid` 属性供下单与对账隔离使用，不暴露 `appKey`                                                            |
| `billing.payment_orders` / `billing.payment_reconcile_jobs`                             | 扩展 | 按 `CONTRACT.md` 复用现有表，不新建多余状态表                                                                               |

## 2. 状态机与核心调用链

```text
用户点击充值
  └─> INSERT billing.payment_orders (status = 'creating', merchant_pid = appId)
        [触发器检查 status = 'pending' -> 不命中，不入队]
        ├─ 网关返回 code=1 + trade_no + payurl
        │    └─> acceptGatewayOrder(): UPDATE status='pending', provider_transaction_id=trade_no
        │          [触发器捕获 creating -> pending -> 自动写入 payment_reconcile_jobs]
        │          └─> 返回 200 (order.status = 'pending')
        ├─ 网关明确拒单 (outcomeUnknown = false)
        │    └─> markFailed(): UPDATE status='failed' WHERE status='creating' AND provider_transaction_id IS NULL
        │          [永不进入 payment_reconcile_jobs]
        └─ 网关超时 / HTTP 500 / 写库失败 (outcomeUnknown = true)
             └─> 保持 status='creating' + 调用 billing.enqueue_payment_reconcile_job(orderId)
                   ├─ 后续回调/轮询/对账查到已付 -> settlePaidOrder -> completed（绝不丢钱）
                   ├─ 对账查到商户已有单但未付 -> acceptGatewayOrder 补单号并转 pending（过期则转 expired）
                   └─ 满 4 小时窗口仍无平台单号 -> claim_payment_reconcile_jobs 清理时自动收口为 failed
```

## 3. 可靠性设计

- **超时**：沿用既有网关超时（建单 7s、查单 5s）与对账批次预算 25s；新增 `enqueueReconciliation` RPC 设置 5s 超时。
- **有限重试与退避**：后台对账循环 60s，单笔退避 `60s * 2^attempts` 封顶 2h，总窗口 4h，过期后明确未付累计 3 次停查；建单仍只发一次（供应商无幂等承诺）。
- **幂等与并发**：
  - 并发回调早于 `acceptGatewayOrder` 到达：`attachProviderTransaction` 支持 `creating` 并以 CAS 绑定首次 `trade_no`；`complete_payment_order` 行锁 `FOR UPDATE` 且接受 `status IN ('creating', 'pending')`；若回调先完成 `completed`，`acceptGatewayOrder` 走既有 `existing.provider_transaction_id === tradeNo` 幂等判断。
  - 多副本对账继续依赖 `FOR UPDATE SKIP LOCKED`。
- **降级与补偿**：`enqueueReconciliation` 失败时记录 `payment.reconcile.enqueue_failed` 错误日志但不覆盖原支付网关异常；即便进程在 `creating` 期间崩溃未入队，4 小时窗口清理逻辑仍会兜底关闭孤儿 `creating` 行，且 4 小时内若用户付款回调仍可正常入账。
- **限流与容量**：查单循环从 30s 放宽到 60s、窗口从 8h 缩至 4h、失败建单不再入队，对数据库和上游网关压力显著下降。
- **可观测性**：不改变既有 `ops.payment_events` 与 Pino 事件契约，补充 `payment.reconcile.enqueue_failed` 异常日志。

## 4. 最小充分方案与拒绝的过度设计

- **拒绝方案**：新建独立 `payment_order_attempts` 表（会增加跨表关联、破坏现有回调/查单主键索引与 `complete_payment_order` 契约）；先调网关再落库（网关建单成功但写库失败/超时会导致永久掉单）。
- **最小方案**：在 `billing.payment_orders` 仅扩展 1 个状态值 `'creating'` 和 1 个可空列 `merchant_pid`，不改动钱包、账本、VIP 履约或前端轮询框架。

## 5. 演进、发布顺序与回滚

1. **发布顺序（零停机兼容）**：
   - 先在 TEST 验证并执行 `packages/shared/migrations/20261214_payment_order_creating_and_4h_reconcile.sql`；
   - 生产执行同一 migration：旧后端继续插入 `status = 'pending'`、`merchant_pid = NULL`，触发器对 `INSERT pending` 仍自动入队，6 参 `claim_payment_reconcile_jobs` 第 6 参默认 `NULL` 兼容旧后端 5 参调用；
   - 发布新后端（`stminiapp`、`stminiapp-payment-reconcile-cron`、`stminiapp-payment-cron`）与前端。
2. **旧数据**：生产 `2026-12-12 12:45 CST`（切新网关时刻）之前的历史 `pending` 由运维执行独立关单 SQL，不混入结构迁移文件。
3. **回滚 / Forward-fix**：
   - 后端回滚安全：数据库保留向后兼容的默认值和触发器；
   - 数据库如回滚函数，仅需恢复 `20261119_payment_reconcile_stop_policy.sql` 的 8h 函数体，保留新增列与检查约束不做破坏性收缩。
