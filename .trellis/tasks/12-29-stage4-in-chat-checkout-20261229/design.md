# 技术设计：第4阶段 `stage4-2026-12-29-in-chat-checkout`

## 1. 复用调研（Gate 1）

- **实验配置与分桶底子**：直接复用 `packages/shared/src/api/growth-experiments.ts`、`packages/backend/src/platform/experiments.ts`（`resolveExperiment`）及数据库 `analytics.resolve_experiment_config` / `analytics.experiment_user_outcomes`，无需新增任何数据库表、列或迁移。
- **套餐读取与首充判定**：复用 `GET /api/payment/plans`（`packages/backend/src/routes/payment.ts`）与 `resolveFirstRechargeOffer`。通过可选查询参数 `?trigger=in_chat_insufficient` 在同一请求内 `Promise.all` 并行完成实验分桶与套餐组装，避免新增独立接口带来的二次 RTT。
- **前端断粮收口入口**：检索全仓所有聊天内余额不足分支（`use-conversation-turn.ts`、`chat-model-switcher.tsx`、`chat-status-panel.tsx`、`use-chat-image.ts`、`use-chat-voice.ts`），均统一汇入 `packages/frontend/src/lib/recharge-redirect.ts`（`redirectToRecharge` / `redirectToRechargeFromError`），且 `use-conversation-turn.ts` 已在调用处执行 `restoreDraft(input)` 将未发文本写回 `useMemoryDraftStore`。只需在 `recharge-redirect.ts` 支持当前挂载聊天页注册原位拦截器，即可零侵入覆盖会话页全部断粮入口。
- **前端下单、支付桥接与风控 UI**：100% 复用既有组件与 hooks：
  - `Sheet` / `SheetContent(side="bottom")`（`@/components/ui/sheet`）
  - `FirstRechargeCard`（`@/components/payment/first-recharge-card`）
  - `RechargePaymentTypePicker` + `useCheckoutPaymentType`
  - `resolveCheckoutSelection` / `selectionKey`（`@/lib/vip/presentation`）
  - `useCreatePaymentOrderMutation` / `useVipStatusQuery` / `paymentKeys`
  - `usePaymentRetryGuard` + `ContinuePaymentDialog` + `TelegramVpnNoticeDialog` + `PaymentSupportHint`
  - `openCreatedPayment` + `trackPaymentOrderCreate` + `resolveCheckoutCreateError`

## 2. 可靠性设计（Gate 2）

- **超时与降级（Fail-Open）**：
  - 服务端 `resolveExperiment` 自带 `1_500ms` `AbortSignal.timeout`，超时或 DB 抖动自动记 warn 日志并返回 `false`。
  - 前端 `fetchInChatCheckoutPlans` 走 `critical` 并发队列并设 `2_500ms` 超时上限；任何网络错误、超时或非 `enabled: true` 响应，立即在 `catch/else` 分支回退执行 `router.push(rechargePath(input))`，绝不出现“点发送既没抽屉也没跳充值页”的死锁静默态。
- **幂等与防并发重入**：
  - 拦截器维护单飞锁 `resolving`：用户在 `200ms` 内连点发送或模型切换，仅发起一次分桶请求；抽屉内建单沿用 `submitLock.current` + `createOrder.isPending` + `usePaymentRetryGuard` 旧单续付拦截，杜绝重复建单。
  - `analytics.experiment_assignments` 依赖 `(user_id, experiment_key)` 唯一约束 `ON CONFLICT DO NOTHING`，并发请求分组 100% 幂等冻结。
- **同点对称入组（防 SRM 与分母污染）**：
  - 只有带 `trigger=in_chat_insufficient` 的已登录请求才调用 `resolveInChatCheckoutEnabled(..., { persist: true })`；个人中心主动点进充值页不带该参数，零入组污染。
  - 若用户在等待 ~50ms 分桶响应期间已主动返回离开当前聊天页（拦截器已卸载），Control 回退逻辑跳过迟到的 `router.push`，避免误跳。

## 3. 最小充分方案（Gate 3）

- **不新建数据库对象、不新增独立后端路由**：复用 `GET /api/payment/plans?trigger=in_chat_insufficient` 与 `GetPaymentPlansData.in_chat_checkout` 可选字段。
- **不复制支付桥接或轮询状态机**：点击支付建单后统一交由 `openCreatedPayment` 打开收银台并进既有订单等待页（携带 `returnTo=/chat/...`），与 `/profile/recharge` 和 `/vip` 共享同一套 Android App Links / Telegram bridge / Web 回跳与对账闭环。
- **首屏零包体负担**：`InChatCheckoutSheet` 在 `ChatPagePanels` 中使用 `next/dynamic(..., { ssr: false })` 或轻量宿主按需渲染。

## 4. 演进与恢复（Gate 4）

- **前后向兼容**：`in_chat_checkout` 为可选字段，旧前端忽略；新前端面对未升级后端时 `data?.in_chat_checkout?.enabled` 为 `undefined`，自动走原 `router.push('/profile/recharge?...')`，先发前端或先发后端均 100% 安全。
- **秒级回滚**：在 `app_core.runtime_config['growth_experiments']['stage4-2026-12-29-in-chat-checkout']` 将 `enabled` 置为 `false`，无需重新发版，所有用户秒级回退原充值页跳转。
- **实验收尾**：代码统一标注 `[EXP: stage4-2026-12-29-in-chat-checkout]`，结项后可一键固化或清理临时实验分支。

## 5. 可验证性（Gate 5）

- 见 `implement.md` 与 `task.md`：覆盖 shared schema 校验、backend 分桶对称落库/老用户跳过/异常 fail-open 单测、frontend 拦截器 Control 跳转 vs Treatment 开抽屉 vs 超时回退单测，以及全包 `typecheck`、`lint`、`build` 与线上白名单/实时生效验证。
