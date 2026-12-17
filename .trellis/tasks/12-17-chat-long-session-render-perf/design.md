# 技术设计：角色卡长会话渲染与打字卡顿优化

## 1. 复用调研

| 已检索代码                                                  | 位置                                                                                      | 决策                                       | 理由                                                                                                                                                                                                                       |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useMemoryDraft` / `useMemoryDraftStore`                    | `packages/frontend/src/hooks/use-memory-draft.ts`, `stores/memory-draft-store.ts`         | **复用并调整订阅位置**                     | 已有基于 Zustand 的内存草稿 store（按 `accountScope:key` 隔离），只需把订阅从 `useChatEntry` 下沉到 `ChatPageComposer` 叶子层，发送/恢复/引导判断通过 `useMemoryDraftStore.getState()` 按需读写，不污染根组件订阅。        |
| `useChatDraftRecovery` / `useBackgroundReplyHandoff`        | `packages/frontend/src/hooks/use-chat-entry.ts`, `use-background-reply-handoff.ts`        | **改造为按需读 store，零订阅**             | 两处均依赖 `entry.draft`，但只在会话失效恢复或定时引导触发瞬间读取一次，改为按 `draftKey` 直读/直写 store 即可彻底解除对 `draft` 的 React 订阅。                                                                           |
| `ReplyRenderer`                                             | `packages/reply-renderer/src/ReplyRenderer.tsx`                                           | **原地增强记忆化**                         | 富文本唯一渲染入口，当前未做 `React.memo` 与 `useMemo`，补齐后正文聊天、试聊、预览全链路自动受益。                                                                                                                         |
| `planAssistantBody` / `useTextPostprocessVersions`          | `packages/frontend/src/lib/text-postprocess/reply-plan.ts`, `lib/api/text-postprocess.ts` | **缓存 plan 对象引用与版本扫描**           | `planAssistantBody` 每次对富文本消息新建 `{ kind: 'renderer', artifact }` 对象会直接击穿 `ChatMessageBubble` 的 `memo`；用 `WeakMap` + `ORIGINAL_PLAN` 静态常量返回稳定引用。                                              |
| `ChatMessageList` / `ChatMessageBubble` / `ChatPageContent` | `packages/frontend/src/components/chat/`                                                  | **稳定 props + `React.memo` + 按需拆分**   | 消除每条消息的 inline 闭包、临时对象与 `model` 整包捕获；将 `useChatChoices.handleChoice` 改为 `messagesRef` 稳定回调；同步满足 `pnpm lint:complexity` 行数预算。                                                          |
| `ChatMessageEditing` / `ChatRoundDeleteContext`             | `packages/frontend/src/components/chat/chat-message-editing.tsx`                          | **保留行内编辑，菜单弹窗与 mutation 上提** | 实际交互为「原地行内编辑 `inlineEditor`」+「`···` 菜单/删除确认 `<Dialog>`（含试聊 `ChatRoundDeleteContext`）」；拆为列表级单实例弹窗/mutation + 仅对当前编辑消息按需挂载行内编辑器，并剥离非编辑气泡的 `viewportHeight`。 |

## 2. 核心设计方案

### 2.1 下沉草稿状态，切断「打字 → 整页重渲染」链路

- **现状**：`useChatPage` → `useChatEntry` 调用 `useMemoryDraft(draftKey)`，将 `draft` 传给 `useChatDraftRecovery`、`useBackgroundReplyHandoff`、`dispatchChatSend` 与 `ChatPageComposer`。每次按键整棵对话页重渲染。
- **改造**：
  1. 在 `use-memory-draft.ts` 提供无订阅的 helper（`readMemoryDraft(key)`、`writeMemoryDraft(key, next)`），复用现有 `accountScope()` 与 `activeMemoryDraft()` 逻辑，不新增第二套状态源。
  2. `useChatEntry` 不再调用 `useMemoryDraft(draftKey)`，改为暴露 `draftKey`（`activeSessionId ? \`chat:${activeSessionId}\` : null`）。
  3. `useChatDraftRecovery`、`useBackgroundReplyHandoff`（`useReplyTourTrigger` 定时器回调）、`dispatchChatSend` 全部改为按 `draftKey` 通过 `readMemoryDraft` / `writeMemoryDraft` 按需读写，不订阅草稿变化。
  4. `ChatComposer` 保持受控接口（不破坏试聊页 `CreatorTestChat` 等复用方）；`ChatPageComposer` 内部调用 `useMemoryDraft(entry.draftKey)`，仅叶子层随打字重渲染。
  5. **Reflow 优化**：`ChatComposer` 中自动增高逻辑在空串且未展开时跳过重复 `height = 'auto'`，仅在内容长度/换行或字号/视口变化时重测 `scrollHeight`。

