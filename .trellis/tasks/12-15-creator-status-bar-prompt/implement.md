# Implementation Plan

## 步骤

1. **Shared 状态栏契约与默认提示词**
   - 更新 `packages/shared/src/status-bar/schema.ts`：`items: 25`、`definitionMaxChars: 5000`。
   - 更新 `packages/shared/src/status-bar/parse.ts`：`STATUS_MAX_LINES = 160` 及顶部注释。
   - 新增 `packages/shared/src/status-bar/creator-prompt.ts` 并在 `packages/shared/src/status-bar/index.ts` 导出：`CREATOR_STATUS_BAR_PROMPT_KEY`、`CREATOR_STATUS_BAR_PROMPT_MAX_CHARS`、`CreatorStatusBarPromptSchema`、`DEFAULT_CREATOR_STATUS_BAR_PROMPT`。
   - 同步更新 `packages/shared/src/api/creator-assistant.ts` 与 `packages/backend/src/features/creator-assistant/manual/` 中的状态栏上限文案（12 项 / 3000 字 → 25 项 / 5000 字）。

2. **运营平台配置登记与数据库迁移**
   - 在 `packages/admin-client/src/managedConfigs.charactersAndGrowth.ts` 新增 `creator_status_bar_prompt` 的 `defineManagedConfig` 条目（归属「角色与大厅」分组）。
   - 新增迁移 `packages/shared/migrations/20261215_creator_status_bar_prompt.sql`（在 `admin.managed_config_keys` 幂等登记并自检 `admin.validate_managed_config_value`）。

3. **后端动态读取托管提示词**
   - 在 `packages/backend/src/features/generation/tasks/creator-status-bar-prompts.ts` 重导出 `DEFAULT_CREATOR_STATUS_BAR_PROMPT` 作为 `CREATOR_STATUS_BAR_SYSTEM`，并实现 `resolveCreatorStatusBarSystemPrompt(callerSignal)`（严格读 `CREATOR_STATUS_BAR_PROMPT_KEY`，超时/异常/非法时通过 `observation.emit` 记录降级并回退默认）。
   - 在 `packages/backend/src/features/generation/tasks/creator-status-bar.ts` 的 `produceTemplate`、`describeCreatorStatusBarItem`、`completeCreatorStatusBar` 接入该解析函数，将解析结果传入 `callJson` / `send`。

4. **更新相关既有测试与验证**
   - 补齐 `packages/backend/src/features/generation/tasks/creator-status-bar.test.ts` 对 `runtime-config.js` 的 mock 及运行时提示词读取/回退/非法降级断言；按需在 `packages/shared/src/__tests__/status-bar-consistency.test.ts` 与 `packages/admin/src/lib/configSchemas.test.ts` 核对 25 项 / 5000 字上限与新托管 key 登记。
   - 运行全量受影响验证：
     - `pnpm --filter @miniapp/shared test`
     - `pnpm --filter @miniapp/admin-client test`
     - `pnpm --filter @miniapp/admin test`
     - `pnpm --filter @miniapp/admin-cli test`
     - `pnpm --filter @miniapp/backend exec vitest run src/features/generation/tasks/creator-status-bar.test.ts src/features/creator-assistant/manual-store.test.ts`
     - `pnpm -r typecheck`
     - `pnpm --filter @miniapp/admin build`
     - `pnpm lint:complexity`
     - `pnpm lint:backend-logging`
     - `pnpm lint:migrations`
     - `pnpm lint:db-contract`
     - Trellis 门禁检查（`logging_planning_gate.py`、`surface_policy_gate.py`）

5. **人工验证清单**
   - 迁移上 TEST/生产后，用 `pnpm -s admin config describe creator_status_bar_prompt --json` 与后台网页「角色与大厅 → 状态栏 AI prompt」核对默认值、草稿保存、diff、发布与回滚。
   - 在建卡页与玩家工具箱测试：输入「多给我些详细状态栏信息（18 项左右）」与「简洁一点只要 4 项」，核对生成结果满足意愿且不超 25 项 / 5000 字；测试成熟/成人向虚构角色资料不触发误拒答。
