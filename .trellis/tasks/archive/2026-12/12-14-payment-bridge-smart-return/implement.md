# 执行计划

1. 在 `packages/shared/src/api/payment.ts` 新增 `GetPaymentBridgeStatusData` 公开契约。
2. 扩展 `payment-checkout-bridge-token.ts`（`returnSurface`）与 `payment-checkout-bridge.ts`（`inspectToken`、在 payload 与票据保留 `returnSurface`）。
3. 升级 `payment-bridge-page.ts`：新增可选 `BridgeReturnContext`（`statusUrl`、`returnUrl`、`returnLabel`），支付宝与微信桥接页共用智能切回检测 + 轮询自动回跳 + 显式返回按钮脚本。
4. 在 `routes/payment.ts` 新增 `GET /api/payment/bridge/status`，并在 `POST /api/payment/orders` 写入 `returnSurface`、在 `GET /api/payment/bridge` 派生 TG/Web 安全回跳目标。
5. 在 `routes/payment-return-page.ts` 修复 `walletHandoffScript` / `telegramOpenScript` 按钮手势点击触发，新增 `renderWebWalletReturnPage`；在 `routes/payment-callbacks.ts` 的 `GET /api/payment/return/web` 接入 `reconcileWithGateway` 与钱包无 Cookie 兜底页。
6. 更新 `docs/architecture/payment.md` 并补充 `payment-checkout-bridge.test.ts` 与 `payment.test.ts` 测试。
7. 运行全量测试、全仓 typecheck、logging 与 complexity 检查。
