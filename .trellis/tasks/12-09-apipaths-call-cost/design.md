# 设计

## 流程（每 10 分钟，挂在现有 `runCallCosts` 里，独立 try/catch）

`settleApipathsCallCosts()`（新文件 `apipaths-call-costs.ts`）：

1. 读换算：`readRelayProviderPolicy('apipaths')` → `relayConversion().usdPerQuota`。为空（配置没发布）就整轮跳过并 warn，行保持待补，不写出「已知但 0」的假数据。
2. 过期：apipaths 中 `cost_source IS NULL` 且派发超过 24h 的行标 `unavailable`，对应 job 标 `unavailable`（日志窗口早已滚过，拿不到了；历史暂缓，日后要补可按 `provider='apipaths' AND cost_source='unavailable'` 重做）。
3. 读待补：24h 内 `cost_source IS NULL` 的 apipaths 行（id、request_id、model、dispatched_at、provider_account_ref）。没有就不调平台。
4. 拉日志：对配置了 key 的每个 key_slot（default / secondary）各调一次 `/api/log/token`（单次，超时 30s，响应上限 4 MiB；实测约 0.93 MiB、10–14s）。
5. 判定（纯函数 `planApipathsCosts`）：
   - 有 request_id 且日志里恰好一条 type=2 记录、模型一致 → 按该条 quota 记账（可能是 0）。
   - 多条 type=2 或模型不一致 → 不动（24h 后过期为 unavailable），计数记日志。
   - 派发不到 15 分钟 → 等（平台在请求结束才写日志；影子最长 60s）。
   - 没有 request_id（没收到响应头，平台出字前取消不扣费）→ 记 0。
   - 有 request_id 但日志里没有 type=2，且所有已配置 key 的日志本轮都拉成功、派发时间晚于两把 key 日志中最早一条 + 120s（覆盖窗口内，留时钟偏差余量）→ 记 0。
   - 其他（某把 key 拉失败、在窗口外）→ 不动，下一轮再看。
6. 写入：批量 `UPDATE ... FROM unnest(...) WHERE cost_source IS NULL`，写 `cost_native_amount/unit/usd_per_native_unit/cost_usd/cost_source='relay_invoice'`、token 数（COALESCE）、`raw_usage.billing_detail`；对应 job 标 `complete`。

## 关键约束

- 不按时间/模型相似度猜，只按 request_id 精确匹配（与现有 relay-invoices 原则一致）。
- 日志条目的 `id` 是 1..1000 的位置序号、不稳定，**不写 `upstream_log_id`**（它有唯一索引，写序号会冲突）；request_id 已在行上。
- `billing_detail.match` 新增 `no_charge`（日志确认没扣费 / 没请求号），与 `matched` 区分；读者只有后端自身。
- 两把 key 的 `provider_account_ref` 相同，匹配不需要 key_slot；仍校验行的 account_ref 等于当前环境的值。

## 复用

- HTTP：`relayGet`（超时、错误分类、observedFetch 观测），只加一个可选 `maxBytes` 透传给 `readRelayJson`。
- 换算：`readRelayProviderPolicy` / `relayConversion`；配置 schema 早已有 apipaths 项，admin CLI 可发布。
- 调度：现有 `llm_call_costs` 任务（`runCallCosts`），不新增定时器。
- 不复用 `relay-call-costs.ts` 的逐条租约查询：该接口不能按 request_id 查，只能整批拉、整批匹配。

## 可靠性

- 超时 30s、不重试（下一轮自然重试）；失败只 warn，不影响其他供应商成本任务。
- 幂等：更新带 `cost_source IS NULL`，多副本同时跑写同样结果。
- 容量：每轮 2 次 ~1MB 请求、一次 ≤ 数千行的批量更新。按当前量（两把 key 各约 1000 条/14–19h）覆盖充足；若调用量涨到每把 key 10 分钟超过 1000 条，窗口外的行会在 24h 后变 unavailable（日志有 `uncovered` 计数可观测）。
- 回滚：回滚 PR 即可；已写入的成本保持（真实账单）。

## 发布顺序

1. 合并部署代码（换算为空时自动跳过，不会误写）。
2. 用户给定汇率后用 admin CLI 发布 `llm_relay_provider_config.apipaths`：quota_per_unit=500000、cny_per_unit=1、usd_per_cny、conversion_version、conversion_source。
3. 首轮会把 24h 外的 ~8.5k 历史行标 unavailable，24h 内的按日志补齐。
