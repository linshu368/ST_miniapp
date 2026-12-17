# Task Breakdown

## Status Legend

- Todo: not started
- Doing: currently in progress
- Done: completed and verified
- Blocked: waiting on external input
- Skipped: intentionally skipped with a recorded reason

## Tasks

| ID  | Status | Task                                                     | Files / Scope                                                                   | Depends On | Verification                                                  |
| --- | ------ | -------------------------------------------------------- | ------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------- |
| T1  | Done   | shared 枚举、能力表、relay 策略加 apipaths               | `shared/src/api/model-providers.ts`、`relay-providers.ts`                       | -          | shared test、`pnpm -r typecheck`                              |
| T2  | Done   | runtime-config 读取 `APIPATHS_*`，管理配置/代理空兜底    | `backend/src/platform/runtime-config.ts`                                        | T1         | backend typecheck + 既有 runtime-config 测试                  |
| T3  | Done   | 目录客户端注册并用真实 key 验证                          | `model-provider-directory.ts`、`relay-provider-directory.ts`                    | T1,T2      | 目录用例 + 本地真实刷新一次                                   |
| T4  | Done   | 调用链写死判断改共享集合；响应头请求号；账户引用         | `generation-body/dispatch`、`upstream`、`sync-*`、`relay-call-transport/ledger` | T1,T2      | `relay-providers.test.ts` 扩展用例                            |
| T5  | Done   | 余额 not_configured、监控不接入                          | `admin-model-providers` 路由、`relay-provider-balance`                          | T1         | 路由测试                                                      |
| T6  | Done   | Admin / admin-client / CLI / README / coverage           | `admin`、`admin-client`、`admin-cli`                                            | T1         | 各包 typecheck + test                                         |
| T7  | Done   | 迁移文件与夹具、回滚说明（含只读采集 TEST/生产函数源码） | `shared/migrations/`、`scripts/test-relay-provider-migration.mjs`               | T1         | PG17 WASM harness、`pnpm lint:migrations`、`lint:db-contract` |
| T8  | Done   | 文档与 spec 同步                                         | `docs/relay-providers.md`、spec、`.env.example`                                 | T1-T7      | 文档核对                                                      |
| T9  | Doing  | PR1 全量验证 + TEST 真实验收                             | -                                                                               | T1-T8      | 见 implement.md                                               |
| T10 | Todo   | PR2：claim SQL / 排除列表加 apipaths                     | `relay-call-costs.ts`、`call-costs.ts`                                          | T9         | 既有成本用例                                                  |
| T11 | Todo   | PR2：apipaths 批量对账模块                               | `features/generation/`                                                          | T10        | 精确/重复/冲突/窗口滚过/租约丢失用例 + TEST 验收              |
| T12 | Todo   | 汇率策略发布（用户提供汇率）+ 线上核对                   | `llm_relay_provider_config` 经 CLI                                              | T11        | CLI get 复核、`cost_usd` 非空                                 |

## Execution Log

- 2026-12-02 PR1 代码完成（本地）：shared/runtime-config/目录/调用链/Admin/CLI/迁移/文档；`pnpm -r typecheck`、shared 422、admin-client 21、admin-cli 24、admin 110、backend 2252（用无效 DATABASE_URL 隔离）全部通过；lint:imports/complexity/backend-logging/migrations/db-contract、logging:validate、build 通过；迁移在本机 PG17（生产只读采集的同形库）连跑两遍、守卫拒绝锚点漂移均验证；真实 key 本地目录刷新 34 个模型。发现并修复：已发布的 `llm_relay_provider_config` 无 apipaths 键，schema 与 SQL 校验函数均改为可缺省。待办：TEST 执行迁移与真实验收（T9 剩余）、生产迁移、设置环境变量、部署、发布模型。
- 2026-12-02：创建任务，完成实测调研（models/pricing/log/usage 接口、请求号头、日志 id 不稳定、额度=¥1/500000）。待用户过目规划后 `task.py start`。
