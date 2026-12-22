# 执行计划

1. 数据与逻辑层
   - `src/lib/api/payment.ts`：新增 `paymentKeys.recentOrders()` 与 `useRecentPaymentOrdersQuery`。
   - `src/lib/payment/retry-policy.ts`：纯函数 + 单测（失败边界：过期余量、跨商品、completed 截断、30 分钟窗口）。
   - `src/lib/perf/payment-guidance-events.ts`：埋点 helper。
2. Android 信号
   - `capacitor-bridge.ts`：`closed` 时派发 `st_android_payment_closed`。
   - `android-shell.ts`：`appStateChange` 回前台时派发 `st_app_resumed`；`closed` 时刷新支付缓存。
3. Hooks：`use-payment-return-signal.ts`、`use-payment-retry-guard.ts`、`useCheckoutPaymentType` 读取 URL 偏好。
4. 组件：引导卡、继续支付弹窗、客服提示；订单页拆出状态视图。
5. 页面接入：充值页、VIP 页、订单页。
6. 手册：`05-faq-and-support/index.md` 补充 Q 条目，更新 `manifest.json` updated_at。

## 验证命令

- `pnpm --filter @miniapp/frontend typecheck`
- `pnpm --filter @miniapp/frontend exec vitest run src/lib/payment`
- `pnpm lint:complexity`
- 后端手册测试：`pnpm --filter @miniapp/backend exec vitest run src/features/player-assistant`

## 人工场景

- Telegram：下单 → 收银台不付返回 → 看到引导；换微信 → 充值页预选微信。
- 再次点支付（15 分钟内同套餐同渠道）→ 弹继续支付；选继续不新建单。
- 连续两单未付 → 支付按钮上方出现联系客服。
- Android：支付弹层点关闭 → 引导出现；切到后台再回来 → 引导出现。
- Web：收银台返回 → 订单页 20 秒内出现引导。
- 失败路径：断网/列表接口 500 → 支付按钮照常建单。
