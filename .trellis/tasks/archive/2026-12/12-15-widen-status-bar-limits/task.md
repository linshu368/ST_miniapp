# 任务分解：放宽状态栏 25 项上限配套的数据库字节约束与状态模型输出上限

- [x] 核查生产库 `pg_constraint` 实际定义、表规模与上下游代码边界
- [x] 编写迁移 `packages/shared/migrations/20261215_status_bar_25_limits_alignment.sql`
- [x] 更新 `parse.ts`（`STATUS_MAX_LINES = 240`）与 `status-bar-model.ts`（`MAX_OUTPUT_TOKENS = 6_000`）及既有单测
- [x] 运行本地静态检查、单测与全量 typecheck
- [ ] 执行远端迁移（TEST → Production）并发布代码上线核验
