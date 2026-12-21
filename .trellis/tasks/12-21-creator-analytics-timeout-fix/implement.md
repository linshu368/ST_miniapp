# 执行计划：创作数据接口退化与 `raw.queryRaw` 超时治理

1. **取证与基线定位**：
   - 查询 Railway 生产日志确认 `/api/creator/analytics` 3 次 5xx 与 `raw.queryRaw` 12 次错误的真实 SQLSTATE/超时类型及触发 `section`/`period`。
   - 对大作者样本执行只读 `EXPLAIN (ANALYZE, BUFFERS)`（不读敏感业务正文），记录优化前扫描行数与耗时。
2. **SQL 改造（`analytics-query.ts`）**：
   - 实现按 `section` 惰性拼装 CTE，去除无关表扫描。
   - 在 `reward_events` 与 `logical_turns` 安全下推时间窗下界（附 `NOT EXISTS` 首发边界校验保持口径 100% 等价）。
3. **缓存与可观测性（`analytics-repository.ts`）**：
   - 补充 `staleUntil`（5min）stale-while-error 兜底及慢查（`>500ms`）/失败结构化 pino 日志。
   - 核实 `inflight` 失败清理逻辑，确保不缓存错误结果。
4. **验证与回归**：
   - 对比改造前后 `overview`/`works`/`rewards`/`feedback`/`characters` 在 `7d`/`30d`/`all` 下的 JSON 返回完全一致（重点覆盖跨日边界重试轮次）。
   - 执行失败路径验证（模拟超时触发 stale 回退、无 stale 返回正确错误码、非本人 `character_id` 仍返回 404）。
   - 运行：`pnpm --filter @miniapp/backend typecheck`、`pnpm --filter @miniapp/backend test`、`pnpm lint:backend-logging`、`pnpm lint:complexity`。
5. **发布后 24–48h 核对**：
   - Grafana Prometheus 核对 `/api/creator/analytics` P95 `≤200ms`、5xx=0、`raw.queryRaw` error=0。
   - Grafana Loki 核对 `/creation/data` Android/iOS P95 达标情况。
