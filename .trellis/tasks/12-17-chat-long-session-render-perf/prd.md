# PRD：角色卡长会话渲染与打字卡顿优化

## 1. 背景与问题

线上用户反馈（2026-12-16 客服工单）：在同一个角色卡会话中玩久后：

1. **打字明显延迟**：输入文字打完后，输入框过一会儿才显示出来。
2. **发送与回复卡顿**：消息发出后、流式回复输出期间界面明显掉帧卡顿。

同时 Grafana 生产数据（`ea3213527545.grafana.net`，2026-12-16 22:00–2026-12-17 22:00 CST，24h）显示 `/chat/:id` 站内导航 `st_page_navigation` P95 在 Telegram 端 Android 设备为 `2482ms`（N=377，前 6h 峰值 `3209ms`）、iOS 设备为 `2536ms`（N=166）；Web 端（`context_surface=web`）与 Android 独立壳（`context_surface=android`）近 7 天在 Grafana Cloud 为 0 样本（无可见样本）。

经源码排查，根因全部集中在前端渲染主线程（与对话轮数 $N$ 成线性正比）：

- `draft` 状态挂在整页根部 `useChatPage` → 每敲一个字都重渲染全量历史消息列表，并在 `ChatComposer` 中同步读写 `scrollHeight` 触发全树 reflow。
- `ReplyRenderer` 无 `React.memo` 且内部无 `useMemo` → 每次渲染对所有已挂起的历史回复同步重跑 `JSON.stringify(artifact)` + Showdown `makeHtml` + `DOMPurify.sanitize` + `DOMParser` + DOM 树递归与 `<style>` 重建。
- `ChatMessageList` / `ChatMessageBubble` 无 `React.memo` 且每次渲染传入新引用回调/对象；流式输出按 rAF（最高 60fps）更新根状态，导致每帧重算全部 $N$ 条历史回复。
- 每条已完成且在编辑/分支范围内的消息均独立挂载 `ChatMessageEditing`（含 Radix 菜单/删除 `<Dialog>` + `useChangeChatMessageMutation` + 每次渲染同步跑 `splitEditableReply`，且把全页 `viewportHeight` 透传给所有气泡导致软键盘伸缩击穿全列表渲染）。
- `planMessageReply` 每次对富文本消息新建 `{ kind: 'renderer', artifact }` 对象、`useChatChoices.handleChoice` 依赖整份 `messages` 数组、`ChatPageMessages` 的 `branchFor`/`renderFooter` 闭包捕获根 `model`，导致流式每帧全量穿透子组件。

## 2. 需求目标

1. **打字零波及消息列表**：在输入框连续打字、删字、换行时，仅重渲染输入框自身，**0 次**触发 `ChatMessageList` / 历史 `ChatMessageBubble` / `ReplyRenderer` 重渲染。
2. **历史回复稳定不重算**：在流式输出、切换输入框状态、弹出面板等无关重渲染时，已完成的历史消息气泡与 `ReplyRenderer` 不重复执行 Markdown/DOMPurify/`DOMParser` 解析。
3. **流式输出仅更新活跃气泡**：SSE 流式吐字期间，仅当前正在生成的最后一条消息与必要滚底逻辑更新，历史气泡保持静止。
4. **卸载冗余每消息菜单弹窗与编辑状态实例**：保留原行内编辑（`inlineEditor`）体验，仅在当前被编辑的那一条气泡按需挂载行内编辑器并执行 `splitEditableReply`；将 `···` 操作菜单 / 删除确认 `<Dialog>` 与 `useChangeChatMessageMutation` 收敛为列表级单实例，并兼容试聊页的 `ChatRoundDeleteContext`。
5. **交互与视觉零回归**：不改变现有文案、布局、安全区、富文本渲染规则、`<details>` 展开保持、语音播放、编辑/分支/重生/收藏等既有功能。

## 3. 范围与非目标

- **在范围内**：
  - `packages/reply-renderer`：`ReplyRenderer` 记忆化与内部计算缓存。
  - `packages/frontend`：`ChatPage` / `useChatEntry` / `ChatComposer` 草稿状态隔离、`ChatMessageList` / `ChatMessageBubble` / `ChatPageContent` 稳定 props 与 `React.memo`、`ChatMessageEditing` 弹窗单实例上提、`ChatComposer` 避免无变化 reflow。
- **不在范围内**：
  - 不引入新的状态库或第三方虚拟列表大重构（优先用最小充分方案将 $O(N)$ 降为 $O(1)$；若后续百轮以上仍需视口裁剪，再单独评估 `content-visibility: auto` 或虚拟化）。
  - 不改动后端对话接口、计费与上下文窗口逻辑（用户顺带提到的“越聊回复越不灵活”属模型长上下文策略问题，另行排查）。

## 4. 验收标准

1. **性能验收**：
   - 在含 $\ge 30$ 轮（60+ 条消息，含富文本规则）的长会话中连续快速打字：React Profiler 显示 `ChatMessageList` 与历史 `ReplyRenderer` 渲染次数为 `0`，无可见上屏延迟。
   - 在长会话中发送消息并流式回复：每帧仅当前流式气泡重渲染，历史 `ReplyRenderer` 渲染次数为 `0`。
   - 线上 `/chat/:id` 导航 P95 目标：Android 设备 $\le 2200\text{ms}$（24h 基线 `2482ms`，N=377），iOS 设备 $\le 1600\text{ms}$（24h 基线 `2536ms`，N=166）；Web 与 Android 独立壳当前无可见样本，开启遥测后按同口径对比。
2. **功能回归验收**：
   - 草稿在切换会话、会话失效恢复（`useChatDraftRecovery`）、后台回复引导判定（`useReplyTourTrigger`）、试聊页、重进同一角色、快捷回复、发送清空、发送失败回填场景下行为与原先完全一致。
   - 富文本回复的交互按钮（`onChoice`）、`<details>` 折叠状态保持、主题切换、降级原文渲染均正常。
   - 历史消息行内编辑（修改后保存、取消、失败提示、软键盘自适应高度）、`···` 操作菜单（删除单条 / 试聊删除这一轮 / 开启分支）、语音生成与播放、点赞/反馈均正常。
   - Telegram MiniApp、Web 与 Android（Capacitor 壳）三端均通过构建与类型检查。
3. **质量门禁**：
   - `pnpm --filter @miniapp/reply-renderer test`
   - `pnpm --filter @miniapp/frontend typecheck`
   - `pnpm --filter @miniapp/frontend test`
   - `pnpm --filter @miniapp/frontend build`
   - `pnpm lint:complexity`（不新增超长文件/函数）
