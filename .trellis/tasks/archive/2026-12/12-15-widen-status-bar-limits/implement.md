# 执行与验证计划

## 实施步骤

1. 新增迁移 `packages/shared/migrations/20261215_status_bar_25_limits_alignment.sql`：
   - 事务 1：前置核对 `app_core.characters`、`app_core.user_character_preferences`、`experience.chat_status_snapshots` 三处约束形状；幂等替换为 `65536` / `65536` / `16000`（`NOT VALID`）。
   - 事务 2：`VALIDATE CONSTRAINT` 并校验 `convalidated = true` 与表达式文本。
2. 更新 `packages/shared/src/status-bar/parse.ts`：`STATUS_MAX_LINES` 从 `160` 提升至 `240`，并在 `packages/shared/src/__tests__/status-bar-consistency.test.ts` 增加 25 项 × 3 重复组（>160 行）完整解析不截断与 >16KB 合法模板对账断言。
3. 更新 `packages/backend/src/features/generation/tasks/status-bar-model.ts`：`MAX_OUTPUT_TOKENS` 从 `3_000` 提升至 `6_000`，并在 `status-bar-model.test.ts` 校验主通道与兜底通道请求体 `max_tokens: 6000` 及 `finish_reason: 'length'` 仍归类为 `truncated`。

## 验证命令（含正常与失败路径）

- `pnpm lint:migrations && pnpm lint:db-contract && pnpm lint:legacy`
- `pnpm --filter @miniapp/shared test`（覆盖 >160 行多重复组解析与 25 项满配模板校验）
- `DATABASE_URL=postgresql://test:test@127.0.0.1:5432/test pnpm --filter @miniapp/backend exec vitest run src/features/generation/tasks/status-bar-model.test.ts`（覆盖主/兜底 `max_tokens: 6000` 及 `length -> truncated` 失败路径）
- `pnpm -r typecheck && pnpm lint:backend-logging && pnpm lint:complexity`
- 远端迁移：通过 `.github/workflows/db-migrate.yml` 先执行 `test` 环境并核验，再在用户授权下执行 `production` 并用只读 catalog 查询确认三处约束 `convalidated = true`。
