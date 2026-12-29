# PRD：支付链路防干扰改造与 1 分钟查单 / 4 小时对账

## 背景与问题

2026-12-12 切换支付网关后线上暴露出两类导致 `billing.payment_orders` 与商户后台订单对不上的根因：

1. **建单未受理订单污染 `pending`**：下单时先写 `status = 'pending'` 再调网关；遇到网关 500 或超时（`outcomeUnknown = true`）时不标记失败，导致商户后台根本不存在的尝试单滞留为 `pending` 并被 `AFTER INSERT` 触发器无条件塞入对账队列。
2. **缺少商户归属隔离与对账周期偏长**：订单未记录 `merchant_pid`，切换商户后无法按商户精准隔离对账；自动对账窗口为 8 小时、worker 循环 30 秒。

## 需求目标

1. **订单状态隔离（新增 `creating`）**：
   - 本地预占单号创建时写入 `status = 'creating'`；
   - 仅在支付网关受理成功并落库 `provider_transaction_id` 后才推进为 `status = 'pending'`；
   - 网关明确拒单时 `creating → failed` 且不进入对账队列；
   - 网关超时/网络异常/写库不确定（`outcomeUnknown = true`）时保留 `creating` 并显式入队对账；对账确认已付则入账为 `completed`，确认商户已建单未付则回填 `provider_transaction_id` 并转为 `pending`（若已过 `expires_at` 直接转 `expired`），超过 4 小时窗口仍无平台单号则自动收口为 `failed`；
   - 用户订单列表 `GET /api/payment/orders` 默认隐藏 `creating` 内部中间态，保证用户与运营对账口径只看到真实有效单。
2. **商户归属隔离（新增 `merchant_pid`）**：
   - `billing.payment_orders` 记录建单时的 `merchant_pid`（`TTZF_APP_ID`）；
   - 自动对账按当前配置的 `merchant_pid` 过滤，绝不拿旧商户订单查新商户接口。
3. **自动查单与对账窗口调整**：
   - 后台自动查单循环间隔调整为 **1 分钟**（`60_000ms`），单笔退避基准调整为 **1 分钟**（`60s`），总对账窗口调整为 **4 小时**（应用层 + 数据库函数双层夹紧）；
   - 前端等待页查单轮询与 `GET /api/payment/orders/:id` 节流保持原有处理不变；
   - 到期后累计 3 次确认未支付提前停查策略保持不变。
4. **对账零干扰约束**：
   - 自动查单与对账严格只读上游查单接口、只推进本地既有订单状态，永不创建新订单、永不修改金额/商品快照。

## 数据库对象落位（按 `docs/db/CONTRACT.md` §3.2）

- **修改表**：`billing.payment_orders`（坐标：`billing × M`）
  - 扩展 `payment_orders_status_check` 允许 `'creating'`；
  - 新增列 `merchant_pid text`（可空，兼容历史行；权威写入方：`MiniappPaymentOrderRepository.create`；生命周期与订单行相同；用于商户隔离对账分支判定，必须是真列）。
- **修改触发器与函数**：
  - `billing.tf_payment_orders_create_reconcile_job`：仅 `INSERT` 时 `NEW.status = 'pending'`（兼容灰度期旧后端）或 `UPDATE` 时 `OLD.status = 'creating' AND NEW.status = 'pending'` 才入队 `billing.payment_reconcile_jobs`；
  - 新增 `billing.enqueue_payment_reconcile_job(p_order_id text)`（仅 `service_role`）：供 `outcomeUnknown` 超时 `creating` 订单显式入队；
  - 更新 `billing.claim_payment_reconcile_jobs(..., p_merchant_pid text DEFAULT NULL)`：窗口改为 `4 hours`，自动将超过 `4 hours` 且无 `provider_transaction_id` 的 `creating` 订单收口为 `failed`，并按 `p_merchant_pid` 过滤跨商户任务；
  - 更新 `billing.record_payment_reconcile_unpaid`：窗口同步改为 `4 hours`；
  - 更新 `billing.complete_payment_order`：允许 `status IN ('creating', 'pending')` 原子履约，防止超时/并发回调丢账。

## 验收标准

- [ ] 新增 migration 文件可幂等扩展且不破坏旧后端灰度兼容性，同步更新 `docs/db/registry.yaml` 与 `docs/architecture/payment.md`。
- [ ] `RechargeUseCase.createOrder` 建单先写 `creating` + `merchant_pid`，网关成功推进为 `pending`；明确拒单置 `failed` 且不入队；超时未知保留 `creating` 并显式入队。
- [ ] `PaymentSettlement` 与 `handleEpayNotification` 对 `creating` 订单可正常绑定平台单号并完成幂等履约。
- [ ] `PaymentReconciliation` 使用 1 分钟循环/退避、4 小时窗口，传递 `merchantPid`，对 `creating` 查单返回未付时绑定平台单号并转为 `pending`/`expired`。
- [ ] `GET /api/payment/orders` 隐藏 `creating` 行；`PaymentCallbackReport` 与前端状态展示正确兼容 `creating`。
- [ ] 通过 `pnpm --filter @miniapp/shared test`、`pnpm --filter @miniapp/backend test`、`pnpm -r typecheck`、`pnpm lint:backend-logging`、`pnpm lint:complexity`、`pnpm lint:db-contract`。
