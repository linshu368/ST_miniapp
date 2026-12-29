# 2026-12-03-trial-72h：新用户畅聊试用 72 小时 vs 36 小时对比实验

## 背景

1. 新用户默认畅聊已于 2026-12-03 全量推全，目前畅聊试用期为 36 小时（`free_zone_config.access.trial_hours = 36`）；
2. 过去 14 天 1,452 名成熟新用户数据显示：
   - 仅占 8.4% 的 `100+ 轮` 深度用户贡献了 75% 的新用户付费（D7 ARPU ¥7.08 / D14 ARPU ¥7.57）；
   - 36h 畅聊期内聊满 30+ 轮的高意向新用户中，56.1% 在 36h 到期后再也没回来；
3. 需要通过严格 50/50 A/B 实验验证：把新用户免费畅聊延长至 **72 小时（整整 3 天）**，是否能把更多用户推进高沉浸与 `100+ 轮` 深度区，最终提升北极星指标 **D7 ARPU / D14 ARPU** 及代理指标 **沉浸率 / D1 / D3 留存**。

## 需求

- 复用既有 `growth_experiments` 底座，零数据库迁移、零前端改动；
- 实验名称（Key）：`2026-12-03-trial-72h`（与 `2026-12-03` 畅聊模型对比实验天然正交）；
- 分流配置（50 / 50）：
  - `control`：`params.trial_hours = 36`（沿用现有 36 小时）
  - `treatment`：`params.trial_hours = 72`（延长至 72 小时，前端自动展示「3 天」与对应倒计时）
- 全链路严格一致：
  - `access.ts`（`evaluateFreeZoneAccess` 与 `freeZoneCoveredUntil`）支持 `facts.trialHoursOverride`，同步影响 `trialEnd` 和返回给前端的 `publicAccess.trial_hours`；
  - 覆盖全部 3 个后端读取点：`access-facts.ts`（模型目录 / 选模型 / 生成链路）、`routes/growth-prompts.ts`（VIP 与进群 `trial_ended` 弹窗时机）、`features/community/free-chat.ts`（进群畅聊顺延起点）；
  - 注册超过 14 天的老用户跳过实验 RPC（0 额外开销），任何异常 fail-open 回退全局 `trial_hours`（36h）。

## 验收标准

- 单测覆盖：老用户跳过、实验关闭返回 `null`、`control=36`、`treatment=72`、非法值回退，以及 `evaluateFreeZoneAccess` / `freeZoneCoveredUntil` 对 `trialHoursOverride = 72` 在 40h（仍开放）、75h（刚结束触发 `recentlyEnded`）和 `publicAccess.trial_hours = 72` 的全路径验证；
- 全仓 typecheck、lint 门禁、Trellis 门禁及全量 backend/shared 单测通过；
- 合入 `dev` → 发布 `main` → Railway 6/6 服务 `SUCCESS` → 发布生产配置开启 `2026-12-03-trial-72h`。
