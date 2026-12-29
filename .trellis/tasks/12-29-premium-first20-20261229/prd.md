# 2026-12-29-premium-first20：阶段 3 静默强模型延长至前 20 轮实验

## 目标与契约

- **实验类型**：正式实验
- **主目标节点**：阶段 3（72h 沉浸率 = 注册后 72 小时内累计成功对话 ≥30 轮）
- **过程指纹**：单卡聊满 20 轮比例、`5 轮 → 20 轮 → 30 轮` 留存转化率
- **相邻护栏节点**：阶段 4（付费 / ARPU），以及 `ops.llm_calls` 中 `candidate_id = 'exp-premium-first20'` 的单用户模型成本
- **核心假设**：现行 `premium-first5` 在第 6 轮切回免费模型时存在明显流失断层（未沉浸激活用户中 44% 停在 5–9 轮）；将静默强模型（Gemini 3 Flash）护航从前 5 轮延长至前 20 轮，可跨过首卡剧情建立期并拉高 72h 沉浸率。

## 实现范围

1. `packages/shared/src/api/growth-experiments.ts`：新增 `EXP_PREMIUM_FIRST20_20261229_KEY = '2026-12-29-premium-first20'` 与 `EXP_PREMIUM_FIRST20_CANDIDATE_ID = 'exp-premium-first20'`。
2. `packages/backend/src/features/free-zone/premium-first5-experiment.ts`：优先解析 `2026-12-29-premium-first20`（对照组 `max_turns=5`，实验组 `max_turns=20` 且记账 `candidateId='exp-premium-first20'`）；未命中 `eligible_since` 的存量今日新用户或实验关闭时平滑回退 `2026-12-10-premium-first5` 全量 5 轮基线，零中断。
3. `packages/backend/src/features/free-zone/premium-first5-experiment.test.ts`：补充 `first20` 优先解析、20 轮上限及存量回退单测。

## 验收标准

- `vitest` 单测、`pnpm --filter @miniapp/shared typecheck`、`pnpm --filter @miniapp/backend typecheck`、`pnpm lint:complexity`、`pnpm lint:backend-logging` 全部通过。
