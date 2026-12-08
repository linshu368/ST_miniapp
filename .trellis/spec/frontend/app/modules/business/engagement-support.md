---
module_id: frontend.business.engagement-support
title: 个人互动、通知与客服
scope: frontend
category: business
status: active
owners: [frontend]
last_verified_task: .trellis/tasks/archive/2026-10/10-29-optimize-sentry-slow-pages-apis/
last_verified_at: 2026-10-29
---

# 个人互动、通知与客服

## 职责与边界

承载官方社区、邀请、消息中心和站内客服 UI。

## 当前状态

年龄确认与协议页（2026-12-08，任务 `12-08-age-gate`）：`components/legal/age-gate.tsx` 的 `AgeGateHost` 挂在 `app/providers.tsx`（Telegram）与 `web/main.tsx`（Web）的 `ProductAuthGate` 里，`/legal/*` 不弹。本机 `localStorage.st_age_gate = {v, user}` 有当前版本就不弹也不发请求；有账号时没有本机记录才问 `GET /api/users/age-gate`（读失败这次不弹，下次再问）；Web 游客直接弹。确认后本机先放行，有账号再后台 `POST` 记到账号（游客注册/登录后补记）。「未满 18 岁」：Telegram 调 `closeTelegramMiniApp()`，不可用时整页一行字。协议原文在 `components/legal/legal-text.ts`，页面 `app/legal/{terms,privacy}`，入口 `LegalLinks` 在「我的」与游客版「我的」底部。UI 回归场景 `age-gate`（fixtures），Web 用例的 storageState 预置了本机确认。

增长弹窗（2026-11-13，任务 `11-13-growth-prompts`）：`components/growth/growth-prompt-host.tsx` 在 providers 的入口后台阶段之后动态挂载，每次打开取一次 `GET /api/growth/prompts`；`lib/growth/prompt-visit.ts` 记录本次打开新完成的轮数（`conversation-stream` onDone 只算新一轮）与唯一弹窗位。服务端轮数 + 本次轮数 ≥ `at_rounds` 时，在大厅/对话/剧场/我的/聊天页的平静时刻（前台、无聚焦输入框、无其它 dialog）停 1.5s 后弹出居中礼券 `growth-prompt-card.tsx`。进群主按钮直接 `openTelegramCommunity`，之后启用社群入口查询，变成 rewarded 时轻提示到账并失效钱包/未读；VIP 主按钮进 `/vip?returnTo=`。新人创作邀请在本次已弹过增长弹窗时让路。本地预览场景：`growth-community`、`growth-vip`。
后台回复提醒（2026-12-01，任务 `12-01-chat-background-reply`）：`components/background-reply/` 由 providers 在入口后台阶段之后动态挂载。对话页 `use-background-reply-handoff` 在离开时（按返回那一刻或卸载时还在写）把这一轮记进 `stores/background-reply-store`；有底栏页面在底栏上方、小说阅读页贴底（底栏展开时读 `--reply-pill-lift`）显示灵动岛胶囊，`ReplyWatcher` 以 `read_purpose=background` 每 2 秒查共享详情缓存，`lib/background-reply/settle.ts` 判定出结果（完成/中断/失败一样）或 150 秒兜底后变绿点，点它回原会话。一次性引导：`GET /api/growth/prompts` 的 `reply_tour` + 本次打开轮数 ≥10、等回复超过 `wait_ms`、与增长弹窗共用弹窗位时，圆圈停在返回键问「出去逛逛」，再替用户点返回 → 底栏「小说」→ 第一本书 → 阅读按钮（锚点 `data-reply-tour`），变绿时压暗教点胶囊；事件经 `POST /api/growth/reply-tour/events`。本地预览场景：`reply-tour`（回复写到 `/__preview/reply` 放行为止）。

个人中心相关入口与主要查询/变更操作已落地。客服未读继续以服务端跨设备水位为权威；30 秒有效缓存内重复挂载不强制刷新，窗口前台时保留 20 秒轮询，query 取消信号传递到底层请求。前端不增加跨用户或长 TTL 未读结果缓存。

## 入口与调用者

用户从 `/profile`、消息中心和客服页面进入。

## 涉及文件

| 路径                                                | 职责                |
| --------------------------------------------------- | ------------------- |
| `packages/frontend/src/app/(main)/profile/page.tsx` | 个人中心            |
| `packages/frontend/src/components/profile/`         | 社区/邀请组件       |
| `packages/frontend/src/lib/api/support.ts`          | 客服 query/mutation |
| `packages/frontend/src/lib/api/`                    | 互动与通知 hooks    |

## 关键实现链路

页面 → query/mutation → Backend 业务校验 → 缓存更新和结果提示。未读 query 在 stale 后挂载、前台轮询或主动失效时更新；离页取消不触发额外重试。

## 数据、契约与外部依赖

消费 community/invite/notifications/support 契约。

## 关键节点与约束

session 去重仅用于交互，不可替代奖励幂等；输入正文不写遥测。未读状态不得以客户端本地时间或页面挂载次数推导。

## 验证方式

Frontend tests/build 与 `packages/ui-tests` 的 `@profile` 用户主路径回归。

## 已知缺口与待核验项

Telegram 社区跳转与真实成员校验需真机验证；真实客服上游 P95 需发布后结合后端阶段日志观察。

## 关联模块

`backend.business.engagement-support`、`shared.business.engagement-support-contracts`。

## 变更记录

- 2026-10-20：任务 `Remove confirmed repository noise`（`.trellis/tasks/archive/2026-10/10-20-remove-confirmed-repository-noise/`）移除已退场许愿池的模块事实并保留其余互动能力边界；commit：`63eee1e847f678f4b2c434f872425a40fc7f891a`。
- 2026-10-29：任务 `Optimize Sentry slow pages and APIs`（`.trellis/tasks/archive/2026-10/10-29-optimize-sentry-slow-pages-apis/`）收敛客服未读重复挂载刷新并保留前台轮询语义；commit：`f73e38a11dcf8556aba669c88dbd401569618cdf`。
