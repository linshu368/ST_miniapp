# 任务分解

- [x] T1 shared 契约：新阶段、回跳 launch_mode、`timing` schema 与测试
- [x] T2 backend 回跳埋点票据 `payment-return-telemetry-token.ts` 与单测（经 `payment.test.ts` 路由用例覆盖签发/篡改/过期）
- [x] T3 backend `observePaymentStage` 支持 `page`/`timing`；接收口支持回跳票据
- [x] T4 backend 中转页脚本：`bridge_load` 分段与 `return_launch`
- [x] T5 backend 回跳页：签发票据、上报脚本、各渲染函数接入
- [x] T6 frontend `withOpenTimestamp` 接入 `launchPayment` 与单测
- [x] T7 typecheck / 相关测试 / lint:complexity
- [ ] T8 Grafana 看板新增面板（发布后）
