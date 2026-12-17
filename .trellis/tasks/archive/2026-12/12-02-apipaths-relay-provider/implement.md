# 执行计划

分支 `feat/apipaths-provider`（基于 `origin/main`），PR 目标 main。两个 PR 顺序交付；PR2 依赖 PR1 在 TEST 的真实样本。不自动 push、不 amend。

## PR1：上线 / 下架 / 调通

1. **shared**：`model-providers.ts`（枚举、标签、能力表：`APIPATHS_API_KEY`、`APIPATHS_API_BASE_URL`、默认 `https://apipaths.com/v1`，`promptCachingMode: 'none'`）；`relay-providers.ts`（`RelayProviderSchema`、策略 config、默认值加 `apipaths`）。
2. **runtime-config**：`getLlmProviderRuntimeConfig` 的 relay 分支加 apipaths；`getRelayManagementConfig`/`getRelayProxyUrl` 对 apipaths 返回空管理配置、无代理，不抛错。
3. **目录**：`model-provider-directory.ts` 注册 `RelayProviderDirectoryClient('apipaths')`；确认 `/v1/models` + `/api/pricing` 的授权/能力过滤对真实返回成立（用真实 key 本地跑一次，对比 `supported_endpoint_types`）。
4. **调用**：`generation-body.ts`、`generation-dispatch.ts`、`upstream.ts`、`sync-record-recovery.ts`、`sync-job.ts`、`relay-call-transport.ts` 里写死的平台判断改为共享的中转平台集合；`forwardRelayCall` 增加响应头请求号捕获；`relayAccountRef` 对无管理配置的平台用 base URL。
5. **余额**：`/api/admin/model-providers/:provider/balance` 对 apipaths 返回 `not_configured`；监控轮次不接入。
6. **Admin / admin-client / CLI**：`RelayProviderConfigEditor`、`RelayProviderBalance`、`modelProvidersApi`、CLI `model-provider models|balance`、`configMetadata`、`admin-cli/README.md`、`coverage.ts`。
7. **迁移**：先只读采集 TEST/生产相关函数源码与 CHECK 定义，写迁移文件、扩展 `scripts/test-relay-provider-migration.mjs` 夹具，附回滚说明（见 design §4）。
8. **文档**：`docs/relay-providers.md`、`.trellis/spec/backend/app/relay-providers.md`、`docs/ARCHITECTURE.md`、`packages/backend/.env.example`（只写变量名）、`docs/db/registry.yaml` 说明、`Railway IaC` 引用（若有）。
9. **验证与 TEST 验收**：见下。通过后停下，由用户执行生产迁移。

## PR2：成本对账

10. `relay-call-costs.ts` 的 claim SQL provider 列表加 apipaths，并为 apipaths 分支批量领取（见 design §3）；`call-costs.ts` 排除列表加 apipaths。
11. 新增 apipaths 批量对账模块（放 `features/generation/`，不新建层）：拉 `/api/log/token`、建 `request_id` 索引、逐条判定、事务落库；提高该次请求的响应上限。
12. `relayConversion` 已支持策略；PR2 上线前由运营发布 `llm_relay_provider_config.apipaths`（`quota_per_unit=500000`、`cny_per_unit=1`、`usd_per_cny=<用户确定>`、版本与来源）。

## 验证命令

```sh
pnpm -r typecheck
pnpm --filter @miniapp/shared test
pnpm --filter @miniapp/backend test            # 含 relay-providers.test.ts（在子进程中置空本机可选凭证）
pnpm --filter @miniapp/admin-client test
pnpm --filter @miniapp/admin-cli test
pnpm --filter @miniapp/admin test
pnpm lint:imports && pnpm lint:complexity && pnpm lint:backend-logging && pnpm lint:migrations && pnpm lint:db-contract
pnpm --filter @miniapp/backend logging:validate
pnpm -r --if-present build
node scripts/test-relay-provider-migration.mjs <external-pglite-module> renamed
```

## 失败路径与人工验收

- 失败路径：缺 key、HTML/坏 JSON、401/403、429、5xx、超时（目录与日志）；无请求号头；断流/取消；日志重复/冲突/type≠2/模型不符/窗口滚过；租约丢失；迁移重放与锚点缺失。以现有 `relay-providers.test.ts` 为基础扩展用例；是否新增独立测试文件按 AGENTS 规则：本任务涉及计费/契约/迁移，经此规划确认 **需要在既有 relay 测试文件内扩展回归用例**（不另建新文件）。
- TEST 验收（真实付费调用，少量）：发布一个已验证的 apipaths 模型（如 `gemini-2.5-flash-lite`）→ 前端发送、重新生成、中途停止各一次 → `ops.llm_calls` 有对应行、`request_id` 等于响应头 → 下架后再发送不走 apipaths。
- PR2 TEST 验收：等待补查 → `cost_source='relay_invoice'`、`cost_native_amount` 等于平台日志 `quota`；人为构造一个窗口滚过的旧调用确认 `unavailable`；发布汇率后 `cost_usd` 非空。
- 建议后续把「选模 / 下架 / 重新生成 / 中断」加入 `packages/ui-tests` 的 `@chat` 分组（本任务不做）。

## 生产发布清单

1. PR1 合入 main，`Quality Gate` 通过。
2. 用户在生产手动执行迁移文件（先 TEST 通过）。
3. 设置 Railway production 的 `APIPATHS_API_KEY`、`APIPATHS_API_BASE_URL`（设前确认环境/服务；设后只核对变量名；轮换提醒：该 key 已出现在对话记录中，建议在 apipaths 后台设额度上限并轮换后再设）。
4. 部署完成后 Admin 刷新目录；`admin` CLI 草稿 → diff → 用户同意 → publish 一个模型；线上核对一次真实调用。
5. PR2 同流程。
