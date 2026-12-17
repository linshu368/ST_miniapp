# 执行计划：角色卡长会话渲染与打字卡顿优化

## 1. 实施步骤

### Phase 1：`packages/reply-renderer` 记忆化

1. 修改 `packages/reply-renderer/src/ReplyRenderer.tsx`：
   - 用 `useMemo` 缓存 `artifactSignature(props.artifact)`。
   - 用 `useRef` 稳定 `props.onChoice`，避免回调引用变动穿透 `useMemo`。
   - 用 `useMemo` 缓存 `composeAppliedView(...)` 与 `renderOriginalBody(...)`，并仅在 `pending` 态计算 `plain`。
   - 使用 `React.memo` 包装 `ReplyRenderer` 导出。
2. 补充/运行 `packages/reply-renderer` 单元测试，验证无关 props/父组件重渲染时 `composeAppliedView` 不重复执行，且 `onChoice` 始终调用最新引用、`<details>` 状态与 `onFallback` 行为不变。

### Phase 2：草稿状态下沉与输入框回流优化

1. 检查 `useChatEntry`（`packages/frontend/src/hooks/use-chat-entry.ts`）、`useChatPage`（`use-chat-page.ts`）与 `ChatPageContent`（`chat-page-content.tsx`）中所有读取 `draft` / `setDraft` 的调用点（包括试聊页等复用方）。
2. 将 `useMemoryDraft(draftKey)` 订阅下沉到 `ChatPageComposer` / `ChatComposer` 内部，父级改为通过 `useMemoryDraftStore.getState()` 在需要时读取/清空/回填草稿。
3. 优化 `ChatComposer`（`chat-composer.tsx`）的 `scrollHeight` 自动增高逻辑，减少无高度变化时的同步回流。

### Phase 3：消息气泡记忆化与编辑弹窗单实例上提

1. 将 `ChatMessageEditing` 拆分为轻量触发按钮 + 列表级单实例 `ChatMessageEditDialog`（单一 `useChangeChatMessageMutation`、仅打开时执行 `splitEditableReply`、会话切换自动关闭）。
2. 将 `ChatMessageBubble` 与 `ChatPageFooter` 包裹 `React.memo`，稳定 `replyPlan` 常量、`onChoice`、`onEdit`、`onBranch`、`onVoice` 等 props 引用。
3. 用 `useMemo` 缓存 `collectPostprocessVersions`、`freeZoneSwitchDividers` 等列表派生计算；检查 `use-conversation-turn.ts` 中流式帧内不必要的定时器重建与全列表扫描。

### Phase 4：验证与复杂度预算检查

1. 自动化检查：
   - `pnpm --filter @miniapp/reply-renderer test`
   - `pnpm --filter @miniapp/frontend typecheck`
   - `pnpm --filter @miniapp/frontend test`
   - `pnpm --filter @miniapp/frontend build`
   - `pnpm lint:complexity`
2. 失败路径与边界验证：
   - 发送失败回填草稿（网络断开 / 402 余额不足 / 429 限流）。
   - `ReplyRenderer` 收到非法/不可序列化 artifact 或无效 CSS 时正确降级原文并触发 `onFallback`。
   - 编辑消息保存失败（4xx/5xx）展示错误提示且不丢失用户输入；切换会话自动关闭弹窗。
3. 人工场景验证（含长会话）：
   - 复用 `packages/ui-tests` 跑 `pnpm test:ui --grep @chat`；必要时扩展长会话（30+ 轮）fixture 验证打字不触发消息列表重渲染。
   - 真机/移动视图验证软键盘弹出、多行换行、流式吐字滚动跟随、`<details>` 展开/收起、编辑与分支。
