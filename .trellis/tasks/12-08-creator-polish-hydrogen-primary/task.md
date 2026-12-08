# 任务分解

1. [x] `creator-polish-prompts.ts`：`MODEL_ID` 改为 `gemini-4-hydrogen`，注明审核共用风险。
2. [x] `creator-polish.ts`：首发改走 Surplus（`resolveProviderUpstream('surplus')`、`surplusRouteBody/Headers` 下发 `provider_order`、`reasoning.effort: low`）。
3. [x] `creator-polish-race.ts`：首发等待 20s、兜底 15s。
4. [x] `creator-polish.test.ts`：模型名、Surplus 请求体（provider_order、reasoning）、20s 计时用例。
5. [x] 验证：backend typecheck、`vitest run src/features/generation/creator-polish.test.ts`、`pnpm lint:complexity`、`pnpm lint:backend-logging`、CI eslint。
