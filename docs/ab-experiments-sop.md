# 增长 A/B 实验复用底子与 Grafana 看数 SOP

> 适用范围：ST MiniApp 新用户增长与变现类 A/B 实验（注册赠币、签到、模型引导、试用时长、弹窗时机、首单套餐等）。
> 核心原则：**分桶、冻结、开关、看数底子长期复用；每次实验的业务代码一次性写入、跑完立刻清理。**

---

## 一、可复用底子架构（只需建一次）

| 层级                 | 对象                                                                                                  | 职责                                                                                                                                           |
| :------------------- | :---------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------- |
| **配置开关**         | `app_core.runtime_config['growth_experiments']`                                                       | 运营后台「用户增长 → A/B 实验分流」热启停、改万分比 `split_bps`、设 `eligible_since`、配测试白名单 `overrides`                                 |
| **分桶 & 冻结**      | `analytics.experiment_assignments` + `analytics.resolve_experiment_config(user_id, exp_key, persist)` | PG17 `sha256(key:salt:user_id) % 10000 < split_bps` 确定性分桶；首次命中幂等落库并冻结；`enabled=false` 秒级回退；`overrides` 不落库不污染看数 |
| **后端统一入口**     | `packages/backend/src/platform/experiments.ts` (`resolveExperiment`)                                  | Node 后端任意接口一行调用（fail-open，读失败自动回退默认逻辑）                                                                                 |
| **Grafana 看数视图** | `analytics.experiment_user_outcomes`、`analytics.experiment_free_zone_quality`                        | 已授权 `first_token_metrics_reader`；任意新实验上线即自动进看板，无需重配底层 SQL                                                              |

`experiment_user_outcomes` 每个入组用户一行：渠道、轮次、开聊、核心沉浸、D1/D3/D7 留存、余粮、建单、72h/D7/D14/累计付费与营收、当前模型 `selected_model_id`。
`experiment_free_zone_quality` 按 实验 × 分组 × 畅聊模型 汇总：主模型送达率、降级率、首字 P50/P90、超时/拒答/中断率、总成本与单用户成本（USD）。

---

## 二、指标体系（所有实验统一口径）

| 层级             | 指标                                                                     | 用途                                                                                     |
| :--------------- | :----------------------------------------------------------------------- | :--------------------------------------------------------------------------------------- |
| **北极星**       | **D7 ARPU、D14 ARPU**                                                    | 最终衡量标准，长期沉淀回溯；当前流量下置信度低，不作为唯一拍板依据                       |
| **领先代理指标** | 核心沉浸率（≥20 轮且 ≥2 个活跃日）、D1 次留、D3 留存、≥10 / ≥30 轮占比   | 北极星的必要条件；小流量下高频验证方向，**方向一致且显著即可决策，不必等 ARPU 完全显著** |
| **机制 / 护栏**  | 首聊率、余粮见底率、主动换模型率、降级率、首字耗时、单用户成本、72h 付费 | 确认实验机制按预期生效、没有误伤体验或拉高成本                                           |

> 注意：若实验本身会改变「活跃天数」的可得性（例如延长试用时长），核心沉浸率会被机械抬高，此时以 D3 留存、试用期外活跃与 ARPU 为准。

---

## 三、发起一次新 A/B 实验的标准 SOP（5 步）

### Step 1：定实验名称与假设

- **命名规范：以开始生效日期命名 `YYYY-MM-DD`**（例如 `2026-12-03`）；同一天上线多个实验时加后缀 `-2`、`-3`。历史实验 `exp_new_user_bonus`、`exp_default_free_zone` 保留原名。
- 迁移文件名仍按 CI `lint:migrations` 要求以 `YYYYMMDD_` 开头。
- 写清假设、北极星 / 代理 / 护栏三类指标，以及预计的决策时间点。

### Step 2：在业务代码里埋入最小分支（带 `[EXP: <key>]` 注释方便事后清理）

