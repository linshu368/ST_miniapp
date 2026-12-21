# 任务分解

- [x] 扩展 `payment-checkout-bridge-http.ts` 与 `payment-checkout-bridge.ts`：放宽上游/支付宝重定向超时至 5s/4.5s、结构化 WAP 预解析结果、透出分步耗时与 `cacheHit`
- [x] 更新 `payment.ts` / `payment-bridge-routes.ts`：在桥接解包与 `handleBridgePageRequest` 补全分步耗时、`wapRedirectReason` 与 `cacheHit` 日志
- [x] 优化 `payment-bridge-page.ts` 与 `payment-bridge-scripts.ts`：`form.submit` 降级提示与重试按钮保护，保持 TG/Web/Android 三端策略无回归
- [x] 改造 `payment-callbacks.ts` / `payment-return-helpers.ts`：引入 `reconcileWithinBudget` 防三端回跳阻塞、收敛 `getMe` 超时至 2s、补齐 Web/Android `return` 操作事件
- [x] 补齐既有测试并运行 `backend typecheck`、支付相关 Vitest、`lint:complexity`、`lint:backend-logging`、`lint:raw-sql`
