# Task Breakdown

1. [x] 迁移 `20261218_creator_polish_llm_calls.sql`：lane、task_run_id、lane_shape 约束、部分索引、视图与授权、尾检。
2. [x] 本机临时 PG 执行两遍并核对。
3. [x] race：抽出 polishAttemptSlots，每一路记 dispatchedAt。
4. [x] costs/polish-call-ledger.ts + creator-polish.ts 调用；日志加 runId。
5. [x] call-costs：粗估兄弟调用支持 task_run_id。
6. [x] registry.yaml 与 README 同步；看板加每次成本面板。
7. [x] 验证：typecheck、相关测试、lint:db-contract、lint:migrations、lint:backend-logging。
8. [ ] TEST 执行 → 生产执行（用户确认）→ 合并后端 → 线上核对。
