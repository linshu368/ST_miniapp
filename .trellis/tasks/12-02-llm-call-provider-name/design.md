# 设计：记录每次模型调用的实际供应商

## 复用调研

| 检索对象                                                                     | 结论                                                                                                                                      |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `ops.llm_calls.provider_name`（6a-2c-1 已有列）                              | 复用，不加列。现在只有交付那一路由 `record_llm_call_metadata` / Surplus 记录函数写                                                        |
| `call-costs.ts` 10 分钟补成本任务                                            | 扩展。它已经给没成本的 OpenRouter 行查 `/generation`、给不代表 attempt 的 Surplus 行查 `/requests/<id>`，同一份响应里就有 `provider_name` |
| `call-cost-rules.ts` `planPendingCall`                                       | 扩展一条：Surplus 代表 attempt、2 小时后仍没成本、有请求号 → `surplus_lookup`（原来 unavailable）                                         |
| `surplus-call-costs.ts` + `SurplusResponseCapture.projection().providerName` | 复用 capture 的字段投影，返回值从金额改成 `{ usd, providerName }`                                                                         |
| `openrouter-metadata.ts` `buildGenerationMetadata`                           | 不复用整套映射（那是交付行的完整统计）；补成本处只取 `provider_name` 一个字段                                                             |
| `analytics.llm_call_costs` 视图                                              | 扩展：末尾加列。依赖视图 `llm_turn_costs`、`free_zone_call_costs` 只按名取列，不受影响                                                    |
| 实时路径（`first-token-fallback.ts` 读首个数据块的 `provider`）              | 不用：超时那一路恰好没有数据块，事后查才是唯一来源，一个来源就够                                                                          |

## 数据落位（CONTRACT §3.2）

- 列：`ops.llm_calls.provider_name`（O 观测，已有）。权威写入：交付行仍是原写入方；其余行由 `packages/backend/src/features/generation/call-costs.ts` / `surplus-call-costs.ts`。只填空值（`COALESCE`），保留期随表 180 天。
- 视图：`analytics.llm_call_costs` 加输出列 `provider_name`（D 派生，只给 Grafana）。授权不变（`CREATE OR REPLACE VIEW` 保留 ACL）。
- 没有新表、新 jsonb 键、新函数；registry 只更新 `ops.llm_calls` 的 note。

## 改动

1. `call-costs.ts` `lookupOpenRouter`：每条查到的生成记录取 `provider_name`（字符串、截 128），不管成本是否齐全都写：
   `UPDATE ops.llm_calls SET provider_name = COALESCE(provider_name, u.p)`。成本逻辑不变。
2. `surplus-call-costs.ts`：
   - `fetchSurplusRequestCostUsd` → `fetchSurplusRequestRecord`，返回 `{ usd, providerName } | null`（身份校验、超时 5 秒、编号格式校验不变）；
   - 有供应商就写 `provider_name`（同样只填空值）；成本有才写成本，没有照旧累计次数下一轮再查；
   - `PER_RUN` 60 → 120（并发仍 4 路）。
3. `call-cost-rules.ts`：Surplus 代表 attempt 的行 2 小时后仍没成本，有请求号且次数、时间未超限 → `surplus_lookup`；否则照旧 unavailable。
4. 汇总日志 `llm.call_costs_done` 加 `provider_filled_count`（OpenRouter + Surplus 本轮写上供应商的条数）。
5. 迁移 `20261202_llm_call_costs_provider_name.sql`：守卫视图现有输出列与 2026-12-02 生产一致（17 列，顺序一致）；已有 `provider_name` 列则跳过（幂等）；`CREATE OR REPLACE VIEW` 用生产原文 + 末尾 `l.provider_name`。
6. Grafana 看板 `st-chat-fallback` 加一行面板（数据源 `fg1oltvmm56v4b`，北京时间）：
   - 表：近 24 小时，lane × 角色（首字兜底 / 重写）× 平台 × 供应商：出字、超时、报错、让给首发、成功率；
   - 时序：每小时各供应商的兜底超时 + 报错数。
   - 面板标题注明「数据库口径，延迟约 30 分钟；未知 = 还没查到或发出前就失败」。

## 可靠性

- 外部调用：不新增调用，只多读同一份响应的一个字段；超时、次数上限、24 小时窗口沿用。
- 幂等：只填空值，重跑无副作用；并发由现有 `running` 标志防重入。
- 限流 / 容量：Surplus 每 10 分钟最多 120 次 GET（4 路并发），限流 1200 次/分钟；OpenRouter 不变（60 次）。
- 成本口径变化：第 3 条会让一部分原来「补不到（按 0）」的 Surplus 首发调用补上真实成本，成本看板对应数字会略升（更准）。只影响看数，不影响扣费。
- 降级：查不到就保持空值，看板显示「未知」。

## 演进与恢复

- 顺序：迁移（TEST → 生产）与后端发布互不依赖：视图列先有、值后到都没问题。先执行迁移，再发后端，最后加看板面板。
- 回滚：后端回退即停止写入，已写的供应商名留着无害。视图多一列不影响现有读者；真要去掉，需要 `DROP VIEW ... CASCADE` 后按 `20261126_panel_llm_calls.sql` 重建三个视图，不建议。
- 旧数据：已结完成本的历史行不回补（见 PRD Non-goals）。

## 验证

- 单测：更新现有 `surplus-call-costs.test.ts`（返回供应商）、`call-cost-rules.test.ts`（代表 attempt 的 Surplus 行 2 小时后改查）；不新建测试文件。
- 迁移：TEST 执行后用 inspect 核对列与授权；生产执行后 Grafana 只读查 `provider_name` 列可读。
- 上线后 1 小时：Grafana 只读聚合 `provider_name` 填充率（按平台 × 角色），对照验收线。
