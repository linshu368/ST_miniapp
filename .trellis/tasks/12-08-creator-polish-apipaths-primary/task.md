# 任务分解

1. [x] `creator-polish-prompts.ts`：`MODEL_ID` 改为 `gemini-4-hydrogen-low`，注释改为 apipaths。
2. [x] `creator-polish.ts`：首发改走 apipaths（`resolveProviderUpstream('apipaths', MODEL_ID, 'secondary')`），去掉 Surplus 派单参数与 `reasoning.effort`。
3. [x] `creator-polish-race.ts`：只更新时限注释（20s/15s 不变）。
4. [x] `creator-polish.test.ts`：首发断言改为 apipaths + secondary key、请求体不带思考与派单参数。
5. [x] 验证：backend typecheck、`vitest run src/features/generation/creator-polish.test.ts`、`pnpm lint:complexity`、`pnpm lint:backend-logging`、CI eslint、prettier。
