# Task Breakdown

| ID  | Status | Task                             | Files / Scope                        | Depends On | Verification                                          |
| --- | ------ | -------------------------------- | ------------------------------------ | ---------- | ----------------------------------------------------- |
| T1  | Done   | 账单列表拉取 + 纯函数配对 + 写入 | surplus-orphan-costs.ts（新）        | -          | typecheck；用 12-10 实拉账单与库行离线跑              |
| T2  | Done   | 接入 runCallCosts，登记 registry | call-costs.ts、docs/db/registry.yaml | T1         | 相关测试、lint:complexity、lint:backend-logging       |
| T3  | Todo   | 上线验收                         | 生产库只读                           | T2         | llm.surplus_orphan_costs_done、cost_source 分布、对账 |
