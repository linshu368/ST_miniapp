# 执行计划：`payment-alipay-latency-fix`

## 1. 实施步骤

1. **改造 `payment-checkout-bridge-http.ts` 与 `payment-checkout-bridge.ts`**：
   - 将 `UPSTREAM_TIMEOUT_MS` 调整为 `5_000`，`ALIPAY_REDIRECT_TIMEOUT_MS` 调整为 `4_500`；
   - `resolveAlipayWapRedirect` 返回结构化 `AlipayRedirectResult`（保留 `durationMs`、`reason`、`status`）；
   - `BridgeOutcomeSummary` 补充 `kyrenFetchMs`、`alipayRedirectMs`、`wechatRedirectMs`、`wapRedirectResolved`、`wapRedirectReason`；
   - `resolveToken` 暴露 `cacheHit` 字段供路由日志记录。
2. **更新 `payment.ts` 中 `handleBridge` 与 `maybeBridgePaymentUrl`**：
   - 在 `payment.bridge.wrapped` / `payment.bridge.fallback` 输出上述分步耗时与 WAP 解析状态；
   - 在 `handleBridge` 补充 `payment.bridge.served` 结构化日志（`cacheHit`、`status`、`durationMs`、`returnSurface`、`paymentType`，不含 token/payUrl 原文）。
3. **优化 `payment-bridge-page.ts` 与 `payment-bridge-scripts.ts`**：
   - 保持 Telegram / Web / Android 三端既有行为；
   - 当 `wapPayUrl` 为空降级 `form.submit` 时优化提示与 2500ms 高亮重试按钮，不破坏现有移动端/PC 端脚本单测。
4. **改造 `payment-callbacks.ts`**：
   - 新增 `reconcileWithinBudget`（外部浏览器 `1_200ms`，钱包内置页 `1_500ms`，超时立刻返回不取消后台对账，清理定时器防泄漏）；
   - 接入 `/api/payment/return`（TG）、`/api/payment/return/android`（Android）与 `/api/payment/return/web`（Web 钱包页）；
   - `resolveTelegramBotUsername()` 超时收敛至 `2_000ms`；
   - 为 `/api/payment/return/web` 与 `/api/payment/return/android` 补齐 `recordPaymentOperationEvent`（`event_kind: 'return'`）。
5. **更新并补充既有测试**（不新建多余测试文件，在既有 `payment-checkout-bridge.test.ts`、`payment-bridge-scripts.test.ts`、`payment.test.ts` 补齐失败与超时用例）。

## 2. 验证命令与检查清单

```bash
pnpm --filter @miniapp/backend typecheck
pnpm --filter @miniapp/backend test -- src/infrastructure/payment/payment-checkout-bridge.test.ts src/routes/payment.test.ts src/routes/payment-bridge-scripts.test.ts src/routes/payment-bridge-qr.test.ts
pnpm lint:complexity
pnpm lint:backend-logging
pnpm lint:raw-sql
```

### 覆盖的失败路径与三端验收场景

- `resolveAlipayWapRedirect` 超时 / 返回 HTTP 200 非跳转 / 返回非法 host / 网络报错：均正确返回结构化 `reason` 且仍安全降级到 `alipay_form`（不抛 500）；
- `fetchBoundedHtml` 超时：在 5s 后安全降级 `status: 'fallback'` 并记录 `upstream_timeout`；
- 跨副本无状态票据兜底解包：`cacheHit: false` 正确记录且能正常渲染桥接页；
- `reconcileWithGateway` 挂起 5s：TG / Android / Web 回跳均在 `<= 1.6s` 内返回有效响应且后台对账最终执行、无 unhandledRejection；
- 三端人工真机验证（上线后）：Telegram（iOS + Android）、Web（Safari/Chrome）、Android 原生壳分别用支付宝下单 → 拉起支付宝 → 支付/取消回跳，核对无白屏卡顿且三端回跳行为正确。
