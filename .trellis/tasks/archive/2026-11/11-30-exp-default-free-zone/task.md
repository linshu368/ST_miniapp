# Task Breakdown

| ID  | Status  | Task                                                             | Files / Scope                                                                                                                                                                                          | Verification                                                               |
| --- | ------- | ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| T1  | Done    | Trellis 规划与三项门禁声明                                       | `.trellis/tasks/11-30-exp-default-free-zone/*`                                                                                                                                                         | `logging_planning_gate` / `mobile_performance_gate` / `task.py start` PASS |
| T2  | Done    | Shared 参数契约 + Backend 默认畅聊实验解析与接入 + 单测          | `packages/shared/src/api/growth-experiments.ts`, `packages/backend/src/features/free-zone/default-experiment.ts`, `default-experiment.test.ts`, `selection.ts`, `features/generation/resolve-model.ts` | `vitest` + `typecheck` + 全部 lint PASS                                    |
| T3  | Pending | PR → dev → release/main → 生产发布 + 开启配置 + Grafana 2×2 面板 | PR + `app_core.runtime_config` + `st-growth-ab-experiments`                                                                                                                                            | Railway SUCCESS + 回读验证 + Grafana 面板就绪                              |

## Execution Log

- 11-30：按 Trellis Phase 1 建立任务目录并拉取 `GET /api/v1/models/config` 近 7 天生产 P95 基线（481ms）。
