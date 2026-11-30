# Technical Design — 实验二 `exp_default_free_zone`

## 1. 复用底子与零迁移接入

完全复用实验一建立的通用底子（无 DB 迁移、无前端改动）：

- 配置托管：`app_core.runtime_config['growth_experiments']` 新增 `exp_default_free_zone` 键；
- 分桶冻结：`packages/backend/src/platform/experiments.ts` → `analytics.resolve_experiment_config(userId, 'exp_default_free_zone', true)`；
- 看数视图：`analytics.experiment_user_outcomes` 自动收录 `exp_default_free_zone`，Grafana 看板 `st-growth-ab-experiments` 顶部下拉自动可见，并追加 2×2 交叉表（`exp_new_user_bonus × exp_default_free_zone`）。

## 2. 接入点（仅 2 处，统一经 `resolveExperimentDefaultFreeModelId`）

新建独立一次性小模块 `packages/backend/src/features/free-zone/default-experiment.ts`（带 `[EXP: exp_default_free_zone]` 标记，跑完可整体删除）：

- 输入：`(userId: string, persistedModelId: string | null)`；
- 当 `persistedModelId !== null` 时直接返回 `null`（0 RPC 开销，绝不干扰老用户或已手动切模型的用户）；
- 当 `persistedModelId === null` 时调用 `resolveExperiment(userId, EXP_DEFAULT_FREE_ZONE_KEY, DefaultFreeZoneExperimentParamsSchema, { persist: true })`；
- 若 `variant === 'treatment'` 且 `params.default_free_model_id` 满足 `isFreeZoneModelId(...)`，返回该模型 ID；否则返回 `null`。

接入两个入口，保证目录展示与首轮生成 100% 一致：

1. **`packages/backend/src/routes/models.ts` (`GET /api/v1/models/config`)**：
   - 将 `initialFreeModelId = await resolveExperimentDefaultFreeModelId(dbUser.id, userSettings.selected_model_id)` 传入 `resolveCatalogFreeZone({ settingsModelId: userSettings.selected_model_id ?? initialFreeModelId, ... })`；
   - 既有逻辑 `if (userSettings.selected_model_id !== selectedModel.id)` 自动持久化选中结果（`treatment` 持久化 `free-gemini-3-flash-preview`，`control` 持久化付费默认模型）。
2. **`packages/backend/src/features/generation/resolve-model.ts` (`resolveFreeZoneTurn`)**：
   - 覆盖极端竞态：若新用户在目录接口持久化完成前先发了第 1 轮消息（`input.persistedModelId === null`），同样调用 `resolveExperimentDefaultFreeModelId(input.userId, input.persistedModelId)` 传入 `settleFreeZoneSelection`；
   - 若成功落在免费模型，尝试 `correctSelectedModelId` 写回（best-effort，不阻断本轮）。

## 3. 边界与安全兜底

- **36h 到期自动切换**：由于 `selected_model_id` 已持久化为 `free-gemini-3-flash-preview`，36h 到期后 `settleFreeZoneSelection` 自动判定 `open = false`、替换回 `catalog.default_model_id`（付费 15 币）并写回，无缝衔接现有 `trial_ended` VIP 弹窗。
- **目标模型临时下架**：`settleFreeZoneSelection` 已有「同系列 → 随机在架免费模型 → 付费默认模型」降级链，不会导致开聊失败。
- **紧急止损**：运营后台将 `growth_experiments.exp_default_free_zone.enabled` 置为 `false`，秒级停止新用户进入实验组。
