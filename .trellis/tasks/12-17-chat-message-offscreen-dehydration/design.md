# 技术设计：会话长对话离屏脱水与三端内存优化

## 1. 复用调研（规划门禁 1）

检索过的现有模块与决策：

- `packages/reply-renderer/src/ReplyRenderer.tsx`：已有 `artifactSignature` 与 `composeAppliedView` / `renderOriginalBody` 的组件内 `useMemo`；组件卸载重挂载会丢失组件内 `useMemo`，因此在模块级增加有界 LRU Map（最大 200 条），直接复用既有 `composeAppliedView` 与 `renderOriginalBody` 输出，不另起渲染管线。
- `packages/frontend/src/components/chat/voice-playback.ts` & `chat-voice-bar.tsx` & `chat-message-voice.tsx`：已有模块级单实例 `activePlayback` 追踪当前播放音频；扩展为附带可选 `ownerId`（即 `messageId`）与极轻量订阅器 `useActiveVoiceMessageId()`，复用现有播放生命周期（`play` / `stop` / `dispose`），不新增全局音频 store。
- `packages/frontend/src/components/chat/chat-message-list.tsx` & `use-chat-message-scroll.ts`：已具备 `scrollRef`、单实例 `useChatMessageActions`、`[data-chat-turn]` 锚点、`useEarlierPageScroll` 与 `useKeepReadingPlace`；新增单一职责 hook `use-chat-offscreen-dehydration.ts` 接入 `MessageRows`，完全复用既有锚点与滚动控制器。
- `packages/frontend/src/hooks/use-chat-history.ts`：已有 `earlier` / `head` 合并、`historyPageCursor` 与 `hasMoreEarlier` 状态机；直接增加 `trimToRecentMessages(limit)` 回调，复用既有 `before_turn_index` 翻页能力，无需新增后端接口。

## 2. 核心架构与数据流

### 2.1 `ReplyRenderer` 模块级有界 LRU 缓存

- 键：`key = ${artifactSignature}\u0000${rawContent}\u0000${displayName ?? ''}`（同步编译与 Worker 完成后写入）；
- 值：`{ html: string; fallback: boolean }`（仅存最终消毒/渲染好的只读视图数据，不存 DOM 节点或大对象引用）；
- 容量：上限 `200` 条，命中时刷新顺序（delete + set），超限淘汰最旧键；
- 效果：已渲染的历史气泡脱水后重新滚回视口，`useReplyWorkerPhase` 同步命中缓存直接返回 `ready` 状态，**0 Worker 通信、0 DOMPurify 重算、0 闪烁**。

### 2.2 语音播放豁免（`voice-playback.ts`）

- `createVoicePlayback(player, callbacks, ownerId?)` 记录当前播放的 `ownerId`（`messageId`）；
- 模块级 `activeVoiceOwnerId` 在播放开始时设置、在 `stop()`/`fail()`/`dispose()` 时若仍是当前实例则清空，并通知轻量 `Set<() => void>` 监听器；
- 暴露 `useActiveVoiceMessageId()`（基于 `useSyncExternalStore`），仅当正在播放的消息 ID 变化时才触发 `ChatMessageList` 重算豁免集合，平时 0 重渲染。

### 2.3 高度锁定式离屏脱水（`use-chat-offscreen-dehydration.ts`）

- **观察器**：对 `scrollRef` 创建一个 `IntersectionObserver({ root: scrollEl, rootMargin: '1200px 0px', threshold: 0 })`；若运行环境不支持 `IntersectionObserver`（如测试环境或极旧浏览器），自动降级为全部挂载（不脱水）。
- **激活门槛**：仅当 `visibleCount > 24` 时才启用脱水；短会话 0 额外开销。
- **永不脱水白名单（Pinned）**：
  1. 列表末尾最近 `10` 条可见消息（打字/流式/重生成/快捷选项热区）；
  2. `streamingMessageId === message.id || message.status === 'streaming'`；
  3. `editingMessageId === message.id`；
  4. `activeVoiceMessageId === message.id`；
  5. `measuredHeights.get(key)` 尚无有效 `> 0` 高度记录（严禁凭猜测高度脱水，从根源消灭滚屏跳动）。
