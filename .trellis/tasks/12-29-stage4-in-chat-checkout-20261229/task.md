# Tasks: 第4阶段 stage4-2026-12-29-in-chat-checkout

- [x] 完成复用调研、实验契约与跨端/日志/性能门禁规划
- [x] 扩展 `@miniapp/shared` 实验常量、参数 schema 与 `GetPaymentPlansData.in_chat_checkout`
- [x] 实现 `@miniapp/backend` `in-chat-checkout-experiment.ts` 与 `GET /api/payment/plans?trigger=in_chat_insufficient` 同点分桶及单测
- [x] 实现 `@miniapp/frontend` 断粮拦截器、`InChatCheckoutSheet` 原位半屏续聊抽屉及单测
- [x] 执行全仓 typecheck、lint、test 与 frontend build 验证
- [ ] 合并 `dev` 与发布 `main`，线上开启 `stage4-2026-12-29-in-chat-checkout` 50/50 分流并核验