### 2.2 `ReplyRenderer` 记忆化与稳定 Worker / 视图计算

- **文件**：`packages/reply-renderer/src/ReplyRenderer.tsx`
- **改造**：
  1. `artifactKey = useMemo(() => artifactSignature(props.artifact), [props.artifact])`，并用 `artifactRef.current = props.artifact` 供 `useEffect` 读取；`useEffect` 依赖收敛为 `[artifactKey, props.content, scopeKey, signature]`，避免外部同内容新引用意外重跑 Worker。
  2. `onChoiceRef` 同步最新 `props.onChoice`，提供稳定的 `stableOnChoice` 包装函数传入 `composeAppliedView`，避免回调引用变动触发全量 Markdown + DOMPurify + `DOMParser` 重算。
  3. `plain` 仅在 `live.kind === 'pending'` 时按 `useMemo` 计算；`originalBody` 与 `appliedView`（`composeAppliedView`）分别按 `useMemo` 缓存，依赖中明确保留 `interactive`（确保流式结束或选项解锁时按钮从 disabled 切为可点击）与 `props.detailsDefaultOpen`。
  4. `openStore` 保持原 `useRef(new Map())` 语义，确保 `<details>` 展开状态不丢失；`onFallback` 保持原触发语义。
  5. 导出 `export const ReplyRenderer = memo(ReplyRendererInner)`。

### 2.3 稳定 `replyPlan`、回调与气泡 props + `React.memo`

- **文件**：`reply-plan.ts`、`use-chat-page-actions.ts`、`chat-page-content.tsx`、`chat-message-list.tsx`、`chat-message-bubble.tsx`、`use-chat-message-scroll.ts`
- **改造**：
  1. **`reply-plan.ts` 引用稳定**：定义静态常量 `ORIGINAL_PLAN: AssistantBodyPlan = { kind: 'original' }`，并用 `WeakMap<CompiledTextPostprocessArtifact, AssistantBodyPlan>` 缓存 `{ kind: 'renderer', artifact }` 对象，确保同一版本快照对所有历史气泡返回恒等引用。
  2. **`useChatChoices` 稳定 `handleChoice`**：将 `messages` 存入 `messagesRef`，使 `handleChoice` 不再随每帧流式吐字重建；`ChatMessageList` 向下传稳定的 `onChoice` 并在气泡内调用 `onChoice(message, choice)`，消除每条消息的内联箭头函数。
  3. **消除 `ChatPageMessages` 的 `model` 整包闭包**：
     - 取消 `branchFor(message)` 每次新建 `{ pending, onBranch }`，改为传 `branchingMessageId: string | null` + 稳定的 `onBranch(message)` 回调；
     - 将 `ChatPageFooter` / `ChatPagePureFooter` 改造为接收原子 props 的 `memo` 组件（单条 `voiceRecord`、`voiceSubmitting`、`showRegenerate`、`likeFeedbackText`、`branchErrorText` 等），避免整包 `model` 穿透。
  4. **列表派生与滚动合并**：
     - `ChatMessageList` 对 `visible`、`latestTurn`、`turnsKey` 做 `useMemo`；`useTextPostprocessVersions` 避免在仅流式追加正文时无效重建状态映射；
     - `useChatMessageScroll` 将 `useEffect` 滚底与 `ResizeObserver` 滚底收敛到同一 rAF 调度，减少流式帧内的重复同步 `scrollHeight` 读取。
  5. **`ChatMessageBubble` 包裹 `React.memo`**：仅在自身消息数据、编辑态、流式态或自身 footer 原子字段变化时重渲染。

