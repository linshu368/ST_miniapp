# 2026-12-10-premium-first5：新用户前 5 轮静默升级强模型实验

## 实验契约声明

- **实验类型**：正式假设实验
- **主目标节点**：**节点 2（注册 → 激活）** — 注册后首次会话内完成真实对话 ≥5 轮（激活率）
- **护栏节点**：**节点 3（激活 → 留存）** — 激活用户在 D1–D3 内再次回来且累计 ≥30 轮（重点观察第 6 轮静默切回免费模型后是否存在陡降流失，以及单用户实验成本）
- **实验假设**：新用户在畅聊通道的前 5 轮真实 AI 回复（按账号累计，不限角色/会话）静默升级为付费版 Gemini 3 Flash（`model-1795058193548-6`，OpenRouter `google/gemini-3-flash-preview`），第 6 轮起静默回到免费畅聊（DeepSeek V4.1 Flash 1017），全程 0 扣费、前端无任何提示，可显著提升节点 2 激活率且不恶化节点 3 留存。
- **对照组（Control）**：`enabled: false`，维持全量畅聊基线（`free-deepseek-v4-1-flash-1017`）
- **实验组（Treatment）**：`enabled: true, max_turns: 5, paid_model_id: "model-1795058193548-6"`
- **下游检查结果（实验结束时填写）**：待观察（取值：`无恶化 / 待观察(样本不足) / 恶化`；放量前提为 `无恶化`）

## 技术改动

1. `packages/shared/src/api/growth-experiments.ts`：新增 `EXP_PREMIUM_FIRST5_20261210_KEY`、`EXP_PREMIUM_FIRST5_CANDIDATE_ID`、`PremiumFirst5ExperimentParamsSchema` 与初始模板。
2. `packages/backend/src/features/free-zone/premium-first5-experiment.ts`：
   - 在畅聊轮次解析（`resolveFreeZoneTurn`）确认畅聊可用后执行实验分桶（Control 与 Treatment 在同一触发点入组，避免 SRM）；
   - Treatment 用户按 `experience.chat_history`（`user_id = $1 AND status = 'success' LIMIT max_turns`）统计账号已完成成功回复数，`< max_turns` 时返回付费目录目标模型；
   - 计费上下文保留 `freeZone: { candidateId: 'exp-premium-first5', originalCredits }`（0 扣星尘、免余额预检、`ops.llm_calls` 独立记账）与原免费模型的 `modelDisplayName`（消费记录与前端零暴露）；
   - `firstTokenPolicy.fallback` 沿用畅聊免费兜底，付费模型超时或出错时自动回落免费模型；任何查询/配置异常 fail-open 回落免费模型。
3. `packages/backend/src/features/generation/resolve-model.ts`：在 `resolveFreeZoneTurn` 接入 `applyPremiumFirst5Experiment`。

## 验收标准

- 单元测试覆盖 Control/未命中、Treatment 前 5 轮、第 6 轮切回、目录模型禁用 fail-open、DB 计数超时/报错 fail-open、0 扣费与兜底保留
- `pnpm typecheck` 与后端/共享包单测全部通过
- 合入 `dev` → `main` 部署后，生产开启 50/50 分流并验证配置生效
