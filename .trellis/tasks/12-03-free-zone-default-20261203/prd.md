# 2026-12-03：新用户全量默认畅聊 & Gemini/DeepSeek 默认模型对比实验

## 背景

`exp_default_free_zone`（2026-11-30 14:25 上线，截至 2026-12-03 10:25 累计 306 名曝光用户）已得出显著结论：

- 沉浸率（>=20 轮且 >=2 天）：`treatment` **18.2%** vs `control` **8.6%**（+9.6 pp / 2.1×，$p = 0.013$ 统计显著），连续 3 天稳定 2 倍领先；
- 深度轮次：`>=10 轮` 39.0% vs 28.3%（$p=0.047$），`>=30 轮` 27.9% vs 16.4%（$p=0.015$），截尾人均轮次 35.1 vs 20.4（+72%）；
- 次留 D1：23.8% vs 13.6%（+10.2 pp）。

同时，线上畅聊区现有两款置顶主力模型：

1. `free-gemini-3-flash-preview`（Gemini 3 Flash Preview）：近 7 天 P50 首字 3,614ms，降级率 56.5%，拒答率 2.0%，均轮成本 $0.000202；
2. `free-deepseek-v4-1-flash-1017`（DeepSeek V4.1 Flash 1017）：近 7 天 P50 首字 2,262ms，降级率 7.3%，拒答率 0.0%，均轮成本 $0.000170。

## 需求（用户 2026-12-03 拍板）

1. **全量默认畅聊**：所有尚未持久化模型选择（`selected_model_id === null`）且当前处于畅聊开放期（如新用户 36h 试用期）的用户，100% 默认落入畅聊（基准模型 `free-gemini-3-flash-preview`）；老用户或畅聊未开放用户零影响。
2. **新实验 `2026-12-03`**（按用户新约定，以开始生效日期命名）：
   - 复用既有 `growth_experiments` 底座，零数据库迁移、零前端改动；
   - 50/50 分流：`control` 默认 `free-gemini-3-flash-preview`，`treatment` 默认 `free-deepseek-v4-1-flash-1017`；
   - 两组均读 `params.<variant>.default_free_model_id`，实验关闭或异常时回退基准模型 `free-gemini-3-flash-preview`。
3. **既有实验处置**：
   - 关闭旧 `exp_default_free_zone`（历史 306 人数据保留归档）；
   - 保持 `exp_new_user_bonus` 原样继续运行观察，与 `2026-12-03` 正交并行。
4. **看数指标升级**（Grafana 看板 `st-growth-ab-experiments`）：
   - **北极星指标**：**D7 ARPU & D14 ARPU**（核心终极衡量指标，持续沉淀长周期回溯）；
   - **领先代理指标（小流量高频方向验证）**：沉浸率（>=20 轮且 >=2 天）、次留率（D1）、三日留存（D3）、72h 付费率 & ARPU；
   - **模型对比专项指标**：主动换模型率（Switch-away Rate）、分档深度漏斗（首聊 / >=10 / >=30 / 截尾人均轮次）、实际交付质量与成本（降级率 / 首字 P50 / 超时拒答率 / 单用户推理成本）；
   - 2×2 正交交叉矩阵支持查看 `exp_new_user_bonus × 2026-12-03`。

## 验收标准

- 单测覆盖：`persistedModelId !== null` 跳过、`open === false` 跳过、`2026-12-03` 的 `control` 返回 Gemini、`treatment` 返回 DeepSeek、实验关闭/异常/非法模型 ID 自动回退 `free-gemini-3-flash-preview`；
- 全仓 `pnpm -r typecheck`、后端门禁（imports/legacy/complexity/backend-logging）及全量 backend/shared 单测通过；
- 合入 `dev` → 发布 `main` → Railway 6/6 服务 `SUCCESS` → 发布 `growth_experiments` v3 生产配置 → 更新 Grafana 看板。
