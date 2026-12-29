# Task Breakdown

## Status Legend

- Todo: not started
- Doing: currently in progress
- Done: completed and verified
- Blocked: waiting on external input
- Skipped: intentionally skipped with a recorded reason

## Tasks

| ID  | Status | Task                                                                                            | Files / Scope                                                              | Depends On | Verification                                                          |
| --- | ------ | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ---------- | --------------------------------------------------------------------- |
| T1  | Done   | 竞速核心：apipaths 首发输给兜底转影子（不挂本轮信号、照旧记 race_lost、60s 上限、只认用户停止） | first-token-fallback.ts                                                    | -          | 3 个新增回归用例 + 原 57 个                                           |
| T2  | Done   | 影子读流判定与指标/日志                                                                         | shadow-primary.ts、lib/engineering-observability.ts（durationEngineering） | T1         | backend typecheck、logging guard                                      |
| T3  | Done   | dispatch 只对 apipaths 首发接上影子                                                             | generation-dispatch.ts                                                     | T2         | generation 测试 609 通过；全量 2402 通过（Docker 集成用例本机跑不了） |
| T4  | Todo   | 上线后核对指标样本、pino 事件、平台日志计费与 429                                               | Grafana / Railway / apipaths 日志                                          | T3 上线    | st_chat_shadow_primaries 有样本、primary_outcome 口径不变             |

## Execution Log

- 2026-12-07：T1–T3 完成；complexity、backend-logging 通过。
