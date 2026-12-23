# 支付引导、继续支付与多次失败联系客服

## Goal

提高支付订单完成率。12-13 起 Telegram 订单级完成率 48%、用户级 78%；支付宝首单 53%（VIP 36%），同渠道第 2 次重试成功率 40–50%，第 3 次及以后 0–33%。用户在"没付成功"后缺少明确下一步：不知道可以继续付旧单、换支付方式或找客服，于是反复建新单直到放弃。本任务在三端（Telegram / Web / Android）统一补齐引导。

## Requirements

1. **回到订单页仍未付的引导**（`/profile/recharge/:id` pending 态）
   - 触发：用户离开去支付后回到页面（visibility 恢复、Android 支付弹层关闭/返回、App 回到前台），或停留在 pending 页 ≥ 20 秒，且订单仍为 pending。
   - 内容：①重新打开支付页（已有按钮保留）；②换另一种支付方式（跳回原商品页并预选另一渠道）；③网络提示（与 `TelegramVpnNoticeDialog` 口径一致：关闭全局模式/规则分流或切换亚洲节点，仍不行可临时关闭 VPN 再试）；④近期多次未付成功时显示"联系客服"。
2. **继续支付旧单**（充值页、VIP 页点击"立即支付"时）
   - 同账号、同商品（product_type + product_id）、同支付方式，15 分钟内创建且距过期 ≥ 2 分钟的 pending 订单，并且本机仍保存着该单支付链接 → 弹窗询问"继续支付 / 重新下单"。
   - 继续支付：进入该订单页并重新打开保存的支付链接，不新建订单。
   - 重新下单：走原有下单流程（Telegram 仍先过 VPN 提示）。
   - 查询失败或无可复用订单：直接走原流程，不阻塞支付。
3. **多次失败后提示联系客服**
   - 近 30 分钟内、最近一次到账之后，未完成订单（pending/expired/failed）≥ 2 笔 → 在充值页、VIP 页支付按钮附近和订单页 pending 引导中显示"联系客服"入口（`/profile/support`）。
   - 订单页终态（过期/失败）始终提供"联系客服"入口。
4. **AI 玩法助手手册**：在 `05-faq-and-support` 补充"继续支付旧单 / 换支付方式 / 多次失败联系客服"的说明。

## 约束

- 不改后端、契约与数据库；复用 `GET /api/payment/orders`。
- Android 不改原生代码（可随 OTA 发布）：利用已有 `openPayment` 返回的 `closed/returned` 与 Capacitor `appStateChange`。
- 不新增入场阻塞请求：近期订单查询为后台优先级，失败静默降级。
- 埋点只用低基数字段，不含订单号、用户 ID、支付链接。

## Acceptance Criteria

- [ ] 三端：pending 订单页离开后返回（或停留 20 秒）出现引导卡；订单变为 completed 后引导消失并跳转到成功态。
- [ ] 引导中"换 X 支付"跳到对应商品页（充值页或 VIP 页），且预选了另一渠道。
- [ ] 15 分钟内有同商品同渠道可复用 pending 单时点"立即支付"弹出继续支付弹窗；"继续支付"不新建订单；"重新下单"正常建单。
- [ ] 无可复用订单、近期订单查询失败或本机无支付链接时，点击支付行为与现状一致。
- [ ] 近 30 分钟未完成 ≥ 2 笔时显示联系客服入口；最近一笔已到账后不显示。
- [ ] 订单页过期/失败态有联系客服入口。
- [ ] Android：支付弹层点"关闭"或返回键后，订单页出现引导；App 切后台再回来同样出现。
- [ ] 手册 Q 条目更新且 `manifest.json` updated_at 同步。
- [ ] `pnpm --filter @miniapp/frontend typecheck`、相关单测、`pnpm lint:complexity` 通过。

## Android/iOS 性能 P95 门禁

- 受影响页面：`/profile/recharge`、`/vip`、`/profile/recharge/:id`
- 受影响接口：`GET /api/payment/orders`（列表，新增在充值页/VIP 页后台读取）
- Android 页面加载 P95：基线 1401 ms（/profile/recharge，n=309）/ 目标 ≤ 1471 ms（+5%）
- iOS 页面加载 P95：基线 2161 ms（/profile/recharge，n=108）/ 目标 ≤ 2269 ms（+5%）
- 接口 P95：基线 349 ms（GET /api/payment/orders，n=20，低样本）/ 目标 ≤ 600 ms
- 数据来源与观测窗口：Sentry metrics `page.ready.duration`（route × tg_platform）与 http.client span，2026-12-15～2026-12-22
- 发布后验证：发布后 24–48 小时同口径复查；列表接口样本少时人工复测；无样本不补零。