- **PostgreSQL 触发器/RPC**：调 `analytics.resolve_experiment_config(p_user_id, '<exp_key>', true)`
- **Node 后端接口**：调 `resolveExperiment(userId, '<exp_key>', ParamsSchema, { persist: true })`（纯预览场景传 `{ persist: false }`）
- **切记**：在**真正触发实验点**时才落库（`persist: true`），避免把未走到实验点的噪音用户塞进分母。
- 走 Trellis 流程：`task.py create` → 填 `task.json` 三项门禁（`module_impact` / `mobile_performance` / `logging_integration`）、`prd.md`、`design.md`、`task.md` → `task.py validate` / `start`。

### Step 3：白名单内部验收（不污染看数）

1. 打开该实验 `enabled: true`，先把 **`split_bps` 设为 `0`**（或把 `eligible_since` 设到未来时间）；
2. 把自己的 `user_id` 加进 `overrides`：`{"<你的user_id>": "treatment"}`，发布配置；
3. 真机走通全流程（白名单命中不写 `analytics.experiment_assignments`）；
4. 验收通过后，清空 `overrides`、将 **`eligible_since` 设为当前上线时间**、将 **`split_bps` 设为 `5000`**，正式发布。

### Step 4：在 Grafana 看数

- **看板**：Grafana Cloud → 目录 **`ST TelegramBot`** → **`06｜增长 A/B 实验监控`**（`uid: st-growth-ab-experiments`，https://ea3213527545.grafana.net/d/st-growth-ab-experiments）
- **数据源**：**`ST TelegramBot Supabase`**（`uid: fg1oltvmm56v4b`，底层角色 `first_token_metrics_reader`）
- **顶部变量「实验名称」** 切换任意实验，面板如下：

| 面板 | 内容                                                                                       | 什么时候看                |
| :--- | :----------------------------------------------------------------------------------------- | :------------------------ |
| 01   | 北极星 D7/D14 ARPU + 首聊、≥10/≥30 轮、截尾人均轮、核心沉浸、D1/D3 成熟留存、72h/D7 付费率 | 主决策面板                |
| 02   | SRM 与渠道均衡（两组总人数 47%–53%，主力渠道组间占比差 < 3–4 pp）                          | 第 1–2 天必查             |
| 03   | 按日入组、沉浸、截尾轮次与付费明细                                                         | 排除单日抖动              |
| 04   | 畅聊模型交付质量与单用户算力成本                                                           | 涉及模型 / 畅聊的实验必看 |
| 05   | 当前模型分布与主动换模型率                                                                 | 涉及默认模型的实验必看    |

### Step 5：下结论 & 清理一次性代码

- **节奏**（按日新增 ~120–150 人、50/50 分流）：
  - **第 1–2 天**：SRM + 渠道均衡 + 机制是否生效，护栏断崖立刻关 `enabled` 止损；
  - **第 3–5 天**：代理指标（沉浸、D1/D3、深度轮次）方向判定，方向明确且显著即可推全；
  - **D7 / D14**：回溯 ARPU，校验此前判定。
- **收尾**：
  1. 胜出参数固化到正式业务配置；
  2. `growth_experiments` 里该实验 `enabled` 置为 `false`；
  3. 搜 `[EXP: <key>]` 删掉一次性业务钩子（保留 `analytics.experiment_assignments` 历史数据供复盘）；
  4. 在下方实验记录表登记结论。

---

## 四、实验记录

| 实验名称                | 内容                                                                           | 结论                                                                                                | 状态            |
| :---------------------- | :----------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------- | :-------------- |
| `exp_new_user_bonus`    | 注册赠币 + 新手签到：200+60 vs 60+20                                           | 减赠币使 ≥10 轮占比显著下降（29.2% → 18.5%，p≈0.008），保留 **200 注册 + 60 签到** 并固化到正式配置 | 2026-12-03 结项 |
| `exp_default_free_zone` | 新用户 36h 试用期默认付费模型 vs 默认畅聊 `free-gemini-3-flash-preview`        | 沉浸率 8.6% → 18.2%（p≈0.013）、D1 13.6% → 23.8%，**全量推全默认畅聊**                              | 2026-12-03 结项 |
| `2026-12-03`            | 默认畅聊模型：`free-gemini-3-flash-preview` vs `free-deepseek-v4-1-flash-1017` | 进行中（2026-12-03 10:57 起，50/50）                                                                | 运行中          |
