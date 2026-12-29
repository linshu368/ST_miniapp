# Task Breakdown

| ID  | Status | Task                                                   | Files / Scope                                                      | Depends On | Verification                                          |
| --- | ------ | ------------------------------------------------------ | ------------------------------------------------------------------ | ---------- | ----------------------------------------------------- |
| T1  | Done   | 生产实测 Prisma raw 报错形状与 void 返回；核对函数签名 | 只读事务探测脚本（scratchpad，不入库）                             | -          | 输出 P2010 / meta.code / "ERROR: " 前缀               |
| T2  | Done   | `lib/db.ts` 加 `callDbFunction`、`toDbFunctionError`   | `lib/db.ts`                                                        | T1         | typecheck                                             |
| T3  | Done   | 开轮 / 重新生成 RPC 改直连                             | `ConversationHistoryRepository.ts`                                 | T2         | postprocess 测试（含 session_busy、缺函数、字段不全） |
| T4  | Done   | 会话读取、上下文窗口读取改直连                         | `ChatSessionRepository.ts`、`conversation-history-reads.ts`        | T2         | observability / branch-aware 测试                     |
| T5  | Done   | 角色卡 RPC、观测开始改直连                             | `CharacterCardRepository.ts`、`GenerationObservationRepository.ts` | T2         | typecheck、全量测试                                   |
| T6  | Done   | 错误转换回归测试                                       | `db-error-cause.test.ts`                                           | T2         | 新用例通过                                            |
| T7  | Done   | 生产只读对比 + 写 RPC EXPLAIN                          | 一次性脚本（不入库）                                               | T3–T5      | 逐字段一致、plan-ok                                   |
| T8  | Done   | 全量验证与文档同步                                     | `docs/ARCHITECTURE.md`、模块 spec                                  | T3–T6      | typecheck、test、lint                                 |
| T9  | Todo   | 上线后 24h 对比                                        | Grafana 工程｜03、Railway 日志                                     | 合并部署   | 见 prd 验收                                           |

## 失败路径核对

- 开轮：`55006` → `session_busy`、`P0002` → `session_not_found`，其余 SQLSTATE / 超时 / 连接池失败 → `创建对话轮次失败：…` / `发起重生成失败：…`，不重试。
- 角色卡：`P0404` 或空结果 → `character_not_found`；其他错误 → `查询角色卡失败`（现在带 cause）。
- 观测开始：`P0001` + 余额不足 → `WalletInsufficientBalanceError`；其他 → `保存生成请求与首发意图失败`。
- 会话读取：查无 → `null` / `session_not_found`；失败或超 5s → `查询会话失败：…`，不绑定日志业务上下文。
- 上下文：失败或超 5s → `读取会话上下文失败：…`。

## Execution Log

- 2026-12-07：用户确认第二批范围与待拍板项（Surplus 预登记、畅聊资格、回退开关暂缓；错误转换回归测试现在做）。
- 2026-12-07：T1–T8 完成。后端 vitest 217 文件 / 2404 用例通过（`ranking-stats.integration` 需本机 Docker，未运行，与本次无关）；typecheck、lint:complexity、lint:backend-logging、eslint 通过。
- T1：生产只读事务内实测 Prisma raw 报错 `{code:'P2010', meta:{code:'55006', message:'ERROR: session busy'}}`；void 函数 `$queryRaw` 报反序列化错误、`$executeRaw` 正常。
- T7：生产 6 个真实会话（3 个已泄洪，窗口起点 19 / 494 / 297；3 个未泄洪）：会话读取、上下文窗口、角色卡 REST 与直连逐字段一致；查无会话返回 null，查无角色卡仍为 `character_not_found`；开轮、重新生成、观测开始三个写 RPC 在只读事务里 `EXPLAIN` 通过。
