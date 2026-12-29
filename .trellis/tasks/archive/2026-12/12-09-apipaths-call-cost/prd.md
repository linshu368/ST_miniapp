# apipaths 首发成本按平台账单补齐

## 背景

看板 st-chat-cost 上 apipaths 畅聊模型的首发成本一直是 0。原因是从 12-02 接入以来，apipaths 的调用都入了成本任务（`ops.llm_cost_jobs` pending），但补查程序 `relay-call-costs.ts` 只处理 packy/onexmodel（靠管理账号查 `/api/log/self`），apipaths 没有管理账号，被跳过；生产上也没有发布 apipaths 的 quota→美元换算（`llm_relay_provider_config` 不存在）。

12-09 调查：用推理 key 调 `GET /api/log/token` 能拿到这把 key 最近 1000 条日志，每条带 request_id、quota、model_name、token 数；和库里 `ops.llm_calls.request_id`（取自 `x-oneapi-request-id`）对账，成功首发 1284/1284 命中、输入 token 完全一致。该接口不支持分页和过滤。

## 需求（用户 12-09 拍板）

- apipaths 调用的成本按平台日志里的实际扣费（quota）写入，按发布的换算比例折成美元。
- 平台日志已经覆盖到、但没有扣费记录的调用（失败、出字前取消、没拿到请求号）写成本 0。
- 历史（日志窗口外，约 12-08 晚之前）暂缓，不估算。

## 本次不做

- 历史补账；记录每次调用用的是哪把 key；影子续跑成本单列。

## 验收标准

- 上线并发布换算配置后，新产生的 apipaths 调用在约 25 分钟内（结算等待 15 分钟 + 一个 10 分钟周期）有成本来源；24h 内 apipaths 行 `cost_source` 为空的占比接近 0。
- 抽查：库里 `cost_native_amount` 与平台日志同一 request_id 的 quota 一致。
- 看板「成本已知的模型调用占比」畅聊回到 95% 以上；apipaths 模型行出现首发成本。
- backend typecheck、相关测试、lint:complexity、lint:backend-logging 通过。
