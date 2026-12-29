# 设计

## 1. 复用调研

| 检索对象                                                           | 结论                                                                                                                                                                                            |
| ------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `platform/config.ts` 的 `setGlobalDispatcher(new ProxyAgent(...))` | 扩展：在不设代理的分支挂同一套 npm undici 的 `Agent`。生产在 venice-http / relay-provider-http 已用 undici 7.16，运行时兼容性已有线上验证                                                       |
| `first-token-fallback.ts`（竞速、`budget_skipped`、`reserveMs`）   | 不改：它只读传入的 `remainingFirstTokenMs` / `totalBudgetMs`，上游把 policy 的时限延长后自然生效；兜底发出不等观测写入（`deferPersistence`）                                                    |
| `generation-dispatch.ts`                                           | 不改：`remainingFirstTokenMs = policy.deadlineMs - elapsed`，`policy` 就是 `request.model.firstTokenPolicy`，与 `scope.policy` 是同一对象（`generate.ts` 中 `model.firstTokenPolicy = policy`） |
| `turn-control.ts` 首字计时器                                       | 扩展：加 `extendFirstTokenDeadline`，重设计时器，超时打点用当前时限                                                                                                                             |
| `turn-execution.ts` `onBeforeDispatch` / `createDeltaEmitter`      | 扩展：在 `emitStart()` 前做保底判断；delta 检查读 `policy.deadlineMs`，延长后自动一致                                                                                                           |
| `turn-scope.ts` `createStartEmitter`                               | 不改：发 start 时读 `policy.deadlineMs`                                                                                                                                                         |
| 前端 `first-token-observation.ts` `identify()`                     | 不改：收到 start 的 `first_token_deadline_ms` 已会重置计时器                                                                                                                                    |
| `generation-runtime.ts`                                            | 确认顺序：`onBeforeDispatch` 先于 `dispatchGeneration`                                                                                                                                          |

## 2. 方案

### 2.1 连接保活

`config.ts`：没有设置代理时，`setGlobalDispatcher(new Agent({ keepAliveTimeout: 30_000, keepAliveMaxTimeout: 60_000 }))`。

- Node 默认空闲 4s 就断开连接；改成 30s 后，Supabase REST 和模型平台的连接在流量低谷也能复用。
- `keepAliveMaxTimeout` 限制服务端 Keep-Alive 提示的上限。
- 其它参数（连接超时、每个源不限连接数）保持 undici 默认，与现在一致。

### 2.2 兜底保底时长

在 `onBeforeDispatch` 中，观测登记完成后、`emitStart()` 之前：

```
elapsed = now - requestStartedAt
if policy.deadlineMs - elapsed < policy.fallbackTimeoutMs:
    configured = policy.deadlineMs
    policy.deadlineMs = ceil(elapsed + fallbackTimeoutMs)
    control.extendFirstTokenDeadline(policy.deadlineMs)
    log.sys.warn(conversation.first_token.deadline_extended, ...)
```

- 延长的上限是 `fallbackTimeoutMs`（运营平台校验保证它小于总时限），所以最坏情况比配置值多 3s（付费最长约 9.5s，事故中准备阶段 P95 约 5.5s，对应约 8.5s）。
- 延长后进入竞速时，剩余时间约等于预留时间，按既有逻辑跳过首发、只发兜底；兜底有完整的预留时间。这与现在「剩余不够就跳过首发」的语义一致。
- 准备阶段本身超过总时限的（整轮计时器已经到点）：`onBeforeDispatch` 开头的 `throwIfAborted` 照常失败，不延长。

拒绝的方案：

- 改 `first-token-fallback.ts` 在内部延长：竞速模块管不到整轮计时器和 start 事件，需要额外的回调把状态传出去。
- 新增「保底时长」配置项：直接复用 `fallback_timeout_ms` 的语义「给兜底的预留」就够了。
- 预热请求（定时探测保活）：会对第三方 API 产生持续请求，只能保住单条连接，收益不确定。暂不做。

## 3. 可靠性

- **超时**：时限只会延长、不会缩短，延长幅度有上限；110s 的执行总超时不变。
- **重试 / 幂等**：没有新增重试。保活加长后，复用连接时可能遇到对端刚好关闭的连接，非幂等的 POST 不会自动重试，会表现为首发 `upstream_error(network)`，并立即触发兜底。这个风险可以接受，上线后观察。
- **并发**：policy 是每轮独立的对象，不跨轮共享。
- **降级**：两项改动都是纯时间或连接层面的，失败时退回现有行为。
- **可观测**：既有 `st_generation_network_stage_seconds`（connection_wait）、`st_chat_fallbacks_total` 和 attempts 表；新增一条 warn 日志记录延长事件。

## 4. 演进与回滚

- 不涉及迁移，也不改契约。回滚就是 revert 这个提交并重新部署。
- 停止条件：上线后 24h 内首发 `network` 错误率明显上升（相比基线），就回滚保活改动。
