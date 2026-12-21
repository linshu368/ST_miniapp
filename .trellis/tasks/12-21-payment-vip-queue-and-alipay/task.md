# 任务分解：支付与 VIP 客户端排队优化及支付宝 VIP 过期复盘

- [ ] 梳理 `usePaymentPlansQuery` / `useVipStatusQuery` / `orders` / `spending` 全部调用点（主视图 vs 后台预热）
- [ ] 在 `payment.ts` 与 `vip.ts` 支持可选 `priority` 参数并在支付/VIP/订单主视图传入 `'critical'`
- [ ] 只读复盘近 7 天支付宝 VIP 过期订单的桥接解包与跳端链路（输出脱敏结论）
- [ ] 执行 frontend `typecheck` / `test` / `build` / `lint:complexity` 及 `@profile` UI 回归
- [ ] 发布后 24–48h 复核 Grafana `payment` / `vip` 排队 P95 与 `/profile` 导航耗时
