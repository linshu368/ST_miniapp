# Technical Design — 通用增长 A/B 实验底子与实验一（`exp_new_user_bonus`）

## 1. 设计取舍与复用边界

- **为什么分桶真相放在 PostgreSQL（`analytics.resolve_experiment_config`）而非纯 Node 内存？**
  - 注册赠币由数据库触发器 `billing.grant_wallet_on_user_insert` → `billing.grant_new_user_signup_bonus(uuid)` 触发，每日签到由 RPC `features.claim_daily_checkin(uuid)` 执行；
  - 将通用分桶与冻结逻辑下沉到 PG17（内置 `sha256`，无需 `pgcrypto`），使 DB 触发器、DB RPC 与 Node 后端共用同一份真相源，彻底杜绝「前端预览 60、实际发放 20」的口径漂移。
- **长期复用 vs 一次性业务隔离**：
  - 复用层：`analytics.experiment_assignments`、`analytics.resolve_experiment_config`、`analytics.experiment_user_outcomes`、`app_core.runtime_config['growth_experiments']`、`packages/shared/src/api/growth-experiments.ts`、`packages/backend/src/platform/experiments.ts`、Admin 编辑器与 `docs/ab-experiments-sop.md`。
  - 一次性实验一钩子：全部标注 `[EXP: exp_new_user_bonus]`（仅 3 处：`grant_new_user_signup_bonus`、`claim_daily_checkin`、`wallet-checkin.ts`），实验结束固化参数后可直接清除。

## 2. 数据库对象与安全模型

- **`analytics.experiment_assignments`**（业务域 `analytics`，性质 E，权威写入方 `rpc:analytics.resolve_experiment_config`）：
  - `PRIMARY KEY (user_id, experiment_key)`，外键 `app_core.users(id) ON DELETE CASCADE`，复合索引 `(experiment_key, assigned_at DESC)`；
  - 开启 RLS；撤销 `PUBLIC / anon / authenticated` 一切权限；仅授 `service_role` 读写与 `first_token_metrics_reader` SELECT（附显式 SELECT policy）。
- **`analytics.resolve_experiment_config(uuid, text, boolean)`**：
  - `SECURITY DEFINER`，`SET search_path TO 'pg_catalog'`，全对象 schema 限定；撤销 `PUBLIC / anon / authenticated` EXECUTE，仅授 `service_role`；
  - 判定顺序：`enabled != true`（秒级回退 `NULL`）→ `overrides[user_id]`（返回覆盖组且不写表）→ `experiment_assignments` 冻结行 → `created_at >= eligible_since` → `sha256(key:salt:user_id)` 前 4 字节无符号整数 `% 10000 < split_bps` → 若 `p_persist = true` 则 `ON CONFLICT DO NOTHING` 写入并回读。
- **`analytics.experiment_user_outcomes`**：
  - 面向 Grafana 的只读视图，复用生产已有索引 `idx_miniapp_cohort_chat_user_created` 与 `idx_miniapp_payment_orders_user_created` 做 `LATERAL` 关联；仅授 `service_role` 与 `first_token_metrics_reader`。
- **原函数替换守卫**：
  - `admin.validate_managed_config_value`：按 `WHEN 'status_memory_model_config' THEN` 锚点精确唯一性插入 `WHEN 'growth_experiments' THEN` 分支并自检；
  - `billing.grant_new_user_signup_bonus`（md5 `c5972acfe886913038b51d9cf540765e`）与 `features.claim_daily_checkin`（md5 `368cb219b413e6ec0564415fa7642b7c`）：核对生产原文 md5 或已含 `exp_new_user_bonus`（重跑幂等），不匹配即拒绝覆盖。

## 3. 性能与故障模型

- `GET /api/wallet/checkin`：`wallet-checkin.ts` 将 `resolveExperiment(..., { persist: false })` 与 `runtime_config` 读取放进同一个 `Promise.all`，超时 `1500ms` 且 fail-open（任何报错/超时记一次 `sys.warn` 后返回 `null`，回退默认 `60` 星尘预览），不增加额外串行 RTT。
- 紧急回滚：运营后台将 `growth_experiments.exp_new_user_bonus.enabled` 切为 `false` 即可秒级回退全量默认逻辑，无需回滚代码或迁移。
