# 设计文档：全量新用户默认畅聊 + `2026-12-03` 默认模型对比实验

## 核心改动

1. **`packages/shared/src/api/growth-experiments.ts`**
   - 新增常量 `DEFAULT_FREE_ZONE_MODEL_ID = 'free-gemini-3-flash-preview'`；
   - 新增实验 key `EXP_FREE_ZONE_MODEL_20261203_KEY = '2026-12-03'`（复用 `DefaultFreeZoneExperimentParamsSchema`）；
   - 更新 `INITIAL_GROWTH_EXPERIMENTS_CONFIG` 模板包含 `2026-12-03`（`control: free-gemini-3-flash-preview`，`treatment: free-deepseek-v4-1-flash-1017`）。

2. **`packages/backend/src/features/free-zone/default-experiment.ts`**
   - 升级为 `resolveDefaultFreeModelId(userId, persistedModelId, open, resolver?)`（同时保留向后兼容或更新两处调用方）：
     - 若 `persistedModelId !== null` 或 `!open`：直接返回 `null`（0 RPC 调用，确保已选模型用户和畅聊未开放的老用户零开销、零误替换日志）；
     - 否则调用 `resolveExperiment(userId, '2026-12-03', DefaultFreeZoneExperimentParamsSchema, { persist: true })`；
     - 不论 `control` 还是 `treatment`，只要 `resolved.params.default_free_model_id` 是合法畅聊模型 ID（`isFreeZoneModelId`），直接返回该 ID；
     - 若实验未开启、用户不满足 `eligible_since`、RPC 异常或参数不合法，兜底返回 `DEFAULT_FREE_ZONE_MODEL_ID`（`free-gemini-3-flash-preview`），保证 100% 畅聊开放的新用户默认进入畅聊。

3. **`packages/backend/src/features/free-zone/selection.ts` 与 `packages/backend/src/features/generation/resolve-model.ts`**
   - `resolveCatalogFreeZone`：先按现有逻辑拿到 `snapshot` 与 `facts` 计算 `view` 与 `open = snapshot !== null && isUsable(view)`，再调用 `resolveDefaultFreeModelId(userId, settingsModelId, open)` 决定 `effectiveModelId`，随后交由 `settleFreeZoneSelection` 完成在架校验与自动兜底；
   - 新增小辅助函数 `isFreeZoneOpenForSelection` 供 `resolveFreeZoneTurn` 复用（仅在 `persistedModelId === null` 时计算，且复用 memoized `loadFacts`，不重复查库），避免 `resolve-model.ts` 增加复杂度。
   - 保持 `routes/models.ts` 零改动，不触及函数行数限制。
