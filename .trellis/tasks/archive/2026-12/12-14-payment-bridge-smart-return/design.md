# 技术设计：支付桥接页智能回跳与回跳页兜底优化

## 1. 复用调研

- 复用 `payment-checkout-bridge-token.ts` AES-256-GCM + deflate 无状态加密票据，仅增加 1 字符端标记 `s?: 't' | 'w'`。
- 复用 `PaymentSettlement.reconcileWithGateway`（自带 5s 节流）为 `/api/payment/bridge/status` 与 `/api/payment/return/web` 提供主动查单。
- 复用 `payment-return-page.ts` 现有 `externalPaymentReturnUrl` / `walletHandoffScript`，补齐点击手势触发与 Web 钱包兜底模板。

## 2. 安全与可靠性

- **防开放重定向**：票据只存 `returnSurface: 'telegram' | 'web'`，不存任意 URL；回跳目标完全由服务端从 `getProductAuthConfig().webOrigin` 或 `config.payment.returnUrl` / `notifyUrl` 白名单派生。
- **零敏感信息泄露**：`GET /api/payment/bridge/status` 只返回 `{ status, paid }`，且校验加密票据与有效期，不暴露用户/金额/渠道单号。
- **防上游打爆**：客户端移动端短轮询上限 12 次（2.5s 间隔），PC 上限 100 次（3s 间隔，隐藏标签暂停），服务端复用 `QUERY_MIN_INTERVAL_MS = 5_000` 节流。
- **文件复杂度控制**：`payment-checkout-bridge.ts` 当前 493 行，本次保持不超 500 行（控制在 ≤ 498 行或抽纯函数）；每个函数 ≤ 120 行。

## 3. 发布与回滚

- 纯后端无状态代码扩展，无数据库变更；旧票据（无 `s` 字段）自动兼容按默认回跳策略降级处理，回滚零风险。
