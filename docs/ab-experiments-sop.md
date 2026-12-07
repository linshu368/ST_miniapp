# 增长 A/B 实验复用底子与 Grafana 看数 SOP

> 适用范围：ST MiniApp 新用户增长与变现类 A/B 实验（注册赠币、签到、模型引导、弹窗时机、首单套餐等）。
> 核心原则：**分桶、冻结、开关、看数底子长期复用；每次实验的业务代码一次性写入、跑完立刻清理。**

---

## 一、可复用底子架构（只需建一次）

| 层级                 | 对象                                                                                                  | 职责                                                                                                                                           |
| :------------------- | :---------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------- |
| **配置开关**         | `app_core.runtime_config['growth_experiments']`                                                       | 运营后台「用户增长 → A/B 实验分流」热启停、改万分比 `split_bps`、设 `eligible_since`、配测试白名单 `overrides`                                 |
| **分桶 & 冻结**      | `analytics.experiment_assignments` + `analytics.resolve_experiment_config(user_id, exp_key, persist)` | PG17 `sha256(key:salt:user_id) % 10000 < split_bps` 确定性分桶；首次命中幂等落库并冻结；`enabled=false` 秒级回退；`overrides` 不落库不污染看数 |
| **后端统一入口**     | `packages/backend/src/platform/experiments.ts` (`resolveExperiment`)                                  | Node 后端任意接口一行调用（fail-open，读失败自动回退默认逻辑）                                                                                 |
| **Grafana 看数视图** | `analytics.experiment_user_outcomes`                                                                  | 已授权 `first_token_metrics_reader`；任意新实验上线即自动进看板，无需重配底层 SQL                                                              |

---

## 二、发起一次新 A/B 实验的标准 SOP（5 步）

### Step 1：定实验 Key 与假设

- 命名规范：`exp_<内容描述>`（小写字母、数字、下划线，2–64 位，不带日期），例如实验一为 `exp_new_user_bonus`。
- 明确写下 3 类指标：
  - **快信号（3–5 天看机制是否生效）**
  - **核心指标（10–14 天定胜负）**：72h / 7d 付费率、ARPU
  - **护栏指标（防误伤体验）**：开聊率、核心沉浸率（≥20 轮且跨天 ≥2 天）、开聊 D1 留存

### Step 2：在业务代码里埋入最小分支（带 `[EXP: <key>]` 注释方便事后清理）

- **PostgreSQL 触发器/RPC**：调 `analytics.resolve_experiment_config(p_user_id, '<exp_key>', true)`
- **Node 后端接口**：调 `resolveExperiment(userId, '<exp_key>', ParamsSchema, { persist: true })`（纯预览场景传 `{ persist: false }`）
- **切记**：在**真正触发实验点**时才落库（`persist: true`），避免把未走到实验点的噪音用户塞进分母。

### Step 3：白名单内部验收（不污染看数）

1. 在运营后台「用户增长 → A/B 实验分流」打开该实验 `enabled: true`，先把 **`split_bps` 设为 `0`**（或把 `eligible_since` 设到未来时间）；
2. 把你自己的 `user_id` 加进 `overrides`：`{"<你的user_id>": "treatment"}`，发布配置；
3. 真机走通全流程（白名单命中不写 `analytics.experiment_assignments`）；
4. 验收通过后，清空 `overrides`、将 **`eligible_since` 设为当前上线时间**、将 **`split_bps` 设为 `5000`**（50/50），正式发布。

### Step 4：在 Grafana 看数与放量判定

- **看板位置**：Grafana Cloud → 目录 **`ST TelegramBot`**（`folderUid: ag1okgop6om4gb`）→ 新建或打开看板 **`06｜增长 A/B 实验监控`**
- **数据源**：**`ST TelegramBot Supabase`**（`uid: fg1oltvmm56v4b`，底层角色 `first_token_metrics_reader`）
- **看板变量**：新建 Query 变量 `experiment_key`：
  ```sql
  SELECT DISTINCT experiment_key
  FROM analytics.experiment_assignments
  ORDER BY experiment_key DESC;
  ```

#### 面板 1：第 2 天必查 — 分流比例（SRM）与渠道均衡（防二号/三号偏斜）

```sql
SELECT
  variant,
  source_id,
  source_name,
  count(*) AS users,
  round(100.0 * count(*) / sum(count(*)) OVER (PARTITION BY variant), 1) AS share_within_variant_pct
FROM analytics.experiment_user_outcomes
WHERE experiment_key = '$experiment_key'
GROUP BY 1, 2, 3
ORDER BY 1, users DESC;
```

> 判定线：A/B 总人数比例应在 **47%–53%** 内，且主力渠道（如 `ihUmoN13` 0928二号、`lnOGx93L` 0928三号）在两组内占比差应 **< 3–4 个百分点**；如果失衡，按渠道分层对比。

#### 面板 2：核心漏斗 + 变现 + 护栏总表（主决策面板）

