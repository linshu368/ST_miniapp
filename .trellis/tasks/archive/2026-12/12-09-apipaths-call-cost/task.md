# Task Breakdown

| ID  | Status | Task                                                      | Files / Scope                                       | Depends On | Verification                                            |
| --- | ------ | --------------------------------------------------------- | --------------------------------------------------- | ---------- | ------------------------------------------------------- |
| T1  | Done   | relayGet 透传 maxBytes；billing_detail.match 加 no_charge | relay-provider-client.ts、shared relay-providers.ts | -          | shared 测试、backend typecheck                          |
| T2  | Done   | apipaths 日志拉取 + 纯函数判定 + 批量写入                 | apipaths-call-costs.ts（新）                        | T1         | 用 12-09 实拉的平台日志与库行离线跑判定，对照调查结果   |
| T3  | Done   | 接入 runCallCosts（独立 try/catch）                       | call-costs.ts                                       | T2         | backend 相关测试、lint:complexity、lint:backend-logging |
| T4  | Todo   | 发布换算配置（需用户给汇率并确认 diff）                   | admin CLI llm_relay_provider_config                 | T3 上线    | config get 复核                                         |
| T5  | Todo   | 上线验收：apipaths cost_source 分布、quota 抽查、看板     | 生产库只读 / Grafana                                | T4         | PRD 验收标准                                            |

## Execution Log

- 2026-12-09：T1–T3 完成。backend typecheck、generation 测试 38 文件 629 通过、shared 432 通过、lint:complexity、lint:backend-logging 通过；用 12-09 实拉的两把 key 日志 + 库行离线跑判定：成功调用 0 条被判 0，一把 key 拉失败时 0 条判 0；新 SQL 在生产库只读 EXPLAIN 通过、无触发器。
- 按 spec（backend/app/relay-providers.md）匹配到的账单把 request_id 写进 upstream_log_id；docs/relay-providers.md 同步（/api/log/token 只有最近 1000 条、换算未发布时跳过）。
