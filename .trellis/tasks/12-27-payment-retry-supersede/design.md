# 技术设计：支付续付刷新上游单号与旧单替代管理（方案 B）

## 1. 复用调研

| 复用/扩展对象                                                                   | 位置                                                                                | 决策与理由                                                                                                                                |
| ------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `RechargeUseCase`                                                               | `packages/backend/src/features/payment/usecases/RechargeUseCase.ts`                 | **扩展**：复用 `createEpayOrderId`、网关建单、`acceptOrThrow`、`failOrder`，新增 `retryOrder()` 继承旧单定价快照并触发旧单 `superseded`。 |
| `reconcileWithGateway` / `settlePaidOrder`                                      | `packages/backend/src/features/payment/usecases/PaymentSettlement.ts`               | **扩展**：增加 `force` 参数允许续付前绕过 5s 轮询节流立即实查；允许 `superseded` 状态迟到入账并记高优告警。                               |
| `MiniappPaymentOrderRepository`                                                 | `packages/backend/src/infrastructure/repositories/MiniappPaymentOrderRepository.ts` | **扩展**：增加 `supersedeOrder()`、`listByUser` 默认隐藏 `superseded`，映射 `superseded_by_order_id` / `superseded_at`。                  |
| `maybeBridgePaymentUrl`                                                         | `packages/backend/src/routes/payment-bridge-routes.ts`                              | **直接复用**：续付新单走同一无状态桥接预解包与三端域名隔离逻辑。                                                                          |
| `usePaymentRetryGuard` / `ContinuePaymentDialog` / `PendingView`                | `packages/frontend/src/lib/payment/` & `components/payment/`                        | **扩展**：保留防重付弹窗与返回挽回引导，将「复用旧 `pay_url`」升级为调用 `POST /api/payment/orders/:id/retry`。                           |
| `PaymentCallbackReport` / `analytics.payment_order_ops` / `st-payment-ops.json` | 后端日报 + 迁移视图 + Grafana                                                       | **扩展**：剔除 `superseded` 出失败分母并单列展示。                                                                                        |

## 2. 数据库落位（CONTRACT §3.2）

- **对象 1：`billing.payment_orders`**（坐标：`billing` × `M`，权威写入：`backend/src/features/payment`，永久保留）
  - 变更：扩展 `payment_orders_status_check` 增加 `'superseded'`；新增可空列 `superseded_by_order_id text REFERENCES billing.payment_orders(id)`、`superseded_at timestamptz`、`client_surface text`（`^[a-z][a-z0-9_]{1,31}$` 约束，记录下单实际端 `telegram / web / android`，区别于用户注册端 `origin_surface`）；新增部分索引 `idx_payment_orders_superseded_by` 与 `idx_payment_orders_client_surface_created`。
  - 性质判定：属于订单自身创建上下文与生命周期状态迁移字段（与 `status` / `payment_type` / `merchant_pid` 同性质、同模块、同生命周期）。
- **对象 2：`ops.payment_events`**（坐标：`ops` × `O`，保留期 365 天）
  - 变更：扩展 `event_kind` CHECK 增加 `'order_superseded'`，`trigger` CHECK 增加 `'retry_order'`。
- **对象 3：`analytics.payment_order_ops`**（坐标：`analytics` × `D`，Grafana 只读视图）
  - 变更：在 SELECT 列表末尾追加 `o.superseded_by_order_id`、`o.superseded_at`、`(o.status = 'superseded') AS is_superseded`、`o.client_surface`（保持已有列序不变，不破坏 `CREATE OR REPLACE VIEW` 与 `first_token_metrics_reader` 授权）。
- **数据库函数**：
  - `billing.supersede_payment_order(p_old_order_id text, p_new_order_id text)`：CAS 原子将 `status = 'pending' AND superseded_by_order_id IS NULL AND NOT credits_added AND NOT fulfillment_applied` 的旧单推进为 `superseded`。
  - `billing.complete_payment_order(text, text, text)`：允许 `status IN ('creating', 'pending', 'superseded')` 履约入账，保留 `superseded_by_order_id` 用于双付审计。
  - `billing.claim_payment_reconcile_jobs` & `billing.record_payment_reconcile_unpaid`：允许 `superseded` 在安全窗口内参与有限查单，且确认未付后无需等待原 `expires_at` 即可累计停查计数（3 次即停查）。

## 3. 可靠性设计

- **超时与有限重试**：`retryOrder` 复用 `queryOrder`（5s 超时、不自动重试）与 `createPayment`（15s 超时、单次调用、未知结果入对账队列）。
- **防重复付款**：点击续付时先强制 `reconcileWithGateway(..., { force: true })` 实时查单；若旧单已付款直接履约并返回 `already_paid: true`。
- **并发互斥**：
  - 数据库层 `supersede_payment_order` 以 CAS 条件防止同一旧单被并发标替代两次；
  - 若 `retry` 请求指向已 `superseded` 的旧单，服务端沿 `superseded_by_order_id` 链最多追踪 5 跳定位最新订单（已付返回 `already_paid: true`，未付基于最新单继续）；
  - 前端按钮加 `isPending` 锁防止双击连发。
- **迟到支付兜底**：即使旧单已标 `superseded`，若用户仍在支付宝/微信旧账单里手动付款，`complete_payment_order` 仍正常入账，并输出 `payment.settle.superseded_order_paid` `sys.error` 日志与 Sentry 告警供人工核对是否双付。
- **限流与容量**：复用既有 `requireProductAuth`、单用户按需触发；不新增常驻后台任务。
- **可观测性**：
  - 业务日志：`payment.order.superseded`（`biz.info`）、`recharge.order.retry`（`biz.info`）、`payment.order.supersede_race`（`sys.warn`）、`payment.settle.superseded_order_paid`（`sys.error`）；
  - 事件表：`ops.payment_events` 写 `event_kind = 'order_superseded'`；
  - Prometheus / Loki：`observePaymentStage` 新增可选 `retryOfOrderId` 写入 Loki `retry_of_order_key`（不进 Prometheus 高基数标签）；
  - Grafana：`st-payment-ops` 与 `st-payment-funnel-latency` 仅按 `status = 'superseded'` 区分，兼容迁移前后查询。

## 4. 最小充分方案与拒绝的过度设计

- 选择方案 B（同表新增 `superseded` 状态与 `superseded_by_order_id` 链），**拒绝**现阶段拆分 `payment_attempts` 子表（避免改动 4 条入账路径、全量历史数据与所有对账脚本，将复杂度和回归风险控制在最低）。
- 不新增独立续付任务队列或分布式锁，依靠数据库 CAS 条件更新与单行 `FOR UPDATE` 保证并发正确性。

## 5. 演进、发布顺序与恢复

1. **发布顺序（扩展 → 后端 → 前端 → 看板）**：
   - 先在 TEST 执行 `20261227_payment_order_retry_superseded.sql`，验证全流程后再在生产执行同一单文件迁移；
   - 再发布后端（新接口 + 兼容旧客户端）与前端（切到 `/retry`）；
   - Grafana 看板 SQL 仅依赖既有 `status` 列判断 `status = 'superseded'`，迁移前后均可安全运行。
2. **回滚 / Forward-fix**：
   - 保留已写入的 `superseded` 列与数据（不删列）；
   - 如需回退应用版本，直接回滚前端/后端部署即可，旧代码不受新增可空列影响；若有已标记 `superseded` 的旧单收到迟到回调，保留数据库层 `complete_payment_order` 对 `superseded` 的入账能力确保绝不丢单。