- **高度锁定与刷新**：
  - 每条消息行包在轻量 `<MessageRowSlot>` 中，`[data-chat-turn]` 锚点留在外层；
  - 气泡挂载期间用单个共享 `ResizeObserver`（或在离屏切换前同步读取 `el.getBoundingClientRect().height`）持续更新 `measuredHeights.set(key, Math.ceil(height))`；
  - 离开缓冲区且不在白名单时，卸载内部 `<ChatMessageBubble>`，渲染 `<div style={{ height: `${lockedHeight}px` }} aria-hidden />`；
  - 切换会话（`ChatMessageList` 已有 `key={activeSessionId}`）自动重建并清空高度缓存。
- **字号 / 宽度变化联动**：
  - 监听 `useReplySizeStore((s) => s.level)` 与容器 `clientWidth`（差值 > 8px）；
  - 变化时对已脱水的缓存高度按字号比例温和缩放并标记需在重新进入视口后重测，当前可见区保持挂载、由 `useKeepReadingPlace` 稳住阅读位置。

### 2.4 贴底超限软裁剪（`use-chat-history.ts` + `use-chat-page.ts`）

- 高水位：`CHAT_HISTORY_SOFT_TRIM_TRIGGER = 240` 条，裁剪目标：`CHAT_HISTORY_SOFT_TRIM_TARGET = 200` 条（40 条迟滞区间，避免每发一句都裁剪）。
- 触发条件（全部满足才裁剪）：
  1. 会话已就绪，非流式（`!turn.generating && !turn.streaming`）、非编辑态（`!entry.editingMessage`）；
  2. `useChatMessageScroll` 报告当前处于贴底（`stickToBottomRef.current === true`，即用户正在底部续聊、没有上翻读历史）；
  3. `persisted.length > 240`。
- 裁剪动作：按整轮边界保留最新 >= 200 条消息，丢弃更老轮次并强制将 `more` 标记为 `{ sessionId, value: true }`，确保顶部仍展示「查看更早的消息」且向上滑可无缝按 `before_turn_index` 拉回。

## 3. 可靠性设计（规划门禁 2）

- **降级与兼容**：无 `IntersectionObserver` / `ResizeObserver` 时完全回退为普通全量渲染，不抛错；
- **并发与时序**：快速甩动滚轮/拖动 `ChatScrollRail` 时，批量合并 `IntersectionObserver` 回调到单次 `setVisibleKeys` 状态更新，避免一次滚动触发几十次 React commit；
- **状态一致性**：语音播放、行内编辑、流式写入严格豁免脱水；软裁剪只在贴底空闲态按整轮边界执行，绝不截断同一轮的 user/assistant 配对；
- **内存边界**：`ReplyRenderer` LRU 缓存硬顶 200 条；`measuredHeights` 随会话切换自动释放；软裁剪封死连续百轮以上对话的数组上限；
- **可观测性**：复用既有 Faro/Sentry 与 `voice-playback-report`，不在滚动热路径打日志。

## 4. 最小充分方案（规划门禁 3）

- 零新第三方依赖，不改后端与共享契约，仅新增 1 个专注 hook 文件 `use-chat-offscreen-dehydration.ts`（<= 250 行），其余改动均内聚在现有聊天组件内；
- 拒绝引入 `react-virtuoso` / `@tanstack/react-virtual`（避免重写 `ChatScrollRail`、`useEarlierPageScroll`、`useKeepReadingPlace` 及引入 iOS WebView 变高抖动风险）。

## 5. 演进与恢复（规划门禁 4）

- 纯前端渲染层优化，无数据库/API 迁移，随时可独立回滚单次提交；
- 若线上出现某端特定高度估算偏差，可单行调大 `rootMargin` 或将激活阈值调高/关闭，零数据影响。
