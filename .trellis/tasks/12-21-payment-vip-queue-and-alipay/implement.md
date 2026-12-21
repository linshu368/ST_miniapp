# 执行计划：支付与 VIP 客户端排队优化及支付宝 VIP 过期复盘

1. **排查所有调用点**：
   - 全局搜索 `usePaymentPlansQuery`、`useVipStatusQuery`、`usePaymentOrdersInfiniteQuery`、`useWalletSpendingQuery` 的使用页面，标出主视图 vs 后台预热。
2. **实现可选 `priority` 提级**：
   - 修改 `packages/frontend/src/lib/api/payment.ts` 与 `vip.ts` 支持可选 `priority`（默认维持保守）。
   - 在 `/profile/recharge`、余额不足弹窗、`/vip`、`/profile/orders`、`/profile/spending` 主视图传入 `priority: 'critical'`。
3. **支付宝 VIP 过期复盘**：
   - 只读分析近 7 天 `alipay` vs `wxpay`（`vip` vs `credits`）的桥接解包结果、跳转方式、完成时长与过期率，形成脱敏结论文档（若发现跳端 Bug 则单列修复任务）。
4. **验证**：
   - 运行 `pnpm --filter @miniapp/frontend typecheck`、`pnpm --filter @miniapp/frontend test`、`pnpm --filter @miniapp/frontend build`、`pnpm lint:complexity`。
   - 运行 `pnpm test:ui --grep "@profile"` 并人工回归 `/profile` → `/profile/recharge`、`/vip` 流程。
5. **发布后 24–48h 核对**：
   - Grafana Loki 核对 `payment` 与 `vip` `st_api_queue` P95 降至 `≤400ms`，且 `/profile` 导航 P95 无回退。
