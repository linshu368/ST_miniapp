# 任务分解：心愿墙星尘悬赏

| ID  | 状态 | 任务项                                                           | 文件范围                                                                      | 依赖  | 验证                                                  |
| :-- | :--: | :--------------------------------------------------------------- | :---------------------------------------------------------------------------- | :---: | :---------------------------------------------------- |
| T1  | todo | 生产原文底座                                                     | `migrations/fixtures/wish_bounty_baseline.sql`                                |   —   | 脚本加载无报错、md5 与生产一致                        |
| T2  | todo | 迁移（表、列、约束、资金函数精确替换、心愿函数、到期函数、cron） | `migrations/20261219_wish_bounty.sql`                                         |  T1   | `pnpm lint:migrations`                                |
| T3  | todo | 隔离 PG17 测试（守卫、幂等、资金、并发、权限、对账）             | `scripts/test-wish-bounty-migration.sh`、`migrations/tests/wish_bounty_*.sql` |  T2   | `bash scripts/test-wish-bounty-migration.sh`          |
| T4  | todo | 共享契约                                                         | `packages/shared/src/api/*`                                                   |  T2   | `pnpm --filter @miniapp/shared test`                  |
| T5  | todo | 后端路由/仓储/通知/评论/消费明细/创作收益                        | `packages/backend/src/...`                                                    |  T4   | backend typecheck + 相关测试 + `lint:backend-logging` |
| T6  | todo | 前端列表/发布/详情/分配页/通知/评论                              | `packages/frontend/src/...`                                                   |  T4   | frontend typecheck/build + `lint:complexity`          |
| T7  | todo | registry、架构文档、两份手册、模块知识                           | `docs/...`、`packages/backend/src/features/*-assistant/manual/...`            | T2–T6 | `pnpm lint:db-contract`                               |
| T8  | todo | TEST 迁移 + Railway development 实测 + 对账                      | —                                                                             | T1–T7 | implement.md §6                                       |
| T9  | todo | 生产发布与核对                                                   | —                                                                             |  T8   | 生产对账、cron 运行记录                               |
