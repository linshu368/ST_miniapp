# 执行计划

1. shared：`packages/shared/src/api/usage-time.ts`（板块 id、上报 schema、上限、响应 schema），从 api index 导出。
2. 迁移 `packages/shared/migrations/20261203_usage_time.sql`：ops 表 + 写入 RPC + 清理函数 + pg_cron + analytics 视图 + 授权；`docs/db/registry.yaml` 登记。
3. 后端：`infrastructure/repositories/UsageTimeRepository.ts`；`routes/telemetry.ts` 加 `POST /api/telemetry/usage-time`（鉴权、限流、校验、写入、失败日志）。
4. 前端：`lib/api/telemetry.ts` 加 `uploadUsageTime`；`lib/usage-time/` 计时器与路由→板块映射；`deferred-entry-effects.tsx` 挂 `UsageTimeReporter`。
5. ui-tests：`fixtures/server.ts` 补 `/api/telemetry/usage-time`。
6. 验证：`pnpm -r typecheck`、shared/backend/frontend 相关测试、`pnpm lint:backend-logging`、`pnpm lint:db-contract`、`pnpm lint:complexity`、`pnpm test:ui --grep @chat`。
7. 迁移：Database Migration workflow，TEST 单文件 → 验证 RPC/视图/授权 → 生产单文件。
8. PR → dev → 发布分支 → main；部署后核对：Railway 日志里该路由 202、生产表出行、视图以 reader 可读。
9. Grafana 看板（时区 Asia/Shanghai），按 design §5 建面板。

## 失败路径验证

- 非法 body（area 格式错、seconds 超限、重复 area、空数组）→ 400，不写库。
- 未登录 → 401。
- 超限流 → 429。
- RPC 失败/超时 → 503 + `usage_time.record_failed` warn（含 err 投影）。
- 前端：上报失败静默；页面隐藏立即结算并上报；无操作 2 分钟后停止计时；回前台恢复。

## 回归测试（规划确认需要）

计时规则与路由映射是看板口径的根基、上报接口是新外部契约、迁移碰并发累加，三处用测试锁定：

- `packages/frontend/src/lib/usage-time/tracker.test.ts`：路由 → 板块、闲置 2 分钟停表、切后台不计、定时器冻结封顶、余数保留。
- `packages/backend/src/routes/usage-time.test.ts`：202 写入、7 种非法 body 400 不写库、401、每分钟第 11 次 429、写入失败 503 + 有界日志字段。
- `scripts/test-usage-time-migration.sh`：见 migrations README。
