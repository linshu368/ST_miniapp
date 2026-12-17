# 任务分解：角色卡长会话渲染与打字卡顿优化

- [ ] **T1**：`packages/reply-renderer/src/ReplyRenderer.tsx` 增加 `React.memo` 与 `useMemo`（`artifactSignature`、`composeAppliedView`、`renderOriginalBody`、`onChoiceRef` 稳定化），并运行 `pnpm --filter @miniapp/reply-renderer test` 验证记忆化与降级路径。
- [ ] **T2**：梳理 `useChatEntry` / `useChatPage` / `ChatPageContent` 及试聊页对 `draft` 的引用，将 `useMemoryDraft` 订阅下沉至 `ChatComposer` 叶子层，消除打字时的根组件重渲染，并优化 `ChatComposer` 自动增高同步回流。
- [ ] **T3**：将 `ChatMessageEditing` 的 Radix `<Dialog>` 与 `useChangeChatMessageMutation` 上提为消息列表级单实例，仅打开弹窗时执行 `splitEditableReply`，会话切换时自动关闭。
- [ ] **T4**：为 `ChatMessageBubble`、`ChatPageFooter` 增加 `React.memo`，消除 `ChatPageMessages` / `MessageRows` 渲染期新建对象与闭包；用 `useMemo` 缓存 `collectPostprocessVersions` 与 `freeZoneSwitchDividers`。
- [ ] **T5**：执行全量验证（`reply-renderer test`、`frontend typecheck/test/build`、`pnpm lint:complexity`、`pnpm test:ui --grep @chat`）与长会话打字/流式/失败路径回归检查。
