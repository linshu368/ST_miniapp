# 执行计划：后端高频慢接口直连 Postgres 与查询缓存治理

## 1. 分批实施步骤

### Phase 1：三大 P0 慢接口（最高立即收益）

1. **`/api/image-plaza/feed/tag-counts`**：`repository-feed.ts` 改为单条直连 Postgres `COUNT(*) FILTER` SQL；`video-plaza.ts` 增加 single-flight + SWR 缓存并改用 `getImagePlazaFeedRuntimeConfig()`。
2. **`/api/v1/text-postprocess/versions`**：`text-postprocess/repository.ts` 增加不可变版本 LRU 缓存 + single-flight + 直连 Postgres；路由加 `Cache-Control`。
3. **`/api/characters/recommendation`**：
   - `recommendation-repository.ts` 改查 `experience.chat_sessions` 并对 `fixedForNewUser` 跳过 exposures/experienced。
   - `catalog-read.ts` & `head-read.ts` 内联可见性谓词替换 `can_discover_character`；`recommendation.ts` 复用 2s `loadCandidates()` 做 `filterVisibleBatch`；`experiments.ts` 迁直连 `callDbFunction`。

### Phase 2：`models/config`、`creator/analytics`、`starter-chips`

1. **`/api/v1/models/config`**：迁移 `canUseCharacter`、free-zone access-facts、`UserProfileRepository`、`MiniappUserSettingsRepository` 至直连 PG；并行化 `canUseCharacter`；消除 `setSelectedModelId` 重复 `getOrCreate`。
2. **`/api/creator/analytics`**：批量直连解析封面（同步迁移 `resolveCreatorCoverUrl`）；`analytics-query.ts` 补 `AS MATERIALIZED` 与安全时间过滤；加 30s 创作者单飞缓存。
3. **`/api/v1/users/onboarding/starter-chips`**：拆分 `openingCache` / `turnCache` 并加 per-key single-flight。

### Phase 3：Profile 族与 `/api/characters`、`/api/image-plaza/feed`

1. 迁移 `notifications.ts`（单条 `LEFT JOIN`）、`wallet-checkin.ts`（复用 `runtime-config` + 单次直连）、`wallet-spending.ts`（合并 ledger 直连）。
2. 为 `/api/characters` 全量基础列表加 5–10s 单飞缓存，迁移 `/api/characters/:id` 中 `read_session_character_version` 至直连。
3. 迁移 `/api/image-plaza/feed` 与水合查询至直连 Postgres。

## 2. 验证清单

```bash
pnpm --filter @miniapp/backend typecheck
pnpm --filter @miniapp/backend test
pnpm lint:backend-logging
pnpm lint:complexity
```

- **重点专项回归（覆盖失败与并发路径）**：
  - `lobby/recommendation-ranking.test.ts`、`lobby/catalog-read.test.ts`、`lobby/ranking-stats.integration.test.ts`：确认内联谓词与 `chat_sessions` 过滤结果一致。
  - `text-postprocess/repository.test.ts`：确认不可变缓存命中、部分未命中补查、非法版本不缓存。
  - `image-plaza`、`creator/covers.test.ts`、`models`、`notifications`、`wallet` 现有单测全绿。
  - 模拟缓存过期并发击穿（10 路同时请求 `tag-counts` / `starter-chips` / `characters`），确认底层 DB/上游只打 1 次，且异常时不残留死锁 Promise。
