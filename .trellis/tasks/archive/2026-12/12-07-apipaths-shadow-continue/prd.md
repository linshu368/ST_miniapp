# apipaths 首发影子续跑

## 背景

apipaths 两个模型（gemini-3-flash、gemini-3.1-flash-lite）约六成首发输给兜底、在出字前被取消，所以看不到它们出字后的中断、拒答，首字分布也被兜底截断（看到的 P90≈3.9s 只是取消点）。
用户 12-07 定：先做影子续跑拿真实数据，口径按以下拍板。

## 需求（用户 12-07 拍板）

- 只对 apipaths 首发：首字兜底胜出后，不取消首发，让它在后台继续跑；用户只看到兜底的回复，影子不写正文、不交付、不扣星尘。
- 影子从首发派发起最多跑 60 秒；或到写完 / 卡顿 / 命中拒答 / 5400 字上限为止；用户点停止时影子也停。
- 判定规则与交付那一路相同：卡顿阈值 stall_ms、拒答词池前 check_chars 个字（取 chat_recovery_config，开关关着也判，与 st_chat_turns 拒答口径一致）、上游报错。
- 结果单独记指标，**不改** `st_chat_turns` 的 `primary_outcome`、首发 attempt 记录（仍是 cancelled / race_lost）与看板含义。
- 付费（chat）与畅聊（free_zone）两条 lane 都开；记 key_slot，可与分桶对照联动。
- 补回归测试：兜底胜出后影子继续跑、用户停止时影子也停、到 60 秒上限会断（用户确认）。

## 本次不做

- 其他供应商不开影子；不把影子结果并入 primary_outcome；不新增数据库表/列。
- 不拆分 first-token-fallback.ts（677 行，已在复杂度基线里），只做最小追加，拆分列为暂缓项。

## 验收标准

- backend typecheck、现有 first-token / generation 测试通过，新增 3 个回归用例通过；complexity、backend-logging 检查通过。
- 上线后 `st_chat_shadow_primaries_total` 出现 apipaths 两个模型的样本；pino `chat.shadow_primary.completed` 可按 historyId 查到；`st_chat_turns` 的 primary_outcome 分布与上线前同口径。
- 成本：影子出字的调用由 forwardRelayCall 照常记 usage（ops.llm_calls 同一行），平台日志可见被计费。
