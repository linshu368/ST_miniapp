# PRD：支付宝支付跳转与回跳卡顿修复及三端适配

## 1. 背景与问题

基于 2026-12-14 ~ 2026-12-21 生产数据（`analytics.payment_order_ops`、`analytics.payment_event_latency` 与 Grafana Faro）及全链路代码审计：

1. **支付宝转化率与耗时显著劣于微信**：近 7 天（`12-15 ~ 12-21`）Telegram 端支付宝 39 笔订单中 21 笔过期（失败率 `53.8%`），其中 `12-17` 出现 9 笔全过期。VIP 场景支付宝完成率仅 `28.1%`（完成 P50 `40.0s`），而同档位微信完成率 `46.7%`（P50 `23.9s`）。
2. **瓶颈不在建单网关，而在“下单 → 跳中转页拉起收银台 → 回跳”链路**：近 7 天过期支付宝单建单网关 100% 成功（`gateway_create` P50 `806–865ms`），但代码存在 4 处高危卡顿/失败隐患：
   - `resolveAlipayWapRedirect` 超时仅 `2,200ms` 且静默返回 `null`，超时后丢失 `appDeeplink`（不渲染「直接唤起支付宝 App」按钮），退化为浏览器内直接 `form.submit` 跨域 POST 支付宝海外网关，在 Telegram 外部浏览器/VPN 下易白屏卡死；
   - 拉取上游 Kyren HTML 超时仅 `3,000ms`，超时直接 302 裸跳受限域名 `payment.kyren.io`；
   - Telegram 回跳 `/api/payment/return` 与 Android 回跳 `/api/payment/return/android` 在渲染 HTML 前同步阻塞 `reconcileWithGateway`（以及 TG 端最多 5s 的 `api.telegram.org/getMe`）；
   - Web 与 Android 回跳路由缺少 `recordPaymentOperationEvent`（`event_kind: 'return'`），导致 `ops.payment_events` 仅记录 TG 回跳。

## 2. 目标与范围

### 2.1 本次包含

1. **支付宝桥接解包防超时与降级可见化**（`payment-checkout-bridge.ts`、`payment-checkout-bridge-http.ts`、`payment.ts`）：
   - 放宽上游解包超时（`UPSTREAM_TIMEOUT_MS` `3_000ms → 5_000ms`）与支付宝 WAP 预解析超时（`ALIPAY_REDIRECT_TIMEOUT_MS` `2_200ms → 4_500ms`），降低受限网络/跨区 RTT 下的误杀率；
   - `resolveAlipayWapRedirect` 返回结构化结果（区分 `timeout` / `non_redirect` / `disallowed_host` / `network` 与耗时），不再静默吞错；
   - 在 `payment.bridge.wrapped` / `payment.bridge.fallback` 日志中透出分步耗时（`kyrenFetchMs`、`alipayRedirectMs`、`wechatRedirectMs`）、是否命中内存预解包缓存（`cacheHit`）与 WAP 解析结果（`wapRedirectResolved`、`wapRedirectReason`）。
2. **中转页三端拉起体验稳健化**（`payment-bridge-page.ts`、`payment-bridge-scripts.ts`）：
   - 保持 Telegram / Web / Android 三端现有拉起与回跳策略兼容无回归：
     - 移动端支付宝保留优先 `wapPayUrl` 拉起官方收银台（兼容 iOS Safari / Android 浏览器回跳 `return_url`），同时当仍停留本页时 1800ms 提权蓝色「直接唤起支付宝 App」按钮；
     - 当 `wapPayUrl` 降级为 `form.submit` 时，给出明确加载与重试提示，保留按钮二次点击重试能力；
     - 完整保留 iOS Safari 手势点击 `tg://`、国产安卓浏览器优先 `mijing://`、原生 Chrome 900ms 兜底 `intent://` 及 PC 端 SVG 扫码。
