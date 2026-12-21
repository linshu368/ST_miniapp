# 技术设计：长会话可见区虚拟滚动、前端卡顿根治与 listMessages 直连 Postgres

## 1. 复用调研（规划门禁 1）

| 现有模块                                                             | 位置                                                                                           | 决策                                          | 理由                                                                                                                                                                                                     |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `useChatOffscreenDehydration` / `useSoftTrimAtBottom`                | `packages/frontend/src/components/chat/use-chat-offscreen-dehydration.tsx`                     | **替换为虚拟化 hook（复用豁免与软裁剪逻辑）** | 既有 `useActiveVoiceMessageId`、`useSoftTrimAtBottom`、字号/宽度缩放监听可直接复用到 `use-chat-virtualizer.ts`，用 `@tanstack/react-virtual` 替代手写 IO/RO 脱水。                                       |
| `ChatScrollRail` & `chat-scroll-rail-controller.ts`                  | `packages/frontend/src/components/chat/`                                                       | **扩展（新增可选 `turnMetrics` 数据源）**     | 虚拟滚动下离屏 `[data-chat-turn]` DOM 不存在，通过 ref 注入虚拟化器的轮次偏移与 `scrollToTurn`，兼容非虚拟回退路径且消除 `querySelectorAll` 回流。                                                       |
| `ReplyRenderer` / `compose.tsx` / `trusted-tree.tsx`                 | `packages/reply-renderer/src/`                                                                 | **扩展（向后兼容）**                          | 保留 `ReplyRenderer` 默认独立渲染行为以兼容全部单测；新增 `ReplySharedStyles` 与 `sharedBaseCss` 选项消除气泡重复 `<style>`，引入 `ReplyInteractiveContext` 解耦 `interactive` 与 `composeAppliedView`。 |
| `useChatMessageRenderFooter` & `useChatChoices`                      | `packages/frontend/src/components/chat/chat-page-footer.tsx`, `hooks/use-chat-page-actions.ts` | **重构稳定依赖**                              | 保留全部 UI 行为，将 `lastMessageId`/`canRegenerate`/`regenerateDisabled` 收敛为仅传给末尾气泡，将 `handleChoice` 易变依赖收进 ref，历史气泡 `memo` 零击穿。                                             |
| `queryRestShapedRows` & `toDbFunctionError` & `readConversationPage` | `packages/backend/src/lib/db.ts`, `infrastructure/repositories/conversation-page-retry.ts`     | **直接复用**                                  | 与同文件 `getContextBeforeTurn` 保持一致的直连 Postgres 范式，保留 8s 总预算、单次 5s 超时与瞬时网络错误重试。                                                                                           |

## 2. 核心设计

### 2.1 `@tanstack/react-virtual` 可见区虚拟滚动（`use-chat-virtualizer.ts`）

- **激活与挂载模型**：
  - 使用 `useVirtualizer` 管理 `visibleMessages`：
    - `count`: `visibleMessages.length`
    - `getScrollElement`: `() => scrollRef.current`
    - `getItemKey`: `(index) => \`${visibleMessages[index].id}:${visibleMessages[index].revision}\``
    - `estimateSize`: 按角色与内容长度给出较准初估（用户气泡 `72 + 折行估算`，助手消息 `128 + 正文折行估算`，带上限封顶），显著降低未实测历史行的偏移误差。
    - `overscan`: `3`（兼顾快速甩动不白屏与常驻 DOM <= 10 条）。
    - `rangeExtractor`: 在默认可视区 + overscan 基础上，**强制并入豁免索引**（末尾最后一条、当前流式消息、当前行内编辑消息、正在播放语音的消息），确保绝不因滚动卸载活跃交互气泡。
    - `shouldAdjustScrollPositionOnItemSizeChange`: 当 `item.start < scrollOffset` 且 `!stickToBottomRef.current` 时返回 `true`，防止向上浏览历史时上方变高气泡实测导致视口跳动；贴底时返回 `false` 交给贴底调度。
