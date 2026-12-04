# Task Breakdown

| ID  | Status | Task                                                                                                        | Files / Scope                                                                                                                                       | Depends On | Verification                                                    |
| --- | ------ | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | --------------------------------------------------------------- |
| T1  | Done   | `lib/abort.ts` 加 `untilAborted`、`lib/db.ts` 加 `queryRestShapedRows`；turn-preparation 的同类函数改为委托 | `lib/db.ts`、`features/conversations/turn-preparation.ts`                                                                                           | -          | typecheck                                                       |
| T2  | Done   | 运行时配置三个读取入口改 Prisma                                                                             | `platform/runtime-config.ts`                                                                                                                        | T1         | runtime-config / model-tiers / platform-instructions 等既有测试 |
| T3  | Done   | 偏好、昵称、角色设定 RPC、残留回复查询、角色卡作者改直连                                                    | `MiniappUserSettingsRepository`、`UserProfileRepository`、`UserPersonaRepository`、`ConversationHistoryRepository`、`generation/creator-billing.ts` | T1         | 相关既有测试                                                    |
| T4  | Done   | VIP 会员、用户标记、钱包读取改直连                                                                          | `MiniappVipRepository`、`UserMarksRepository`、`MiniappWalletRepository`                                                                            | T1         | vip-status、钱包相关既有测试                                    |
| T5  | Done   | 行形状对比：同一行 REST vs 直连 JSON 一致                                                                   | 一次性脚本（scratchpad，不入库）                                                                                                                    | T2–T4      | 输出逐字段一致                                                  |
| T6  | Done   | 全量验证 + 文档同步（ARCHITECTURE 的 Prisma/supabase-js 边界、模块 spec）                                   | `docs/ARCHITECTURE.md`、`.trellis/spec/backend/app/modules/*`                                                                                       | T2–T4      | typecheck、test、lint:complexity、lint:backend-logging          |

## 失败路径核对

- 配置读取异常：单 key/批量 → 发出原 warn 事件并降级为 null / 空 Map；strict → `RuntimeConfigReadError`。
- 偏好、昵称、角色设定、钱包、VIP、标记读取异常或超过 5s → 抛原中文错误；准备阶段整体失败，与现状一致（开轮前失败，不留孤儿行）。
- 调用方 signal 先中止（准备期截止）→ 以 signal.reason 拒绝，与现状一致。
- 残留回复：查询改直连，命中时认领和收尾写入仍走 REST，行为不变。

## Execution Log

- 2026-12-04：规划完成，用户确认第一批范围（settings + dispatch_gate 只读读取）。

## Execution Log

- 2026-12-04：T1–T6 完成。后端测试 211 文件 / 2351 用例通过（改 5 个测试文件的 mock 为 Prisma）；typecheck、lint:complexity、lint:backend-logging、eslint 通过。
- T5：生产数据上 7 类读取（偏好、昵称、角色设定、VIP、标记、钱包、残留回复）REST 与直连 JSON 逐字段一致；用 tsx 直接调用改后的仓库方法走通（空结果、缺 key、非法 uuid 的语义与原来一致）。生产库 database 级 TimeZone=Asia/Shanghai，REST 与直连时间戳都是 +08:00。
