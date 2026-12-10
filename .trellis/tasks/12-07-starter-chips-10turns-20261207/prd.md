# 2026-12-07-starter-chips：全量破冰词（前 3 轮 vs 前 10 轮）

## 背景

`2026-12-03-first-chat` 已验证 1A 聊天内破冰胶囊显著提升进房后破冰率（`83.5% → 91.3%`，`+7.8 pp`，`p = 0.038`，连续 5 天正向）。因此不再对 50% 新用户隐藏破冰词，直接将前 3 轮破冰词作为全量新用户默认基线，并以 `2026-12-07-starter-chips` 对比：

- **Control**：`max_starter_turns: 3, quick_card_count: 0`
- **Treatment**：`max_starter_turns: 10, quick_card_count: 0`

## 技术改动

1. `packages/shared/src/api/growth-experiments.ts`：`FirstChatExperimentParamsSchema.max_starter_turns` 上限 `5 → 20`；更新模板默认参数。
2. `packages/shared/src/api/settings.ts`：`UserOnboardingSchema.max_starter_turns` 上限 `5 → 20`，`StarterChipsRequestSchema.turn_index` 上限 `5 → 30`。
3. `packages/backend/src/features/growth/first-chat-experiment.ts`：符合新手条件的用户默认 `mode = 'icebreaker'`（3 轮基准），仅显式配置 `baseline` 时关闭。
4. `packages/frontend/src/stores/onboarding-store.ts`：`parseGuideProgress` 允许 `maxStarterTurns` 最高 `20`。

## 验收标准

- 前后端单测与全量 typecheck 通过
- 线上验证 `max_starter_turns: 10` 可正常下发、持久化及在第 4–10 轮请求 `/api/v1/users/onboarding/starter-chips`

## 实验收口记录（2026-12-10）

- **实验分类**：`探索`（跑满约 3 天，样本 Control 186 / Treatment 206）
- **核心结果**：
  - 节点 2 激活（首会话 ≥5 轮）：表面 `23.1% → 28.2%` 但实验组进房前随机高 7pp；按进房后口径 `45.3% → 48.3%`（p=0.65，不显著），且目标推动的 `≥10 轮` 无变化（`29.0% vs 28.6%`）、`≥30 轮` 略降（`21.5% → 18.9%`）。
  - 节点 3 留存（护栏）：`15.5% → 11.5%`，D1 次留 `16.1% → 11.5%`（偏负预警）。
- **下游检查结果**：`待观察(样本不足)`（带偏负预警；未放量，回退对照组）
- **决策与动作**：2026-12-10 10:59 已关闭生产配置（`growth_experiments` v12），全量保留「前 3 轮破冰词」基线。
- **沉淀新假设**：破冰词只适合帮用户起步（≤3 轮），后续挂快捷按钮反而可能打断代入感；节点 2 下一轮转测「前 5 轮静默升级强模型」（`2026-12-10-premium-first5`）。
