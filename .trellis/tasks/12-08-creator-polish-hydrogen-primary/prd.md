# 润色首发切换为 Surplus gemini-4-hydrogen

## 背景

#1439 已上线润色兜底（OpenRouter deepseek-v4-flash）与出字后断流重写，首发仍为 OpenRouter `x-ai/grok-4.5`。用户要求尽快把 Hydrogen 上到首发，折扣与价格不是问题，看重可用性与首字。

12-08 用线上 key 实测（润色真实提示词，`effort: low`）：

- Google AI Studio 报价对本 key 开放，此前 404 是它当时处于健康退避；Google 近 24h 成功率 75.1%，实测 6 次中 3 次在 Surplus 内部报错/限流后重试，最慢 25.5s。
- venice（24h 成功率 99.6%）、openrouter 实测无内部重试，思考首字 3–5s，正文首字 11–21s。
- 思考不可关闭：`effort: none` / `enabled: false` 要么 400（Reasoning is mandatory），要么只隐藏思考、正文首字反而 16–18s；思考上限参数无效。

## 需求（用户 12-08 拍板）

- 首发：Surplus `gemini-4-hydrogen`，`reasoning.effort: low`，派单 `provider_order: [venice, openrouter]`（只排序不限定，Google 仍可作为 Surplus 内部后备），不设折扣底线，路由目标沿用统一的可靠优先。
- 首发正文首字等待 20 秒后起兜底（原 8 秒）；兜底出字时限 15 秒（原 20 秒）；首发出字总时限 35 秒。
- 兜底、出字后重写、拒答规则沿用 #1439。
- 创作审核与润色共用 `MODEL_ID`，本次仍不拆（审核目前未启用；启用前须先拆）。

## 本次不做

- 前端「思考中」提示；改 key 的卖家范围（inferhub 不受信任）；润色记 `ops.llm_calls`。

## 验收标准

- backend typecheck、creator-polish 测试、lint:complexity、lint:backend-logging 通过。
- 上线后 `creator.polish.finished` 中 `winner=primary` 占多数；按 `fallbackTrigger` 复查 20 秒阈值的超时率。
