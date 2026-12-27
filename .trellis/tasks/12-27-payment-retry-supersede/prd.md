# PRD：支付续付刷新上游单号与旧单替代管理（方案 B）

## 1. 背景与问题

用户在支付宝/微信收银台取消、风控拦截、余额不足或异常退出后返回秘境，点击弹窗里的「继续支付」或订单等待页的「重新打开支付页」时，现有实现会直接复用本地缓存的旧 `pay_url`（对应同一上游商户单号 `out_trade_no` 与一次性预支付会话）。

支付宝和微信在协议层禁止对已打开/中断过的同一 `out_trade_no` 二次拉起，导致用户频繁看到「**订单已存在，请到账单查单或重新下单**」而支付中断流失。同时，若直接让用户另建全新订单而不管旧单，旧单会一直滞留 `pending` 到 15 分钟过期，污染用户订单列表并拉低 Grafana 订单完成率口径。

## 2. 目标与范围

1. **三端统一续付体验（Telegram / Web / Android `shared_all`）**：
   - 用户点击「继续支付」（充值/VIP 页未付弹窗、订单等待页按钮）或订单等待页「改用微信/支付宝支付」时，调用服务端 `POST /api/payment/orders/:id/retry`。
   - 服务端先向 TTZF 实时查单确认旧单未付（若已付成直接入账并返回 `already_paid: true` 防止重复付款）；确认未付后继承原订单商品与定价快照，向 TTZF 申请全新上游单号与收银台链接，同时将旧单原子标记为 `superseded`（记录 `superseded_by_order_id`、`superseded_at`）。
2. **订单管理与资金安全**：
   - 用户端「我的订单」默认隐藏 `superseded` 与 `creating` 内部态，不展示多余废单；访问旧订单等待页链接时自动跳转至新单详情页。
   - 若用户事后仍在支付宝/微信历史账单里手动支付了已被替代的旧单，回调/对账仍必须照常履约入账（绝不吞钱），并输出高优告警日志 `payment.settle.superseded_order_paid` 供人工核查是否双付。
3. **监控、日志、告警与 Grafana 看板同步**：
   - 全链路日志（Pino / `ops.payment_events` / Loki / Sentry）、日报（`PaymentCallbackReport`）、视图（`analytics.payment_order_ops`）与 Grafana 支付看板（`st-payment-ops`、`st-payment-funnel-latency`）同步适配 `superseded` 状态，净订单完成率剔除 `superseded` 避免虚低，同时单列「已替代（续付/换渠道）」保留重试摩擦可见性。
4. **AI 玩法助手手册同步**：
   - 同步更新 `packages/backend/src/features/player-assistant/manual/05-faq-and-support/index.md` Q18 与 `manifest.json`，说明「继续支付」会先核查旧单并刷新支付链接、不会触发「订单已存在」且旧单自动归档替代。

## 3. 验收标准

- [ ] 支付失败/取消切回后，在充值/VIP 页弹窗点「继续支付」或在订单等待页点「继续支付 / 换渠道支付」，生成新上游单号拉起支付宝/微信，不再提示「订单已存在」。
- [ ] 点击「继续支付」前若旧单在钱包已扣款，接口返回 `already_paid: true` 并直接进入已到账成功页，不重复建单。
- [ ] 旧单立即变为 `superseded` 并关联 `superseded_by_order_id`，不再滞留 `pending` 等过期；用户「我的订单」不展示 `superseded` 旧单。
- [ ] 已替代旧单若收到迟到已验签支付回调/查单确认，仍可正常入账并输出 `payment.settle.superseded_order_paid` 错误级日志。
- [ ] `PaymentCallbackReport`、`analytics.payment_order_ops`、`docs/grafana/st-payment-ops.json` 与线上 Grafana `st-payment-ops` / `st-payment-funnel-latency` 口径自洽。
- [ ] AI 玩法助手手册 Q18 与 `manifest.json` 已同步更新。
- [ ] shared / backend / frontend typecheck、相关单测、`lint:complexity`、`lint:backend-logging`、`lint:db-contract` 全部通过。
