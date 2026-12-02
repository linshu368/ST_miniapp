# Task Breakdown

## Status Legend

- Todo: not started
- Doing: currently in progress
- Done: completed and verified
- Blocked: waiting on external input
- Skipped: intentionally skipped with a recorded reason

## Tasks

| ID  | Status | Task                                                                    | Files / Scope                                          | Depends On | Verification                                                                       |
| --- | ------ | ----------------------------------------------------------------------- | ------------------------------------------------------ | ---------- | ---------------------------------------------------------------------------------- |
| T1  | Todo   | Surplus 代表 attempt 的行 2 小时后仍没成本 → 按请求号补查               | `call-cost-rules.ts` + 现有测试                        | -          | `pnpm --filter backend test -- call-cost-rules`                                    |
| T2  | Todo   | Surplus 请求记录返回金额 + 供应商，写 `provider_name`，每轮上限 120     | `surplus-call-costs.ts` + 现有测试                     | -          | `pnpm --filter backend test -- surplus-call-costs`                                 |
| T3  | Todo   | OpenRouter 生成记录写 `provider_name`；汇总日志 `provider_filled_count` | `call-costs.ts`                                        | T2         | backend typecheck、`pnpm lint:backend-logging`                                     |
| T4  | Todo   | 视图加列迁移 + README + registry note                                   | `packages/shared/migrations/`、`docs/db/registry.yaml` | -          | `pnpm lint:db-contract`；TEST 执行后 inspect 列与授权                              |
| T5  | Todo   | PR → 合 dev → TEST 迁移 → 生产迁移 → 发布后端 → 同步回 dev              | GitHub Actions、Railway                                | T1–T4      | Quality Gate；Railway 部署成功；`llm.call_costs_done` 出现 `provider_filled_count` |
| T6  | Todo   | 看板 `st-chat-fallback` 加供应商面板，1 小时后核对填充率                | Grafana                                                | T5         | 只读聚合填充率达验收线                                                             |

## Execution Log

- 2026-12-02：规划完成，待用户确认
