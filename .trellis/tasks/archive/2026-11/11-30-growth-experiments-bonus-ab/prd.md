# 通用增长 A/B 实验底子与实验一（新用户赠币与签到）

## 背景

2026-11-10 ~ 11-30 投流数据复盘显示：

- 11-19 切到「新用户 36 小时免费畅聊」后，72h ARPU 提升了 +71%（¥0.48 → ¥0.82），且 36–72h 活跃留存几乎无衰减（9.4% → 9.2%）；
- 但由于叠加了「36h 畅聊 + 200 注册赠币 + 15 天新手每日签到 60 币」，274 位已核心沉浸（≥20 轮且跨天）但未付费的用户，钱包中位仍剩余 **124.5 星尘**（平均 255.8），余额归零仅 1 人，98.5% 从未建过单。
- 后续 A/B 实验将成为增长迭代的主力工具，需要一套**可长期复用、零外部依赖、直接对接 Grafana 看数**的轻量化分桶底子，同时实验业务逻辑本身保持一次性、跑完即删。

## 需求（用户 11-30 确认）

1. **可长期复用的 A/B 底子**：
   - 通用分组冻结表 `analytics.experiment_assignments` + PG17 确定性哈希分桶函数 `analytics.resolve_experiment_config`；
   - 运营托管配置 `growth_experiments`（热启停、新用户起算时间 `eligible_since`、万分比 `split_bps`、不落库测试白名单 `overrides`、分组 `params`），完整接入数据库校验、`admin-client` 与 Admin 后台；
   - 后端统一解析封装 `packages/backend/src/platform/experiments.ts`（fail-open）；
   - Grafana 通用看数视图 `analytics.experiment_user_outcomes`（授 `first_token_metrics_reader`）及复用 SOP 文档 `docs/ab-experiments-sop.md`；
   - 实验 key 命名不带日期，只按内容命名（`exp_<内容描述>`）。
2. **实验一（`exp_new_user_bonus`，一次性业务钩子）**：
   - `control`：保持现状（注册送 `200` 星尘 + 新手前 15 天每天签到 `60` 星尘）；
   - `treatment`：注册送 `60` 星尘 + 新手前 15 天每天签到 `20` 星尘；
   - 注册发币（`billing.grant_new_user_signup_bonus`）、每日签到发币（`features.claim_daily_checkin`）、签到预览（`GET /api/wallet/checkin`）三处口径 100% 一致；
   - 默认关闭（迁移不写入开启态），发布上线零影响，由运营后台白名单自测后开启 50/50。

## 约束

- 不改 `billing.user_wallets` 表结构，不引入限时余额过期机制，保持零账务结构风险；
- 老用户（`created_at < eligible_since`）不受实验影响；
- 白名单 `overrides` 仅用于内部验收，严禁写入 `analytics.experiment_assignments` 污染看板数据；
- 迁移必须符合 `docs/db/CONTRACT.md`、生产函数原文 md5 守卫、RLS/最小权限与幂等重跑要求。

## 验收标准

- `bash scripts/test-growth-experiments-migration.sh` 本地 PG17 全项通过（含非超级用户 `first_token_metrics_reader` 查表与视图）；
- `pnpm -r typecheck`（8/8 包）、`pnpm --filter @miniapp/backend exec vitest run src/platform/experiments.test.ts`、`pnpm --filter @miniapp/shared test`、`pnpm --filter @miniapp/admin-cli test`、`pnpm --filter @miniapp/admin test`、`pnpm --filter @miniapp/admin build` 全部通过；
- `lint:migrations`、`lint:db-contract`（0 警告）、`lint:imports`、`lint:complexity`、`lint:backend-logging` 全部通过。
