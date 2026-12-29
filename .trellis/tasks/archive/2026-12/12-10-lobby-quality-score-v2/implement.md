# Implementation Plan：角色卡质量评分 v2 与每周置信淘汰评估

1. **Shared 契约 (`packages/shared`)**
   - 在 `packages/shared/src/api/lobby-ranking-params.ts` 增加 `QUALIFIED_V2_QUALITY_VERSION`、`LobbyQualityV2ConfigSchema`、`DEFAULT_LOBBY_QUALITY_V2_CONFIG` 及 `LobbyRankingParamsSchema` 可选 `quality_v2` 字段；
   - 适配 `packages/admin/src/components/LobbyRankingParamsEditor.tsx` 保留 `quality_v2` 字段不丢失。
2. **Database 迁移与契约登记**
   - 新增 `packages/shared/migrations/20261210_lobby_quality_score_v2.sql`（含 `admin.validate_lobby_ranking_params` 原文 md5 守卫扩展、表列扩展、周快照表、淘汰候选视图、RLS 与最小授权、回滚说明）与 `packages/shared/migrations/README.md` 记录；
   - 更新 `docs/db/registry.yaml` 登记新列、新表与新视图，运行 `pnpm lint:db-contract` 零警告。
3. **Backend v2 评分计算、落表与读路径切换**
   - 新增 `packages/backend/src/features/lobby/quality-score-v2.ts`（纯函数：后验平滑、固定锚点映射、用户级方差与正态尾概率、无人问津与周淘汰候选判定）；
   - 新增 `packages/backend/src/features/lobby/quality-stats-v2.ts`（单次离线参数化 SQL 采集老用户加权证据与落表 + 周快照更新与 180 天过期清理）；
   - 更新 `ranking-stats.ts`、`recommendation-ranking.ts`、`lobby-ranking-refresh-job.ts` 切换到 `qualified-v2` 并停用 `trusted_score` 旧融合。
4. **测试与上线验证**
   - 覆盖纯函数边界单测（空库、零分母、作者/新手剔除、改版折半、小众保护、无人问津、连续两周新增证据判定）及本地一次性 PG17 真实 SQL + 迁移幂等重放测试；
   - 按 `TEST 迁移 → 生产迁移 → PR -> dev -> PR -> main → Railway 部署 → 核验线上首次 qualified-v2 重算结果` 完整落地。
