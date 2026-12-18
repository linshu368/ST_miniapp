# 任务分解：后端高频慢接口直连 Postgres 与查询缓存治理

- [x] **T1**：改造 `/api/image-plaza/feed/tag-counts` 为单条直连 Postgres `COUNT(*) FILTER` SQL，并补齐 single-flight、SWR 缓存与 5s 缓存配置读取。
- [x] **T2**：改造 `/api/v1/text-postprocess/versions` 增加不可变版本内存缓存、single-flight 与直连 Postgres 查询。
- [x] **T3**：优化 `/api/characters/recommendation`：`chat_history LIMIT 500` 改查 `experience.chat_sessions` 且新用户跳过；`catalog-read`/`head-read` 内联可见性谓词；`filterVisibleBatch` 复用 2s `loadCandidates()`；`platform/experiments.ts` 迁直连 PG。
- [x] **T4**：优化 `/api/v1/models/config`：迁移 `canUseCharacter`、free-zone facts、`UserProfileRepository`、`MiniappUserSettingsRepository` 至直连 PG，并行化 `canUseCharacter` 并消除 `setSelectedModelId` 重复 `getOrCreate`。
- [x] **T5**：优化 `/api/creator/analytics`：批量直连解析封面（同步迁移 `resolveCreatorCoverUrl`）、`analytics-query.ts` 加 `MATERIALIZED` 与安全时间谓词、加 30s 创作者级单飞缓存。
- [x] **T6**：优化 `/api/v1/users/onboarding/starter-chips`：拆分 `openingCache` 与 `turnCache` 防止热点被冲刷，并加 per-key single-flight。
- [x] **T7**：Profile 族、建会话与语音/社交热路径直连化：`notifications/*`（单 `LEFT JOIN`）、`wallet/checkin` 读写（`claimDailyCheckin` 迁直连消除 75% `action_stall`）、`wallet/spending`（合并直连）、`ChatSessionRepository.createSession` 迁直连（消除 25% `action_stall`）、`GET /api/v1/voice/config` 4 阶段串行改并行直连并迁移 `FeatureFreeTrialRepository`/`ChatMessageAudioRepository`/`CharacterSocialRepository`、`/api/characters` 5–10s 单飞缓存、`/api/characters/:id` 与 `/api/image-plaza/feed` 迁直连。
- [x] **T8**：执行全量验证（`backend typecheck`、`backend test`、`lint:backend-logging`、`lint:complexity`）并核对并发单飞与失败降级路径。
