# 设计：支付中转页与回跳页浏览器端埋点

## 1. 复用调研

| 检索对象                                                         | 结论                                                                                                   |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `POST /api/payment/telemetry`（`registerPaymentTelemetryRoute`） | 复用。扩展为同时接受中转页票据和回跳页票据；去重、`observePaymentStage` 出口不变                       |
| `PaymentClientTelemetryRequestSchema`（shared）                  | 扩展：新增阶段 `bridge_load` / `return_load` / `return_launch`、回跳 `launch_mode`、可选 `timing` 对象 |
| `observePaymentStage`（`lib/payment-telemetry.ts`）              | 扩展：可选 `page`、`timing` 只写入 Loki 事件属性，不进 Prometheus 标签                                 |
| `renderBridgeTelemetryHelper`（中转页脚本）                      | 扩展 `reportStage` 支持第 5 个参数 `timing`；新增 `bridge_load` 上报和 `handlePaid` 回跳结果上报       |
| `encodeBridgeTicket` / `decodeBridgeTicket`                      | 不复用：回跳页没有 payUrl/金额，强塞会污染票据语义。新增独立的回跳埋点票据（同一密钥派生不同 key）     |
| `lookupPaymentOrderMeta` / `reconcileWithinBudget` 返回的 order  | 复用，作为回跳票据的渠道、商品、建单时间来源                                                           |
| `renderReturnPage` 及各回跳页渲染函数                            | 扩展：可选 `telemetry` 参数，有票据时追加上报脚本；跳转逻辑不改                                        |
| 前端 `launchPayment`（`open-created-payment.ts`）                | 扩展：打开前给自有中转页 URL 追加 `ot=<本机毫秒时间戳>`                                                |
| Grafana Faro 前端埋点                                            | 不复用：中转页和回跳页在外部浏览器、无前端 SDK，只能走后端接收口                                       |

## 2. 契约（`packages/shared/src/api/payment-telemetry.ts`）

- `PAYMENT_TELEMETRY_STAGES`、`PAYMENT_BRIDGE_CLIENT_STAGES` 追加 `bridge_load`、`return_load`、`return_launch`。
- `PAYMENT_LAUNCH_MODES` 追加 `return_tg`、`return_android`、`return_web`、`wallet_handoff`。
- `PaymentClientTelemetryRequestSchema` 追加可选 `timing`（strict 对象，字段均为 0–1,800,000 的有限数）：`open_gap_ms`、`dns_ms`、`connect_ms`、`ttfb_ms`、`ready_ms`。
- 不改 outcome 枚举：`return_launch` 复用 `succeeded`（3 秒内页面隐藏）、`stalled`（3 秒仍可见）、`manual_tap`（用户点按钮）。

## 3. 回跳埋点票据（新文件 `infrastructure/payment/payment-return-telemetry-token.ts`）

- 格式：`r1_<base64url(json)><43 位 HMAC-SHA256 base64url>`，只含 `o` 订单号、`t` 渠道、`p` 商品、`s` 回跳端、`c` 建单时间、`e` 过期时间（签发后 30 分钟）。
- 用 HMAC 签名（不加密）：内容不含敏感信息，页面本身就带订单号；签名只用于防伪造和防刷。密钥与中转页相同（`PAYMENT_BRIDGE_SECRET`，缺省 `TTZF_APP_KEY`），派生前缀 `payment-return-telemetry-v1:` 与中转页 key 隔离。
- 解码校验：前缀、长度 ≤ 512、签名用 `timingSafeEqual`、字段类型、未过期。
- 只能用于埋点接口，不能用于查单/状态接口。

## 4. 接收口（`payment-telemetry-route.ts`）

1. 解析 body（同现状）。
2. `t` 以 `r1_` 开头 → 回跳票据，仅允许 `return_load` / `return_launch`，`page=return`；否则走中转页票据 `inspectToken`，`page=bridge`。阶段与票据类型不匹配 → 400。
3. 去重键 `${orderId}:${stage}:${outcome}`（同现状）。
4. `observePaymentStage({ ..., page, timing })`。

## 5. 浏览器端采集

**中转页**（支付宝、微信脚本共用 helper）：

- 脚本执行时读 `performance.getEntriesByType('navigation')[0]`：`dns_ms`、`connect_ms`、`ttfb_ms`；`ready_ms = performance.now()`。
- `open_gap_ms = performance.timeOrigin - Number(ot)`；`ot` 缺失、非数字、结果 < 0 或 > 30 分钟时不带该字段。
- 上报 `bridge_load/succeeded`，`duration_ms = ready_ms`。
- 回到中转页确认已付后 `handlePaid` 跳转：3 秒内页面隐藏 → `return_launch/succeeded`，否则 `stalled`；iOS Telegram 由用户点击时 → `manual_tap`。`launch_mode` 按 `returnSurface` 取 `return_tg` / `return_android` / `return_web`。

**回跳页**（`renderTelegramLaunchPage`、`renderAndroidReturnPage`、`renderWalletHandoffPage`、`renderAndroidWalletHandoffPage`、`renderWebWalletReturnPage`）：

- 加载时上报 `return_load/succeeded` 带 navigation timing（无 `open_gap_ms`）。
- 监听 `visibilitychange` / `pagehide`：3 秒内隐藏 → `return_launch/succeeded`；3 秒仍可见 → `stalled`；点击主按钮 → `manual_tap`。iOS Telegram 页不自动跳转，只会出现 `manual_tap` / `stalled`。
- `launch_mode`：Telegram 页 `return_tg`，Android 页 `return_android`，钱包内置浏览器页 `wallet_handoff`。
- 脚本单独放 `routes/payment-return-telemetry-script.ts`，避免 `payment-return-page.ts` 超过 500 行。
- Web 普通浏览器 302 回订单页无 HTML，不在本任务覆盖（前端 `app_resume_confirm` 已有）。

**前端**：`launchPayment` 调用前 `withOpenTimestamp(payUrl)`，仅当 URL 路径为 `/api/payment/bridge` 或 `/api/payment/bridge/<token>` 时追加 `ot`，第三方 URL 原样（避免破坏上游签名）。

## 6. 可靠性

- 超时与重试：上报 `sendBeacon` 优先，失败退 `fetch keepalive`，不重试，不阻塞跳转。
- 幂等与并发：接收口去重 20 分钟；无写库。
- 安全：伪造/过期票据 410；body 2 KB 上限与 strict schema 保留；时间戳只用于计算差值，不进标签。
- 容量：每单最多新增 3 条上报（load、launch 两种结果），接口无 DB 访问。
- 降级：`performance` API 不可用时只报 `ready_ms` 或不带 `timing`。
- 可观测：Loki `payment.stage` 新阶段；看板新增面板。

## 7. 最小充分 / 拒绝的过度设计

- 不新建埋点接口、不落库、不加 Prometheus 新标签维度（`page` 只进事件属性）。
- 不在回跳页引入第三方 SDK。
- 不改支付宝拉起方式、不改回跳跳转逻辑（本任务只观测）。

## 8. 演进与回滚

- 发布顺序：shared + backend 先发（接收口兼容旧请求，新字段都可选），frontend 后发（`ot` 参数后端忽略也无害）。
- 旧中转页链接无 `ot` 时不报 `open_gap_ms`。
- 回滚：revert 提交即可，无数据迁移。停止条件：中转页/回跳页出现跳转异常，或 telemetry 接口 5xx 明显上升。
