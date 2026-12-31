# 实验收口：下线 `2026-12-29-premium-first20` 与 `2026-12-10-premium-first5`

## 背景与结论

- **成本止损**：`2026-12-31` 单日新用户模型总成本 \$22.42 中，`exp-premium-first20`（\$11.41，50.9%）与 `exp-premium-first5`（\$4.13，18.4%）合计占比 **69.3%**（Gemini 3 Flash 付费线路单次调用成本约为普通免费畅聊线路的 38 倍）。
- **实验表现**：
  - `2026-12-29-premium-first20`（214 对 180 人）：强模型单人成本从 ¥0.26 涨至 ¥0.81，累计聊满 20 轮 46.7% 对 46.1%，未见拉升。
  - `2026-12-10-premium-first5`（12-14 03:40 放量前干净对半窗口 78 对 82 人）：72h 聊满 5 轮 71.8% 对 69.5%、聊满 30 轮 47.4% 对 46.3%，看不出差别；14 天付费 6 人对 1 人。
- **决策（方案 B）**：两项实验一并下线，新用户免费畅聊全程回归普通免费畅聊线路。

## 收口改动范围

1. 线上配置已先把 `2026-12-29-premium-first20` 与 `2026-12-10-premium-first5` 设为 `enabled: false` 止血；代码发布上线后再从 `growth_experiments` 删除这两个 key。
2. 删除 `packages/backend/src/features/free-zone/premium-first5-experiment.ts` 与 `.test.ts`，移除 `resolve-model.ts` 调用点与 `packages/shared/src/api/growth-experiments.ts` 契约定义。
3. 从 `docs/experiments/running.md` 移除两项实验，按 `metrics.sql` 标准口径归档至 `docs/experiments/cards.md` 并执行 `pnpm exp:compact` / `pnpm exp:check`。
