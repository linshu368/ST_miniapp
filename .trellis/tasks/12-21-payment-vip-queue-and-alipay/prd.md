# PRD：支付与 VIP 客户端排队优化及支付宝 VIP 过期复盘

## 1. 背景与线上实证（2026-12-21 Grafana 48h）

- **支付系统后端稳定、零故障**：
  - 近 48h 共 17 笔订单（完成 9 / 过期 8 / pending 0，存量 pending = 0），**网关建单 100% 成功（`error_class=none`）**，自 12-15 起连续 7 天零网关失败；库内建单 P50 `38–40ms`。
  - 前端 `payment` 请求 1,107 次保持 **0 错误 / 0 超时 / 0 abort**。
- **两大体验瓶颈**：
  1. **客户端并发排队严重偏高（占总耗时约 65%–69%）**：
     - `payment` 组：`st_api_total` P95 **`3,698ms`**（iOS **`4,552ms`**），其中 **`st_api_queue` P95 `2,538ms`**（仅比基线 `3,198ms` 降 20.6%）。
     - `vip` 组：`st_api_total` P95 **`3,338ms`**（iOS **`4,292ms`**），其中 **`st_api_queue` P95 `2,208ms`**（仅比基线 `2,610ms` 降 15.4%）。
     - **源码根因（已定位）**：
       - [payment.ts](../../../packages/frontend/src/lib/api/payment.ts#L44-L47)：`fetchPlans()` 硬编码 `queuePriority: 'background'`！
       - [vip.ts](../../../packages/frontend/src/lib/api/vip.ts#L12-L20)：`useVipStatusQuery()` 硬编码 `queuePriority: 'background'`！
       - [payment.ts](../../../packages/frontend/src/lib/api/payment.ts#L56-L63) 与 [L84-L86](../../../packages/frontend/src/lib/api/payment.ts#L84-L86)：`fetchOrders()` 与 `fetchWalletSpending()` 默认走 `normal`；在 `/profile` 并发发射大量请求时，用户点进充值/VIP/订单页被迫排队 2.2–2.5s。
  2. **支付宝 VIP 订单过期率偏高**：
     - 48h 内 8 笔过期订单中 **6 笔集中在 `alipay` + `vip`**（支付宝 VIP 成功 2 / 过期 6，完成 P50 **`40.9s`**；微信总体成功 6 / 过期 2，完成 P50 **`12.5–15.6s`**）。
     - 同时微信网关建单 P50 **`1,334ms`** / P95 **`2,163ms`**，比支付宝（P50 `844ms` / P95 `1,574ms`）慢 **+58%**。

## 2. 需求目标与范围

- **在范围内**：
  - `packages/frontend/src/lib/api/payment.ts`、`packages/frontend/src/lib/api/vip.ts` 及充值/VIP 页面调用点（按页面上下文动态提级优先级，避免在非支付页抢占核心 `critical` 槽）。
  - `packages/backend/src/infrastructure/payment/payment-checkout-bridge.ts` 与支付桥接页（补齐/核查支付宝 VIP 跳端回跳与放弃漏斗观测，只记匿名状态枚举与耗时）。
- **不在范围内**：
  - 不改动支付计费、入账、查单/4 小时对账逻辑、价格套餐及商品权益。
  - 不做数据库 Schema 迁移。

## 3. 验收标准

1. **客户端排队**：
   - `payment` 组 `st_api_queue` P95 **`2,538ms → ≤400ms`**，`st_api_total` P95 **`3,698ms → ≤1,800ms`**。
   - `vip` 组 `st_api_queue` P95 **`2,208ms → ≤400ms`**，`st_api_total` P95 **`3,338ms → ≤1,800ms`**。
   - 非支付页（如 `/profile` 仅预热余额/会员态）不因 `plans`/`vip` 提级导致首屏核心请求回退。
2. **支付宝 VIP 过期复盘**：
   - 输出 6 笔过期订单的脱敏链路复盘（桥接页是否打开、解包 `bridged` 比例、是否唤起支付宝 App、用户是否停留/取消）。
   - 若定位到明确桥接/回跳缺陷，单独拆修复 PR 或在本任务收尾落地最小修复。
3. **质量门禁**：
   - `pnpm --filter @miniapp/frontend typecheck`、`pnpm --filter @miniapp/frontend test`、`pnpm --filter @miniapp/frontend build`、`pnpm lint:complexity`。
   - `pnpm test:ui --grep "@profile"`（人工验收充值/VIP 页加载与套餐展示正常）。
