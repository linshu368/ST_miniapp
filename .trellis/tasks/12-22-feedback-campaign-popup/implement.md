# 定向反馈收集弹窗 · 执行计划

## 1. 顺序清单

1. **迁移** `packages/shared/migrations/20261223_feedback_campaigns.sql`
   - 文件头 domain 注释（features + billing 流水复用）、前置守卫（`app_core.users`、`app_core.email_identities`、`auth.users`、`billing.grant_bonus_credits`、`admin.audit_logs` 存在）、`lock_timeout 5s / statement_timeout 60s`。
   - 三张表 + CHECK + 索引 + RLS + COMMENT；发布后冻结触发器。
   - 四个函数（resolve / publish / end / respond），`SECURITY DEFINER SET search_path = pg_catalog`，只授 `service_role`。
   - 文件头写回滚：`DROP FUNCTION` 四个函数；未发布过问卷时可 `DROP TABLE`，发布过则表保留（关联流水）。
2. **本地 PG 测试脚本** `scripts/test-feedback-campaigns-migration.sh` + `migrations/tests/feedback_campaigns_*.sql`（一次性 PG17、非超级用户）：重跑幂等、名单解析（tg_id / 邮箱大小写 / 去重 / 未匹配）、fingerprint 不符拒绝、冻结触发器、认领并发只成功一次、重复提交只发一次奖、奖励 0 不写流水、结束后提交返回 closed、权限（anon/authenticated 无权）、按日对账（流水 sum = 回答对应奖励 sum）。
3. **shared 契约** `packages/shared/src/api/feedback-campaigns.ts` + index 导出 + schema 单测（字段上限、surface 枚举、answers/dismissed 不重叠）。
4. **backend**
   - `features/feedback-campaigns/repository.ts`（直连 SQL / callDbFunction）、`user-service.ts`、`admin-service.ts`。
   - `routes/feedback-campaigns.ts`（`requireProductAuth`）、`routes/admin-feedback-campaigns.ts`（`authorizeAdminActor`），注册路由。
   - 日志事件按 design §9。
5. **frontend**
   - `lib/api/notifications.ts` 摘要请求追加 `?surface=`；`lib/api/feedback-campaigns.ts`（shown / respond）；`lib/feedback/entry-selection.ts`（纯函数：本次弹问卷还是公告）；`components/feedback/feedback-campaign-dialog.tsx`（`import()` 按需加载）；`entry-notification-host.tsx` 加问卷分支。**不改** `providers.tsx`、`growth-prompt-host.tsx`、入场分波和并发帽。
6. **admin-client / admin / admin-cli**：API、菜单、三个组件、CLI 命令、coverage、README。
7. **ui-tests**：在 `packages/ui-tests` 扩展 fixture，场景 `@feedback`：单份问卷提交、多份合并只答一份、关闭、字数不合规提示、奖励 0。
8. **文档**：`docs/db/registry.yaml`、`docs/ARCHITECTURE.md` 路由表、相关 `docs/architecture/*`（增长 / 通知）、模块知识 `module-updates.json`。

## 2. 验证命令

```bash
pnpm lint:migrations
bash scripts/test-feedback-campaigns-migration.sh
pnpm --filter @miniapp/shared test
pnpm --filter @miniapp/backend typecheck
pnpm --filter @miniapp/backend test -- feedback-campaigns
pnpm --filter @miniapp/frontend typecheck
pnpm --filter @miniapp/admin-client typecheck && pnpm --filter @miniapp/admin-client test
pnpm --filter @miniapp/admin typecheck && pnpm --filter @miniapp/admin test
pnpm --filter @miniapp/admin-cli typecheck && pnpm --filter @miniapp/admin-cli test
pnpm lint:complexity
pnpm lint:backend-logging
pnpm lint:raw-sql
pnpm lint:db-contract
pnpm test:ui --grep @feedback
python .trellis/scripts/logging_planning_gate.py --task .trellis/tasks/12-22-feedback-campaign-popup
python .trellis/scripts/surface_policy_gate.py --task .trellis/tasks/12-22-feedback-campaign-popup
```

