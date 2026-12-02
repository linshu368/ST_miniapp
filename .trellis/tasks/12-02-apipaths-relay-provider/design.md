# 设计：apipaths 作为第 3 个中转平台

## 1. 复用调研

| 已检索                                                                                                                         | 结论                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `shared/api/model-providers.ts`、`relay-providers.ts`                                                                          | 扩展：枚举、能力表、`RelayProviderSchema`、策略 schema 各加 `apipaths`                                                               |
| `platform/runtime-config.ts`（`getLlmProviderRuntimeConfig`）                                                                  | 扩展：`packy/onexmodel` 分支的通用 relay 分支直接加 `apipaths`（读 `APIPATHS_API_KEY/BASE_URL`）                                     |
| `platform/relay-provider-directory.ts`                                                                                         | 复用：`/v1/models` 授权列表 + 公开 `/api/pricing` 作能力补充，价格保持 NULL，已通用；`getRelayManagementConfig` 在无管理配置时已兜底 |
| `model-provider-directory.ts` 注册表                                                                                           | 扩展一行                                                                                                                             |
| `features/generation/relay-call-transport.ts`、`relay-call-ledger.ts`、`relay-usage.ts`                                        | 复用，但**请求号来源要改**：现取响应体 `request_id`，apipaths 在响应头 `x-oneapi-request-id`（体里只有 `id=chatcmpl-<同号>`）        |
| `generation-body.ts`、`generation-dispatch.ts`、`upstream.ts`、`sync-record-recovery.ts`、`sync-job.ts`                        | 写死 `packy/onexmodel` 的判断，改为引用 shared 的中转平台集合（`RelayProviderSchema.options`），不再逐个点名                         |
| `relay-call-costs.ts` + `relay-invoices.ts`（`/api/log/self`、系统令牌、`keyScope`、按页过滤）                                 | 不能复用于 apipaths（无系统令牌，接口无过滤）；claim SQL 的 provider 列表需含 apipaths；新增 apipaths 专用批量对账路径               |
| `call-costs.ts`（OpenRouter/Surplus 逻辑，`NOT IN ('packy','onexmodel')`）                                                     | 排除列表加 apipaths，避免被旧路径当「unavailable」关闭                                                                               |
| `provider-balance-monitor-round.ts`、`payment-alert-monitor.ts`、`relay-provider-balance.ts`                                   | 不接入监控；balance 路由对 apipaths 返回 `not_configured`                                                                            |
| Admin：`RelayProviderConfigEditor`、`RelayProviderBalance`、`modelProvidersApi`、CLI `model-providers.ts`、`configMetadata.ts` | 扩展平台列表；README/coverage 同步                                                                                                   |
| DB：`20261124_relay_provider_expand.sql`                                                                                       | 不改旧文件；新迁移按同样「锚点 + 校验」做法扩展（见 §4）                                                                             |

拒绝：新建独立 provider 表、通用适配框架、把 apipaths 伪装成 openrouter/surplus。

## 2. 调用与请求号（PR1）

- 出口、SSE/非流式、首字截止、竞速、恢复沿用既有；流式带 `stream_options.include_usage`（框架已有 `generation-body` 的 relay 分支）。
- `forwardRelayCall`：对 apipaths 在拿到 `Response` 后读取头 `x-oneapi-request-id` 作为 `observation.requestId`；头缺失时回退为去掉 `chatcmpl-` 前缀的响应体 `id`；两者都没有则保持 NULL（该调用对账终态 unavailable，不猜）。`generationId` 仍记响应体 `id`。
- 失败路径：HTTP 非 2xx、断流、取消、首字超时沿用既有 `call_status/end_reason`；请求号在拿到响应头时即写入，所以即使中途断流也能对账已产生的消耗。
- `provider_account_ref`：沿用 `relayAccountRef(provider)`；apipaths 无管理配置，哈希输入改为「base URL」，不含 key，轮换 key 不改变账户身份。

## 3. 成本对账（PR2）

接口：`GET {origin}/api/log/token`，`Authorization: Bearer <调用 key>`（key 级只读；日志只含该 key 的记录，所以天然限定账户/key，不需要 `keyScope`）。

批量流程（每轮，复用成本 worker 的 10 分钟节拍，但对 apipaths 更密）：

1. claim：沿用 `ops.llm_cost_jobs` 租约（180 秒）；apipaths 一次领取最多 200 条 `pending` 且 `dispatched_at` 在 24 小时内、`next_retry_at` 已到的调用（框架其他平台仍是每轮最多 1～2 条，不改）。
2. 一次 GET 日志（超时 8 秒，响应上限提高到 4 MiB，仅此调用；失败整批 `pending` 退避，429 按 `Retry-After`），本地按 `request_id` 建索引。
3. 逐条判定：
   - 唯一命中且 `type=2`、`model_name` 等于调用记录的模型 → `matched`，`upstream_log_id=request_id`，`cost_native_amount=quota`，`cost_native_unit='quota'`，`cost_source='relay_invoice'`，并用日志的 `prompt_tokens/completion_tokens`（`COALESCE`，不覆盖已有值）。
   - 同一 `request_id` 出现多行且字段不一致 → `conflict`；多行一致视为重复 → 取第一行（不重复计费，唯一索引兜底）；`type` 非 2 或模型不符 → `conflict`；`quota` 非法 → `unavailable`。
   - 未命中：若日志中最老一行的 `created_at` 仍早于该调用 `dispatched_at - 60 秒`，说明窗口覆盖了该调用 → 尚未入账，保持 `pending` 重试；否则窗口已滚过 → `unavailable`。日志为空 → `pending`。
