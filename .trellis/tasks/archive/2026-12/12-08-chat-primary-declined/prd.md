# Surplus 首发拒单单独计数

## 背景

12-08 排查畅聊 Surplus gemini-3-flash-preview：看板上首发报错 64.8%，实际 99.5% 是 Surplus 按折扣底线拒单（404 minimum_discount_not_met / 503 no_healthy_sellers），不是故障。
同日用户定：首发比兜底贵时宁可让给兜底，该模型底线调到 97（free_zone_config v72），拒单会长期存在。
拒单和真报错都记成 `primary_outcome=error`，真故障被淹没。

## 需求

- `st_chat_turns_total.primary_outcome` 新增 `declined`（拒单）：首发每一路都是 Surplus 返回 404/503 时记 `declined`；有一路是其它报错仍记 `error`。
- 判定只看状态码（与自动下架 `unroutable-guard.isUnroutableStatus` 同一条规则）；判定时拿不到 Surplus 错误码，8 天里约 12 次「余额同步中」503 会被算成拒单（约 0.06%），用户已接受。
- 失败口径不变（用户定）：拒单仍算首发失败——首发没成功、落到兜底，不管原因都算失败；看板只是把失败类型多拆一类。
- `st_chat_fallbacks_total.trigger` 新增 `primary_declined`，兜底看板可按触发原因拆开（用户定现在做）。
- 覆盖付费 chat 与畅聊 free_zone 两条 lane 的所有 Surplus 首发。
- 看板：st-chat-success 失败类型加「拒单」、失败明细加拒单率；st-chat-fallback 触发原因能看到拒单。直接改线上看板。

## 本次不做

- 历史数据回填（上线前的拒单仍是 error）。
- 状态栏 / 记忆栏（另一套指标 st-panel-quality）。
- 同步仓库 `docs/grafana/*.json`（本来就与线上不一致，以线上为准）。

## 验收标准

- backend typecheck、turn-outcome 现有测试通过（补 declined 用例），lint:complexity、lint:backend-logging 通过。
- 部署后 `st_chat_turns_total{primary_outcome="declined"}` 出现，且 gemini-3-flash-preview 畅聊的 `error` 降到接近 0；看板两处改动能出数。
