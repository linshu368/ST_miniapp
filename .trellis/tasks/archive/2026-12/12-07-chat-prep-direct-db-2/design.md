# 设计：准备阶段直连数据库（第二批）

## 1. 方案

在 `lib/db.ts` 加一个函数调用工具，返回与 supabase-js `.rpc()` 同形的结果，调用方原有的 `if (error)` 分支与 SQLSTATE 判定不用改：

```ts
export async function callDbFunction<T>(
  call: Prisma.Sql, // 全限定名 + 具名参数 + 显式类型，如 experience.fn(p_x => ${x}::uuid)
  signal: AbortSignal,
  options?: { returnsVoid?: boolean }
): Promise<{ data: T | null; error: null } | { data: null; error: DbFunctionError }>;

export function toDbFunctionError(cause: unknown): DbFunctionError; // { code, message, cause }
```

生产库实测（只读事务内 RAISE）：Prisma raw 报错为 `P2010`，`meta.code` = SQLSTATE，`meta.message` = `"ERROR: <原文>"`。所以要去掉前缀，否则 `walletBalanceReason` 的精确匹配会失效。返回 void 的函数用 `$queryRaw` 会报 “Failed to deserialize column of type 'void'”，要走 `$executeRaw`。

| #   | 位置                                                          | 现在                                        | 改为                                                                                                                             |
| --- | ------------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `ChatSessionRepository.getSession`                            | `.from('chat_sessions').select('*')`        | `queryRestShapedRows`，补 5s                                                                                                     |
| 2   | `ConversationHistoryRepository.startTurn / startRegeneration` | `.rpc(start_*)`                             | `callDbFunction`，具名参数，窗口参数沿用函数默认值                                                                               |
| 3   | `ConversationHistoryReads.getContextBeforeTurn`               | `.from('session_chat_display')` + `or` 过滤 | `queryRestShapedRows`，同一条件写成 SQL；排序移到应用层（`to_jsonb` 外层不保证顺序）                                             |
| 4   | `CharacterCardRepository.requireCard`                         | `.rpc('read_session_character_runtime')`    | `callDbFunction`                                                                                                                 |
| 5   | `GenerationObservationRepository.begin`                       | `.rpc('begin_chat_generation_observation')` | `callDbFunction(..., { returnsVoid: true })`，`p_input` 用 `JSON.stringify` 后 `::jsonb`（丢 undefined 键，与 supabase-js 一致） |

## 2. 复用调研

- 复用第一批的 `queryRestShapedRows`、`untilAborted`、`prisma`（含 `applyPrismaObservation` 指标）。
- 复用 `throwConversationRpcError`、`walletBalanceReason`、`SQLSTATE_TO_CODE`：直连结果转成同形 error 后原样传入，不改映射表。
- `platform/observability/events.ts safeDatabaseCode` 已能从 P2010 里取 SQLSTATE；`toDbFunctionError` 把原始 Prisma 错误保留为 `cause`，日志链路不变。
- 函数签名在生产 `pg_proc` 核对：无重载，参数类型与 SQL 中的显式转换一致。

## 3. 可靠性

- **超时**：沿用 5s（`AbortSignal.timeout`）。Prisma 不能取消，超时后调用方不再等；写入型函数（开轮、观测）库里可能已提交——与 REST 中止请求时一样，开轮由 `p_stale_after_seconds` 的残留回收处理，观测开始失败本来就让本轮失败。
- **事务与锁**：开轮函数在函数体内自己加会话行锁，单条 `select fn(...)` 在隐式事务内执行，与 PostgREST 调用一致。
- **连接池**：每轮新增约 5 次直连（其中开轮持锁略久）。第一批后 Prisma P95 33ms、`pool_timeout` 0。上线后盯 `pool_timeout`，出现排队先调连接串 `connection_limit`。
- **权限**：Prisma 用 `postgres`，REST 用 `service_role`，都绕过 RLS；这几个函数不读 `auth.*` / `current_setting`，结果不受角色影响。
- **幂等 / 重试**：不新增重试；写 RPC 原来就不重试。
- **降级**：不做直连失败回退 REST（双路径掩盖问题），发现问题回滚。

## 4. 演进与恢复

- 只改后端，无迁移。合并后 Railway 自动部署。
- 回滚：revert 本 PR 或 Railway 回退上一版本，无数据形态变化。
- 停止条件：`pool_timeout` 出现、Prisma P95 或任一准备阶段 P95 比上线前 24h 劣化 >50%、开轮报错率明显上升 → 回滚。

## 5. 可验证性

- 既有测试改为 mock 直连：`ChatSessionRepository.observability.test`、`conversation-history-postprocess.test`（从 SQL 还原函数名与具名参数，原断言保留）。
- 回归测试：`db-error-cause.test` 补错误转换用例（用户 12-07 确认）。
- 生产只读对比脚本（不入库）：真实会话上 REST vs 直连逐字段对比；写 RPC 在只读事务里 `EXPLAIN`。
- 命令：`pnpm --filter @miniapp/backend typecheck`、后端 vitest、`pnpm lint:complexity`、`pnpm run lint:backend-logging`。
