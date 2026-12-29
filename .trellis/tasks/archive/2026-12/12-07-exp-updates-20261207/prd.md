# 2026-12-07 增长实验调整

## 背景与结论

1. **`2026-12-03`（默认畅聊模型：Gemini vs DeepSeek）**：4 天数据 DeepSeek 在开聊率（+7.8pp）、≥30轮（+6.7pp）、D1（+6.1pp）、D3（+3.3pp）、首字速度（快 1.65s）与单用户成本（便宜 5.6 倍）均占优 → 结束实验，将 `DEFAULT_FREE_ZONE_MODEL_ID` 全量切至 `free-deepseek-v4-1-flash-1017`。
2. **`2026-12-03-first-chat`（1A + 1B）**：拆解漏斗发现 1B 广场 3 卡横条显著拉低进房率（55.5% → 47.5%，p=0.043），而 1A 对话内破冰词显著提升进房后首聊率（83.5% → 91.3%，p=0.038）→ 结束旧实验，开启纯 1A 新实验 `2026-12-07-starter-chips`（`quick_card_count: 0`，跳过广场 3 卡查询，仅保留对话页前 3 轮破冰胶囊）。
3. **`2026-12-03-trial-72h`**：保持运行继续观察。

## 验收标准

- `DEFAULT_FREE_ZONE_MODEL_ID === 'free-deepseek-v4-1-flash-1017'`
- `FirstChatExperimentParamsSchema` 支持 `quick_card_count: 0`，`resolveFirstChatExperiment` 解析 `2026-12-07-starter-chips`
- `quickCardCount === 0` 时 `GET /api/users/onboarding` 不调用 `loadStarterCards`，返回 `starter_cards: []` 且保留 `first_chat_mode: 'icebreaker'`
- typecheck 与相关单元测试全部通过
