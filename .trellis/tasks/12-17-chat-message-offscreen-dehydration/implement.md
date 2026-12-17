# 实施计划：会话长对话离屏脱水与三端内存优化

## 实施步骤

1. **T1（`ReplyRenderer` 有界 LRU 缓存）**
   - 修改 `packages/reply-renderer/src/ReplyRenderer.tsx`：新增模块级有界 LRU 缓存（上限 200 条）缓存 `composeAppliedView` 与 `renderOriginalBody` 结果，并在 `useReplyWorkerPhase` 初始化时同步查缓存，命中时直接返回 `ready` 且跳过 Worker 调度。
   - 验证：`pnpm --filter @miniapp/reply-renderer typecheck` & `test`。

2. **T2（语音播放中消息豁免追踪）**
   - 修改 `packages/frontend/src/components/chat/voice-playback.ts`：扩展 `createVoicePlayback` 可选 `ownerId`，维护模块级 `activeVoiceOwnerId` 与 `useSyncExternalStore` 订阅入口 `useActiveVoiceMessageId()`。
   - 修改 `packages/frontend/src/components/chat/chat-voice-bar.tsx`、`chat-message-voice.tsx` 与 `chat-page-footer.tsx`：透传 `messageId` 作为 `ownerId`。
   - 验证：`pnpm --filter @miniapp/frontend test src/components/chat/voice-playback.test.ts`。

3. **T3（高度锁定式离屏脱水 hook 与列表接入）**
   - 新增 `packages/frontend/src/components/chat/use-chat-offscreen-dehydration.ts`：实现单 `IntersectionObserver`（`rootMargin: '1200px 0px'`）+ 共享 `ResizeObserver` 实测高度缓存 + 白名单豁免（末尾 10 条、流式、编辑、播放语音、未测高、总条数 <= 24）+ 字号/宽度变化联动。
   - 修改 `packages/frontend/src/components/chat/chat-message-list.tsx`：在 `MessageRows` 中按行接入离屏脱水占位，保持 `[data-chat-turn]` 锚点在占位外层，兼容 `creator-test-chat.tsx`（所有新参数均可缺省）。
   - 验证：`pnpm --filter @miniapp/frontend typecheck`、`lint`、`test`。

4. **T4（贴底超限软裁剪）**
   - 修改 `packages/frontend/src/hooks/use-chat-history.ts`：新增 `trimToRecentTurns`（高水位 240 -> 按整轮边界保留最新 >= 200 条并置 `hasMoreEarlier = true`）。
   - 修改 `packages/frontend/src/components/chat/use-chat-message-scroll.ts` 与 `chat-message-list.tsx` / `chat-page-content.tsx`：在贴底、非流式、非编辑态时通过回调触发温和软裁剪（不打断翻阅历史）。

5. **T5（全量验证与失败路径核查）**
   - 运行 `pnpm --filter @miniapp/reply-renderer test`、`pnpm --filter @miniapp/frontend typecheck/lint/test/build/build:web/build:android`、`pnpm lint:complexity`；
   - 确认所有修改文件单文件 <= 500 行、单函数 <= 120 行；
   - 核查失败路径：无 `IntersectionObserver` 环境降级、`ReplyRenderer` 降级原文、语音播放中滚动不中断、贴底软裁剪后上翻恢复旧消息、试聊页兼容。
