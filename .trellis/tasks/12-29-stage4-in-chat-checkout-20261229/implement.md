# 执行与验证计划：第4阶段 `stage4-2026-12-29-in-chat-checkout`

## 1. 实施步骤

1. **Shared 契约层（`packages/shared`）**
   - `src/api/growth-experiments.ts`：定义 `EXP_STAGE4_IN_CHAT_CHECKOUT_20261229_KEY = 'stage4-2026-12-29-in-chat-checkout'`、`InChatCheckoutExperimentParamsSchema`，并在 `INITIAL_GROWTH_EXPERIMENTS_CONFIG` 增加默认关闭配置。
   - `src/api/payment.ts`：`GetPaymentPlansData` 新增可选字段 `in_chat_checkout?: { enabled: boolean } | null`。
2. **Backend 分桶与套餐路由（`packages/backend`）**
   - `src/features/payment/domain/in-chat-checkout-experiment.ts`：实现 `resolveInChatCheckoutEnabled`（30 天老用户快路径跳过、调用 `resolveExperiment(..., { persist: true })`、异常 fail-open 返回 `false`）。
   - `src/features/payment/domain/in-chat-checkout-experiment.test.ts`：覆盖 treatment 返回 `true`、control 返回 `false` 但同样 `persist: true` 对称入组、超 30 天老用户 0 RPC、非法注册时间与 resolver 抛错 fail-open。
   - `src/routes/payment.ts`：`GET /api/payment/plans` 解析查询参数 `trigger === 'in_chat_insufficient'`，已登录时与 `resolveFirstRechargeOffer` 并行执行 `resolveInChatCheckoutEnabled` 并写入响应 `in_chat_checkout`；补充 `payment.test.ts` 路由测试。
3. **Frontend 拦截与原位半屏收银抽屉（`packages/frontend`）**
   - `src/stores/in-chat-checkout-store.ts`：管理原位收银抽屉开关、断粮上下文（`returnTo`、`requiredCredits`、`fallbackHref`）及当前挂载聊天页注册的拦截回调。
   - `src/lib/recharge-redirect.ts` & `src/lib/recharge-redirect.test.ts`：当聊天页拦截器已激活且目标 `returnTo` 为会话路径时委托给拦截器，否则同步 `router.push(rechargePath(input))`；补充拦截命中与未挂载回退单测。
   - `src/lib/api/payment.ts`：新增 `fetchPaymentPlansForInChatCheckout()`（`GET /api/payment/plans?trigger=in_chat_insufficient`，`critical` 队列，`2_500ms` 超时），成功后同步写入 `paymentKeys.plans()` 缓存。
   - `src/components/payment/in-chat-checkout-sheet.tsx`：原位半屏续聊抽屉组件 + 聊天页拦截器注册宿主：
     - 拦截触发时拉取 `fetchPaymentPlansForInChatCheckout`，命中 `in_chat_checkout.enabled === true` 则打开抽屉，否则（Control / 失败 / 超时）立即 `router.push(fallbackHref)`；
     - 抽屉展示角色头像与续聊文案、默认高亮 `¥6.80` 首充卡（无首充资格自动回落首档入门星尘卡）、非 VIP 并列展示 `¥58.88` VIP 月卡、复用支付渠道选择器、旧单续付守卫、Telegram VPN 提示及一键建单拉起 `openCreatedPayment`，底部保留「查看全部套餐」跳 `fallbackHref`。
   - `src/components/chat/chat-page-content.tsx`：在 `ChatPagePanels`（`!m.guestChat`）挂载 `InChatCheckoutHost`。

## 2. 验证清单（覆盖 Happy Path 与失败回退路径）

- `pnpm --filter @miniapp/shared test && pnpm --filter @miniapp/shared typecheck`
- `pnpm --filter @miniapp/backend test src/features/payment/domain/in-chat-checkout-experiment.test.ts src/routes/payment.test.ts`
- `pnpm --filter @miniapp/frontend test src/lib/recharge-redirect.test.ts`
- `pnpm -r typecheck`
- `pnpm lint && pnpm lint:imports && pnpm lint:legacy && pnpm lint:complexity && pnpm lint:backend-logging && pnpm logging:validate`
- `pnpm --filter @miniapp/frontend build`
- 线上发布后验证：核对生产 `app_core.runtime_config['growth_experiments']` 校验函数通过、`resolve_experiment_config(..., false)` 对新用户 50/50 正常解析且老用户返回 `NULL`。
