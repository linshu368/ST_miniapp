# 执行计划

## 顺序

1. shared 契约：阶段、launch_mode、`timing` schema；更新 shared 测试。
2. backend：回跳埋点票据模块 + 单测；`observePaymentStage` 支持 `page`/`timing`；接收口支持两类票据。
3. backend：中转页 helper 增加 navigation timing 与 `bridge_load`、`handlePaid` 回跳结果。
4. backend：回跳页渲染函数接收可选 telemetry，路由签发票据；新增回跳页上报脚本文件。
5. frontend：`withOpenTimestamp` 并接入 `launchPayment`。
6. 看板：新增中转页加载分段、openLink 间隔、回跳结果面板（Grafana，发布后操作）。

## 验证命令

```bash
pnpm --filter @miniapp/shared test -- payment-telemetry
pnpm --filter @miniapp/backend test -- payment-telemetry payment-return payment-bridge
pnpm --filter @miniapp/frontend test -- open-created-payment
pnpm --filter @miniapp/shared typecheck
pnpm --filter @miniapp/backend typecheck
pnpm --filter @miniapp/frontend typecheck
pnpm lint:complexity
```

## 失败路径与 consumer 校验

- 票据伪造、过期、阶段与票据类型不匹配 → 400/410，不写埋点（单测覆盖）。
- `timing` 字段越界/多余字段 → 400（schema 单测）。
- 无 `ot`、`ot` 非数字或时间差越界 → 不带 `open_gap_ms`（脚本逻辑人工核对）。
- 第三方 pay_url 不追加 `ot`（前端单测）。
- 埋点接口不可用 → 跳转不受影响（`sendBeacon` fire-and-forget，人工核对）。

## 人工场景（TEST）

- Telegram Android：支付宝下单 → Loki 看到 `bridge_load`（含 `open_gap_ms`、`dns_ms` 等）→ 付款后回到中转页 → `return_launch`。
- iOS Safari：回跳页只出现 `manual_tap` 或 `stalled`。
- 支付宝内置浏览器打开回跳页 → `launch_mode=wallet_handoff`。
- Android 壳：`page=bridge` 与 `return_android`。