4. 状态落库沿用 `complete()` 的事务与租约校验（失去租约不提交）；唯一索引 `(provider, provider_account_ref, upstream_log_id)` 保护同一请求只记一次。
5. USD：按策略 `llm_relay_provider_config.apipaths` 换算（`quota_per_unit=500000`、`cny_per_unit=1`，`usd_per_cny` 待运营发布）；缺换算时 `cost_usd` 为 NULL，`cost_pending` 保持，额度可见。

容量与风险：日志整表下载约 1 KiB/条，上限未确认（若 1000 条约 1 MiB）；一次请求结清整批所以带宽有限；请求是只读 GET，不重试 POST。若上线后观察到响应被截断或上限更大，在复盘里调整提取方式。

## 4. 数据库迁移（PR1，一个新文件）

文件：`packages/shared/migrations/<日期>_apipaths_provider_expand.sql`，只扩展，不改旧迁移，不改钱。内容：

- 3 张表的 provider CHECK（`ops.llm_calls`、`experience.chat_generation_attempts`、`experience.chat_generation_requests`）加入 `apipaths`，先 `NOT VALID` 再 `VALIDATE`，沿用旧迁移做法。
- `ops.llm_calls` 的 raw_usage 容量约束（`provider NOT IN ('packy','onexmodel') OR …`）加入 apipaths。
- `admin.validate_model_catalog_core`、`experience.record_llm_call_metadata`、`experience.select_chat_generation_delivery`、`experience.list_chat_settlement_candidates`：按锚点替换，**只校验锚点出现次数（预期值）与替换后含 `apipaths`，不做整函数 md5 守卫**——旧守卫在 `select_chat_generation_delivery` 于 11-26 被后续迁移改过后已不可靠；已含 `apipaths` 则跳过（幂等）。
- `admin.validate_llm_relay_provider_config`：允许 `apipaths` 键并逐平台校验；`CREATE OR REPLACE` 整函数（它是本框架自有函数，无其他迁移改过）。
- `analytics.llm_call_costs`：未知 USD 口径 `provider IN ('packy','onexmodel')` 扩为含 apipaths，保留 reloptions/ACL。
- `admin.managed_config_keys` 不变；`registry.yaml` 无新增表/列，只更新说明。

实施前置：只读采集 TEST 与生产这些函数的当前源码并核对锚点；迁移先本地 PG17（`scripts/test-relay-provider-migration.mjs` 的 harness 扩展）→ TEST → 用户手动执行生产，每文件独立记账；回滚：不收窄 CHECK，禁用 apipaths 模型发布并保留历史数据，数据库异常 forward-fix（沿用 relay 文档口径）。

## 5. 可靠性

| 故障                  | 处理                                                                        |
| --------------------- | --------------------------------------------------------------------------- |
| key 缺失/错误         | 目录 `missing_credentials` / `auth_failed` 明确可见；不影响其他平台         |
| 上游 5xx、超时、断流  | 沿用既有首字截止、兜底、恢复；账本只记一次终态                              |
| 日志接口失败/429/超时 | 整批保持 `pending`，指数退避，24 小时终结 unavailable；不影响交付与用户扣费 |
| 日志上限/截断         | 用最老行时间判断窗口是否覆盖，不猜；上线后观察 `unavailable` 比例           |
| 重复/冲突/退款        | 不认领，终态 unavailable/conflict（框架既有口径）                           |
| 并发                  | 租约 + 唯一索引；多副本不会重复写账单                                       |
| key 被用于其他用途    | 日志含非本系统请求，但只按 `request_id` 匹配，不会误认                      |

## 6. 演进与发布顺序

1. PR1 合入 main（含迁移文件，部署不自动执行迁移）。
2. TEST：执行迁移 → 部署 → 在 TEST 配 `APIPATHS_*` → 发布一个模型 → 真实验收。
3. 生产：用户手动执行迁移 → 我设置 `APIPATHS_API_KEY/BASE_URL`（Railway production，设前确认环境与服务名，设后只核对变量名）→ 部署 → 运营发布模型（`admin` CLI 先给 diff、你同意后 `--yes`）。
4. PR2（成本）基于 PR1 的真实样本，同流程发布；`llm_relay_provider_config.apipaths` 换算配置在 PR2 上线前发布。
5. 停止条件：目录刷新失败率异常、首字/断流相对其他平台显著恶化、`unavailable` 对账比例过高。回滚：下架模型（CLI 草稿发布）→ 保留数据与迁移。

## 7. 观测

沿用 `provider.directory.completed`、`llm.call_record_completed`、`llm.call_cost_lookup_completed` 与 `runObservedJob`，新增字段仅限 provider、结果、命中数、窗口覆盖标志、耗时、错误码。成本、成败、首字耗时在既有 `ops.llm_calls` 与看板按 provider 拆分（上线后核对 `st-chat-cost`、`st-chat-success` 是否自动出现 apipaths，不新增看板）。
