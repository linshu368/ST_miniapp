# 实验二：新用户 36h 试用期默认畅聊模型（`exp_default_free_zone`）

## 背景

2026-11-19 ~ 11-30 生产数据核查发现：

- 目前 `llm_model_catalog.default_model_id` 为付费轻量档 `Gemini 3 Flash`（15 星尘/轮），导致 **86.4%** 的新用户首轮就在消耗星尘，只有 **13.6%** 主动切到免费畅聊区；
- 同期实测：用上免费区 + 付费模型的混用用户付费率高达 **10.34%**（20 轮率 85.1%），而纯用扣费模型、未碰免费区的用户 20 轮率仅 **15.3%**、付费率 **1.66%**；
- 实验一（`exp_new_user_bonus`，注册 60 + 签到 20）已在生产开启 50/50。配合实验二让新用户 36h 试用期内默认起手走畅聊免费模型，可与实验一形成 2×2 正交对比，验证「免费畅聊孵资产 → 36h 到期切付费 + 60 币薄余粮 → 促成交」完整闭环。

## 需求（用户 11-30 拍板：方案 A）

- 复用已有 A/B 底子（`growth_experiments` + `analytics.resolve_experiment_config`），无需新增数据库迁移；
- 实验 Key：`exp_default_free_zone`（不带日期）；
- 仅在用户**尚未有持久化模型选择**（`selected_model_id === null`）时触发分桶并冻结入组：
  - `control`：保持现状（默认付费 `Gemini 3 Flash`，15 星尘/轮）；
  - `treatment`：36h 畅聊试用期内默认起手选中 `free-gemini-3-flash-preview`（支持在 `growth_experiments.exp_default_free_zone.params.treatment.default_free_model_id` 配置，缺省或下架时自动走既有畅聊降级链回退其他在架免费模型或付费默认模型）；
  - 用户一旦手动切过模型（`selected_model_id !== null`），不再覆盖其选择；36h 试用期结束后由既有 `settleFreeZoneSelection` 自动切回付费默认模型并触发 `trial_ended` VIP 弹窗；
- 上线后立即开启 50/50（`eligible_since` 设为上线时间，老用户零影响），并在 Grafana 看板 `st-growth-ab-experiments` 新增 2×2 交叉对比面板同时观察实验一与实验二。

## 验收标准

- 新增单测覆盖：`selected_model_id !== null` 不调用实验、`control` 不改默认、`treatment` 返回 `free-gemini-3-flash-preview`、非法/非 `free-` 模型 ID 安全降级 `null`；
- 全仓 `pnpm -r typecheck`、后端单测、Trellis 三项门禁全部通过；
- 合入 `dev` → 发布 `main` → Railway 生产部署 `SUCCESS` → 发布 `growth_experiments` 生产配置（同时保留实验一 + 开启实验二 50/50）→ Grafana 新增 2×2 交叉对比面板。
