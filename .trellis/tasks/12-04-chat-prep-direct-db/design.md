# 设计：准备阶段直连数据库（第一批）

## 1. 方案

在 `lib/abort.ts`、`lib/db.ts` 各加一个小工具，8 处读取逐个替换实现，方法签名不变：

```ts
/** 等待 work，signal 先到就以 signal.reason 拒绝（Prisma 不支持取消，只是不再等）。 */
export function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T>;

/** 直连读取并返回与 PostgREST 同形的行：select to_jsonb(q) from (<query>) q */
export async function queryRestShapedRows<T>(query: Prisma.Sql, signal: AbortSignal): Promise<T[]>;
```

- `to_jsonb` 走的是 Postgres 自己的 JSON 编码，和 PostgREST 返回的格式一致（timestamptz 为 `2026-12-04T03:12:00.123456+00:00`，numeric 为数字，jsonb 为对象）。所以调用方原有的映射（比如 `normalizeWallet`、`mapVipStatus`）不用改。
- 表名全部写全限定名（`app_core.user_preferences` 等）。仓库现有的 `$queryRaw` 都是这个写法，`docs/ARCHITECTURE.md` 也允许 Prisma 未声明的 schema 走 raw SQL 全限定名。
- Prisma schema 里有 model 而且字段齐全的表直接用 model：`runtime_config` → `prisma.miniappRuntimeConfig`，`character_creations` → `prisma.characterCreation`。`user_preferences`、`users` 的 Prisma model 缺列（`selected_model_id`、`pref_drive_mode`、`display_name` 等），改 schema 会牵动 `prisma generate` 和镜像构建，所以这两张表走 raw，不改 schema。

| #   | 位置                                                                       | 现在                                         | 改为                                                                      |
| --- | -------------------------------------------------------------------------- | -------------------------------------------- | ------------------------------------------------------------------------- |
| 1   | `platform/runtime-config.ts` 三个 direct/strict 读取                       | `.from('runtime_config')`                    | `prisma.miniappRuntimeConfig.findUnique/findMany` + `untilAborted`        |
| 2   | `MiniappUserSettingsRepository.readGenerationConfig`                       | `.from('user_preferences')`                  | `queryRestShapedRows`                                                     |
| 3   | `UserProfileRepository.readNames`                                          | `.from('users')`                             | `queryRestShapedRows`                                                     |
| 4   | `UserPersonaRepository.readPromptSettings`                                 | `.rpc('get_character_prompt_settings')`      | `select * from app_core.get_character_prompt_settings($1::uuid,$2::uuid)` |
| 5   | `ConversationHistoryRepository.recoverStaleStreaming` 的候选查询           | `.from('chat_history').select(TURN_COLUMNS)` | raw，只查 `id`（循环里只用到 id）                                         |
| 6   | `MiniappVipRepository.readSnapshot` 的会员读取；`UserMarksRepository.read` | REST                                         | `queryRestShapedRows`                                                     |
| 7   | `getCharacterCreatorOwner`                                                 | REST                                         | `prisma.characterCreation.findUnique`                                     |
| 8   | `MiniappWalletRepository.findByUserId`                                     | `.from('user_wallets').select('*')`          | `queryRestShapedRows`（`select *`，含生成列 `total_credits`）             |

`withConversationPreparationDeadline`（`turn-preparation.ts`）的逻辑和 `untilAborted` 一样，改为委托给它，不留两份实现。

## 2. 复用调研

- **超时工具**：`novels/catalog.ts withDeadline`、`payment/PaymentAlertMonitor withTimeout`、`drama/* withTimeout` 等都是各模块私有的局部实现，按毫秒计时；`turn-preparation.ts withConversationPreparationDeadline` 按 signal。`untilAborted` 放在独立的 `lib/abort.ts`（不带 Prisma 副作用，mock `lib/db.js` 的测试也不受影响），按 signal（调用方用 `AbortSignal.timeout(5_000)` 保持原来的 5s 语义）。除了 turn-preparation 那一份，其余局部实现不在本任务范围内收敛。
- **Prisma 客户端与观测**：复用 `lib/db.ts` 的 `prisma`。所有操作已经由 `applyPrismaObservation` 记录 `st_prisma_operation_duration_seconds`（含池等待、`pool_timeout`），不新增指标。
- **raw SQL 先例**：`features/free-zone/repository.ts`、`generation/call-ledger.ts` 等 20 多处 `$queryRaw` 全限定名。
- **数据库函数**：`app_core.get_character_prompt_settings(uuid, uuid)` 原样调用，不新建对象。
- **不复用**：不把 supabase-js 换成自建的 PostgREST 兼容层（过度设计）；不改 Prisma schema（理由见上）。

## 3. 可靠性

- **超时**：保留每处原来的 5s 上限（vip_memberships 原来没有上限，这次补上 5s，和同类读取一致）。Prisma 查询无法取消，超时后查询在库里继续跑完，这几处都是主键或索引单行读取，影响可以忽略。
- **连接池**：生产 `DATABASE_URL` 是 Supavisor 会话模式（5432），没有设置 `connection_limit`，用 Prisma 默认值。现在 Prisma P90 约 27ms，库 `max_connections` 90、当前约 22 个连接。新增的负载是每轮对话约 8 次单行读取，加上全站读配置。全站读配置原来就有 microtask 合批和在途去重，这次保留，查询数不变。上线后盯 `pool_timeout` 和 Prisma P95，出现排队就在连接串上调 `connection_limit`（配置项，不用改代码）。
- **权限**：Prisma 用 `postgres` 角色，而 REST 用 `service_role`，两者都绕过 RLS，读到的数据范围不变。
- **失败语义**：Prisma 抛出的异常按原来 `{error}` 分支的处理方式翻译：配置读取降级并发出原来的 `config.read_failed` / `config.batch_read_failed` 事件；strict 读取抛 `RuntimeConfigReadError`；其余抛原来的中文错误文案，`cause` 带上原始异常。
- **幂等、事务、并发**：全是只读，不适用。残留回复的认领和收尾写入仍走原路径，不变。
- **降级**：不做「直连失败回退 REST」。两条路径各自都可能失败，双路回退会掩盖问题、增加复杂度；发现问题直接回滚。

## 4. 演进与恢复

- 发布：只改后端，不需要迁移，不改前端。合并后 Railway 自动部署。
- 回滚：revert 本 PR 即可，没有数据形态变化。
- 停止条件：上线后出现 `pool_timeout`，或者 Prisma P95 / settings 阶段 P95 比基线明显劣化（>50%）→ 回滚并排查连接池。
- 第二批（写入 RPC、带锁读取）另开任务，等本批观察 1–2 天后再做。

## 5. 可验证性

- 单元测试：更新 mock 了 supabase 读取的既有测试，改为 mock `prisma`，涉及 runtime-config、model-tiers、platform-instructions、rechargeRules、vip-status、钱包与偏好相关测试，按实际运行结果确认清单。不新增测试文件。
- 行形状一致性：在 test 库上逐条对比同一行经 REST 和 `queryRestShapedRows` 读出的 JSON，覆盖 timestamptz、numeric、jsonb、null 字段。
- 命令：`pnpm --filter @miniapp/backend typecheck`、`pnpm --filter @miniapp/backend test`、`pnpm lint:complexity`、`pnpm run lint:backend-logging`。
- 上线后：看 Grafana「工程｜03」面板的「调用前各阶段」和「Prisma 操作 P95」，对比上线前 24h；Railway 搜 `supabase.rest_wait`，确认不再出现本批改过的对象。
