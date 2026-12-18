# 技术设计：后端高频慢接口直连 Postgres 与查询缓存治理

## 1. 复用调研

| 已有组件 / Helper                                   | 位置                                                          | 决策           | 理由                                                                                                                                         |
| --------------------------------------------------- | ------------------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `queryRestShapedRows` / `callDbFunction` / `prisma` | `packages/backend/src/lib/db.ts`                              | **复用**       | 统一走 Supavisor 直连且自动挂载 Prisma observation，与 PostgREST 行形一致。                                                                  |
| `resolvePublicCreatorCoverUrls`                     | `packages/backend/src/features/creator/covers.ts`             | **复用并扩展** | 批量直连查 `character_cover_assets` + 批量 `createSignedUrls` + 缓存，直接替换 `analytics-repository.ts` 中的逐行 `resolveCreatorCoverUrl`。 |
| `getImagePlazaFeedRuntimeConfig`                    | `packages/backend/src/features/image-plaza/`                  | **复用**       | 已有 5s 缓存，替代 `video-plaza.ts:92` 无缓存的 `getImagePlazaRuntimeConfig()`。                                                             |
| `readFeaturedCatalog` 内联可见性条件                | `packages/backend/src/features/lobby/catalog-read.ts:107-110` | **复用模式**   | 与 `app_core.can_discover_character(c.id)` 语义等价但允许 Postgres 查询优化器内联，无需逐行执行 `SECURITY DEFINER` 函数。                    |
| `fetchRuntimeConfigEntry`                           | `packages/backend/src/platform/runtime-config.ts`             | **复用**       | 替换 `wallet-checkin.ts:26` 绕过统一配置层直接查 `runtime_config` 的违规读法。                                                               |

## 2. 分接口技术设计

### 2.1 `/api/image-plaza/feed/tag-counts`（1464ms → <50ms）

- **单 SQL 聚合**：在 [repository-feed.ts](../../../packages/backend/src/features/image-plaza/repository-feed.ts) 新增直连 Postgres 实现：使用 `unnest($ids::text[], $patterns::text[])` 或动态绑定参数化的 `COUNT(*) FILTER (WHERE snapshot->>'prompt_zh' ILIKE $i)` 在一次扫描中算出全部启用标签计数，替代 `N` 次 PostgREST `HEAD count=exact` 请求。
- **单飞 + SWR 缓存**：在 [video-plaza.ts](../../../packages/backend/src/routes/video-plaza.ts) 为 `tagCountCache` 增加 per-key `inflight` Map 与 60s fresh / 300s stale-while-revalidate，并将配置读取改为 `getImagePlazaFeedRuntimeConfig()`。

### 2.2 `/api/v1/text-postprocess/versions`（967ms → <5ms）

- **不可变版本缓存 + 直连**：在 [text-postprocess/repository.ts](../../../packages/backend/src/features/text-postprocess/repository.ts) 的 `readSnapshots` 中：
  1. 维护有界 LRU/Map（`max = 128`）缓存已验证的不可变 `version -> TextPostprocessArtifactSnapshot`（缺失版本做 30s 短负缓存或仅缓存正命中，发布新版本时版本号单调递增无需失效历史版本）。
  2. 仅对未命中版本号发一次 `queryRestShapedRows` 直连查询（5s 超时）并带 per-version single-flight。
  3. 路由层返回 `Cache-Control: private, max-age=3600`。

### 2.3 `/api/characters/recommendation`（872ms → <120ms）

1. **去掉事务内 `chat_history LIMIT 500` 扫描**：[recommendation-repository.ts](../../../packages/backend/src/features/lobby/recommendation-repository.ts) 改为查询 `experience.chat_sessions`（命中既有 `(user_id, character_id, last_message_at)` 索引，`WHERE user_id = $1::uuid AND deleted_at IS NULL AND message_count > 0`）；同时对 `fixedForNewUser`（`buildNewUserOrder` 不消费 `exposures`/`experienced`）完全跳过这两次查询，其余用户将 `exposures` + `experienced` 并行化（或合为一条 CTE SQL）缩短 `pg_advisory_xact_lock` 持锁时间。
2. **内联可见性谓词**：[catalog-read.ts](../../../packages/backend/src/features/lobby/catalog-read.ts) 与 [head-read.ts](../../../packages/backend/src/features/lobby/head-read.ts) 将 `app_core.can_discover_character(c.id)` 替换为等价的 `JOIN` 内联谓词（与现有测试对比确保结果 100% 一致）。
3. **消除重复查库**：[recommendation.ts](../../../packages/backend/src/features/lobby/recommendation.ts) 中缓存命中分支的 `filterVisibleBatch(saved)` 改为直接与 2s 缓存的 `loadCandidates()` 集合求交；[head-read.ts](../../../packages/backend/src/features/lobby/head-read.ts) 为近期头卡快照加 2–5s TTL 复用。
4. **实验分流迁直连**：[platform/experiments.ts](../../../packages/backend/src/platform/experiments.ts) 将 `analytics.resolve_experiment_config` 从 `getDomainDb('analytics').rpc` 迁至 `callDbFunction` 直连（保留 1.5s 超时与失败降级）。

### 2.4 `/api/v1/models/config`（601ms → <100ms）

