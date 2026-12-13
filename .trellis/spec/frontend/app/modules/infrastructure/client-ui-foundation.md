---
module_id: frontend.infrastructure.client-ui-foundation
title: API、Telegram 与 UI 基建
scope: frontend
category: infrastructure
status: active
owners: [frontend]
last_verified_task: .trellis/tasks/11-25-chat-entry-route-wait/
last_verified_at: 2026-11-25
---

# API、Telegram 与 UI 基建

## 职责与边界

提供统一 REST client、Query provider、Telegram runtime、Zustand 状态、通用 UI。不拥有业务生成或支付结算。

## 当前状态

chat-route-warmup复用网络/安静窗，仅路由且有界；连接保活可按enabled延后。page.navigation_breakdown在同visit成功SPA聊天/列表成对输出导航到挂载/挂载到ready，合法0保留、缺字段拒绝、后台时间扣除，原ready/navigation总量保持。契约见前端API、数据流与状态管理规范的当前聊天入口章节。

timedFetch 可选 priority 将请求槽队列纳入同一总截止，默认调用行为不变；显式 abort race 防止响应体卡住后占槽，同步解析延迟 timer 时也检查单调时钟。全局错误边界原址 reload 且沿用失败埋点，不依赖 Router Context；Telegram 原始签名身份从合法启动来源捕获到内存，既有 URL 清理顺序保留。不得新增凭据持久化或自动重放聊天写请求。

API 与 server state 已集中，Tailwind/shadcn 作为 UI 基础。GET 传输失败由统一 API client 最多重试一次，React Query 不再叠加默认重试；queryFn 必须把 React Query 的 `AbortSignal` 传到底层请求，排队、退避与在途阶段的主动取消均不得再发请求。

默认关闭且非首屏必需的重型面板可用动态导入，并在首次打开后保持挂载以保留关闭动画和局部草稿；消息正文、输入框、播放器地址等关键路径不得为追求 bundle 数字而延后。

五个一级路由 `/novels`、`/chats`、`/characters`、`/creation`、`/profile` 统一复用真实 Link intent 到 `usePageReady` 的 `page.navigation` 计时。成功样本带有限 `readiness_budget=within_2s|over_2s`；失败、离页和停滞仍由 terminal/stall 事件单独观察，不能只看 ready 幸存样本。BottomNav 在入口关键工作结束后按平台优先级串行预热 route chunk：Android/Android X 每轮最多一个，iOS/other 最多两个。

Android/Android X 的有效底栏导航点击到目标 `usePageReady` content ready/failed 之间启用内存级安静窗口；经两次绘制机会与有界 idle 后恢复未读、settings、Profile 次级读取和后台 route 预热，目标未结算时 4 秒强制放行。Characters 主列表与 Profile 钱包等 P0 不受阻塞；Android touch intent 只保留 Characters 主查询预取，iOS/other 沿用 characters、favorites、wallet 的既有 intent 策略。该调度独立于 Sentry/Grafana 开关，不改变 `page.navigation` 起止点。

移动端性能策略同时提供角色目录 deadline：Android/Android X 为 1.8 秒，iOS/other 为 20 秒。该 deadline 覆盖响应体读取并沿 React Query signal 取消，目录请求不额外叠加重试；推荐 POST 保持独立 5 秒有限预算和不自动重试。缓存响应只限明确允许共享的无 selection `latest` 成功结果，不能把个人推荐或错误响应提升为公共缓存。

## 入口与调用者

所有 Frontend 页面和业务组件使用。

## 涉及文件

| 路径                                            | 职责                        |
| ----------------------------------------------- | --------------------------- |
| `packages/frontend/src/lib/api/client.ts`       | REST client、有限重试与取消 |
| `packages/frontend/src/lib/api/query-client.ts` | React Query 默认策略        |
| `packages/frontend/src/lib/api/`                | Query hooks                 |
| `packages/frontend/src/components/ui/`          | 公共 UI                     |
| `packages/frontend/src/stores/`                 | 跨组件客户端状态            |

## 关键实现链路

Provider 初始化 → Telegram 上下文 → query/client → 通用 loading/error/UI。读请求失败只由 API client 判定是否安全重试；调用方取消沿同一 signal 立即终止请求槽、退避与 fetch。

## 数据、契约与外部依赖

依赖 Telegram SDK、React Query、Zustand、shared DTO。浏览器公开变量不存 secret。

## 关键节点与约束

浏览器公开变量必须静态读取 `NEXT_PUBLIC_*`。server state 不复制到 Zustand。事件属性禁止 initData、token、支付 URL、聊天正文、图片 prompt、图片 URL、Storage path 和 provider request id。POST 不自动重试；GET 总尝试次数最多两次，abort 不得转换成普通失败后重试。

## 验证方式

Frontend typecheck、test、lint、build 与真机检查；取消/重试改动需覆盖退避取消和同源代理信号。

## 已知缺口与待核验项

Telegram WebView 差异需持续人工回归；生产 route bundle 与 Sentry 页面 P95 必须发布后复测，本地构建只提供相对体积证据。

