# 设计文档：`2026-12-03-trial-72h`（72h vs 36h 畅聊试用时长实验）

## 改动清单

1. `packages/shared/src/api/growth-experiments.ts`
   - 新增 `EXP_TRIAL_HOURS_20261203_KEY = '2026-12-03-trial-72h'`、`TrialHoursExperimentParamsSchema`（`trial_hours: int 1..720`）及模板条目。
2. `packages/backend/src/features/free-zone/access.ts`
   - `FreeZoneAccessFacts` 新增可选字段 `trialHoursOverride?: number | null`；
   - 新增纯辅助函数 `effectiveTrialHours(access, facts)`，统一用于 `readTimeline` 的 `trialEnd` 与 `evaluateFreeZoneAccess` 的 `publicAccess.trial_hours`。
3. `packages/backend/src/features/free-zone/trial-hours-experiment.ts`
   - 导出 `resolveTrialHoursOverride(userId, createdAt, options?)`：
     - 若 `createdAt` 为空、格式非法、或距今超过 14 天（超过最大 72h 试用 + 7 天 `recentlyEnded` 窗口）→ 直接返回 `null`（0 RPC）；
     - 否则调用 `resolveExperiment(userId, '2026-12-03-trial-72h', TrialHoursExperimentParamsSchema, { persist: true })`，返回 `resolved?.params.trial_hours ?? null`；
     - 内部 try/catch 兜底，永不抛错。
4. 透传全部 3 处畅聊权限判定入口：
   - `packages/backend/src/features/free-zone/access-facts.ts`（覆盖 `/api/v1/models/config`、`/api/v1/models/select`、`resolveModelForUser`）：已知 `createdAt` 时在同一个 `Promise.all` 中并行解析；
   - `packages/backend/src/routes/growth-prompts.ts`（`readPromptFacts`）：在 `Promise.all` 中并行解析并传入 `facts.trialHoursOverride`，保证 72h 组不会在 36h 被提前弹 `trial_ended`；
   - `packages/backend/src/features/community/free-chat.ts`（`grantCommunityFreeChat`）：传入 `facts.trialHoursOverride`，保证 72h 组进群奖励从 72h 后顺延而不是从 36h 截断。
