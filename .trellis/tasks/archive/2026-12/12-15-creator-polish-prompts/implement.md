# Implementation Plan

1. **Shared 契约与默认提示词**
   - 新增 `packages/shared/src/api/creator-polish-prompts.ts` 并从 `packages/shared/src/index.ts` 导出。
   - 定义 `creator_polish_background_prompt` 与 `creator_polish_opening_prompt` 的 key、20000 字上限 Schema 与强化纯虚构创作环境声明后的完整默认 System Prompt。
2. **运营平台配置登记与迁移**
   - 在 `packages/admin-client/src/managedConfigs.charactersAndGrowth.ts` 的「角色与大厅」分组新增两条 `defineManagedConfig`。
   - 新增迁移 `packages/shared/migrations/20261215_creator_polish_prompts.sql`。
3. **后端动态读取接入**
   - 更新 `packages/backend/src/features/generation/tasks/creator-polish-prompts.ts`（新增 `resolveCreatorPolishSystemPrompt`、`buildPolishMessages` 支持传入 `systemPrompt`）。
   - 更新 `packages/backend/src/features/generation/tasks/creator-polish.ts` 并行解析提示词并喂给首发与兜底模型。
4. **测试与全量校验**
   - 更新 `creator-polish.test.ts`、`creator-tools-contracts.test.ts` 与 `configSchemas.test.ts`，覆盖已发布命中、未发布默认、读库报错与空白文本降级。
   - 运行全量单测、`pnpm -r typecheck`、`pnpm --filter @miniapp/admin build`、`pnpm lint:complexity`、`pnpm lint:backend-logging`、`pnpm lint:migrations`、`pnpm lint:db-contract`、`prettier --check` 及 Trellis 门禁。
