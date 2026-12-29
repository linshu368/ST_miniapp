# 设计

## 流程（每 10 分钟，挂在现有 runCallCosts 末尾，独立 try/catch）

1. 读最近 2 小时派发的 Surplus 调用：有请求号 / 已认领账单的用来排除；没请求号、没金额、派发在 25–90 分钟前的待配对。没有待配对就结束。
2. 拉账单列表 `GET /requests?limit=200&to=&cursor=`（必须带 to；created_at 是结束时间），翻到 90 分钟前为止，最多 40 页。
3. 去掉库里已有的请求号，剩下的与待配对调用按同模型、账单开始时间 − 派发时间在 −0.5～12 秒内一对一配，差值最接近 0.8 秒的先配。
4. 写 cost_usd、cost_source = surplus_matched、raw_usage.billing_detail = {match: dispatch_time, request_id}；job 标 complete。

## 为什么这样

- 请求号拿不到：Surplus 不认自带请求号，号只在响应头里（11-27 实验）。只能事后配对。
- 窗口取 12 秒：12-10 用 2.09 万条已知请求号的调用标定，差值中位 0.6s、99 分位约 3s；夜间 Surplus 排队更久。回测藏起 2500 条已知调用再配，配对 96.8% 正确，金额 $1.621 对真实 $1.608。
- 单独的 cost_source：配对是推断，不能和按请求号查到的 surplus_buyer 混在一起。视图只特判 unavailable / estimated / 空，新值按「成本已知」处理，不用迁移；cost_source 无 CHECK 约束（上线前在生产库复核）。
- 不写 upstream_log_id：该列约定只存精确账单身份，不放推断值。不写 request_id：那一列表示真收到过响应头。
- 配不上的不写 0：列表里没有不等于没扣费。
- 开始时间晚于结算线的账单留给下一轮，避免被更早的调用抢走。

## 复用

- readRelayJson（限量读 JSON）、clientFetch（HTTP 观测）、现有 llm_call_costs 定时任务。不复用 surplus-call-costs.ts 的逐条查询：没有请求号可查。

## 可靠性

- 单页超时 10s、不重试；任一页失败整轮放弃，下一轮重来（每条调用约有 6 次机会）。
- 幂等：写入带 request_id / cost_usd 为空的条件；已认领的账单号读回来排除。部署交接时两个实例同时跑，最坏是个别账单配到两条调用上，量可忽略。
- 容量：每轮约 5–16 页（限流 1200 次/分钟）、一次按时间窗的读和一次批量更新。
- 停机超过 65 分钟，窗口外的调用补不到（保持 unavailable）。
- 回滚：回滚 PR；要清掉已写的：`cost_source = 'surplus_matched'` 的行改回 unavailable、cost_usd 置空。