```sql
SELECT
  variant,
  count(*) AS users,
  round(100.0 * count(*) FILTER (WHERE chatted) / NULLIF(count(*), 0), 1) AS chat_rate_pct,
  round(100.0 * count(*) FILTER (WHERE immersed) / NULLIF(count(*), 0), 1) AS immersion_rate_pct,
  round(100.0 * count(*) FILTER (WHERE d1_retained) / NULLIF(count(*) FILTER (WHERE chatted), 0), 1) AS chatted_d1_ret_pct,
  round(100.0 * count(*) FILTER (WHERE low_balance) / NULLIF(count(*), 0), 1) AS low_balance_pct,
  round(100.0 * count(*) FILTER (WHERE created_order) / NULLIF(count(*), 0), 2) AS order_create_rate_pct,
  round(100.0 * count(*) FILTER (WHERE paid_72h) / NULLIF(count(*), 0), 2) AS pay_rate_72h_pct,
  round(100.0 * count(*) FILTER (WHERE paid) / NULLIF(count(*), 0), 2) AS pay_rate_all_pct,
  round(100.0 * count(*) FILTER (WHERE paid AND immersed) / NULLIF(count(*) FILTER (WHERE immersed), 0), 2) AS immersed_pay_rate_pct,
  round(sum(revenue_72h_cents) / 100.0 / NULLIF(count(*), 0), 2) AS arpu_72h_yuan,
  round(sum(revenue_cents) / 100.0 / NULLIF(count(*), 0), 2) AS arpu_all_yuan,
  round(sum(revenue_cents) / 100.0, 2) AS total_rev_yuan
FROM analytics.experiment_user_outcomes
WHERE experiment_key = '$experiment_key'
GROUP BY variant
ORDER BY variant;
```

#### 面板 3：按日入组与累计趋势（观察波动与成熟度）

```sql
SELECT
  assigned_day_cn AS time,
  variant,
  count(*) AS enrolled_users,
  count(*) FILTER (WHERE immersed) AS immersed_users,
  count(*) FILTER (WHERE paid) AS paid_users,
  round(sum(revenue_cents) / 100.0, 2) AS rev_yuan
FROM analytics.experiment_user_outcomes
WHERE experiment_key = '$experiment_key'
GROUP BY 1, 2
ORDER BY 1, 2;
```

### Step 5：下结论 & 清理一次性代码

- **样本与周期纪律**（按日新增 ~120 人、50/50 分流）：
  - **第 2 天**：看 SRM + 渠道均衡，确认没 bug、没偏斜；
  - **第 5–7 天**：看快信号（余粮见底率、建单率）与护栏（核心沉浸率、开聊 D1 留存），护栏暴跌立刻在后台把 `enabled` 关掉止损；
  - **第 10–14 天**（每组 ≥ 600–850 人）：看 72h / 7d 付费率与 ARPU 定胜负。
- **收尾**：
  1. 若 `treatment` 胜出：把胜出参数固化到正式业务配置（如 `miniapp_new_user_signup_bonus_credits = 60`、`miniapp_checkin_new_user_credits = 20`）；
  2. 在 `growth_experiments` 里把该实验 `enabled` 置为 `false`；
  3. 搜 `[EXP: <exp_key>]` 删掉该实验的一次性业务钩子（保留 `analytics.experiment_assignments` 历史数据供以后复盘）。

---

## 三、实验一（`exp_new_user_bonus`）上线检查单

- **分组配置**：
  - `control`：注册送 `200` 星尘 + 新手前 15 天每天签到 `60` 星尘（与当前大盘一致）
  - `treatment`：注册送 `60` 星尘 + 新手前 15 天每天签到 `20` 星尘
- **发布顺序**：
  1. 执行迁移 `packages/shared/migrations/20261130_growth_experiments_ab.sql`（TEST → 生产；默认关闭，零影响）；
  2. 发布后端 + Admin（同步签到预览口径与后台「A/B 实验分流」入口）；
  3. 在 Admin 后台配 `overrides` 自测 → 确认注册送 60、签到预览与实领均为 20；
  4. 清空 `overrides`，设 `eligible_since` 为当下时间、`split_bps = 5000`、`enabled = true`，发布开跑！

---

## 四、持久赛道：`track = "new_user_head_cards"`（新用户首屏卡组合赛马）

与一次性产品机制实验不同，新用户首屏前 N 张卡属于内容与口味组合调优，采用**零代码切轮次的持久 Champion vs Challenger 赛马机制**（5–7 天一轮）：

1. **自动发现机制**：后端 `packages/backend/src/features/lobby/new-user-head-experiment.ts` 自动读取 `growth_experiments` 中当前 `enabled: true` 且 `params.control.track === "new_user_head_cards"`（或 `treatment.track`）的日期实验 key（如 `2026-12-07-head-cards`），仅作用于新用户 7 天固定头部保护期（`buildNewUserOrder`），零前端改动、零额外 UI 横条。
2. **组合级热更新参数**（`control` 擂主与 `treatment` 挑战者均支持）：
   - `track`: `"new_user_head_cards"`（必填）
   - `slate_label`: 组合可读名（如 `"native_top6"` / `"diverse_r1"`）
   - `pinned_character_ids`: 有序前置角色 ID（最多 12 张），未占满位置由原保护质量顺序去重补齐
   - `slot_overrides`: 按 1-based 坑位（`"1"`..`"12"`）精确替换，被替换卡顺延不丢失
   - `exclude_character_ids`: 从新用户前 12 位移出至头部之后（不隐藏目录）
3. **切轮次与决策纪律**：
   - **提出调参假设**：可参考单卡维度的历史点击/沉浸/ARPU 与题材标签互补性挑选挑战卡；
   - **判定组别胜负**：严格按 **Control 桶 vs Treatment 桶全量入组用户的整桶 ITT 整体指标**（广场进房率、开聊率、≥10/≥30 轮、核心沉浸率、D1/D3 留存、D7/D14 ARPU）裁决，避免单卡自选择偏差；
   - **切下一轮**：将旧日期 key 设 `enabled: false`，新增下一个日期 key（如 `2026-12-14-head-cards`）设 `enabled: true`，将上一轮胜出组合写入新轮 `control`、新挑战组合写入 `treatment`，历史每轮数据永久隔离可回溯。
