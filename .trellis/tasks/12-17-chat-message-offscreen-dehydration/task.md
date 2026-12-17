# 任务分解：会话长对话离屏脱水与三端内存优化

- [x] **T1**：`packages/reply-renderer/src/ReplyRenderer.tsx` 增加 200 条有界 LRU 渲染产物缓存与折叠态保留，使历史富文本脱水重挂载时 0 Worker 重算、0 闪烁，并通过 `reply-renderer` 单测（35/35）。
- [x] **T2**：`voice-playback.ts`、`chat-voice-bar.tsx`、`chat-message-voice.tsx` 透传 `messageId` 并暴露 `getActiveVoiceOwnerId` / `subscribeActiveVoiceOwner`，保障正在播放语音的消息永不脱水。
- [x] **T3**：新增 `use-chat-offscreen-dehydration.tsx` 并接入 `chat-message-list.tsx`，实现三端通用的高度锁定式离屏脱水（大缓冲区 `IntersectionObserver` + 实测 `ResizeObserver` 高度 + 白名单豁免 + 字号/宽度联动），不破坏 `ChatScrollRail` 与翻页保位。
- [x] **T4**：`use-chat-history.ts`、`use-chat-offscreen-dehydration.tsx` 与 `chat-page-content.tsx` 实现贴底空闲态 240 -> 200 条按整轮边界软裁剪，并无缝衔接 `hasMoreEarlier` 上翻拉回。
- [x] **T5**：完成 `reply-renderer` 与 `frontend` 全量 typecheck、lint、相关单测、`build`、`build:web`、`build:android` 与 `lint:complexity` 验证。
