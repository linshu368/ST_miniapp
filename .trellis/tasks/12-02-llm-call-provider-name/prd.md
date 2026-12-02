# 记录每次模型调用的实际供应商

## Goal

兜底成功率掉下来时，能直接看出是哪家上游供应商（Together、crusoe、mistral、deepseek 官方……）出的问题。付费与畅聊都要有，首字兜底和出字后重写都要有。

## Background

2026-12-01 21:00–22:00、12-02 00:00–01:00（北京）付费兜底（OpenRouter 1017）大量超时：成功的出字中位 0.6 秒，失败的 2 秒（重写给 4 秒）连一个字都没有，像是某一家卡住了。排查卡在这里：

- 日志（`generation.attempt.*`）只记平台（openrouter / surplus），不记实际供应商；
- 调用台账 `ops.llm_calls.provider_name` 只给「最终交付的那一路」补写，兜底落败、超时、重写、并发落败的都没有；
- Grafana 只读账号读不了 `ops`。

2026-12-02 实测：

- OpenRouter：响应头一回来就有 `x-generation-id`。出字前就掐断的调用，约 20 秒后 `/generation?id=` 也能查到 `provider_name`，还带每一家的尝试明细 `provider_responses`。
- Surplus：响应头和流里都没有供应商名，事后查请求记录 `/requests/<x-request-id>` 有 `provider_name`。补成本任务已经在按这个编号查，半夜高峰每 10 分钟 60 条的上限被打满。

## Requirements

- 付费、畅聊所有对话调用（首发、首字兜底、出字后重写、并发落败），只要拿到了生成编号 / 请求编号，事后都补上实际供应商，写进 `ops.llm_calls.provider_name`。已有值不覆盖。
- 不在对话链路上加任何等待或外部请求；补写跟着现有的 10 分钟补成本任务走，它本来就要查同一份记录。
- Surplus「代表 attempt 但没交付」的调用（例如畅聊首发超时、兜底交付），结算 2 小时后仍没有成本的，改为按请求号查请求记录，成本和供应商一起补；以前直接记「补不到」。
- Surplus 请求记录每轮补查上限从 60 提到 120，避免高峰积压。
- `analytics.llm_call_costs` 末尾加 `provider_name` 列，Grafana 只读账号能按供应商聚合。
- 看板「聊天｜02 兜底成功率与失败原因」加按实际供应商拆分的面板（付费 / 畅聊 × 首字兜底 / 重写 × 供应商：出字、超时、报错、让给首发）。

## Non-goals

- 不做实时（出字那一刻）的供应商指标：超时的调用当场不知道是哪家，只能事后查。
- 不存 OpenRouter 内部换家明细（`provider_responses`），只存最终那家。
- 不自动回补已经结完成本的历史行（包括 12-01 晚的事故时段）；需要的话另做一次性补查，单独征得同意。

## Acceptance Criteria

- [ ] 发布后 1 小时内，新产生的兜底 / 重写调用（两个 lane）`provider_name` 填充率：OpenRouter 有生成编号的 ≥ 95%，Surplus 有请求号的 ≥ 90%
- [ ] Grafana 看板能按供应商看到兜底 / 重写的出字、超时、报错数
- [ ] 补成本任务行为不变：已有成本不改；OpenRouter 估算、unavailable 规则不变
- [ ] `pnpm --filter backend typecheck`、相关现有测试、`pnpm lint:backend-logging`、`pnpm lint:complexity`、`pnpm lint:db-contract` 通过
- [ ] 迁移先在 TEST 执行并核对列与授权，再在生产执行

## Android/iOS 性能 P95 门禁

- 受影响页面：无
- 受影响接口：无（只改后台 10 分钟定时任务和只读视图，不在请求路径上）
- Android / iOS 页面加载 P95、接口 P95：不适用
- 说明：每轮多一条 UPDATE、Surplus 补查从最多 60 次 GET 增到 120 次，都在后台任务里；Surplus 限流 1200 次/分钟，聊天调用占用很少。
