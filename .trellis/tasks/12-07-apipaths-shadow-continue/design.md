# 设计

## 流程

1. `generation-dispatch` 在首发是 apipaths 时给 `forwardWithFirstTokenFallback` 传 `shadow`（上限 60s + 回调）。
2. 竞速里，影子候选的主请求 attempt 的信号**不挂本轮信号**（本轮写完、首字总时限之后仍要能跑），改为本轮信号中止时手动转发；进入影子后只认用户停止（`GenerationAbortReason('USER_STOP')`）。
3. 兜底胜出（claim）时：影子候选不 abort，照旧当场 `recordTerminal(cancelled)` 并按 race_lost 记（attempt 行、ops.llm_calls 落败行、`primaryCallEnds`、attempt 指标与原来完全一致），同时启动上限计时器（剩余 = 60s − 已跑）。
4. 影子出字：peek 不再检查首字总时限，`claim` 遇到影子 attempt 改为把 replay 的 Response 交给 `shadow.onFirstToken`；没出字就结束（上游报错、断流、上限、用户停止）交给 `shadow.onNoOutput`。每个 attempt 只报一次。
5. `shadow-primary.ts`（新文件）：用现有 `runStreamPass` 读完剩下的流（stall/拒答/上游报错/5400 字），结束后记指标 `st_chat_shadow_primaries{platform,model,lane,key_slot,outcome,end}` 与首字/时长分布，pino info `chat.shadow_primary.completed`。

## 复用

- 判定：`runStreamPass`（stream-pass.ts）、`toRecoveryRules` 口径、`readChatRecoveryConfig` 缓存、`CHAT_MAX_VISIBLE_CHARS`。
- 计费观测：`forwardRelayCall` 的 attemptSignal 与读流包装不变，影子读完时它照常把 status/usage 写进同一行 ops.llm_calls（end_reason 保留首次写入的 cancelled）。
- 拒绝的方案：把影子结果写进 primary_outcome（改看板口径）；新建 ops 表（只需聚合计数，指标足够）。

## 可靠性

- 超时：每个影子有硬上限 60s（从派发起算），到点 abort 连接；用户停止立即 abort。
- 并发：影子只在 apipaths 首发输掉时出现，量 ≈ apipaths 首发的 60%；会多占平台渠道并发（已知风险，可能加重上游 429），停止条件见下。
- 任何影子异常只记 warn，不影响本轮交付与结算。
- 回滚 / 停止条件：平台 429 明显上升或成本异常 → 回滚 PR（无配置、无数据迁移）。
