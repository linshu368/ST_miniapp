# 设计文档：`2026-12-03-first-chat`（首聊破冰 1A + 1B）

## 契约（`packages/shared`）

- `growth-experiments.ts`：新增 `EXP_FIRST_CHAT_20261203_KEY = '2026-12-03-first-chat'` 与 `FirstChatExperimentParamsSchema`；
- `settings.ts`：`UserOnboardingSchema` 新增可选字段 `first_chat_mode`、`starter_cards`、`max_starter_turns`；新增 `StarterChipsRequestSchema` 与 `StarterChipsResponseSchema`。

## 后端（`packages/backend`）

- `features/growth/first-chat-experiment.ts`：
  - `resolveFirstChatExperiment(userId, eligible)`：仅 `eligible` 新用户解析 `2026-12-03-first-chat`；
  - `loadStarterCards(limit)`：5 分钟内存 single-flight 缓存，读取高热可发现公开角色 Top N（优先 `features.lobby_ranking_scores` 热门排序，回退运营 `sort_order`），返回 `{ id, name, avatar_url, tagline }`；
  - `generateStarterChips({ characterId, messageId, turnIndex, characterName, assistantText })`：有界内存缓存（开场白按 `opening:${characterId}` 全站共享命中 <5ms，1–2 轮按 `msg:${messageId}` 缓存），通过既有 `resolveProviderUpstream('openrouter', ...)` + `forwardToUpstream`（3.5s 超时）生成 3 条 10–24 字贴合剧情的中文一键回应胶囊；任何失败 fail-open 返回预设角色扮演胶囊。
- `routes/user-onboarding.ts`：
  - `GET /api/users/onboarding`：新用户并行解析实验，命中 `icebreaker` 时顺带返回 `starter_cards` 与 `max_starter_turns`；
  - `POST /api/users/onboarding/starter-chips`：鉴权接口，返回 3 条胶囊。

## 前端（`packages/frontend`）

- `stores/onboarding-store.ts`：安全扩展 `GuideProgress`（向后兼容旧 localStorage 存档）；
- `components/onboarding/discovery-guide.tsx`：`icebreaker` 组展示 3 张高转化角色一键直达卡片；
- `components/onboarding/chat-guide.tsx` + `chat-message-list.tsx` + `chat-page-content.tsx`：`icebreaker` 组在前 3 轮（且当前消息无内置选项）展示 3 条一键剧情胶囊，点击直接触发 `guard.runTurn({ mode: 'send', content })`。
