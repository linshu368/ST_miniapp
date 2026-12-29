# 任务分解

1. `packages/backend/src/platform/config.ts`：未设置代理时挂上保活 30s 的全局 `Agent`。
2. `packages/backend/src/features/conversations/turn-control.ts`：新增 `extendFirstTokenDeadline(deadlineMs)`；超时打点改用当前时限。
3. `packages/backend/src/features/conversations/turn-execution.ts`：`onBeforeDispatch` 在 `emitStart()` 前做保底判断，满足条件时延长时限并记 warn 日志。

## 验证

- `pnpm --filter @miniapp/backend typecheck`、`pnpm run lint:backend-logging`、`pnpm lint:complexity`
- 既有测试：`vitest` 跑 conversations 和 generation 目录（turn-control、first-token-fallback、generate 相关）
- 本地脚本：在新的全局 Agent 下 fetch Supabase REST 和 OpenRouter，确认响应正常、`undici:request:create` / `client:sendHeaders` 诊断事件仍然触发（upstream-timing 依赖它们）
- 失败路径（人工推演 + 既有测试覆盖）：
  - 准备阶段正常：不延长，计时器不变
  - 剩余时间小于预留：延长；start 事件带新时限；delta 检查不提前中止
  - 整轮计时器在准备阶段就已到点：`throwIfAborted` 失败，不延长
- 上线后：Grafana `connection_wait` P50/P90、首发 `upstream_error` 中 `network` 的比例对比上线前 24h；Railway 搜 `conversation.first_token.deadline_extended`（正常时段应接近 0 条）
