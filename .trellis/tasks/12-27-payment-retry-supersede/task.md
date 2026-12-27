# 任务分解：支付续付刷新上游单号与旧单替代管理

- [x] T1：编写数据库迁移 `20261227_payment_order_retry_superseded.sql` 并更新 `docs/db/registry.yaml`
- [x] T2：更新 `packages/shared/src/api/payment.ts` 契约并跑通 shared 测试与所有消费者 typecheck
- [x] T3：实现后端 `MiniappPaymentOrderRepository`、`PaymentSettlement`、`RechargeUseCase.retryOrder`、`routes/payment.ts`、`PaymentCallbackReport` 与日志/遥测
- [x] T4：补充后端单测覆盖已付防重付、CAS 替代、链式追踪、换渠道续付、建单失败不误作废、已替代旧单迟到入账与日报口径
- [x] T5：实现前端 `useRetryPaymentOrderMutation`、弹窗与订单等待页续付/换渠道改造及 `superseded` 自动跳转
- [x] T6：同步更新 AI 玩法助手手册 Q18 与 `manifest.json`
- [x] T7：同步更新 `docs/grafana/st-payment-ops.json` 与线上 Grafana `st-payment-ops`、`st-payment-funnel-latency`
- [x] T8：运行全套 typecheck、单测、复杂度/日志/DB 契约 lint 验证