## 3. 失败路径与 consumer 校验

| 场景                               | 期望                                                                            |
| ---------------------------------- | ------------------------------------------------------------------------------- |
| 摘要内待弹查询超时（>800ms）/ 异常 | 摘要照常返回公告数据、`feedback_campaigns: []`，打一条 warn；公告、增长弹窗照常 |
| 摘要整体失败（原有路径）           | 与现在一致：不弹公告也不弹问卷                                                  |
| 旧前端（不带 surface）             | 后端不查问卷，响应与现在一致                                                    |
| shown 返回空（另一设备已认领）     | 不弹，弹窗位不归还                                                              |
| respond 网络失败                   | 弹窗保留并提示重试；重试得到 `already_submitted` 时按成功处理，不重复到账       |
| respond 时问卷已结束               | 该卡 `closed`，提示「问卷已结束」，不到账                                       |
| 字数不合规绕过前端                 | 400，不写任何数据                                                               |
| 发布时名单变化                     | 409 `TARGET_CHANGED`，Admin 提示重新预览                                        |
| 发布后改内容                       | 422 / 触发器拒绝，Admin 字段只读                                                |
| viewer 写操作                      | 403                                                                             |
| 未登录 / 游客                      | 摘要本就不请求；shown/respond 401                                               |
| 旧前端遇到新后端                   | 无影响（新接口不被调用）                                                        |

## 4. 人工场景（TEST 环境）

1. 用运营自己的 tg_id 与一个测试邮箱各建一份问卷（分别只勾 Telegram / 只勾 Web），验证 AC1。
2. 三端问卷在 Web 关闭后，Telegram、Android 不再出现（AC2）。
3. 两份问卷合并弹窗，只答一份（AC3），查余额与星尘明细（AC4）。
4. 两台设备同时打开（AC7）；年龄确认场景（AC6，用新账号）。
5. 结束问卷后再提交（AC8）。
6. Admin 预览未匹配、发布、结束、明细筛选与 CSV（AC9–AC11）；CLI 同流程（AC12）。
7. Railway 日志核对事件字段与脱敏（AC13）。
8. 按日对账：`sum(wallet_ledger.amount where reference_type='feedback_campaign')` = 回答表对应问卷奖励合计。

## 5. 风险文件与回滚点

- `entry-notification-host.tsx`：只加问卷分支，`feedback_campaigns` 为空时走原路径；回滚前端即恢复。
- `routes/notifications.ts`：只加一个并行、独立降级的调用；回滚 / forward-fix 为直接返回空数组。
- 迁移对 `app_core.users` 建外键：单独短事务、`lock_timeout = '2s'`、低峰执行。

## 6. 性能验收（硬约束，见 design §8.1）

- 本地：`pnpm --filter @miniapp/frontend build` 对比改动前后公告宿主 chunk 体积（增量 ≤ 2KB gzip），确认问卷弹窗是独立 chunk；摘要接口单测覆盖待弹查询超时时摘要照常返回。
- TEST：用一个非投放账号打开 App，抓包确认入场请求数量与改动前相同，摘要只多一个 `surface` 查询参数。
- 生产发布后 24 小时：Sentry 对比 design §8.1 基线，入场页 `page.ready.duration` P95（Android / iOS）不超过基线 +5%，摘要 `http.client` P95 不超过 1566ms 的 +10%；超出即按停止条件回滚。低样本路由（iOS `/novels`、`/create`）只做人工复测，不补零不推测。
- 迁移碰钱（调用 `grant_bonus_credits`，不改它）：回滚 = DROP 四个函数；表保留。
- 发布前确认：`task.json.meta` 五项门禁已填，`implement.jsonl / check.jsonl` 已列 spec。
