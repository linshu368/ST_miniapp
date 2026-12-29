# PRD：支付中转页服务端解包与自有域名桥接

## 背景与问题

当前充值页（`packages/frontend/src/app/(main)/profile/recharge/page.tsx`）和 VIP 购买页接入香港支付平台（TTZF / KyrenPay），下单后返回的支付中转页位于 `payment.kyren.io`（套 Cloudflare 且引用 Google 脚本）。由于用户网络分布在不同区域，部分用户直连 `payment.kyren.io` 超时或无法打开，导致支付转化受损。

## 目标与约束

1. **不修改客户端业务代码**（前端 `openCreatedPayment` 仅校验 `pay_url` 为合法 `https://`），**不修改第三方支付平台**。
2. 在后端建单后对第三方香港支付中转页执行**服务端解包**：
   - **支付宝（`alipay`）**：提取已签名的 `payInfoStr` 表单参数（校验目标域仅限官方支付域），通过我方域名极简托管页自动 `POST` 提交到支付宝官方网关（如 `api-sea-global.alipayplus.com`）。
   - **微信（`wxpay`）**：提取 `wx.tenpay.com/.../checkmweb`，由服务端携带 `Referer: https://payment.kyren.io/` 二次拉取并提取 `weixin://wap/pay?...` 深链，通过我方域名极简托管页直接唤起微信支付。
3. **统一适配多端**：兼容 Telegram Mini App（外部浏览器打开）、Web（手机浏览器自动拉起 / PC 浏览器支付宝扫码 / 微信内置浏览器引导）及后续 Android App（WebView 拦截 scheme 或 Chrome Custom Tabs）。
4. **安全与无损降级**：严格限制上游/目标域名白名单防 SSRF 与开放代理；解包超时、网络错误或模板变化时，自动降级返回原始 `pay_url`，绝不阻断下单。
5. **可灰度可回滚**：支持通过环境变量 `PAYMENT_BRIDGE_ENABLED` 一键开关，通过 `PAYMENT_BRIDGE_BASE_URL` 指向 `stmini.new.tg/pay-bridge` 或默认复用 `PAYMENT_RETURN_URL` 同源后端域名。

## 验收标准

- 支付宝测试样本 HTML 可正确解包为 `form` 载荷，桥接页输出零外部依赖 HTML 并自动提交到官方网关。
- 微信测试样本 HTML + `checkmweb` 响应可正确解包为 `weixin://wap/pay?...` 载荷，桥接页在移动端自动跳转并提供手动拉起按钮，微信内置浏览器展示复制链接引导。
- 非白名单域名、超时、畸形 HTML、微信未返回深链时均安全降级返回原始 `pay_url`。
- 过期或不存在的桥接 token 返回 HTTP 410 中文提示页，不泄露敏感信息。
- `pnpm --filter @miniapp/backend typecheck`、`pnpm --filter @miniapp/backend test`、`pnpm lint:backend-logging`、`pnpm lint:complexity` 全部通过。