- **渲染结构**：
  - 外层高度容器 `style={{ height: virtualizer.getTotalSize(), position: 'relative' }}`，仅渲染 `virtualItems` 对应的行（`position: 'absolute', top: 0, left: 0, width: '100%', transform: translateY(${vItem.start}px)`），每行通过 `ref={virtualizer.measureElement}` + `data-index={vItem.index}` 自动用 TanStack Virtual 内置 `ResizeObserver` 精校高度。
  - **JSDOM / 无视口尺寸兜底**：当 `virtualItems.length === 0 && visibleMessages.length > 0`（如 JSDOM 测得容器高度为 0）时，回退渲染末尾最近条目，保证单测与异常 WebView 下不出现空白。
  - **字号与容器宽度变化**：监听 `replySizeLevel` 与 `scrollRef` 宽度变化（>8px），调用 `virtualizer.measure()` 刷新测量缓存；并在切会话（`ChatMessageList` 已有 `key={activeSessionId}`）时自动重建。
- **与 `ChatScrollRail` 集成**：
  - `useChatVirtualizer` 暴露稳定的 `turnMetricsRef` 接口：`getTurnMetrics()` 从 `visibleMessages` + `virtualizer.measurementsCache` 计算每个 `turn_index` 首个消息的 `top`（O(N) 纯内存计算、0 DOM 查询、0 回流）；`scrollToTurn(turnIndex)` 调用 `virtualizer.scrollToIndex(index, { align: 'start', behavior: 'auto' })` 并在下一帧微闪高亮用户气泡。
- **与向上翻页保位集成**：
  - `useEarlierPageScroll` 保持记录 `anchor = { firstId, height: node.scrollHeight, top: node.scrollTop }`；当 `loadEarlier` 在顶部插入 50 条历史时，`virtualizer.getTotalSize()` 同步增加估算高度，`useLayoutEffect` 按 `previous.top + node.scrollHeight - previous.height` 校正 `scrollTop`，且视口外新增行**不会挂载真实 DOM**。

### 2.2 `ReplyRenderer` 共享基础样式与 `interactive` 解耦

- `packages/reply-renderer/src/ReplySharedStyles.tsx`：导出 `<ReplySharedStyles />`，渲染单例 `<style data-reply-shared-base>{BASE_CSS}\n${THEME_BOUNDARY_CSS}</style>`，由 `ChatMessageList` 挂载一次。
- `ReplyRendererProps` 增加可选 `sharedBaseCss?: boolean`（默认 `false`，保持所有独立调用与现有测试 100% 兼容）。当 `sharedBaseCss === true` 时，`composeAppliedView` 与 `original` 路径不再重复插入 `BASE_CSS` 与 `THEME_BOUNDARY_CSS`，仅在 `input.css` 非空时插入该消息专属 scoped `<style>`。
- 新增 `ReplyInteractiveContext`（`{ interactive: boolean; onChoice?: (choice: ReplyChoicePayload) => void }`），由 `ReplyRendererInner` 提供、由 `TrustedTree` 里的 choice `<button>` 消费；`appliedView` 的 `useMemo` 移除 `interactive` 与 `handleChoice` 依赖，彻底消除点发送/收口时的全量 Markdown/DOM 重编译。

### 2.3 根治每轮 4 次 `React.memo` 击穿、累积状态与同步回流

1. **`useChatMessageRenderFooter` & `ChatMessageBubble`**：
   - 将 `showRegenerate` 与 `regenerateDisabled` 作为原始 boolean props 传给 `ChatMessageBubble`（仅最后一条为 `true`/随 `generating` 变化，其余历史气泡恒为 `false`）；`renderFooter` 签名扩展可选第 4/5 参数 `(message, tools, editAction, regenerateState)`，从 `useCallback` 依赖中移除 `t.canRegenerate`、`lastMessageId`、`regenerateDisabled`！
   - `ChatMessageList` 传给非可编辑气泡的 `editDisabled` 改为 `editable && Boolean(editDisabled)`，历史不可编辑气泡不因 `generating` 切换而重渲染。
   - `ChatMessageBubbleInner` 内用 `useCallback` 稳定 `handleOpenMenu` / `handleStartEdit`，避免内联箭头函数击穿 `memo(ChatPageFooter)`；`AssistantReplyBody` 用 `memo` 包裹；`ChatPageFooter` 对 `voice` 对象做 `useMemo` 稳定化（仅在 `voiceRecord`/`readState`/`submitting`/`config` 变化时重建）。