## 关联模块

`frontend.business.conversation-ui`、`frontend.business.wallet-payment`、`backend.infrastructure.runtime-data-security`。

## 图片创作广场 V2

图片广场的配置、瀑布流、会话、报价、生成、点赞与分享均通过统一 API client 和 React Query 缓存；Studio 隐藏底栏；当前作品详情保留公共导航，其操作条位于导航上方，私有对象只消费后端签发的短期 URL。

## 五入口公共导航适配（2026-10-27，本地）

BottomNav 为统一贴底暖黑五入口，中央圆钮是秘境，当前栏目用字重/图标轻底托反馈；未读点只在「我的」。BottomNav 导出的 isBottomNavHidden 同时约束 MainLayout 内容留白，避免隐藏底栏后残留空白。globals.css 的 --app-nav-height / --app-nav-space 是高度与安全区来源；普通入口最小高度、影像作品操作条与提示同步使用。没有更改各闭环业务接口或内部操作。

## Cold-start optimization (2026-11-16, local candidate)

Root `/` is internally rewritten to the existing static chats/characters route using mutually exclusive landing-cookie rules. Providers resolves the initial shell from the actual layout tree; after capturing Telegram launch context and sanitizing sensitive URL parameters, it canonicalizes the already-loaded path with Next-integrated native History, then mounts business readers. HTML early-ready handles the root alias without an extra document request. Private API data and identity are never cached by this routing rule.

Visible conversation list/groups first pages explicitly use critical request priority; subsequent pages remain normal, with existing signals, deadlines and retry limits. The groups timing dimension is conversation_groups, distinct from historical conversation_detail. Finite telemetry schema lives in grafana-schema.ts; the native HTML ready transport is independently serialized to keep the startup function within its complexity limit.

Existing startup/launch/API tests and local @startup/@navigation/@chats flows verify mechanisms; production Android/iOS P95 remains a post-release requirement. Implementation/research and rollback: `.trellis/tasks/11-16-miniapp-cold-start-optimization/`.

## Content-path optimization (2026-11-16, local candidate)

Chats reads public character summaries through passive Query observers and existing validated persisted catalogue/head snapshots. It does not dispatch a cold full catalogue. Missing details wait for entry enrichment/navigation quiet and use normal priority, with 60-second row freshness in the existing viewer/session-scoped memory key. Version-bound sessions never use current public summaries as their authoritative character. Existing storage keys/24h TTL remain; invalid/expired/future snapshots are removed, denied storage uses memory. No private list/message/balance/permission/payment persistence was added.

Groups read deadlines and stable dependency timeout codes use existing 503/folders_unavailable; programming/permission errors retain failure semantics. Optional summary is capped at 250ms for groups and flat, with SDK cancellation and a bounded consumer race; no duplicate full list read. Groups transport retry is disabled so the agreed fallback is not delayed by another RPC. Cancellation does not prove PostgreSQL has stopped.

Automatic recommendation entry uses a 1500ms shared deadline; manual refresh/undo and manual fallback open remain 5000ms. Existing hedge, batch ownership, viewer guards and retry UUIDs remain. Request transport/manual mutation and conversation row data hooks are separated without new framework or dependencies.

User explicitly excludes launching local UI verification. Unit/contract/type/build/static checks and remaining production gates are recorded in `.trellis/tasks/11-16-miniapp-content-path-optimization/verification.md`; real Telegram interactions/P95 and conditional prewarming/CDN changes remain post-release work.

## 影像广场

推荐query key升级并将feed hook归属image-plaza-feed.ts，过期游标只自动清链恢复一次。plaza_v1同一观测值镜像Sentry/Faro，白名单区分media/sort/entry_kind，失败/后台/离开不进入成功P95；观测上传排除产品API计时。

实现和验证边界见 `docs/media-plaza-feed-ranking.md` 与 `.trellis/tasks/11-18-media-plaza-feed-ranking-masonry/verification.md`。

## local candidate

角色创作 / 创建/封面/附件/备份/心愿复用兼容UUID；编辑从已授权详情取得内部owner，取消额外列表依赖；草稿恢复后才记就绪；creator API分类进入有限白名单 / 旧WebView、重复提交、owner隔离、冲突备份、封面回流、审核失败恢复

影像创作 / 可见feed首页critical、分页normal、预取background，保持同key去重；视频同轮取源一次、最多4块、逐块fence；应用关闭等待收尾，保留未知创建/发布保护 / 源hash、HEAD恢复、丢PATCH响应、租约丢失、停止时的已知/未知状态

冷启动 / 核验cookie rewrite及CDN；将非首屏设置同步器移入现有后台chunk / 单文档、参数捕获、History拒绝、支付回流、HTML壳与实际content分别计时

Implementation and verification: `docs/mobile-performance-round2.md`, `.trellis/tasks/11-19-mobile-performance-round2/verification.md`. Production P95 acceptance remains pending deployment and a new 48h window; no schema migration or public DTO change.
