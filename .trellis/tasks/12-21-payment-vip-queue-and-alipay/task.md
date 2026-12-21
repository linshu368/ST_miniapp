# 任务分解：支付与 VIP 客户端排队优化及支付宝 VIP 过期复盘

- [x] 梳理 `usePaymentPlansQuery` / `useVipStatusQuery` / `orders` / `spending` 全部 5 个调用页面（主视图 vs `/profile` 后台预热）
- [x] 在 `payment.ts` 与 `vip.ts` 支持可选 `priority` 参数（默认维持保守），并在 `/profile/recharge`、`/vip`、`/profile/orders`、`/profile/spending` 主视图传入 `'critical'`
- [x] 完成近 7 天支付宝 VIP 过期订单只读复盘（见 [alipay-vip-review.md](./alipay-vip-review.md)：确认 23 笔过期网关 100% 成功，主因为支付宝跳转完成耗时是微信的 1.4x–1.7x）
- [x] 优化支付宝桥接页跳端与回跳摩擦（[payment-bridge-scripts.ts](../../../packages/backend/src/routes/payment-bridge-scripts.ts)、[payment-bridge-page.ts](../../../packages/backend/src/routes/payment-bridge-page.ts)）：
  - 新增微信内置浏览器打开支付宝桥接页的拦截兜底（引导系统浏览器打开/复制链接）
  - 移动端自动跳 WAP 后 `1.8s` 仍停留在页面时自动提权蓝色「直接唤起支付宝 App」按钮（避免干等）
  - 修复 3.5s 静默兜底定时器吞掉切回 `visibilitychange`/`focus` 的 Bug：切回即刻打断旧定时器马上查单，并在前 6 次启用 `1s` 快速突发轮询 + `inFlight` 并发防重锁
- [x] 新增 `payment-priority.test.ts`（3 条）与 `payment-bridge-scripts.test.ts`（6 条 `node:vm` 实跑脚本回归），通过相关单测、`backend`/`frontend` `typecheck`、`lint:backend-logging` 且本次改动文件复杂度预算 0 超标
- [ ] 待上线后 24–48h 复核 Grafana `payment`/`vip` 排队 P95（目标 `≤400ms`）及支付宝 VIP 完成率 / `pay_latency_ms` P50 改善；建议复跑 `pnpm test:ui --grep "@profile"`
