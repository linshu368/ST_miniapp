# 技术设计：角色卡长会话渲染与打字卡顿优化

## 1. 复用调研

| 已检索代码                                                  | 位置                                                                              | 决策                                   | 理由                                                                                                                                                                                                                      |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useMemoryDraft` / `useMemoryDraftStore`                    | `packages/frontend/src/hooks/use-memory-draft.ts`, `stores/memory-draft-store.ts` | **复用并调整订阅位置**                 | 已有基于 Zustand 的内存草稿 store（按 `sessionKey` 隔离，无 localStorage I/O），只需把订阅从 `useChatEntry` 下沉到 `ChatComposer` 叶子层，发送/读取草稿通过 `useMemoryDraftStore.getState()` 按需取，避免污染根组件订阅。 |
| `ReplyRenderer`                                             | `packages/reply-renderer/src/ReplyRenderer.tsx`                                   | **直接原地增强**                       | 富文本唯一渲染入口，当前完全未做 `React.memo` 与 `useMemo`，加 memo 后所有消费方（正文聊天、试聊、预览）自动受益。                                                                                                        |
| `ChatMarkdown`                                              | `packages/frontend/src/components/chat/chat-markdown.tsx`                         | **复用参考**                           | 已经使用 `React.memo`；保持其流式渲染职责不变，重点确保历史消息不再因父级重渲染而重复进入 `ReplyRenderer` / `ChatMarkdown`。                                                                                              |
| `ChatMessageList` / `ChatMessageBubble` / `ChatPageContent` | `packages/frontend/src/components/chat/`                                          | **重构 props 稳定性并加 `React.memo`** | 现有拆分清晰，问题仅在于父级每次渲染传入 inline 函数/对象且子组件未包 `memo`。                                                                                                                                            |
| `ChatMessageEditing`                                        | `packages/frontend/src/components/chat/chat-message-editing.tsx`                  | **拆分触发器与单实例弹窗**             | 保留原有编辑对话框 UI 与 `splitEditableReply` 逻辑，仅将 `<Dialog>` + `useChangeChatMessageMutation` 上提到消息列表层单实例，消息行只保留轻量触发回调。                                                                   |

## 2. 核心设计方案

### 2.1 下沉草稿状态，切断打字 → 整页重渲染链路

- **现状**：`useChatPage` → `useChatEntry` 调用 `useMemoryDraft(draftKey)`，将 `draft` 与 `setDraft` 透传给 `ChatPageContent` → `ChatComposer`。每次按键触发 `ChatPage` 全树重渲染。
- **改造**：
  - `useChatEntry` 不再订阅 `draft` 值；仅向下提供 `draftKey`（及 `clearDraft` / `setDraft` 等基于 `useMemoryDraftStore.getState()` 的稳定动作）。
  - `ChatComposer`（或薄包装 `ChatPageComposer`）内部直接用 `useMemoryDraft(draftKey)` 订阅当前会话的草稿，并在发送时把当前文本传给 `onSend(text)`。
  - 若父层存在快捷词/首轮破冰词点击发送，直接调用 `onSend(chipText)`，无需依赖父层持有 `draft` 状态。
  - **Reflow 优化**：`ChatComposer` 中自动增高逻辑仅在 `value` 实际变化且文本换行/长度变化时计算，并避免在空串状态下反复 `height = 'auto'` 强制回流。

### 2.2 `ReplyRenderer` 记忆化与内部计算缓存

- **文件**：`packages/reply-renderer/src/ReplyRenderer.tsx`
- **改造**：
  1. `artifactKey = useMemo(() => artifactSignature(props.artifact), [props.artifact])`：避免每次渲染对 `artifact` 对象做 `JSON.stringify`。
  2. `plain = useMemo(() => replaceUserPlaceholder(props.content, props.displayName), [props.content, props.displayName])`：仅在 `live.kind === 'pending'` 时需要，避免 `ready` 态白跑正则替换。
  3. `appliedView = useMemo(() => composeAppliedView(...), [props.content, props.displayName, live.outcome, scopeKey, interactive, props.detailsDefaultOpen])`：
     - 注意 `onChoice` 通过 ref（`onChoiceRef.current = props.onChoice`）透传给稳定包装函数，避免因父级偶发函数引用变化导致 `composeAppliedView`（Showdown + DOMPurify + `DOMParser`）全量重算。
     - `openStore` 保持原 `useRef(new Map())` 语义，确保 `<details>` 展开状态不丢失。
  4. `originalBody = useMemo(() => renderOriginalBody(props.content, props.displayName), [props.content, props.displayName])`：降级态同样缓存。
  5. 导出 `export const ReplyRenderer = memo(ReplyRendererInner)`。

### 2.3 消息列表与气泡记忆化 + 稳定 props

- **文件**：`chat-page-content.tsx`、`chat-message-list.tsx`、`chat-message-bubble.tsx`
- **改造**：
  1. 将 `ChatMessageBubble` 包裹 `React.memo`，对高频变化字段（`message`、`streaming`、`choiceDisabled`、`replyPlan`、`canEdit`、`canBranch`、`isLastAssistant` 等）做浅比较。
  2. 消除 `ChatPageMessages` / `MessageRows` 渲染期新建对象与闭包：
     - `replyPlan` 使用静态常量 `ORIGINAL_PLAN = { kind: 'original' } as const` 替代 `{ kind: 'original' }` 字面量。
     - 将 `onQuickSend`、`onChoice`、`onEditMessage`、`onBranchMessage`、`onGenerateVoice` 等统一用 `useCallback`（或基于 ref 的稳定 handler）下传，气泡内部再携带 `message.id` / `turn_index` 调用，避免为每条消息创建新的 `(choice) => ...` 闭包。
     - `ChatPageFooter`（语音按钮等）拆分为独立 `memo` 组件，避免每次渲染新建 `voice` / `hints` 对象。
  3. 仅在必要时重算列表派生数据：`collectPostprocessVersions(messages)`、`freeZoneSwitchDividers`、`turnsKeyOf` 用 `useMemo` 缓存，且在流式仅追加最后一条消息文本时避免扫描全部历史。

### 2.4 `ChatMessageEditing` 单实例上提

- **现状**：每条已完成 AI 消息都挂载一个 `ChatMessageEditing`（含 Radix `<Dialog>` + `useChangeChatMessageMutation` + 每次渲染调用 `splitEditableReply`）。
- **改造**：
  - 在 `ChatMessageList`（或 `ChatPageMessages`）层维护单个 `editingMessage: ChatMessage | null` 状态，渲染**唯一一个**编辑弹窗组件与唯一一个 `useChangeChatMessageMutation()`。
  - `splitEditableReply(editingMessage.content)` 仅在 `editingMessage !== null` 打开弹窗时执行一次。
  - 每条 `ChatMessageBubble` 仅渲染轻量的「编辑」触发按钮，点击时调用 `onRequestEdit(message)`。

## 3. 可靠性设计

- **超时 / 重试 / 幂等 / 事务 / 限流**：不改动网络请求、重试或后端事务逻辑；发送与编辑提交沿用既有 `request_id` 与 mutation 幂等保护。
- **并发与竞态**：
  - 切换会话（`draftKey` 变化）时，`ChatComposer` 立即读取新 `draftKey` 的草稿，不会串味。
  - 编辑弹窗打开期间若会话切换或消息列表刷新，`editingMessage` 按 `sessionId` 变化自动关闭重置，避免误改其他会话消息。
  - `ReplyRenderer` 中 `onChoiceRef` 同步最新回调，确保点击富文本选项按钮时始终调用当前会话最新 `onChoice`（不触发闭包陈旧）。
- **降级与可观测性**：
  - `ReplyRenderer` 的 `onFallback` 语义与 `data-reply-state` / `data-fallback-reason` DOM 属性保持不变。
  - 现有 Faro `st_page_navigation` 与后端 HTTP 终态日志完整保留。

## 4. 最小充分方案与拒绝的过度设计

- **拒绝的方案**：
  1. 本期不引入 `@tanstack/react-virtual` 动态高度虚拟滚动：聊天消息含展开/收起 `<details>`、动态高度富文本、图片与流式高度变化，虚拟滚动极易引入滚动条跳动、回弹错位和底部锚定回归；把单次按键/流式帧从 $O(N)$ 降到 $O(1)$ 已能直接解决 90%+ 的主线程卡顿，风险小得多。
  2. 不改动 `useChatHistory` 的历史累积策略或裁剪用户已加载历史，避免破坏「上滑回顾历史」和进度条定位体验。
  3. 不拆分新的全局 Store 或抽象通用渲染框架。

## 5. 演进、兼容与恢复

- **兼容**：纯前端组件与 `reply-renderer` 内部性能优化，零数据库迁移、零 API 契约变更、零环境变量变更。
- **发布顺序**：单 PR 合并至 `dev` → 预发/本地验证 → 合入 `main` 触发 Vercel 自动发布。
- **停止条件与回滚**：若线上出现草稿丢失、富文本选项无响应、编辑弹窗异常或 `/chat/:id` 报错率上升，直接 Vercel 回滚上一个生产部署或 `git revert` 本 PR，无数据副作用。
