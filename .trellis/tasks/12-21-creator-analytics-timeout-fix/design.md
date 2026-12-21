# 技术设计：创作数据接口退化与 `raw.queryRaw` 超时治理

## 1. 复用调研

| 现有能力                               | 位置                                                            | 决策           | 理由                                                                                        |
| -------------------------------------- | --------------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------- |
| `prisma.$transaction` 只读查询         | `packages/backend/src/features/creator/analytics-repository.ts` | **复用并加固** | 已有 `READ ONLY` 与 `statement_timeout='6s'`，需补充错误结构化日志与过期缓存回退。          |
| `resolvePublicCreatorCoverUrls`        | `packages/backend/src/features/creator/covers.ts`               | **复用**       | 已完成批量直连签名优化，无需重复改动。                                                      |
| `analyticsCache` / `analyticsInflight` | `packages/backend/src/features/creator/analytics-repository.ts` | **复用并扩展** | 已有 30s TTL 与单飞合并，可扩展为记录 `staleUntil`（如 5min）支持超限/DB 瞬时抖动降级返回。 |
| `createLogger('creator')`              | `packages/backend/src/lib/logger.ts`                            | **复用**       | 按 pino 规范补充慢查询/超时诊断日志（`{ err }`，不含敏感字段）。                            |

## 2. 方案设计

### 2.1 先定位 5xx 与 `raw.queryRaw` 错误真实原因

- 查 Railway 后端 pino 日志（`route="/api/creator/analytics"`，`status >= 500` 及 `statement timeout` / `pool_timeout` / `P2028`），确认 12 次 `raw.queryRaw` 错误是否全部来自本接口及具体 `owner/period/section` 组合。
- 对只读库执行 `EXPLAIN (ANALYZE, BUFFERS)` 验证 `experience.chat_history`、`billing.character_creator_rewards`、`features.character_comments` 在大作者 `period=7d/30d/all` 下的索引命中情况。

### 2.2 按 `section` 惰性裁剪 CTE（最小充分 SQL 改造）

- `section === 'characters'`：只查 `owned`，完全不扫 `chat_history`、`character_creator_rewards`、`character_comments`、`likes`、`favorites`。
- `section === 'feedback'`：只查 `owned` + `scoped` + `feedback_rows`。
- `section === 'rewards'`：只查 `owned` + `period_rewards`（并下推时间过滤）。
- `section === 'works'` / `'overview'`：才计算 `logical_turns` / `player_card`。

### 2.3 安全时间窗下推（严守口径一致）

- 对 `reward_events`：当 `start !== null` 时，credit 分支直接加 `AND r.created_at >= ${start} AND r.created_at < ${end}`，reversal 分支加 `AND r.reversed_at >= ${start} AND r.reversed_at < ${end}`。
- 对 `logical_turns`：仅当需要统计 `period_turns`（`start !== null`）时，需警惕“某轮次首发在窗口前、重试在窗口内”的边界。
  - 可用两段等价优化：加 `AND h.created_at >= ${start}::timestamptz AND h.created_at < ${end}` 并 `AND NOT EXISTS (SELECT 1 FROM experience.chat_history p WHERE p.session_id = h.session_id AND p.turn_index = h.turn_index AND p.status = 'success' AND p.revision IS NOT NULL AND p.created_at < ${start}::timestamptz)`——只对窗口内出现的轮次做一次索引点查校验首发时间，彻底避免全历史 `GROUP BY`。
  - 对 `period === 'all'`：优先评估是否走日汇总/预聚合表或按 `section` 限流 + 延长独立缓存 TTL（如 `120s`）。

### 2.4 超时/降级与可观测性

- 在 `loadCreatorAnalytics` 增加单次查询耗时与命中参数摘要日志（`event: 'creator.analytics.query_slow'` / `'creator.analytics.query_failed'`，只记 `section`、`period`、`hasCharacterFilter`、`durationMs`、`cacheState`，不记正文/身份明文）。
- 保留 `statement_timeout = '6s'` 防止拖垮连接池（`connection_limit = 10`）；缓存增加 `staleUntil = 5min`，刷新失败且存在 stale 值时记录 `warn` 并返回旧值（不缓存错误结果，`.finally()` 清理 `inflight`）。
- 如 `EXPLAIN` 确认缺失关键索引（如 `(character_id, created_at)` 或 `(creator_user_id, created_at)`），另按 `docs/db/CONTRACT.md` 评估新增并发索引 `CREATE INDEX CONCURRENTLY`。

## 3. 可靠性、演进与回滚

- **并发/连接池**：继续保留 `analyticsInflight` 单飞 + 30s fresh / 5min stale 保护连接池。
- **兼容性与回滚**：零 API 契约变更、零默认 DDL；代码级改造可独立 PR 上线与 Railway 一键回滚。
- **拒绝的过度设计**：不引入 Redis 分布式缓存或复杂异步报表队列，先用 SQL 裁剪 + 时间窗下推 + stale 回退解决根因。
