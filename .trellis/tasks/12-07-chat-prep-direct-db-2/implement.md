# 执行计划：准备阶段直连数据库（第二批）

1. 生产只读事务内实测 Prisma raw 报错形状与 void 返回，核对 5 个对象的签名（`pg_proc` / `information_schema`）。
2. `lib/db.ts` 加 `callDbFunction` / `toDbFunctionError`。
3. 逐个替换：开轮 / 重新生成 → 会话读取 → 上下文窗口 → 角色卡 → 观测开始。每处保留原 5s 上限、错误文案与 SQLSTATE 判定。
4. 更新 mock 了 REST 的既有测试；在 `db-error-cause.test.ts` 补错误转换用例。
5. 生产只读对比（真实会话 REST vs 直连逐字段；写 RPC 只读事务内 `EXPLAIN`），脚本不入库。
6. `pnpm --filter @miniapp/backend typecheck`、后端 vitest、`pnpm lint:complexity`、`pnpm run lint:backend-logging`；同步 `docs/ARCHITECTURE.md` 与模块 spec。
7. 本地提交；推送与 PR 等用户确认。上线后 24h 按 prd 验收项对比，触发停止条件即回滚。
