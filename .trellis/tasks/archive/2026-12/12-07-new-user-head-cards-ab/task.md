# Task Breakdown

## Tasks

| ID  | Status | Task                                                                   | Files / Scope                                                                          | Depends On | Verification                                      |
| --- | ------ | ---------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------- |
| T1  | Done   | 补齐 shared 契约 `NewUserHeadCardsExperimentParamsSchema` 与持久轨常量 | `packages/shared/src/api/growth-experiments.ts`                                        | -          | `pnpm --filter @miniapp/shared typecheck && test` |
| T2  | Done   | 实现后端自动发现、槽位合成纯函数与 recommendation 接入                 | `packages/backend/src/features/lobby/new-user-head-experiment.ts`, `recommendation.ts` | T1         | `vitest new-user-head-experiment.test.ts`         |
| T3  | Done   | 更新 A/B 实验 SOP 文档记录持久首屏卡轨用法                             | `docs/ab-experiments-sop.md`                                                           | T2         | 文档审阅                                          |
| T4  | Doing  | 运行全仓 typecheck、lint 门禁与单测并提交 PR 合入 dev/main             | 全仓                                                                                   | T1-T3      | CI Quality Gate 全绿                              |