1. 迁移 `canUseCharacter`（[creator/access.ts](../../../packages/backend/src/features/creator/access.ts)）、`readLatestGrantAt`（`MiniappVipRepository.ts`）、`readCommunityFreeChat`（`community/facts.ts`）、`readManualFreeChat`（`free-zone/manual-grants.ts`）、`UserProfileRepository` 与 `MiniappUserSettingsRepository` 至直连 Postgres。
2. [routes/models.ts](../../../packages/backend/src/routes/models.ts) 将 `canUseCharacter` 并入 Phase 2 `Promise.all`，并把 L234 自动替换模型后的落库改为直接 `UPDATE selected_model_id`（消除 `setSelectedModelId` 内部第二次重复调 `getOrCreate`）。

### 2.5 `/api/creator/analytics`（987ms → <200ms）

1. [analytics-repository.ts](../../../packages/backend/src/features/creator/analytics-repository.ts)：去掉逐行 `resolveCreatorCoverUrl` 循环，改为批量直连查询封面路径并批量签名（同时将单体 `resolveCreatorCoverUrl` 自身也迁至直连 Postgres）。
2. [analytics-query.ts](../../../packages/backend/src/features/creator/analytics-query.ts)：为被多处引用的 `period_turns`、`player_card`、`period_rewards`、`feedback_rows` 添加 `AS MATERIALIZED`，在 `logical_turns` 针对时间窗（如 7d/30d）安全下推 `h.created_at` 下界过滤（不改变去重口径）。
3. 增加按 `(ownerUserId, period, section)` 键控的 30s 有界单飞缓存（`max = 200`），避免创作者频繁切换页签反复占满 8s 事务连接。

### 2.6 `/api/v1/users/onboarding/starter-chips`（3320ms → 首轮 <50ms）

- [starter-chips.ts](../../../packages/backend/src/features/growth/starter-chips.ts)：
  1. 将 `opening:${characterId}`（`turnIndex === 0`，热门可复用）与 `msg:${messageId}`（一次性）拆分为两个独立缓存：`openingCache`（容量 1000、TTL 24h，绝不被 `msg:*` 冲刷）与 `turnCache`（容量 200、短 TTL 5min 仅防重试）。
  2. 增加 per-key `inflight` single-flight，合并同一角色并发冷启请求。

### 2.7 Profile 族与列表读路径直连化

- [notifications.ts](../../../packages/backend/src/routes/notifications.ts)：迁至直连 Postgres（带 5s 超时），用单条 `LEFT JOIN features.notification_reads` SQL 替换原 2 波 3–4 次 REST。
- [wallet-checkin.ts](../../../packages/backend/src/infrastructure/repositories/wallet-checkin.ts) & [MiniappWalletRepository.ts](../../../packages/backend/src/infrastructure/repositories/MiniappWalletRepository.ts)：`wallet/checkin` 配置改读 `fetchRuntimeConfigEntry`，`vip_memberships` + 最新 `daily_checkins` 合并为单次直连查询；同时将写入路径 `claimDailyCheckin` 迁直连 Postgres，消除占全站 75% 的 `daily_checkin` `action_stall`。
- [ChatSessionRepository.ts](../../../packages/backend/src/infrastructure/repositories/ChatSessionRepository.ts) (`createSession`)：将 `grantCreatorCharacterAccess`、`read_character_runtime`、`findEmptySession`、`insertSession` 3–4 步串行 REST 迁直连 Postgres 并压缩往返，消除 `select_character`/`create_conversation` `action_stall`（25%）。
- [routes/voice.ts](../../../packages/backend/src/routes/voice.ts) & `FeatureFreeTrialRepository` / `ChatMessageAudioRepository` / `CharacterSocialRepository`：
  - `GET /api/v1/voice/config` 将 4 阶段串行（`vip` → 3 路配置 → `freeTrials.quota` → `settings.getVoiceConfig`）重构为并行直连查询，并迁移 `FeatureFreeTrialRepository`、`ChatMessageAudioRepository` 与 `CharacterSocialRepository` 至直连 Postgres（消除 520 次 voice `slow_request` 与 14,721 次 social 请求的 Cloudflare RTT）。
- [wallet-spending.ts](../../../packages/backend/src/infrastructure/repositories/wallet-spending.ts)：7 路 `wallet_ledger` REST 合并为单条直连 SQL + 1 条直连 `usage_charges`。
- [routes/characters.ts](../../../packages/backend/src/routes/characters.ts)：全量公开角色列表增加 5–10s 单飞内存缓存（按请求在内存中做冷启位洗牌，耗时 <1ms）；`/api/characters/:id` 内部 `read_session_character_version` 迁直连。
- [repository-feed.ts](../../../packages/backend/src/features/image-plaza/repository-feed.ts) & [repository-work.ts](../../../packages/backend/src/features/image-plaza/repository-work.ts)：`/api/image-plaza/feed` 列表与水合迁直连 Postgres。

## 3. 可靠性、演进与回滚

- **SQL 等价性与事务安全**：每条直连 SQL 均通过现有单测/集成测试交叉验证返回形与过滤口径；`analytics` 下推时间过滤需核对「新增玩家/回访」统计窗口定义，若 `all` 周期需全历史则仅在有界周期下推或保持 `MATERIALIZED` 优化。
- **单飞失败隔离**：所有 `inflight` Map 均在 `.finally()` 中清理，绝不缓存 rejected Promise 或错误结果。
- **发布与回滚**：纯后端代码变更，零 DB 迁移、零前端依赖，可单 PR 独立上线与 Railway 一键回滚。
