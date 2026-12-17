# 任务分解：角色卡长会话渲染与打字卡顿优化

- [x] **T1**：`packages/reply-renderer/src/ReplyRenderer.tsx` 增加 `React.memo` 与 `useMemo`（`artifactSignature` + `artifactRef` 守卫、`composeAppliedView`、`renderOriginalBody`、`onChoiceRef` 稳定化），运行 `pnpm --filter @miniapp/reply-renderer test` 验证记忆化与降级路径。
- [x] **T2**：在 `use-memory-draft.ts` 增加无订阅读写 helper，改造 `useChatEntry`、`useChatDraftRecovery`、`useBackgroundReplyHandoff`、`dispatchChatSend` 与 `ChatPageComposer` 下沉草稿订阅（保持 `ChatComposer` 兼容试聊页），并优化 `ChatComposer` 自动增高同步回流。
- [x] **T3**：拆分 `ChatMessageEditing`（新建 `chat-message-action-dialog.tsx`）：`···` 菜单/删除弹窗与 `useChangeChatMessageMutation` 上提为 `ChatMessageList` 单实例并兼容 `ChatRoundDeleteContext`；保留行内编辑器且仅对当前编辑消息按需挂载与传入 `viewportHeight`。
- [x] **T4**：在 `reply-plan.ts` 缓存 `AssistantBodyPlan` 引用，在 `use-chat-page-actions.ts` 用 `messagesRef` 稳定 `handleChoice`，消除 `chat-page-content.tsx` / `chat-message-list.tsx` 的 `branchFor`/`renderFooter` 临时对象与整包 `model` 闭包，为 `ChatMessageBubble` 与 `ChatPageFooter` 加 `React.memo` 并合并流式滚底 rAF。
- [x] **T5**：执行全量验证（`reply-renderer test`、`frontend typecheck/test/build/build:web`、`pnpm lint:complexity`）与长会话打字/流式/软键盘/试聊/失败路径回归检查（注：本机无可用 Playwright/ui-tests 浏览器环境，`@chat` 人工/UI 回归需在预览环境复核）。
