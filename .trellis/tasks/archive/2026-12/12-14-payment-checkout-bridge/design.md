# Design：支付中转页服务端解包与自有域名桥接

## 1. 复用调研

- **前端打开链路**：`packages/frontend/src/lib/payment/open-created-payment.ts` 与 `open-storage.ts` 的 `isAllowedPaymentOpenUrl` 仅校验 `https://`、长度 ≤ 2048、无 userinfo，不限制域名，直接复用无需修改。
- **后端建单与回调**：
  - `packages/backend/src/routes/payment.ts` 的 `POST /api/payment/orders` 是创建订单唯一出口；在此处包装 `data.pay_url` 不污染 `RechargeUseCase` 事务与 `EpayPaymentGateway` 协议层。
  - `packages/backend/src/routes/payment-return-page.ts` 已有极简零依赖 HTML 渲染与 `escapeHtml` 范式，新增 `payment-bridge-page.ts` 沿用同等风格。
  - `packages/backend/src/infrastructure/payment/epay-http.ts` 已有 `clientFetch` + 有界流式读取范式，新增解包模块同样使用 `clientFetch`（满足 `pnpm lint:backend-logging`）和 64KB 响应上限。
- **前端路由转发**：`packages/frontend/next.config.mjs` 已有 `publicApiUrl` 与 `rewrites().beforeFiles`，补充 1 条 `/pay-bridge/:token -> ${publicApiUrl}/api/payment/bridge/:token` 即可让 `stmini.new.tg` 零代码复用后端桥接页。

## 2. 架构与数据流

```
POST /api/payment/orders
  -> RechargeUseCase.createOrder() -> 拿到原始 pay_url (https://payment.kyren.io/epay/redirect/...)
  -> PaymentCheckoutBridge.wrapPaymentUrl()
       ├─ 校验开关、baseUrl、上游 host 白名单
       ├─ alipay: GET pay_url (4s) -> 提取 payInfoStr -> 校验 action 白名单 -> 存入内存 Store (TTL 15m)
       ├─ wxpay:  GET pay_url (3.5s) -> 提取 checkmweb -> 带 Referer GET checkmweb (3.5s) -> 提取 weixin://wap/pay?... -> 存入内存 Store (TTL 10m)
       ├─ 成功 -> 返回 https://<bridgeBaseUrl>/<token>
       └─ 任何失败 -> 记 warn(payment.bridge.fallback) -> 原样返回原始 pay_url

GET /api/payment/bridge/:token  (或 https://stmini.new.tg/pay-bridge/:token rewrite)
  -> 查内存 Store（token 为 192-bit base64url 随机值）
  -> 命中 alipay form -> 输出零外部依赖 HTML（移动端自动 POST 到官方网关 + 手动按钮；桌面端 iframe 扫码 + 新窗口按钮）
  -> 命中 wechat deeplink -> 输出零外部依赖 HTML（非微信移动端自动跳 weixin://wap/pay + 手动按钮；微信内引导浏览器打开；PC 提示手机打开）
  -> 过期/不存在 -> 返回 410 友好中文提示页
```

## 3. 可靠性与安全设计

- **SSRF 与开放代理防护**：
  - 仅允许对白名单上游 host 发起服务端拉取（默认包含 `payment.kyren.io`、`TTZF_BASE_URL` host，支持 `PAYMENT_BRIDGE_UPSTREAM_HOSTS` 扩展），拒绝内网/IP 字面量，请求不跟随重定向（`redirect: 'error'`）。
  - 支付宝 `action` 严格校验白名单：`.alipay.com`、`.alipayplus.com`、`.antom.com`、`onlinepay.jkopay.com`（且必须 `https://`、无 userinfo）。
  - 微信 `checkmweb` 严格校验：`https://wx.tenpay.com/cgi-bin/mmpayweb-bin/checkmweb`。
  - 微信深链严格校验：`weixin://wap/pay?` 前缀、长度 ≤ 2048、不含空白/控制字符/引号/尖括号。
- **超时与无损降级**：
  - 支付宝单次拉取超时 4000ms；微信两步拉取各 3500ms；不重试（避免拖慢下单 P95）。
  - 响应体上限 64KB，超限立即中止并降级。
  - 任何异常均捕获并降级返回原始 `pay_url`，不影响订单创建、落库或回调入账。
- **内存容量控制**：
  - `PaymentBridgeStore` 上限 10,000 条，写入前按过期清理 + 超限淘汰最旧条目，无定时器泄漏。
- **HTML 安全**：
  - 所有注入 HTML 属性/文本/脚本的数据均严格转义；表单 JSON 数据通过 `<script type="application/json">` 安全嵌入（转义 `<`、`\u2028`、`\u2029`），杜绝 XSS。
  - 桥接页返回 `Cache-Control: no-store`、`Referrer-Policy: no-referrer`、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`。
- **不适用项说明**：
  - 不涉及数据库迁移或资金写操作（入账仍完全由既有 `notify_url` 与主动查单保证，桥接层只负责把用户送达官方收银台）。
  - 不涉及复杂分布式事务；当前 Railway 单实例部署下进程内 TTL Store 满足最小充分原则，若未来水平扩缩容可替换为共享存储。

## 4. 演进与恢复

- **默认配置**：`PAYMENT_BRIDGE_ENABLED` 默认开启（`!== 'false'`）；`PAYMENT_BRIDGE_BASE_URL` 未显式设置时自动从 `PAYMENT_RETURN_URL` 同源推导为 `<origin>/api/payment/bridge`。
- **灰度与回滚**：
  - 紧急熔断：在 Railway 将 `PAYMENT_BRIDGE_ENABLED=false` 重启即可秒级切回直连原链，无需回滚代码。
  - 切换到 `stmini.new.tg` 入口：部署后将 `PAYMENT_BRIDGE_BASE_URL=https://stmini.new.tg/pay-bridge` 即可生效。
