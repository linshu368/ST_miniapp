# 付费模型单独配置 Surplus 兜底

## 背景

付费轻量档 `gemini-3-flash-preview`（Surplus）的每千次成本上限单独降为 $4，近 24h 约 $4.5，大头是兜底：付费档兜底固定走模型目录全局的 OpenRouter `deepseek/deepseek-v4.1-flash-1017`，而畅聊兜底走 Surplus `deepseek-v4.1-flash-1017`，便宜得多。目标是先把这个模型的兜底换成和畅聊一致的 Surplus 1017，省下的成本以后再挪去放宽首发底线（不在本任务内）。

## 需求

- 模型目录（`model_catalog`）里的单个付费模型可选配一个 `surplus_fallback`：Surplus 模型名与路由参数（优先/备选供应商、折扣底线、路由目标、价格带、屏蔽供应商），字段写法复用畅聊专用兜底 `free_zone_config.fallback`，另加 `blocked_providers`。
- 配了的模型：首字兜底与出字后重写都走这个 Surplus 目标，路由只用模型自己的这一份（不读畅聊配置、不套付费 Surplus 规则里同名模型的底线）；设了底线时被 404/503 拒单就去掉底线重发一次（沿用 `sendWithSurplusFloor`）。
- 没配的模型行为完全不变（仍是目录全局 OpenRouter 兜底）。
- 字段不下发给前端（公开目录 schema 去掉它），只有 CLI / 草稿能写。

## 不做

- 放宽 `gemini-3-flash-preview` 首发底线（等兜底成本数据）。
- 轻量档首发超时率比畅聊高的问题。
- 运营后台网页的专用编辑项（CLI 改 JSON；需确认网页保存不丢字段）。
- 目录「免费畅聊」板块模型的兜底（按设计跟付费一致，读的是目录全局兜底，不受本字段影响）。

## 验收标准

1. 单测：配了 `surplus_fallback` 的付费模型，`firstTokenPolicy.fallback` 为 Surplus 目标、`fallbackModelId` 为 Surplus 模型名、路由含屏蔽供应商与底线；没配的模型仍是 OpenRouter + 目录全局兜底。
2. shared 测试、backend typecheck/相关测试、admin / admin-client / admin-cli typecheck 通过。
3. 上线后只给 `gemini-3-flash-preview` 配上（底线 30、优先 deepseek、备选 mistral、latency、价格带 20、屏蔽 dashscope-cn + mordiem），发布前把 diff 给用户确认。
4. 线上核对：该模型 `ops.llm_calls` 里 lane=chat、role=fallback 的记录 provider=surplus、model=deepseek-v4.1-flash-1017，成本能按请求号补上；轻量档其他模型的兜底仍是 OpenRouter。
