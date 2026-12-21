# PRD：创作数据接口退化与 `raw.queryRaw` 超时治理

## 1. 背景与线上实证（2026-12-21 Grafana 48h）

- **`GET /api/creator/analytics` 严重退化**：
  - 后端 Prometheus P95 从 **`998ms`**（12-16~12-18 基线）飙升至 **`5,475ms`（+448.7%）**，P50 `91ms`，48h 请求量 81 次，出现 **3 次 5xx**。
  - Prisma 观测 `st_prisma_operation_duration_seconds` 显示 **`raw.queryRaw` `outcome="error"` 12 次，P95 达 `9.20s`**（其余正常查询均 `<75ms`）。
  - 直接拖累前端 **`/creation/data` 站内导航 `st_page_navigation` P95**：Android **`6,291ms`**（N=17，目标 `≤2,500ms`），iOS **`8,520ms`**（N=10，远高于基线 `1,991ms`）；`st_api_total` `creator` 组 P95 **`8,872ms`**（基线 `6,189ms`）。
- **源码根因（已定位）**：
  1. [analytics-query.ts](../../../packages/backend/src/features/creator/analytics-query.ts#L90-L97)：尽管 `12-18-backend-hot-queries-direct-pg` 规划了时间窗下推，但实际代码 `logical_turns` CTE **仍无 `h.created_at >= $start` 过滤**，在 `7d`/`30d` 周期下仍全量扫描作者全部历史 `experience.chat_history` 并做 `GROUP BY`。
  2. [analytics-query.ts](../../../packages/backend/src/features/creator/analytics-query.ts#L103-L116)：`reward_events` 的 `UNION ALL` 对 `billing.character_creator_rewards` 未下推 `start` 下界。
  3. [analytics-query.ts](../../../packages/backend/src/features/creator/analytics-query.ts#L42-L82)：无论 `section` 是 `works`/`rewards`/`feedback`/`characters`，每次都无条件物化并计算全部 CTE（如只看 `characters` 也扫描 `chat_history` 和 `character_creator_rewards`）。
  4. [analytics-repository.ts](../../../packages/backend/src/features/creator/analytics-repository.ts#L60-L69)：整段 SQL 跑在 `SET LOCAL statement_timeout = '6s'`、`timeout: 8_000` 只读事务中，大作者或冷缓存查询直接撞超时报 5xx，且无 `stale-while-error` 兜底与慢查诊断日志。

## 2. 需求目标与范围

- **在范围内**：
  - `packages/backend/src/features/creator/analytics-query.ts`
  - `packages/backend/src/features/creator/analytics-repository.ts`
  - 必要时核查数据库索引（先用只读 `EXPLAIN ANALYZE` 在目标环境确认；如需加索引须另走 `docs/db/CONTRACT.md` 评审与 migration）。
- **不在范围内**：
  - 不改变 `CreatorAnalyticsDataSchema` 响应 DTO 契约与口径定义（北京日切、去重分支继承轮次、过滤作者自身）。
  - 不改变权限校验（`ownerId` 校验与 `allowed` 字段）与 UI 展示。

## 3. 验收标准

1. **性能与可靠性**：
   - `/api/creator/analytics` 后端 P95 **`5,475ms → ≤200ms`**，5xx **`3 → 0`**。
   - `st_prisma_operation_duration_seconds` `raw.queryRaw` `outcome="error"` **`12 → 0`**（或可解释的非超时错误）。
   - 前端 `/creation/data` `st_page_navigation` P95：Android **`≤2,500ms`**，iOS **`≤2,000ms`**。
   - 7d/30d 统计口径与当前 SQL 结果 100% 等价（核对跨窗口边界的 `logical_turns` 首发时间 `min(h.created_at)`）。
2. **质量门禁**：
   - `pnpm --filter @miniapp/backend typecheck`、`pnpm --filter @miniapp/backend test`、`pnpm lint:backend-logging`、`pnpm lint:complexity`。
