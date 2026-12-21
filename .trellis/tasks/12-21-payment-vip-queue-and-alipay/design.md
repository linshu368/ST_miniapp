# 技术设计：支付与 VIP 客户端排队优化及支付宝 VIP 过期复盘

## 1. 复用调研

| 现有能力                                     | 位置                                                                         | 决策         | 理由                                                                                                                                   |
| -------------------------------------------- | ---------------------------------------------------------------------------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `resolveRequestPriority` / `queuePriority`   | `packages/frontend/src/lib/api/client.ts` & `request-concurrency.ts`         | **复用**     | 已有 `critical`/`normal`/`background` 三档优先级，无需改动并发帽机制。                                                                 |
| `usePaymentPlansQuery` / `useVipStatusQuery` | `packages/frontend/src/lib/api/payment.ts` / `vip.ts`                        | **扩展参数** | 增加可选 `priority?: RequestPriority` 参数，由调用页按自身是否为主视图决定（主视图 `critical`，侧边/预热维持 `background`/`normal`）。 |
| `PaymentCheckoutBridge` `onSettled` 回调     | `packages/backend/src/infrastructure/payment/payment-checkout-bridge.ts:187` | **复用**     | 已有解包结果回调（`bridged`/`kind`/`targetHost`/`durationMs`/`reason`），直接用于复盘支付宝 VIP 跳端成功率与耗时。                     |

## 2. 方案设计

### 2.1 按页面上下文精细化队列优先级

- **`payment.ts`**：
  - `fetchPlans(priority: RequestPriority = 'normal')`、`usePaymentPlansQuery({ enabled, priority })`：
    - 充值页 `/profile/recharge` 与余额不足弹窗（用户主动要充值）传 `priority: 'critical'`。
    - 其它页面后台预热维持 `'background'`。
  - `fetchOrders` / `fetchWalletSpending`：在 `/profile/orders` 与 `/profile/spending` 主视图支持传 `priority: 'critical'`。
  - `fetchWalletBalance`、`postCreateOrder`、`fetchOrder` 已是 `'critical'`，保持不变。
- **`vip.ts`**：
  - `useVipStatusQuery({ enabled, priority = 'background' })`：
    - `/vip` 页面与充值页 VIP 权益区传 `priority: 'critical'`。
    - `/profile` 卡片次要角标/入口仍保持 `'background'`，不抢占 `wallet/balance` 与页面关键渲染。

### 2.2 支付宝 VIP 过期与微信建单耗时复盘

- 只读核查 Railway `payment.bridge` 相关 pino 日志及 `analytics.payment_event_latency`（不导出个人敏感字段）：
  - 对比 `alipay` + `vip` 订单的 `bridge.prepared` → `bridge.resolved`（`kind` 是 `deeplink` 还是 `fallback`）→ `payment_query` 频次 → `expiry_reconcile` 全链路。
  - 确认是否为：a) 桥接解包超时降级导致跳转页体验变差；b) Telegram WebView 拉起支付宝拦截；c) VIP 客单价决策犹豫（对比 `credits` 与 `vip` 金额分布）。
- 同步记录微信网关建单 P50 `1,334ms` vs 支付宝 `844ms` 的上游差异（作为渠道监控基线，若长期 >2s 再向供应商反馈）。

## 3. 可靠性、演进与回滚

- **并发防挤占**：严格按“主动进入支付/VIP 页才用 `critical`”原则，避免 `/profile` 首页同时涌入多个 `critical` 挤爆 Telegram 4 槽上限。
- **兼容性与回滚**：仅调整可选参数默认值与调用方传参，零接口契约与 DB 变更，无支付资金风险，可单 PR 发布与回滚。
