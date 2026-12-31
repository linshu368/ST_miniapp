# stage2-2026-12-31-free-gemini：阶段 2 免费畅聊默认 Gemini 模型对比（Gemini 3 vs Gemini 3.1）

## 实验背景与契约声明

- **前置状态核对**：`2026-12-10-premium-first5` 与 `2026-12-29-premium-first20` 均已关停下线（PR `#1935` / `#1936`）；免费畅聊候选池当前在架并保上（`pinned = true`）的两款同量级低成本 Gemini 模型为：
  - **Control**：`free-gemini-3-flash-preview`（`Gemini 3 Flash Preview`，Surplus `gemini-3-flash-preview`）
  - **Treatment**：`free-gemini-3-1-flash-lite`（`Gemini 3.1 Flash`，Surplus `gemini-3.1-flash-lite`）
- **实验类型**：正式假设实验（阶段 2）
- **主目标节点**：**节点 2（注册 → 激活）** — 第一次会话聊满 ≥5 轮的人数比例（分母为所有进组的新用户）
- **护栏节点**：**节点 3（激活 → 留存）** — 激活用户在第 1～3 天回来过且累计满 30 轮的比例；同时监控首字时延 TTFT、主模型送达率/降级率、手动切换模型比例、单轮成本及节点 4 付费收入
- **后续衔接**：等两款免费畅聊 Gemini 决出胜者并设为全量默认后，再评估是否恢复前 5 轮付费强模型实验

## 技术改动

1. `packages/shared/src/api/growth-experiments.ts`：新增 `EXP_STAGE2_FREE_GEMINI_20261231_KEY`、`DefaultFreeZoneExperimentParamsSchema` 与初始模板。
2. `packages/backend/src/features/free-zone/default-experiment.ts` & `default-experiment.test.ts`：对尚未手动选过模型且畅聊开放的新用户按 `stage2-2026-12-31-free-gemini` 分桶赋默认畅聊模型，关闭/未命中/异常一律 fail-open 回退 `DEFAULT_FREE_ZONE_MODEL_ID`。
3. `packages/backend/src/features/free-zone/selection.ts` & `packages/backend/src/features/generation/resolve-model.ts`：目录首次读取与首轮生成共用同一默认模型解析入口，避免顶栏目录写回覆盖实验分组；Web 游客与作者试聊保持原基准模型不进实验。
4. `docs/experiments/running.md`：按实验规范登记 `stage2-2026-12-31-free-gemini` 并备注同日变更。
