# 任务分解：创作数据接口退化与 `raw.queryRaw` 超时治理

- [ ] 从生产日志定位 `/api/creator/analytics` 3 次 5xx 与 `raw.queryRaw` 12 次错误的真实 SQLSTATE 及参数特征（注：Grafana Loki 未收录 `st-miniapp-backend` stdout pino 日志，需在 Railway 控制台核对）
- [ ] 对大作者 `7d`/`30d`/`all` 执行只读 `EXPLAIN (ANALYZE, BUFFERS)`（已核查 `pg_indexes`：确认 `chat_history` 有 `idx_chat_history_session_current` 与 `idx_chat_history_created_at`，`character_creator_rewards` 有 `(creator_user_id, created_at DESC)`）
- [x] 在 `analytics-query.ts` 按 `section` 惰性裁剪无关 CTE，并在 `reward_events` / `logical_turns` 安全下推时间窗（含首发边界 `NOT EXISTS` 校验）
- [x] 在 `analytics-repository.ts` 增加 5min `stale-while-error` 兜底（严格跳过 `NOT_FOUND` 权限拒绝）及慢查/超时 pino 日志
- [x] 补齐单元测试（`analytics-query.test.ts` + `analytics-repository.test.ts`）验证 SQL 裁剪、时间窗下推、缓存命中/单飞、stale 回退、超时解锁与 `NOT_FOUND` 不降级
- [ ] （部分完成）backend `typecheck` / 全量 `test` / `lint:backend-logging` 已通过，待上线后 24–48h 复核 Grafana 指标
