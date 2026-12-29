# PRD：角色卡质量评分 v2（直接替换老分）与每周置信淘汰评估

## 背景与目标

- 现行 `qualified-v1` 评分存在四大结构缺陷：① 仅在 `n_c >= 20` 的 ~30 张热门卡内部取 P10/P90 相对挤压，把中上好卡打成 0–33 分；② 漏斗只看已发言用户的 30 轮封顶均值与 48h 回访，看不见“曝光没人点”和“进房 0 轮秒退”；③ 不含收藏与真实星尘投入信号；④ 只有点估计、无置信度，无法支撑每周半自动劣质卡淘汰。
- 用户已明确决策：
  1. **旧分全部作废**：完全不参考历史 `score` / `trusted_score`，新分从原始老用户行为重算，**直接替换老分数并直接驱动大厅推荐、金框前 8 与新用户默认保护排序**（不设影子期）；
  2. **仅用老用户证据**：沿用首触前满 24h 且累计完成 ≥10 个有效成功轮次的老用户资格，一人一票，剔除作者自聊、测试账号、失败轮次与同轮重生成；90 天窗口、45 天指数半衰期、公开改版前旧证据 ×0.5；
  3. **三关 8 项指标 + 冻结固定锚点**：① 吸睛与防秒退 20% + ② 对话深度与回访 55% + ③ 收藏与星尘价值 25%，采用 `2026-12-10-v2` 冻结物理锚点与当期平台均值 Beta 后验平滑；
  4. **每周半自动淘汰候选**：满足 `n_eff >= 8`、`P(真实分 < 45) >= 85%`、连续 2 周满足且两周间有新增老用户证据、且第 ② 关深度分 `< 60`（小众精品保护）的在线卡进入待人工确认淘汰清单；另单独标记“无人问津”（老用户加权曝光 ≥ 150 且曝光开聊率 90% 上界 `< 1%`）。

## 验收标准

- [ ] `@miniapp/shared` 定义并导出 `QUALIFIED_V2_QUALITY_VERSION = 'qualified-v2'`、`LobbyQualityV2ConfigSchema` 与冻结锚点默认配置 `DEFAULT_LOBBY_QUALITY_V2_CONFIG`，兼容既有 `lobby_ranking_params`；
- [ ] 数据库迁移 `20261210_lobby_quality_score_v2.sql` 扩展 `features.lobby_ranking_scores` v2 派生列、新建周快照表 `features.lobby_quality_weekly_snapshots`、视图 `analytics.lobby_elimination_candidates` 及 `admin.validate_lobby_ranking_params` 可选 `quality_v2` 校验，幂等重跑通过并同步登记 `docs/db/registry.yaml`；
- [ ] 后端 `quality-score-v2.ts`（零 IO 纯函数）与 `quality-stats-v2.ts`（离线 SQL 聚合与持久化）接入 `lobby-ranking-refresh-job.ts`，写 `quality_version = 'qualified-v2'`、`trusted_score = NULL`，读路径直接以 `n_eff >= min_effective_users`（默认 8）与新 `score` 驱动排序，彻底停用旧 `trusted_score` 融合；
- [ ] 全仓 `typecheck`、`lint`、`lint:complexity`、`lint:backend-logging`、`lint:db-contract`、单测及本地一次性 PG17 集成测试全绿；
- [ ] TEST 库迁移 → 生产库迁移 → 合入 `dev` 与 `main` → Railway 6/6 服务部署成功并完成线上首次 `qualified-v2` 自动重算核验。
