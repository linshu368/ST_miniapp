# 设计：OpenRouter 余额低于阈值告警

## 1. 复用调研

| 检索对象                                                        | 结论                                                                                                                                                                      |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `features/alerting/publisher.ts` `repository.ts` `semantics.ts` | 复用。`ops.alert_incidents` 按 fingerprint 做状态机：持续 firing 且同级别不再入 outbox，healthy 才产生 recovered。重复/并发副本天然去重（行锁 + `isNewer`），无需自建去重 |
| `features/generation/provider-alerts.ts`                        | 参考其 `AlertEvaluation` 构造方式；不改其 402 逻辑。`feishuNotificationSuppressed` 对 `:generation:` 指纹不抑制恢复，新告警沿用，无需改 delivery-worker                   |
| `features/generation/call-costs.ts`                             | 定时任务模板：`setInterval` + `runObservedJob` + `observeBackgroundRun` + 启动延迟 + 运行中跳过 + `stop*` 挂 `onClose`                                                    |
| `features/generation/openrouter-metadata.ts`                    | 复用 `clientFetch(operation, provider)` 观测包装与 `LLM_API_KEY` 取值方式                                                                                                 |
| `platform/openrouter-models.ts`                                 | 不复用：只服务模型目录，语义不同                                                                                                                                          |
| `LlmModelProviderSchema`                                        | 已含 `openrouter`，无需改 shared 契约                                                                                                                                     |

不复用 `provider-alerts.ts` 的 `LlmProviderAlertObserver`：它是请求响应驱动的内存事故机，余额告警是定时轮询驱动，且状态由 DB 事故表权威持有，无需进程内状态。

## 2. 方案

新增两个文件、改一个文件，均在 `packages/backend/src/features/generation/`（+ `app.ts`）：

1. `openrouter-credits.ts`：`fetchOpenRouterBalance(): Promise<{ ok: true; balanceUsd } | { ok: false; reason; httpStatus? }>`（失败带原因枚举，供日志使用）。`GET https://openrouter.ai/api/v1/credits`，`AbortSignal.timeout(10s)`，不重试；非 2xx、非 JSON、字段非有限数、缺 key 一律返回 `ok: false`。余额 = `total_credits - total_usage`。
2. `balance-alert-job.ts`：
   - 常量 `BALANCE_ALERT_THRESHOLD_USD = 20`、`INTERVAL_MS = 5min`、`STARTUP_DELAY_MS = 30s`。
   - `runBalanceCheck(deps)`：取余额 → `null` 则 warn 并跳过；否则按 `remaining <= 20` 构造 `AlertEvaluation`，交 `AlertPublisher.publish(..., { notify: true })`。
   - 每轮都发布当前状态（firing 或 healthy）：未跨阈值时 `persist` 不产生 outbox，仅刷新事故行的 metrics/时间戳；`healthy` 且无事故时返回 duplicate。
   - 发布失败只记日志，下一轮自然重试（状态仍由下次评估决定，无需内存状态）。
   - `startBalanceAlertJob` / `stopBalanceAlertJob` 模仿 call-costs。
3. `background-jobs.ts` + `app.ts`：新增 generation 域统一入口 `startGenerationBackgroundJobs/stopGenerationBackgroundJobs`（含 call-costs 与新任务），`app.ts` 只替换原 `startCallCostJob/stopCallCostJob` 两处调用。原因：直接加两行会让 `buildApp` 从 ≤120 行涨到 122 行，触发 `lint:complexity` 阻断。

### AlertEvaluation 字段

- `domain: 'generation'`，`service: 'llm_generation'`，`rule_id/rule_group: 'provider-balance-low'`，`rule_version: '1'`
- `fingerprint: ${env}:generation:openrouter:balance_low`（含 `:generation:`，恢复卡片不被抑制；与 402 的 `...:openrouter:quota_exhausted` 不同）
- `severity: 'P0'`，`location: { kind: 'dependency', component: 'openrouter' }`，`confidence: 'confirmed'`
- `title: P0 openrouter 账户余额不足`；`summary` 含余额与阈值（美元，保留 2 位）；`metrics: balance_usd, threshold_usd`；不放 samples 的模型引用（无模型维度；若 schema 要求非空 samples，用 `kind: 'dependency'` 之类的合法值，实现时按 schema 核对）
- `recommended_action`：给 OpenRouter 账户充值并确认自动充值；充值后下一轮自动恢复

## 3. 可靠性设计

- 超时：fetch 10s；任务轮次之间互斥（`running` 标志）。
- 重试：不做轮内重试，5 分钟一轮即天然重试。
- 失败语义：查询失败 ≠ 余额充足，绝不据此发 healthy；发布失败不影响业务路径（任务独立于请求）。
- 幂等/并发：多副本同时跑，`FOR UPDATE` 行锁 + `isNewer` 去重，最多产生一张 firing 卡片；/credits 为只读，重复调用无副作用。
- 限流/容量：每副本每 5 分钟 1 次 GET，可忽略。
- 响应体只读取 `total_credits`/`total_usage` 两个数值，不记录原文。

## 4. 最小充分方案（拒绝的过度设计）

- 不做通用"供应商余额监控框架"（本次仅 OpenRouter）。
- 不做可配置阈值、不新增 runtime-config key、不新增 DB 表/列（状态在现有 `ops.alert_incidents`）。
- 不改 `delivery-worker`、`provider-alerts.ts`。

## 5. 演进与恢复

- 无迁移、无 shared 契约变更；发布即生效。
- 回滚：revert PR；遗留的 open 事故行不会再被刷新，可按已有手册把对应 fingerprint 的 pending/failed 任务置 `abandoned`。
- 发布后首轮若余额 ≤ $20 会立刻发一次卡片（符合预期）。

## 6. 日志与可观测

复用 `runObservedJob('openrouter_balance_alert', ...)` 与 `observeBackgroundRun`；`clientFetch('generation.balance', 'openrouter')` 提供外部调用观测。业务事件：

- `llm.balance_alert.checked`（info，每轮摘要：`balance_usd`、`threshold_usd`、`below_threshold`、`publish_result`）
- `llm.balance_alert.fetch_failed`（warn，`err` 安全投影）
- `llm.balance_alert.publish_failed`（warn）

不记录 API key、响应原文。告警沿用 AlertPublisher 管道，默认日志告警关闭。

## 7. 验证

- 单测 `balance-alert-job.test.ts`：余额 21 → healthy；=20 → firing；<20 → firing；null → 不发布；发布 failed → 不抛出；`fetchOpenRouterBalance` 对非 2xx/非法 JSON/缺字段返回 null。
- 既有：`provider-alerts.test.ts`、`publisher.test.ts`。
- 命令：`pnpm --filter backend typecheck`、`pnpm --filter backend test -- balance-alert`、`pnpm lint:backend-logging`、`pnpm lint:complexity`。
- 人工：上线后在生产用 `railway logs` 核对 `llm.balance_alert.checked`；余额当前 ≤ $20 时应立刻在飞书群看到一张卡片。
