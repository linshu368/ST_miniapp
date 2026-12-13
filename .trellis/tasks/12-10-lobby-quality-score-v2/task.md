# Tasks：角色卡质量评分 v2 与每周置信淘汰评估

- [ ] 扩展 `@miniapp/shared` `lobby-ranking-params.ts` 与 `@miniapp/admin` `LobbyRankingParamsEditor.tsx` 支持 `quality_v2` 冻结锚点配置
- [ ] 编写 `20261210_lobby_quality_score_v2.sql` 迁移并同步更新 `docs/db/registry.yaml` 与 `migrations/README.md`
- [ ] 实现 `quality-score-v2.ts`、`quality-stats-v2.ts` 并切换 `ranking-stats.ts`、`recommendation-ranking.ts`、`lobby-ranking-refresh-job.ts` 到 `qualified-v2`
- [ ] 完成单测、一次性 PG17 集成回归与全套静态门禁校验
- [ ] 执行 TEST/生产数据库迁移、合并 `dev` 与 `main`，并在线上核验 `qualified-v2` 首次自动重算结果