3. **三端回跳页非阻塞防卡死与事件补齐**（`payment-callbacks.ts`、`payment-return-page.ts`）：
   - `/api/payment/return`（Telegram）、`/api/payment/return/android`（Android）、`/api/payment/return/web`（Web 钱包内置页）的同步 `reconcileWithGateway` 统一增加短时上限预算（外部浏览器回跳 `1_200ms`，钱包内置页 `1_500ms`）：预算内查完直接呈现「已到账」，超时立刻渲染页面/拉起回跳并把对账交由后台非阻塞完成（加上目标订单页既有 2s 轮询兜底）；
   - `resolveTelegramBotUsername()` 超时收敛至 `2_000ms` 并在进程启动后首次预热缓存，不拖慢回跳页和中转页首字节；
   - 补齐 `/api/payment/return/web` 与 `/api/payment/return/android` 的 `recordPaymentOperationEvent`（`event_kind: 'return'`），统一三端回跳事实记录。

### 2.2 本次不包含

- 全链路分段/端到端埋点（Grafana OTLP + Faro + Sentry）与新 Grafana 看板（拆分至独立任务 `12-21-payment-funnel-observability`）。
- 不新增数据库表、列或迁移脚本；不修改计费、入账、订单状态机与 Webhook 验签逻辑。
- 不修改 AI 玩法助手手册（已与用户确认）。

## 3. 多端策略与约束

- **三端共有（`shared_all`）**：覆盖 `telegram`、`web`、`android` 三端，修复过程中必须严格保证各端回跳协议与浏览器特性零回归：
  - **Telegram**：iOS Safari 不自动 JS 跳 `tg://`/`t.me`（保留手势按钮 + 复制链接），Android 外部浏览器自动 `tg://resolve`，钱包内置 WebView 展示结果并尝试 `openInBrowser` + 复制/关闭兜底；
  - **Web**：外部浏览器直接 302 回 `webOrigin/profile/recharge/:id?payment=returned` 并后台对账，钱包内置 WebView 展示结果与打开/复制订单页按钮；
  - **Android**：原生壳优先 App 内 WebView/Custom Tabs 拉起，回跳页国产浏览器优先 `mijing://payment-return`（不抢弹 `intent://`），原生 Chrome 900ms 兜底 `intent://`，钱包内置 WebView 展示结果与外跳/复制兜底。

## 4. 验收标准

1. **支付宝桥接解包可靠性**：
   - `resolveAlipayWapRedirect` 超时放宽至 `4_500ms`，`UPSTREAM_TIMEOUT_MS` 放宽至 `5_000ms`；
   - 超时/非 3xx/网络异常时不再静默丢弃原因，桥接日志清晰记录 `wapRedirectResolved=false` 与 `wapRedirectReason`，单测覆盖全部失败分支。
2. **三端回跳页有界耗时（无白屏卡死）**：
   - 模拟 `reconcileWithGateway` 挂起 5s 时，`/api/payment/return`（TG）、`/api/payment/return/android`（Android）、`/api/payment/return/web`（Web 钱包页）均能在 `<= 1.6s` 内返回有效 HTML/302 且后台对账不被取消；
   - 三端回跳均触发 `recordPaymentOperationEvent`（`event_kind: 'return'`）并保留原有防注入与安全头（`Cache-Control: no-store`、`Referrer-Policy: no-referrer`、Android CSP）。
3. **三端适配零回归**：
   - 现有 `payment.test.ts`、`payment-checkout-bridge.test.ts`、`payment-bridge-scripts.test.ts` 全部通过并补齐超时边界与三端回跳测试；
   - `packages/backend` typecheck、`pnpm lint:complexity`、`pnpm lint:backend-logging`、`pnpm lint:raw-sql` 全部通过；
   - 发布后 48h 对比 `st-payment-ops` 与后续漏斗看板：支付宝桥接解包降级率下降、回跳页 TTFB 稳定 `< 1.5s`、三端（Telegram / Web / Android）均可完整下单→拉起支付宝→回跳确认到账。
