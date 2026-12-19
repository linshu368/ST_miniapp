# 任务分解

- [x] 安装 `@tanstack/react-virtual` 到 `packages/frontend`
- [x] `packages/reply-renderer`：新增 `ReplySharedStyles` 与 `ReplyInteractiveContext`，消除重复 `<style>` 与 `interactive` 切换重编译
- [x] `packages/frontend`：新增 `use-chat-virtualizer.ts` 并接入 `ChatMessageList` 与 `ChatScrollRail`
- [x] `packages/frontend`：稳定 `renderFooter` / `onChoice` / `ChatMessageBubble` / `useChatHistory` 引用，有界化 `thinkingState` 与 `lock.consumed`，合入 `ChatThinking` 与 `useChatMessageScroll` rAF 防回流
- [x] `packages/backend`：将 `ConversationHistoryReads.listMessages` 迁至直连 Postgres（`queryRestShapedRows`）并更新对应单测
- [x] 运行全量验证（`lint:raw-sql`、`lint:complexity`、三包 typecheck / test / lint / 三端 build）并检查无回归
