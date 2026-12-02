# Task Breakdown

| ID  | Status | Task                                                       | Files / Scope                     | Verification                                       |
| --- | ------ | ---------------------------------------------------------- | --------------------------------- | -------------------------------------------------- |
| T1  | Done   | chat_turn_costs 加 platform、refresh 函数写 platform、回填 | `20261127_chat_cost_platform.sql` | `scripts/test-chat-cost-rollups-migration.sh` PASS |
| T2  | Done   | st-chat-cost 看板按平台分                                  | `docs/grafana/st-chat-cost.json`  | 生产 v9，面板查询实跑                              |
| T3  | Done   | PR → dev → TEST/生产迁移 → main                            | #1276、#1278                      | 生产 69,907 行 platform 无 unknown                 |

## Execution Log

- 11-30 #1276 合 dev；TEST、生产迁移成功；看板 v9；发布 #1278。
