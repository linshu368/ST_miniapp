# 执行计划

## 顺序

1. shared 契约：`api/bio-link.ts`（状态、请求、配置 zod）、`growth-prompts.ts` 加 `bio_link`、`invite.ts` 加畅聊字段与新规则类型；`pnpm --filter @miniapp/shared test && typecheck`。
2. 迁移 `20261210_bio_link_reward.sql` + 基线 `fixtures/bio_link_reward_baseline.sql`（迁移前 9 个函数生产原文）+ `scripts/test-bio-link-reward-migration.sh`（postgres:17 容器）；更新 `migrations/README.md`、`docs/db/registry.yaml`。
3. 后端：`features/bio-link/*`、`routes/bio-link.ts`（app.ts 注册）、`features/growth/invite-rewards.ts` 两段式、`settle.ts` 改调、`routes/invite.ts`（绑定后补判、统计加畅聊）、`free-zone/manual-extend.ts` 抽 `readFreeChatCoveredUntil`、`growth-prompts` + `prompt-rules` 加 `bio_link`、`telegram-links.ts` 短链；改动到的既有测试跟着改。
4. admin-client / admin / admin-cli：注册 `bio_link_config`、编辑器、邀请规则编辑器改天数、邀请记录显示畅聊。
5. 前端：API hooks、sheet store、host、sheet、row、卡片、充值页弹窗拆分与按钮、邀请中心与角标改字。
6. 文档：`docs/ARCHITECTURE.md` 邀请/简介段、模块 spec。

## 验证命令

- `bash scripts/test-bio-link-reward-migration.sh`
- `pnpm --filter @miniapp/shared test && pnpm -r typecheck`
- `pnpm --filter @miniapp/backend test`
- `pnpm --filter @miniapp/frontend test`、`pnpm --filter @miniapp/admin test`、`pnpm --filter @miniapp/admin-cli test`
- `pnpm lint:complexity && pnpm lint:backend-logging && pnpm lint:db-contract`
- `pnpm --filter @miniapp/frontend build`
- `python .trellis/scripts/surface_policy_gate.py --task .trellis/tasks/12-10-bio-link-reward` 等三个门禁

## 失败路径（必须覆盖）

| 场景                                                      | 预期                                      | 怎么验                       |
| --------------------------------------------------------- | ----------------------------------------- | ---------------------------- |
| 同一天检测两次 / 两台设备并发                             | 只发一次                                  | 迁移测试并发两会话；后端单测 |
| 简介只有文字、别人的码、码大小写不同、带 https、/app 形式 | 只认本人码的我方链接，大小写与 https 都算 | 后端匹配单测                 |
| getChat 400 chat not found                                | unreadable，不缓存失败以外的副作用        | 单测 mock                    |
| getChat 超时 / 5xx                                        | unknown，不发奖、不缓存                   | 单测 mock                    |
| 配置缺失 / 非法                                           | enabled:false                             | 单测                         |
| 网页邮箱用户                                              | 403（中间件），前端不发请求               | 现有中间件；前端按策略隐藏   |
| 拉新 check eligible 但读顺延失败                          | 以 null 起点发放                          | 单测                         |
| 同一新人重复结算 / 并发                                   | duplicated                                | 迁移测试                     |
| 旧规则已领 200/2000 的关系                                | duplicated，不发畅聊                      | 迁移测试                     |
| 同一邀请人两笔畅聊并发                                    | 第二笔接在第一笔之后                      | 迁移测试两会话               |
| 规则缺 free_chat_days（旧配置形状）                       | skipped                                   | 迁移测试                     |
| 弹窗：未满 7 天 / 近两天挂过 / 超上限                     | 不返回                                    | prompt-rules 单测            |

## 人工场景（TEST 环境，Railway development DEV_AUTH_BYPASS）

1. `POST /api/bio-link/check` 返回文案与短链；dev 用户无真实 TG 简介 → unreadable/missing，确认不报错。
2. TEST 库手工造一条关系与 3 轮，跑一轮生成后看 `invite_reward_logs` 与 `free_chat_grants` 新行、消息中心一条。
3. 预览：`pnpm preview:ui` 看「我的」页三态、抽屉、弹窗、星尘不足弹窗。

## 本地验收系统

较大功能：建议后续把「我的」页三态、抽屉、弹窗加进 `packages/ui-tests` 的 `@profile` 场景（扩展现有 profile fixture 加 bio-link 接口桩）。本任务先人工过预览，收尾时提醒用户。
