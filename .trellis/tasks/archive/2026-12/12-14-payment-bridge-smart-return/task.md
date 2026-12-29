# 任务分解

- [x] 1. 在 `packages/shared/src/api/payment.ts` 声明 `GetPaymentBridgeStatusData`
- [x] 2. 扩展 `payment-checkout-bridge-token.ts` 与 `payment-checkout-bridge.ts`（并拆分 `payment-checkout-bridge-store.ts`）支持 `returnSurface` 与 `inspectToken`
- [x] 3. 升级 `payment-bridge-page.ts` 支持 TG/Web 切回检测、轮询自动回跳与 PC 扫码自动回跳
- [x] 4. 在 `routes/payment.ts` 新增 `GET /api/payment/bridge/status` 并打通 TG/Web `returnUrl` 派生
- [x] 5. 优化 `payment-return-page.ts` 与 `payment-callbacks.ts`（钱包点击手势 + Web 钱包无 Cookie 友好页 + Web 回跳主动查单）
- [x] 6. 补充单元测试、更新文档并跑通全部验证门禁
