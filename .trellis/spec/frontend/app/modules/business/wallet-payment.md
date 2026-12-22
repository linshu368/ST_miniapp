---
module_id: frontend.business.wallet-payment
title: 钱包、签到与充值
scope: frontend
category: business
status: active
owners: [frontend]
last_verified_task: .trellis/tasks/11-18-video-spending-records/
last_verified_at: 2026-11-18
---

# 钱包、签到与充值

## 职责与边界

展示余额、消费、签到、充值套餐、订单状态和支付回跳。

## 当前状态

钱包与支付页面已使用统一 API hooks；结算真相在服务端。`/profile` 的真实头像、编辑和功能入口 shell 可交互后即记录页面 ready，余额继续独立 loading/error/retry，不能用占位符冒充余额，也不能让钱包长尾代表整页均不可见。iOS/other 底栏仍在明确 profile intent 时预取余额 query；Android touch intent 只预取 route chunk，钱包由页面立即读取，避免极短触摸提前量内与 chunk 竞争。两者均复用同一缓存和超时，失败不阻止导航。

Profile 首帧只立即读取钱包；消息/客服红点由常驻 BottomNav 拥有网络读取，页面只观察共享缓存。签到、VIP与套餐在首帧绘制后启动，头像设置按打开菜单读取，邀请与社区入口在服务区接近视口时启动；Android 底栏导航还需等目标 content ready/failed 后的 paint+idle 安静窗口释放，最迟 4 秒兜底。头像菜单只在打开时下载并挂载，VIP 展示卡与服务区在次级读取放行后动态加载；关键钱包、身份、充值、消息与客服入口不依赖这些次级 chunk。禁用阶段保留 loading/disabled 安全语义，IntersectionObserver 不可用时直接放行，不让入口永久缺失。

支付未完成的引导三端统一（12-22）：充值/VIP 页点击支付前用 `usePaymentRetryGuard` 读最近 5 笔订单（background、失败放行），同商品同渠道、15 分钟内且距过期 ≥2 分钟、本机存有收银台链接的 pending 单弹「继续支付 / 重新下单」；最近一次到账后 30 分钟内未完成 ≥2 笔显示联系客服。订单页 pending 态由 `usePaymentReturnSignal`（visibility/focus、Android `st_android_payment_closed`/`st_android_payment_returned`/`st_app_resumed`、Web 回跳重挂载、20 秒兜底）触发引导卡；Android 支付在原生弹层内，页面 visibility 不变，不能只靠 visibilitychange。埋点只走 Faro `payment.guidance` 低基数枚举。

## 入口与调用者

用户从个人中心进入钱包/充值流程。

## 涉及文件

| 路径                                                 | 职责                     |
| ---------------------------------------------------- | ------------------------ |
| `packages/frontend/src/app/(main)/profile/page.tsx`  | 个人中心充值入口点击埋点 |
| `packages/frontend/src/app/(main)/profile/recharge/` | 充值页面                 |
| `packages/frontend/src/app/(main)/profile/orders/`   | 订单页面                 |
| `packages/frontend/src/app/(main)/profile/spending/` | 消费页面                 |
| `packages/frontend/src/lib/api/payment.ts`           | 支付 hooks               |

## 关键实现链路

套餐/余额 query → 创建订单 → 外部支付 → 订单轮询/回跳 → 缓存刷新。

## 数据、契约与外部依赖

消费 shared wallet/payment 契约、Backend 和外部支付页。

## 关键节点与约束

前端轮询不执行入账真相；支付成功后以服务端订单/余额为准。

## 验证方式

Frontend tests/build 与 test 支付人工 smoke。

## 已知缺口与待核验项

WebView 回跳和第三方页面兼容需真机验证。

## 关联模块

`backend.business.wallet-payment`、`shared.business.wallet-payment-contracts`。

## 支付供应商替换为 Vexutopia

前端只打开 https 收银台（`isAllowedPaymentOpenUrl` 不再接受 http 与 `weixin://`，`openPaymentUrl` 删除 scheme 分支）。充值页、VIP 页、订单结果页删除收银台确认上报与回填；“继续付款”所需的收银台地址缓存不变。

## VIP 混合星尘奖励

月卡卡片、我的页、签到引导与到账提示显示专项/通用两部分；总数仍为 3000/150。复用原查询及按钮，不新增页面请求。固定验收 vip-mixed 覆盖 390/320 宽度与钱包到账。

隔离 PG 覆盖并发、幂等、旧订单及故障回滚；远端执行与部署状态见任务 `11-05-vip-mixed-rewards` 的发布记录。

## TTZF epay consumer compatibility (2026-11-09)

Backend now creates TTZF epay orders, while existing React Query hooks, HTTPS checkout opener, return navigation and DTOs remain unchanged. New IDs use EP + 30 hex digits; old history remains visible. Backend rejects QR-only/scheme-only checkout replies instead of passing unsupported values to the frontend. Backend owns all confirmation; return parameters never constitute payment success.

Per user direction, further local UI acceptance is skipped and engineers validate in TEST: Alipay/WeChat handoff on Android/iOS, return/reopen, delayed fulfilment and credits/VIP balances. Reuse packages/ui-tests @recharge for future repeatable pending/paid/failed/return scenes; it cannot prove actual vendor calls, Telegram handoff, database fulfilment or page/API P95. No measured mobile baseline is available for this task.

## Video spending and R2V quote (2026-11-18 local candidate)

Spending renders original-refund markers with a positive sign and actual optional main/bonus deltas; existing positive charged_amount magnitude contract is preserved. Video reserve/refund become visible without a wallet mutation. Local UI run was stopped and waived by user; fixture is prepared only.

See `docs/video-plaza-stream.md` and `.trellis/tasks/11-18-video-spending-records/verification.md` for evidence and release boundaries.
