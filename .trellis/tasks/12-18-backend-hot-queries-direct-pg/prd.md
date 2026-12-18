# PRD：后端高频慢接口直连 Postgres 与查询缓存治理

## 1. 背景与线上实证（Grafana Prometheus 48h + 源码审计）

虽然 commit `6cdb7d788` 已将 `user.ts`、`product-auth/repository.ts` 与批量 `covers.ts` 迁至直连 Postgres，但全仓仍有 **55 个后端运行时文件**使用 `getDomainDb`（走 `*.supabase.co` Cloudflare PostgREST，单次劣化 +300ms 且缺 `abortSignal` 兜底 30s），且存在多处 N+1 全表扫描与缺失单飞缓存。

生产 48h Prometheus P95 实测暴露出以下 **8 组高频/慢接口瓶颈**：

| 后端路由                                                                                                                                         |                                                                                                                                                              48h P95 | 核心根因                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/api/v1/users/onboarding/starter-chips`                                                                                                         |                                                                                                                                                         **3,320 ms** | 同步调 OpenRouter（3.5s 超时）；一次性 `msg:*` 把热门 `opening:*` 挤出 400 条 FIFO 缓存；无 single-flight                                                                                                                                                          |
| `/api/image-plaza/feed/tag-counts`                                                                                                               |                                                                                                                                                         **1,464 ms** | 按启用标签循环发 N 次 PostgREST `HEAD count=exact` + JSONB `ILIKE` 全表扫（18 标签 = 3 波×6 次 REST）；缓存过期无 single-flight                                                                                                                                    |
| `/api/creator/analytics`                                                                                                                         |                                                                                                                                                           **987 ms** | 逐作品 N+1 调未迁移的 `resolveCreatorCoverUrl`（REST + 单张签名）；全历史 `chat_history` 先聚合再过滤；CTE 未 `MATERIALIZED`；事务持锁最长 8s                                                                                                                      |
| `/api/v1/text-postprocess/versions`                                                                                                              |                                                                                                                                                           **967 ms** | 不可变已发布版本快照完全无内存缓存与 single-flight，每次走 Cloudflare REST 查库                                                                                                                                                                                    |
| `/api/characters/recommendation`                                                                                                                 |                                                                                                                                                           **872 ms** | 持锁事务内仍在扫热表 `experience.chat_history LIMIT 500`（`fixedForNewUser` 也白扫）；`can_discover_character` 不可内联；缓存命中仍查库 `filterVisibleBatch`；`experiments.ts` 走 REST                                                                             |
| `/api/v1/models/config`                                                                                                                          |                                                                                                                                                           **601 ms** | 最多 4 波串行 REST；`setSelectedModelId` 重复调 `getOrCreate`（多 2 次 REST）                                                                                                                                                                                      |
| `/api/image-plaza/feed` & `/api/characters`                                                                                                      |                                                                                                                                                     **460 / 434 ms** | `image-plaza/feed` 2 波串行 REST；`/api/characters` 全量无缓存无 single-flight                                                                                                                                                                                     |
| Profile 族（`notifications/*`, `wallet/checkin`, `wallet/spending`, `users/settings`）                                                           |                                                     **152–413 ms**（客户端 `slow_request` 合计超 1,200 次；`daily_checkin` 占全站 `action_stall` **75%，30/40 次**） | `notifications` 2 波 3–4 次 REST 无超时；`wallet/checkin` 读 3 次串行 REST 且写 `claimDailyCheckin` 仍走 REST；`wallet/spending` 8 路并发 REST；`users/settings` 2 次串行 REST                                                                                     |
| **建会话与语音/社交热路径**（`POST /api/v1/conversations`、`/api/v1/voice/config`、`/api/v1/conversations/:id/voice`、`/api/characters/social`） | **207–246 ms**（Sentry `voice` `slow_request` **520 次**、`create_conversation/select_character` 占 `action_stall` **25%**、`/characters/social` 48h **14,721 次**） | `ChatSessionRepository.createSession` 3–4 次串行 REST；`GET /api/v1/voice/config` 4 阶段串行（`vip` → 3 路 config → `freeTrials.quota` REST → `settings.getVoiceConfig` REST）；`ChatMessageAudioRepository` 与 `CharacterSocialRepository` 均仍走 Cloudflare REST |

## 2. 需求目标

1. **消灭高 P95 慢查与缓存击穿**：将 `tag-counts`、`text-postprocess/versions`、`recommendation`、`models/config`、`creator/analytics`、`characters`、`starter-chips` 的 P95 压缩 **70%–95%**，并缩短交互事务持连接时间（保护 `connection_limit=10` 连接池）。
2. **清除热路径 Cloudflare REST**：将上述及 Profile 族核心读路径统一迁至 `lib/db.ts` 直连 Postgres，彻底消除跨境 Cloudflare RTT 抖动。
3. **响应契约与业务口径 100% 等价**：不改变任何返回字段结构、排序规则、权限/可见性判定与统计口径；零数据库 Schema 迁移。

## 3. 验收标准

1. **后端接口 P95 目标（发布后 24–48h Prometheus 同口径）**：
   - `/api/image-plaza/feed/tag-counts`：`1,464ms → <= 50ms`
   - `/api/v1/text-postprocess/versions`：`967ms → <= 5ms`
   - `/api/characters/recommendation`：`872ms → <= 120ms`
   - `/api/v1/models/config`：`601ms → <= 100ms`
   - `/api/creator/analytics`：`987ms → <= 200ms`（带动 `/creation/data` Android P95 `7,182ms → <= 2,500ms`）
   - `/api/characters`：`434ms → <= 50ms`
   - `/api/v1/users/onboarding/starter-chips`：首轮（`turnIndex === 0`）缓存命中后 P95 `<= 50ms`
2. **质量门禁**：
   - `pnpm --filter @miniapp/backend typecheck`
   - `pnpm --filter @miniapp/backend test`
   - `pnpm lint:backend-logging` & `pnpm lint:complexity`
