# Task Breakdown

| ID  | Status | Task                                                      | Files / Scope                                                                                                                                                                    | Verification                                                                        |
| --- | ------ | --------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| T1  | Done   | 通用 A/B 迁移 + 实验一 DB 钩子 + Grafana 视图 + PG17 测试 | `packages/shared/migrations/20261130_growth_experiments_ab.sql`, `scripts/test-growth-experiments-migration.sh`, `docs/db/registry.yaml`, `packages/shared/migrations/README.md` | `bash scripts/test-growth-experiments-migration.sh` PASS；`lint:db-contract` 0 警告 |
| T2  | Done   | Shared 契约 + Backend 通用解析模块 + 签到预览并行接入     | `packages/shared/src/api/growth-experiments.ts`, `packages/backend/src/platform/experiments.ts`, `packages/backend/src/infrastructure/repositories/wallet-checkin.ts`            | `experiments.test.ts` PASS；`pnpm -r typecheck` PASS                                |
| T3  | Done   | Admin 托管配置注册与编辑器 + CLI 覆盖验证                 | `packages/admin-client/src/configSchemas.ts`, `configMetadata.ts`, `menu.ts`, `packages/admin/src/components/GrowthExperimentsConfigEditor.tsx`, `dedicatedConfigEditors.tsx`    | `admin-cli test` / `admin test` / `admin build` PASS                                |
| T4  | Done   | 编写可复用 A/B + Grafana SOP 与补齐 Trellis 规划门禁      | `docs/ab-experiments-sop.md`, `.trellis/tasks/11-30-growth-experiments-bonus-ab/*`                                                                                               | 三项 Trellis 门禁脚本 + `task.py start` 校验通过                                    |

## Execution Log

- 11-30：拉独立 worktree `growth-experiments-bonus-ab`（基于 `origin/dev`），完成复用底子 + 实验一 `exp_new_user_bonus` + SOP 编写并通过 PG17、单测、typecheck 与全部 lint 检查；按用户提醒补齐 Trellis 任务规划、三项门禁（`module_impact` / `mobile_performance` / `logging_integration`）及 `wallet-checkin.ts` `Promise.all` 并行优化。
