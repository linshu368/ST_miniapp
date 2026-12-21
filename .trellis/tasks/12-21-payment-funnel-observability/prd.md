# PRD：支付全链路分段与端到端埋点（Grafana + Sentry）及配套看板

## 1. 背景与问题

当前支付链路的可观测性存在明显断层：

1. 现有 `st-payment-ops` 看板仅能看到数据库里的订单终态和 `gateway_create` / `payment_query` 耗时；
2. 后端的 `payment.bridge.*`、`recharge.order.*` 日志只打在 Railway stdout，未接入 Grafana Cloud OTLP（Loki/Prometheus）；
3. 零外部依赖的中转页（`/api/payment/bridge`）与回跳页（`/api/payment/return*`）没有任何客户端埋点；
4. 无法按 **支付渠道（`alipay` / `wxpay`）× 来源端（`telegram` / `web` / `android`）× 系统（`ios` / `android` / `desktop`）** 定量拆分每个节点的流失和耗时（下单 → 跳中转页拉起收银台 → 回到中转页 → 回到系统页 → 端到端总耗时）。

## 2. 目标与范围

### 2.1 本次包含

1. **共享低基数观测契约（`packages/shared`）**：
   - 定义支付链路阶段、拉起形态、结果状态与轻量遥测上报 Schema（`POST /api/payment/telemetry` 请求体），严格白名单约束、零 PII / 零高基数标签。
2. **全链路 5 节点独立计时 + 端到端总计时（Grafana + Sentry 双通道）**：
   - **① 页面下单 (`order_create`)**：前端点击支付 → `POST /api/payment/orders` 返回 `pay_url`（拆前端耗时、后端总耗时、网关建单耗时）；
   - **② 跳中转页拉起收银台 (`create_to_bridge` / `bridge_unwrap` / `bridge_to_cashier`)**：建单到命中 `/api/payment/bridge`、后端解包分步耗时与 `cache_hit` / 降级原因、中转页加载到真正离屏进入收银台（`visibilitychange: hidden`/`pagehide`）或 3s 卡住（`stalled`）；
   - **③ 回到中转页 (`return_page` / `bridge_resume`)**：支付/取消后命中 `/api/payment/return` / `/web` / `/android` 或切回中转页（含 `reconcile_ms`、`bot_resolve_ms`、`in_wallet_webview`、自动跳/手点/复制行为）；
   - **④ 回到系统页面 (`app_resume_confirm`)**：回到 `/profile/recharge/:id`（含 `?payment=returned`、`mijing://payment-return`、TG `startapp=payment_return_*`）→ 渲染就绪 → 轮询确认 `completed`；
   - **⑤ 端到端总计时 (`e2e_to_cashier` / `e2e_to_return` / `e2e_to_paid`)**：基于 `BridgeTicket` 加密携带的 `createdAt` + 前端本地时间戳，即使 TG 端跨 App 切换外部浏览器也能 100% 算出 `下单 → 拉起收银台`、`下单 → 回到中转页`、`下单 → 到账确认` 总耗时。
3. **分渠道 × 分三端 × 分 OS 统计维度**：
   - 所有指标与日志均携带受控低基数维度：`payment_type`（`alipay` / `wxpay`）、`surface`（`telegram` / `web` / `android`）、`os`（`ios` / `android` / `desktop` / `unknown`）、`product_type`（`credits` / `vip`）、`launch_mode`、`stage`、`outcome`。
   - 单笔排查仅通过脱敏 `order_key = sha256(orderId).slice(0, 16)` 写入 Loki structured metadata 与 Sentry context，绝不放进 Prometheus/Faro 标签。
4. **配套 Grafana 看板（Grafana Cloud `支付专项` 文件夹）**：
   - 创建配套看板 **`支付｜全链路漏斗、分段耗时与渠道对比`**（UID：`st-payment-funnel-latency`），支持按 `payment_type`、`surface`、`os`、`product_type` 筛选对比，覆盖：
     - 全链路 7 步转化漏斗（支付宝 vs 微信、Telegram vs Web vs Android）；
     - 4 个独立节点 P50 / P95 趋势与概览；
     - 端到端总耗时（`下单→拉起收银台`、`下单→回跳`、`下单→到账`）P50 / P95；
     - 桥接降级/卡住原因分布与 Loki 单笔轨迹明细表。

### 2.2 本次不包含

- 支付宝超时与非阻塞回跳代码修复（由独立任务 `12-21-payment-alipay-latency-fix` 承担）。
- 不新增数据库表或迁移（监控指标走 Grafana Prometheus/Loki + Sentry，不污染业务数据库）。
- 不改动计费、钱包入账或支付状态机逻辑；不修改 AI 玩法助手手册（已与用户确认）。

## 3. 验收标准

1. **契约与零副作用**：
   - `POST /api/payment/telemetry` 仅接受合法签名 `BridgeTicket`，拒绝伪造/过期/超大/非法枚举请求，带轻量限流；任何埋点或上报失败均静默吞错、绝不阻塞下单/跳转/回跳；
   - 中转页与回跳页继续保持零外部 JS/CSS 依赖（仅内联轻量 `navigator.sendBeacon`）。
2. **三端与双渠道完整覆盖**：
   - 后端单测验证 `order_create`、`bridge_unwrap`、`create_to_bridge`、`return_page`、`/api/payment/telemetry` 均正确区分 `payment_type` × `surface`（`telegram`/`web`/`android`）× `os` 并同时输出到 Grafana OTLP（Prometheus + Loki）与 Sentry Metrics/Logs；
   - 前端单测验证 `grafana-schema.ts` 白名单、`open-storage.ts` 埋点元数据、`/profile/recharge` 与 `/profile/recharge/:id` 正确按 `surface` / `payment_type` 上报 Faro 与 Sentry。
3. **Grafana 看板可用**：
   - 通过 Grafana Cloud 实际创建 `st-payment-funnel-latency` 看板于 `支付专项`（`fv75k2`）文件夹，变量支持 `payment_type`、`surface`、`os`、`product_type` 筛选，所有 PromQL / LogQL 语法正确且与代码输出指标名/标签 100% 对齐。
4. **全量验证通过**：
   - `packages/shared` 测试与全部消费者 typecheck、`packages/backend` & `packages/frontend` typecheck / lint / 相关 Vitest、`pnpm lint:complexity`、`pnpm lint:backend-logging` 全部通过。
