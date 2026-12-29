# Design：角色卡质量评分 v2 与每周置信淘汰评估

## 1. 复用调研与最小充分方案

- **复用模块**：
  - `packages/backend/src/lib/lobby-ranking-refresh-job.ts`：复用专用 `DIRECT_URL` 单连接池、session advisory lock `740_074`、8 分钟离线语句超时与 `features.lobby_ranking_refresh_state` 算法指纹触发机制（`algorithm: 'qualified-v2'` 部署后 30s 自动触发首次全量重算）；
  - `packages/backend/src/features/lobby/recommended-ranking.ts`、`recommendation-ranking.ts`、`featured.ts`：下游排序与轮换算法保持不变，仅在读快照 `loadCharacterRankingScores()` 对 `qualified-v2` 行映射 `sampleSize = n_eff`、`minSample = min_effective_users (8)`，并在 `effectiveCardQuality()` 中对 `qualified-v2` 直接按 `sampleSize >= minSample ? score : null` 取分（彻底剥离旧 `trusted_score`）；
  - `packages/shared/src/api/lobby-ranking-params.ts` 与 `packages/admin/src/components/LobbyRankingParamsEditor.tsx`：在 `lobby_ranking_params` 下挂载可选 `quality_v2` 配置段（未配置时自动注入冻结默认值，兼容线上现有 v2 配置）。
- **拒绝过度设计**：不引入新后台常驻进程或自动下架机器人；下架仍经运营人工确认后调用既有 `pnpm admin layout delist <id> && pnpm admin layout publish`。

## 2. 数据库落位（遵循 `docs/db/CONTRACT.md` §3.1 / §3.2）

1. **扩展 `features.lobby_ranking_scores`（域 `features` × 性质 `D` 派生）**
   - 权威写入模块：`backend/src/lib/lobby-ranking-refresh-job.ts`，每日覆盖式刷新；读者：`features/lobby/ranking-stats.ts` 与 `analytics.lobby_elimination_candidates`。
   - 新增真列：`n_eff numeric`、`exposure_n_eff numeric`、`score_sd numeric`、`attraction_score numeric`、`depth_score numeric`、`value_score numeric`、`below_median_prob numeric`、`is_unattended boolean`、`anchor_version text`。保留既有列以兼容 `analytics.card_quality_sessions`，v2 写入时将 `trusted_score / trusted_sample_size / trusted_at` 清 `NULL`。
2. **新建 `features.lobby_quality_weekly_snapshots`（域 `features` × 性质 `D` 派生周快照）**
   - 一句话含义：按上海自然周（周一 `week_start_date`）记录每张卡当周最新一次 v2 评分、置信度与全历史累计老用户证据数，用于判定“连续 2 周低分且期间有新增证据”。
   - 主键：`(week_start_date, character_id)`；跨域 FK：`character_id -> app_core.characters(id) ON DELETE CASCADE`。
   - 权威写入模块：`backend/src/lib/lobby-ranking-refresh-job.ts`；生命周期与保留期：随刷新任务自动清理 `week_start_date < current_date - 180` 的陈旧周快照；开启 RLS，仅授 `service_role`。
3. **新建视图 `analytics.lobby_elimination_candidates`（域 `analytics` × 性质 `D` 只读视图）**
   - 关联在架公开非测试卡、当期 `lobby_ranking_scores` 与本周/上周 `lobby_quality_weekly_snapshots`，直接输出 `current_qualifies_low`、`prev_week_qualifies_low`、`has_new_evidence`、`is_elimination_candidate`（连续两周满足且有新证据）与 `is_unattended`，供每周半自动巡检只读查询；授权 `service_role`（及存在时的 `first_token_metrics_reader`）。

## 3. 数学模型与故障/恢复设计

- **老用户资格与衰减**：首触前平台首次有效成功对话满 24h 且第 10 个有效成功轮次严格在先；排除 `app_core.character_creations.owner_user_id` 作者自聊与 `is_test` 测试卡；90 天窗口内按 `0.5^(age_days / 45)` 衰减，若存在多次公开版本（`character_versions` `audience='public'` 计数 > 1）且事件早于最新公开版本创建时间，权重再 `×0.5`。
- **三关 8 指标后验与冻结锚点（`2026-12-10-v2`）**：
  - ① 吸睛防秒退（20%）：曝光开聊率（50%, $m=100$, $[0.0251, 0.0516]$）、进房开口率（50%, $m=10$, $[0.6690, 0.8439]$）；
  - ② 深度与回访（55%）：5 轮留存率（25%, $m=10$, $[0.5333, 0.7277]$）、深聊 ≥20 轮率（25%, $m=10$, $[0.1528, 0.3333]$）、$\ln(1+\min(t,120))/\ln 121$ 对数深度（20%, $m=10$, $[0.4097, 0.5121]$）、满 7 天观察期的首周跨自然日回访率（30%, $m=10$, $[0.1264, 0.2400]$）；
  - ③ 收藏与星尘价值（25%）：收藏率（50%, $m=10$, $[0.0788, 0.1867]$）、实扣星尘 ≥3 轮投入率（50%, $m=10$, $[0.2724, 0.4789]$）。
- **用户级实测方差 $\sigma$ 与淘汰概率**：单老用户线性化合成分加权方差与全平台合并方差（$m_0=10$）融合除以 $(n_{\text{eff}}+10)$，叠加第一关二项后验方差开方得 `score_sd`；$P(\text{真实分} < 45) = \Phi((45 - \text{score}) / \sigma)$。
- **可靠性与回滚**：先库后码（TEST → 生产 → 后端发布），新增列均可空或带默认值，老后端无感知；若刷新异常，事务回滚保留上一轮快照并记 `lobby_ranking.failed`。