2. **`useChatChoices` (`use-chat-page-actions.ts`)**：
   - 将 `creatingBranch`、`canDispatch`、`runTurn`、`gates`、`dataUpdatedAt` 收入 `latestRef`，使 `handleChoice` 依赖仅剩 `[commit]`（整场会话引用恒定，不再因每次详情刷新 `dataUpdatedAt` 击穿全列表）。
   - `lock.consumed` 保留最近 64 条上限，并在软裁剪时同步清理。
3. **`useChatHistory` (`use-chat-history.ts`) & `useConversationTurn` (`use-conversation-turn.ts`)**：
   - `CHAT_HISTORY_SOFT_TRIM_TRIGGER = 160`、`CHAT_HISTORY_SOFT_TRIM_TARGET = 120`；裁剪时触发 `onTrimmed(cutoffTurn)` 通知清理过期 `thinkingState`。
   - `mergeChatHistory` 在相同 `id + revision + edit_version + content + status + liked + deleted + reasoning + finish_reason + postprocess_version + credits_per_turn` 时复用旧 `ChatMessage` 对象引用，避免每轮详情刷新击穿最近 3 轮的 `memo`。
   - `thinkingState.messages` 限制最多保留最近 20 条，且将 `persistedMessages` 的 reasoning 映射拆到独立 `useMemo([persistedMessages])`，避免每帧思考增量全量遍历 `persistedMessages`。
4. **滚动与思考盒回流消除**：
   - `ChatThinking` 的自动滚底放入 `requestAnimationFrame` 并清理未执行帧；
   - `useChatMessageScroll` 记录 `programmaticScrollRef`，流式 `rAF` 滚底触发的 `onScroll` 跳过冗余同步 `scrollHeight/clientHeight` 回流。

### 2.4 后端 `listMessages` 直连 Postgres（`conversation-history-reads.ts`）

- 在 `ConversationHistoryReads.listMessages` 中改用 `queryRestShapedRows<ConversationHistoryRow>` 执行：
  ```sql
  select * from experience.list_chat_message_page(
    p_user_id => ${options.userId}::uuid,
    p_session_id => ${sessionId}::uuid,
    p_before_turn_index => ${options.beforeTurnIndex ?? null}::int,
    p_turn_limit => ${turnLimit}::int
  )
  ```
- 通过薄包装函数接入既有 `readConversationPage`：成功返回 `{ data: rows, error: null }`；异常经 `toDbFunctionError(cause)` 转成 `{ data: null, error }`，完整保留 `P0002`（会话不存在）、`22023`（非法参数）以及 `AbortError` / 瞬时传输重试语义。

## 3. 可靠性、演进与恢复（规划门禁 2–4）

- **最小充分方案**：仅引入 `@tanstack/react-virtual`（~4KB gzip，行业标准无样式虚拟化内核），不改任何外部 API 契约或 DB schema，不引入状态管理新框架。
- **故障与降级**：
  - 虚拟化器在无视口尺寸/无 `ResizeObserver` 环境下自动回退渲染末尾消息；活跃流式/编辑/语音气泡在 `rangeExtractor` 强豁免永不卸载；
  - `listMessages` 保持 5s 单次超时 + 8s 总预算 + 仅对无 SQLSTATE 的瞬时网络断开做最多 1 次重试；
  - `ReplyRenderer` 默认 `sharedBaseCss = false`，不影响任何外部或测试调用方。
- **演进与回滚**：零数据库迁移、零契约破坏，前后端可独立回滚；如需单独回退 `listMessages` 直连，仅需还原 `conversation-history-reads.ts` 一处方法调用。
