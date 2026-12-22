# 设计：支付引导、继续支付与多次失败联系客服

## 1. 复用调研

| 检索对象                                                                                 | 结论                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/payment/orders`（`registerOrderList`）+ `fetchOrders`                          | 复用。新增 `useRecentPaymentOrdersQuery`（limit=5，background 优先级）放在 `src/lib/api/payment.ts`，key 挂在 `paymentKeys.orders()` 下，下单成功和 Android 回前台时已有的 `invalidate(paymentKeys.orders())` 会自动刷新它 |
| `PaymentOrder.product_type / product_id / payment_type / expires_at`                     | 复用，用来判断“同商品同渠道”，不改契约                                                                                                                                                                                     |
| `lib/payment/open-storage.ts`（`hasPaymentOpenUrl` / `readPaymentOpenUrl`，30 分钟 TTL） | 复用。“继续支付”只在本机还存着支付链接时提供，因为服务端不下发 pay_url                                                                                                                                                     |
| `reopenStoredPayment` / `paymentOrderPagePath`                                           | 复用，继续支付 = 跳到订单页 + 重新打开已存链接                                                                                                                                                                             |
| `usePaymentOrderQuery`（pending 时 2s 轮询）                                             | 复用，订单页引导只在 pending 时显示                                                                                                                                                                                        |
| `capacitor-bridge.openAndroidInAppPayment`                                               | 扩展：返回 `closed` 时派发 `st_android_payment_closed`（与已有 `st_android_payment_returned` 对称）                                                                                                                        |
| `android-shell.ts` 的 `appStateChange` / `st_android_payment_returned` 监听              | 扩展：`closed` 也刷新支付缓存。订单页回前台信号单独监听 window 事件，不再注册第二个 Capacitor 监听                                                                                                                         |
| `TelegramVpnNoticeDialog`                                                                | 复用其 VPN 文案口径；新弹窗沿用同一 `Dialog` 组件和样式                                                                                                                                                                    |
| `useCheckoutPaymentType`                                                                 | 扩展：可选读取 URL `?payment_type=` 作为初始偏好（仍受渠道开关约束）                                                                                                                                                       |
| `recordEngineeringEvent`（Grafana Faro）                                                 | 复用埋点通道                                                                                                                                                                                                               |
| `RechargeFaqSection` 的 `/profile/support` 链接                                          | 复用客服入口路由                                                                                                                                                                                                           |

不复用：`usePaymentOrdersInfiniteQuery`（无限滚动分页，key 与流水页共享，会把列表页缓存截断成 5 条）。

## 2. 方案

### 2.1 纯逻辑 `lib/payment/retry-policy.ts`

- `findReusablePendingOrder(orders, { productType, productId, paymentType, now, hasStoredUrl })`：pending、商品相同（`product_type ?? 'credits'`，`product_id` 相同）、渠道相同、`now - created_at ≤ 15min`、`expires_at - now ≥ 2min`，并且 `hasStoredUrl(id)`；取最新一笔。
- `countRecentUnpaidAttempts(orders, now)`：按 created_at 倒序，遇到 completed 就停止；统计 30 分钟内的 pending/expired/failed 笔数。`shouldSuggestSupport = count ≥ 2`。

### 2.2 Hook `lib/payment/use-payment-retry-guard.ts`

供充值页、VIP 页使用：

- 入参：`productType`、`productId`、`paymentType`、`enabled`（已登录）。
- 读取 `useRecentPaymentOrdersQuery({ enabled })`。
- 返回：
  - `supportHintVisible`
  - `guardPay(proceed)`：有可复用单就打开弹窗，否则直接 `proceed()`
  - `dialogProps`：继续支付 → `reopenStoredPayment` + `router.push(orderPath)`；重新下单 → 关闭弹窗后 `proceed()`
- 列表查询失败或还没返回时直接 `proceed()`，不等待。

### 2.3 订单页回前台信号 `lib/payment/use-payment-return-signal.ts`

`returned` 为 true 的条件：`visibilitychange` 从 hidden 变 visible、window `focus`（Telegram 外链返回）、`st_android_payment_returned`、`st_android_payment_closed`、Capacitor `appStateChange` 回前台（android-shell 已监听，额外派发 `st_app_resumed` window 事件供页面消费）。另有 20 秒兜底计时器，到点 `lingered=true`。

### 2.4 组件（`components/payment/`）

- `payment-return-guidance.tsx`：pending 订单页引导卡，包含换渠道按钮、VPN 提示和可选的联系客服链接。
- `continue-payment-dialog.tsx`：继续支付弹窗。
- `payment-support-hint.tsx`：充值页/VIP 页支付按钮上方的一行提示 + 客服链接。
- 订单页 `TerminalView` 增加“联系客服”链接。为控制文件行数，把 PendingView/TerminalView 拆到 `[orderId]/order-status-views.tsx`。

### 2.5 换渠道

链接为 `/profile/recharge?payment_type=<other>` 或 `/vip?payment_type=<other>`，按订单的 `product_type` 选择，用 `router.replace`，避免回退栈回到旧订单页。另一渠道被关闭时不显示该按钮。

## 3. 多端策略（shared_all）

三端逻辑一致，差异只在信号来源：

- **Telegram**：`openLink` 外部打开，回到 Telegram 时触发 visibility/focus。
- **Web**：整页跳转收银台，回来时订单页重新挂载，由 `payment_started=1`/已存 meta 加 20 秒兜底触发。另外 bridge 回跳也会到这个页面。
- **Android**：支付在原生全屏 Dialog WebView 里进行，页面 visibility 不变，必须依赖 `closed/returned` 事件和 `appStateChange`。不改原生代码，可以 OTA 发布。

## 4. 可靠性

- 超时与重试：列表接口沿用 apiClient 默认超时，不额外重试；失败时降级为不显示提示、直接下单。
- 幂等与并发：继续支付不建单；重新下单沿用现有 `submitLock`。弹窗打开期间按钮禁用，防止重复弹出。
- 正确性：可复用判断还要求本机存有 pay_url，避免“继续支付”打不开。旧单过期边界留 2 分钟余量，订单页轮询会把过期单显示为终态。
- 容量：每次进入充值页/VIP 页多一个 background 请求（limit=5），已登录用户才发；后端走索引分页，影响可忽略。
- 可观测：Faro 事件 `payment.guidance`（见 task.json logging_integration）。

## 5. 最小充分 / 拒绝的过度设计

- 不新增后端接口来下发 pay_url 或做“同商品 pending 查询”，前端已有的数据足够。
- 不做跨设备继续支付，因为本机没有 pay_url。
- 不引入通用“支付编排状态机”。

## 6. 演进与回滚

纯前端改动，随前端发布（Android 走 OTA）。回滚方式是 revert 前端提交，不涉及数据。停止条件：发布后 `/profile/recharge` page.ready P95 超过基线 +5%，或下单量明显下降（继续支付误拦）。
