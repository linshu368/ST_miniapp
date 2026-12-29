# 第4阶段｜stage4-2026-12-29-in-chat-checkout 聊天室内原位一键续聊抽屉实验

## Goal

在阶段 4（留存 → 付费）针对「新用户在聊天室断粮（`402` 星尘不足）被踢去充值页后超 80% 未建单即流失」的最大转化断层，上线 50/50 正式假设实验 **`stage4-2026-12-29-in-chat-checkout`**（第4阶段：聊天室内原位一键续聊抽屉），在不离开当前角色会话、不丢失输入框未发草稿的前提下，提供 `¥6.80` 首充破冰包（或入门包）与 `¥58.88` VIP 月卡极简二选一原位一键建单直付，验证其对断粮建单率、首购转化率与 D7 ARPU 的净提升。

## 实验契约声明（`stage4-2026-12-29-in-chat-checkout`）

- **实验阶段与名称**：第4阶段｜聊天室内原位一键续聊抽屉（Key：`stage4-2026-12-29-in-chat-checkout`）
- **实验类型**：正式假设实验
- **唯一主目标节点**：**节点 4（留存 → 付费）**
  - 快信号（3–5 天）：断粮入组用户建单率（`created_order`）
  - 核心指标（5–7 天）：首购实付转化率（`paid` / `paid_7d`）、D7 ARPU（内部同步核查 VIP 月卡占比防自噬）
- **相邻护栏节点**：**节点 3（激活 → 留存）**（确认原位抽屉收起第一屏白嫖逃生口后，D1/D3 回访且 ≥30 轮留存不恶化）
- **实验假设**：`12-10 ~ 12-26` 数据显示 46 位已达节点 3（中位 125 轮）的未付费断粮用户 100% 进过充值页但仅 1 人建单，而微信支付修复后 `建单 → 实付` 高达 `91.7%`。消除“踢出聊天室 + 星尘不足遮罩弹窗 + 第一屏挂简介免费分流 + 多档位货架犹豫”摩擦，改为聊天室内原位半屏一键续聊抽屉，可显著提升断粮建单率与节点 4 付费率/ARPU，且不恶化节点 3 留存。
- **对照组（Control）**：`enabled: false`，聊天室内触发星尘不足时保持现状跳转 `/profile/recharge?reason=insufficient_credits&returnTo=...`。
- **实验组（Treatment）**：`enabled: true`，聊天室内已登录用户触发星尘不足时不跳转离开聊天室，保留已恢复草稿，原位弹出半屏续聊抽屉（默认选中 `¥6.80` 首充包，无首充资格时回落首档入门星尘包；非 VIP 并列展示 `¥58.88` VIP 月卡；支持微信/支付宝切换与一键建单拉起支付；底部保留「查看全部套餐」兜底跳原充值页）。
- **同点对称入组**：仅在聊天室内真实触发余额不足请求 `GET /api/payment/plans?trigger=in_chat_insufficient` 时在服务端执行 `persist: true` 分桶落库，确保 Control 与 Treatment 在同一断粮时刻 100% 对称入组，主动从个人中心进入充值页的用户不污染实验分母。
- **下游检查结果（结项时填写）**：待观察（取值：`无恶化 / 待观察(样本不足) / 恶化`；放量硬门槛为 `无恶化`）。

## Requirements

1. **共享契约（`@miniapp/shared`）**：
   - 新增 `EXP_STAGE4_IN_CHAT_CHECKOUT_20261229_KEY = 'stage4-2026-12-29-in-chat-checkout'`、`InChatCheckoutExperimentParamsSchema` 及 `INITIAL_GROWTH_EXPERIMENTS_CONFIG` 默认关闭项。
   - `GetPaymentPlansData` 兼容扩展可选字段 `in_chat_checkout?: { enabled: boolean } | null`。
2. **后端同点分桶（`@miniapp/backend`）**：
   - 新增 `resolveInChatCheckoutEnabled`（30 天以上老用户快路径 0 RPC 返回 `false`；异常/超时 fail-open 返回 `false`）。
   - `GET /api/payment/plans` 仅当 `trigger=in_chat_insufficient` 且 `request.user` 已登录时，与 `resolveFirstRechargeOffer` 并行解析并持久化分组（`persist: true`），在同一次响应返回套餐数据与 `in_chat_checkout: { enabled }`。
3. **前端原位续聊抽屉（`@miniapp/frontend`）**：
   - 在 `ChatPageContent`（非游客模式）注册聊天室内余额不足拦截器，卸载时自动清理；非聊天室页面或游客身份保持原有跳转。
   - 触发余额不足时请求 `GET /api/payment/plans?trigger=in_chat_insufficient`（写入 `paymentKeys.plans()` 缓存，带 `2.5s` 有界超时 fail-open）：
     - Control / 未命中 / 请求异常：立即执行原有 `router.push(rechargePath(input))`。
     - Treatment：留在当前会话页（输入框草稿保留），打开原位半屏续聊抽屉 `InChatCheckoutSheet`。
   - 抽屉完整复用既有 `FirstRechargeCard`、`RechargePaymentTypePicker`、`useCheckoutPaymentType`、`useCreatePaymentOrderMutation`、`usePaymentRetryGuard`、`ContinuePaymentDialog`、`TelegramVpnNoticeDialog` 与 `openCreatedPayment`，保证 Telegram / Web / Android 三端支付桥接、续付防重与回跳订单页行为与正式收银台 100% 一致。

## Acceptance Criteria

- [ ] `stage4-2026-12-29-in-chat-checkout` 符合 `growth_experiments` 校验规则，默认关闭时零额外行为变化。
- [ ] 聊天室内触发 `INSUFFICIENT_CREDITS` 时，Control 与 Treatment 在 `GET /api/payment/plans?trigger=in_chat_insufficient` 同点落库入组；普通打开 `/profile/recharge`（无 `trigger` 参数）不触发该实验入组。
- [ ] Treatment 命中时停留在当前聊天页、未发送草稿保留在输入框，抽屉正确展示角色上下文、默认选中首充 `¥6.80`（无首充资格时回落首档星尘包）及并列 `¥58.88` VIP 月卡（非 VIP 可见），一键建单与「查看全部套餐」兜底正常。
- [ ] Control 命中、老用户、游客或接口超时/失败时，自动无损回退原跳转 `/profile/recharge?reason=insufficient_credits...`。
- [ ] 通过 shared / backend / frontend 单测、typecheck、lint 与 build，合并部署后在线上开启 50/50 分流并验证。

## Android/iOS 性能 P95 门禁

- 受影响页面：`/chat/[characterId]`（不阻塞首屏，仅在余额不足错误分支按需懒加载抽屉）
- 受影响接口：`GET /api/payment/plans`（仅当带 `trigger=in_chat_insufficient` 时与既有首充 RPC `Promise.all` 并行执行 1 次 1.5s 超时保护的分桶 RPC，不串行增加 RTT）
- Android 页面加载 P95：基线无变化 / 目标无退化
- iOS 页面加载 P95：基线无变化 / 目标无退化
- 接口 P95：常规 `GET /api/payment/plans` 0 新增查询；带 `trigger` 分支并行复用同一连接池，P95 增量 < 15 ms
- 数据来源与观测窗口：复用既有 HTTP 路由延迟监控与 `growth.experiment.*` 日志
- 发布后验证、无可见样本/低样本及不适用说明：首屏完全零新增请求与零同步包体积（抽屉通过 `next/dynamic` 懒加载），符合 `not_applicable` 豁免条件并保留有界超时保护。
