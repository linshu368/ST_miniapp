# Design：新用户首屏角色卡组合持久 A/B 实验轨

## 架构概览

```
POST /api/characters/recommendation
  └─ getLobbyRecommendation(userId, request, log, userCreatedAt)
       ├─ saved batch exists? -> filterVisibleBatch(saved) [0 额外开销]
       └─ new batch needed:
            Promise.all([
              loadLobbyRotationConfig(log),          // runtime_config.lobby_ranking_params (coalesced)
              prepareRanking(rankingSeed),
              fixedForNewUser
                ? resolveNewUserHeadCardsExperiment(userId, log)  // runtime_config.growth_experiments (coalesced, 30s TTL) -> resolveExperiment RPC
                : Promise.resolve(null),
            ])
            └─ fixedForNewUser
                 ? buildNewUserOrder(candidates, applyNewUserHeadSlate(candidates, fallbackOrder, exp?.params))
                 : buildRecommendationOrder(...)
```

## 关键设计点

1. **零额外延迟**
   - `discoverActiveHeadCardsExperimentKey` 使用 `fetchRuntimeConfigEntry('growth_experiments')` 并带 30s 内存缓存与 inflight 去重；未命中缓存时与 `loadLobbyRotationConfig` 的 `lobby_ranking_params` 在同一 microtask 合并为单次 Prisma 主键批量查。
   - 若无 `enabled: true` 的 `new_user_head_cards` 轨，直接返回 `null`（0 次 Supabase RPC）。
   - 若有启用轨，则与 `prepareRanking` 在 `Promise.all` 并行执行，且底层 `resolveExperiment` 自带 1500ms 超时与 fail-open。

2. **纯函数槽位合成规则 `applyNewUserHeadSlate`**
   输入：`candidates`（当前可见角色集合）、`fallbackOrder`（原生保护顺序）、`params`（可选 `pinned_character_ids` / `slot_overrides` / `exclude_character_ids`）。
   步骤：
   1. 构造去重且可见的基线列表 `base = dedupe([...fallbackOrder, ...candidates.map(c => c.id)]).filter(visible)`；
   2. 若有 `exclude_character_ids`：将命中的 ID 从基线前段抽出，保留在列表末尾（确保不出现在前 12 位同时不从总目录消失）；
   3. 若有 `pinned_character_ids`：过滤出可见且去重的 pinned IDs 置于最前，剩余按原顺序接在后面；
   4. 若有 `slot_overrides`：按 1-based 位置升序（1..12），对每个可见且合法的 targetId，先从当前列表中移除该 ID，再插入到 `min(slot - 1, list.length)` 处（确保精确落位且全局零重复）。
   5. 最终交由 `buildNewUserOrder` 输出 `{ characterIds, headIds: characterIds.slice(0, 12), degraded: false }`。

3. **多轮隔离与评估口径**
   - 每一轮使用新日期 `experiment_key`（如 `2026-12-07-head-cards`、`2026-12-14-head-cards`），切轮时把上一轮设 `enabled: false`、新轮设 `enabled: true`，历史 `analytics.experiment_assignments` 永久完整保留。
   - 胜负判定严格遵循整桶 ITT 口径：直接按 `analytics.experiment_user_outcomes` + `experience.chat_sessions`（进房率）对比 `control` 与 `treatment` 全量入组用户整体指标；单卡数据仅用于生成下一轮调参假设。