### 2.4 `ChatMessageEditing` 拆分：行内编辑器按需挂载 + 列表级单实例菜单/删除弹窗

- **文件**：`chat-message-editing.tsx` + 新增 `chat-message-action-dialog.tsx`（控制单文件 ≤ 500 行、单函数 ≤ 120 行）
- **改造**：
  1. `ChatMessageList` 维护单一状态：`menuTarget: { message: ChatMessage; editable: boolean; canBranch: boolean; branchPending: boolean } | null` 与 `inlineEditMessageId: string | null`，并挂载**唯一一个** `useChangeChatMessageMutation()` 与 `ChatMessageActionDialog`（承载 `···` 操作菜单、删除确认、以及试聊页 `ChatRoundDeleteContext` 的「删除这一轮」）。
  2. 会话切换（`ChatMessageList` 本身按 `key={activeSessionId}` 挂载，同时在 `useEffect` 监听目标消息从列表消失或进入流式时自动重置）确保不会误改或残留旧会话状态。
  3. 每条 `ChatMessageBubble` 仅渲染轻量的「编辑」与「`···`」触发按钮，不挂载 `<Dialog>`、不调用 `useChangeChatMessageMutation()`、平时不调用 `splitEditableReply()`。
  4. **仅当 `isInlineEditing === true`（即当前被编辑的那一条消息）** 时才渲染 `InlineMessageEditor`、传入 `viewportHeight` 并在打开瞬间执行一次 `splitEditableReply(message.content)`；其余所有历史气泡完全不接收 `viewportHeight`，软键盘弹起/收起 0 波及历史气泡。

## 3. 可靠性设计

- **超时 / 重试 / 幂等 / 事务 / 限流**：不改动网络请求、重试或后端事务逻辑；发送与编辑提交沿用既有 `request_id`、`expected_version` 与 mutation 幂等保护。
- **并发与竞态**：
  - 切换会话（`draftKey` 变化）时，`ChatPageComposer` 立即订阅新会话草稿，不串味；会话失效重建时 `useChatDraftRecovery` 仍完整回填草稿。
  - `useReplyTourTrigger` 定时器触发时直读当前最新草稿，保持「用户正在打字不打扰」语义。
  - 编辑/删除进行中（`mutation.isPending`）禁止关闭弹窗或切到另一条消息操作，提交失败保留用户输入并展示原错误信息。
  - `ReplyRenderer` 中 `onChoiceRef` / `artifactRef` 始终指向最新引用，无陈旧闭包。
- **降级与可观测性**：
  - `ReplyRenderer` 的 `onFallback` 语义与 `data-reply-state` / `data-fallback-reason` DOM 属性保持不变。
  - 现有 Faro `st_page_navigation` 与后端 HTTP 终态日志完整保留。

## 4. 最小充分方案与拒绝的过度设计

- **拒绝的方案**：
  1. 本期不引入 `@tanstack/react-virtual` 动态高度虚拟滚动：聊天消息含展开/收起 `<details>`、动态高度富文本与流式增长，虚拟滚动极易引入跳动与底部锚定回归；把单次按键与流式帧从 $O(N)$ 降到 $O(1)$ 已能直接解决核心卡顿，风险远低。
  2. 不改动 `useChatHistory` 的历史累积策略或裁剪已加载历史，避免破坏上滑回顾与左侧对话进度条体验。
  3. 不新增全局状态库或抽象通用渲染框架。

## 5. 演进、兼容与恢复

- **兼容**：纯前端组件与 `reply-renderer` 内部性能优化，覆盖 Telegram / Web / Android 三端（共用同一套前端对话页），零数据库迁移、零 API 契约变更、零环境变量变更。
- **发布顺序**：单 PR 合并至 `dev` → 本地与三端回归验证 → 合入 `main` 触发 Vercel / Android 热更发布。
- **停止条件与回滚**：若出现草稿丢失、行内编辑/删除/分支异常、富文本选项无响应或 `/chat/:id` 报错率上升，直接 Vercel 回滚上一个生产部署或 `git revert` 本 PR，无数据副作用。
