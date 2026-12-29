# Task Breakdown

## Status Legend

- Todo: not started
- Doing: currently in progress
- Done: completed and verified
- Blocked: waiting on external input
- Skipped: intentionally skipped with a recorded reason

## Tasks

| ID  | Status | Task                                                                         | Files / Scope                                                                                | Depends On | Verification                                                                               |
| --- | ------ | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------ |
| T1  | Done   | shared：`key_slot_buckets` 字段与校验（catalog-key-slots.ts）、`pickKeySlot` | packages/shared/src/api/\*                                                                   | -          | shared typecheck + vitest 423 通过                                                         |
| T2  | Done   | admin-client 编辑 schema 保留字段                                            | packages/admin-client/src/configSchemas.ts（+ 既有 keySlot 用例）                            | T1         | admin-client vitest 22 通过                                                                |
| T3  | Done   | 后端两处目录解析按分桶抽 key；st_chat_turns 加 key_slot 标签                 | resolve-model.ts、free-zone/resolved-model.ts、turn-outcome.ts、engineering-observability.ts | T1         | backend typecheck；generation/free-zone/lib 763 用例通过；全量仅 Docker 集成用例本机跑不了 |
| T4  | Todo   | 部署后发布目录：lite 设 `["default","secondary"]`（先给用户看 diff）         | 运营配置                                                                                     | T3 上线    | key_slot 两值各约一半、两把 key 平台日志都有 lite                                          |
| T5  | Todo   | 24h 后按 key_slot 对比首发超时，核对 channel_info                            | Grafana + 平台日志                                                                           | T4         | 报告                                                                                       |

## Execution Log

- 2026-12-07：T1–T3 完成；complexity/backend-logging 通过。
