# Task Breakdown

## Status Legend

- Todo: not started
- Doing: currently in progress
- Done: completed and verified
- Blocked: waiting on external input
- Skipped: intentionally skipped with a recorded reason

## Tasks

| ID  | Status | Task                                                                                                       | Files / Scope                                                                  | Depends On | Verification                            |
| --- | ------ | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------- | --------------------------------------- |
| T1  | Todo   | 迁移：creator_test 列、快照旁表、open RPC、读卡/绑版本/列表/分叉/实验视图改造 + 回滚 + 迁移测试 + registry | packages/shared/migrations, docs/db/registry.yaml                              | -          | lint:db-contract；TEST 执行迁移测试     |
| T2  | Todo   | 共享契约：ChatSession.creator_test、试聊接口与轮次参数、错误码、8 轮常量                                   | packages/shared/src/api                                                        | -          | shared test；全消费者 typecheck         |
| T3  | Todo   | 后端试聊入口：POST test-session（校验、creatorRuntime、RPC）                                               | packages/backend/src/features/creator-test, routes                             | T1,T2      | backend typecheck/test                  |
| T4  | Todo   | 生成链路：轮数上限、偏好覆盖、无人设/补充设定、resolveCreatorTestModel、关记忆、settle 跳过轮数与邀请奖励  | features/conversations, features/generation, routes/conversation-generation.ts | T2         | backend test；TEST 真实出字             |
| T5  | Todo   | 状态栏：忽略玩家模板、立即更新免费                                                                         | features/status-bar                                                            | T2         | backend test；TEST 立即更新余额不变     |
| T6  | Todo   | 汇总读者排除试聊：会话列表、热度、深度体验、实验计数、畅聊用量                                             | repositories, features/lobby, features/free-zone                               | T1         | backend test；TEST /chats 不含试聊      |
| T7  | Todo   | 前端编辑页「编辑｜试聊」                                                                                   | components/creation                                                            | T2         | frontend typecheck/test                 |
| T8  | Todo   | 前端试聊页：路由、试聊模式、顶栏、隐藏项、自定义数据源、畅聊面板、改设定提示、满 8 轮、延迟提交删除/清空   | app/chat/[characterId]/test, hooks, components/chat                            | T2,T3      | frontend typecheck/test/build；人工走查 |
| T9  | Todo   | 联调与发布：TEST 全流程、生产迁移→后端→前端、上线核对                                                      | -                                                                              | T1–T8      | implement.md P4 清单                    |

## Execution Log

- 2026-12-10 规划完成（prd/design/implement），用户确认范围：只开畅聊、8 轮、无工具箱、自定义单独一份、新卡先保存、两端都开。
