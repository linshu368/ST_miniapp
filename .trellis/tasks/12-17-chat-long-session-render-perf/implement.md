# 执行计划：角色卡长会话渲染与打字卡顿优化

## 1. 实施步骤

### Phase 1：`packages/reply-renderer` 记忆化

1. 修改 `packages/reply-renderer/src/ReplyRenderer.tsx`：
   - 用 `useMemo` 缓存 `artifactSignature(props.artifact)`，配合 `artifactRef` 让 Worker `useEffect` 仅随 `artifactKey`/`content`/`scopeKey` 变化重跑。
   - 用 `useRef` 稳定 `props.onChoice`，避免回调引用变动穿透 `useMemo`。
   - 用 `useMemo` 缓存 `composeAppliedView(...)`（保留 `interactive` 与 `detailsDefaultOpen` 依赖）与 `renderOriginalBody(...)`，仅在 `pending` 态计算 `plain`。
   - 使用 `React.memo` 包装 `ReplyRenderer` 导出。
2. 运行/补充 `packages/reply-renderer` 单元测试，验证无关 props/父组件重渲染时 `composeAppliedView` 不重复执行，且 `onChoice` 始终调用最新引用、`<details>` 状态与 `onFallback` 行为不变。

### Phase 2：草稿状态下沉与输入框回流优化

1. 在 `packages/frontend/src/hooks/use-memory-draft.ts` 补充无订阅的 `readMemoryDraft` / `writeMemoryDraft` 工具函数。
2. 改造 `useChatEntry`（暴露 `draftKey`，去掉根部 `useMemoryDraft` 订阅）、`useChatDraftRecovery`、`useBackgroundReplyHandoff`（`useReplyTourTrigger`）、`dispatchChatSend` 与 `ChatPageComposer`（仅在叶子层订阅 `useMemoryDraft(entry.draftKey)`）；保持 `ChatComposer` 受控接口兼容试聊页 `CreatorTestChat`。
3. 优化 `packages/frontend/src/components/chat/chat-composer.tsx` 的 `scrollHeight` 自动增高逻辑，避免空串/无高度变化时的冗余回流。

### Phase 3：编辑菜单/弹窗单实例上提与行内编辑器按需挂载

1. 拆分 `packages/frontend/src/components/chat/chat-message-editing.tsx` 与新建 `chat-message-action-dialog.tsx`：
   - 在 `ChatMessageList` 维护单实例 `menuTarget`、`inlineEditMessageId` 与唯一 `useChangeChatMessageMutation()`。
   - 保留行内编辑（`inlineEditor`）原交互与 `ChatRoundDeleteContext`（试聊「删除这一轮」），仅在当前编辑的那一条气泡上按需挂载 `InlineMessageEditor`、传入 `viewportHeight` 并执行一次 `splitEditableReply`。
   - 其余非编辑气泡不再接收 `viewportHeight`，软键盘弹起/收起不触发历史气泡重渲染。

### Phase 4：稳定 `replyPlan` / 回调 / 原子 Footer Props 与气泡 `React.memo`

1. 在 `packages/frontend/src/lib/text-postprocess/reply-plan.ts` 复用 `ORIGINAL_PLAN` 与 `WeakMap` 缓存 `{ kind: 'renderer', artifact }`，确保 `planMessageReply` 返回稳定引用。
2. 在 `packages/frontend/src/hooks/use-chat-page-actions.ts` 用 `messagesRef` 稳定 `useChatChoices.handleChoice`。
3. 在 `chat-page-content.tsx`、`chat-message-list.tsx`、`chat-message-bubble.tsx` 消除 `branchFor` 临时对象与 `renderFooter` 整包 `model` 闭包，为 `ChatMessageBubble`、`ChatPageFooter`、`ChatPagePureFooter` 加上 `React.memo`，并用 `useMemo` 缓存 `visible`、`latestTurn`、`turnsKey` 与 `freeZoneSwitchDividers`。
4. 在 `packages/frontend/src/components/chat/use-chat-message-scroll.ts` 合并流式滚底 rAF，减少每帧重复 `scrollHeight` 同步读。

### Phase 5：验证与复杂度预算检查

1. 自动化检查：
   - `pnpm --filter @miniapp/reply-renderer test`
   - `pnpm --filter @miniapp/frontend typecheck`
   - `pnpm --filter @miniapp/frontend test`
   - `pnpm --filter @miniapp/frontend build`
   - `pnpm --filter @miniapp/frontend build:web`（同步验证 Web / Android SPA 构建）
   - `pnpm lint:complexity`
   - Trellis 门禁脚本（`logging_planning_gate.py`、`surface_policy_gate.py`、`player_assistant_docs_gate.py`）
2. 失败路径与边界验证：
   - 发送失败回填草稿（网络断开 / 402 余额不足 / 429 限流）及会话失效重建恢复草稿。
   - 正在打字时不触发后台回复一次性引导（`useReplyTourTrigger`）。
   - `ReplyRenderer` 收到非法/不可序列化 artifact 或无效 CSS 时正确降级原文并触发 `onFallback`。
   - 行内编辑保存失败（4xx/5xx）展示错误提示且不丢失用户输入；切换会话自动关闭弹窗/退出编辑；试聊页「删除这一轮」正常。
3. 人工场景验证（含长会话）：
   - 复用 `packages/ui-tests` 跑 `pnpm test:ui --grep @chat`。
   - 在长会话（30+ 轮）中验证打字、软键盘伸缩、多行换行、流式吐字滚动跟随、`<details>` 展开/收起、行内编辑、删除与分支。
