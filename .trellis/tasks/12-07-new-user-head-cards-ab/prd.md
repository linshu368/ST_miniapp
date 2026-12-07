# PRD：新用户首屏角色卡组合持久 A/B 实验轨

## 背景与目标

- 线上实测显示：纯净原生广场中，新用户首卡命中前 3 位占 **30.2%**、前 6 位占 **42.5%**、前 10 位占 **56.5%**。
- 当前注册 7 天内的新用户统一走 `buildNewUserOrder` 固定头部排序，其排序依据 `features.lobby_ranking_scores` (`qualified-v1`) 仅由老用户（≥24h 且 ≥10 轮）行为计算，且当前前 6 题材高度集中于同类重口题材。
- 此前 1B（广场顶部新增 3 卡横条）已证伪（显著拉低进房率 -8.1 pp），因此新用户首屏选卡优化必须**无缝作用于原生主 Feed 头部槽位**，零额外 UI 干扰。
- 目标：在既有 `growth_experiments` 底座上建立一条**持久、零代码切轮次**的「新用户首屏卡组合赛马轨（Champion vs Challenger）」，每 5–7 天一轮迭代，通过配置即可替换前 N 张卡中的全部或部分坑位，并以**整桶（Control vs Treatment）整体指标**（广场进房率、开聊率、≥10/≥30 轮、核心沉浸率、D1/D3 留存、D7/D14 ARPU）客观决策。

## 需求范围

1. **零代码无限轮次发现机制**
   - `app_core.runtime_config['growth_experiments']` 中任意 `enabled: true` 且 `params.control.track === 'new_user_head_cards'`（或 `params.treatment.track === 'new_user_head_cards'`）的日期实验 key（如 `2026-12-07-head-cards`）由后端自动发现，下一轮换新日期 key 无需改代码、无需发版。
2. **组合级灵活调参**
   - 同时支持 `control`（当前擂主组合）与 `treatment`（挑战者组合），每个桶均支持：
     - `pinned_character_ids`：有序前置组合卡单（最多 12 张），未占满位置由原保护排序去重补齐；
     - `slot_overrides`：按 1-based 坑位（`"1"`..`"12"`）精确替换指定位置，被替换卡自动顺延不丢失；
     - `exclude_character_ids`：将指定卡移出新用户前 12 位（顺延到头部之后，不隐藏目录）；
     - `slate_label`：可读组合名，用于日志与复盘追踪。
3. **严格边界与容错**
   - 仅对新用户 7 天保护期（`isNewUserFixedHeadWindow === true`）生效，老用户零影响；
   - 复用 `analytics.resolve_experiment_config`（支持 `eligible_since`、`split_bps`、`overrides` 白名单与分组冻结）；
   - 无启用实验、配置非法、RPC 超时（1500ms）一律 fail-open 回退原生 `buildNewUserOrder`；
   - 配置中若出现已下架/转私密/不存在的角色 ID，自动忽略并由原排序无缝补齐，绝不出现空槽或重复 ID。

## 验收标准

- [ ] `@miniapp/shared` 导出 `NEW_USER_HEAD_CARDS_TRACK` 与 `NewUserHeadCardsExperimentParamsSchema`；
- [ ] 单测覆盖：自动发现启用轨、多条启用时确定性选最新 key 并记 warn、全空/部分坑位替换/组合前置/排除移出/不可见卡过滤/去重保序、fail-open 降级、老用户跳过；
- [ ] 全仓 `typecheck`、`lint:complexity`、`lint:backend-logging`、`shared` 与 `backend` 单测全绿；
- [ ] 合并 `dev` 与 `main` 后默认关闭（零影响），待确认第一轮组合后再发布 `growth_experiments` 配置生效。
