# 实施与验证计划

## 1. 实施顺序

1. **安装依赖与基础准备**：在 `packages/frontend` 安装 `@tanstack/react-virtual`。
2. **`packages/reply-renderer` 共享样式与 `interactive` Context 解耦**：
   - 新增 `ReplySharedStyles.tsx` 与 `interactive-context.ts`；
   - 更新 `compose.tsx`、`trusted-tree.tsx`、`ReplyRenderer.tsx`、`types.ts`、`index.ts`；
   - 运行 `pnpm --filter @miniapp/reply-renderer test` 验证全部既有测试通过。
3. **前端可见区虚拟滚动与 `ChatScrollRail` / `useChatMessageScroll` 适配**：
   - 新增 `use-chat-virtualizer.ts`（基于 `@tanstack/react-virtual`，支持豁免行、估算/实测高度、字号/宽度重测、轮次偏移提供与 `scrollToTurn`、JSDOM 回退）；
   - 更新 `chat-message-list.tsx`、`chat-scroll-rail.tsx`、`chat-scroll-rail-controller.ts`、`use-chat-message-scroll.ts`；
   - 删除不再使用的 `use-chat-offscreen-dehydration.tsx`（或仅保留必要导出确认无悬空引用）。
4. **根治 `memo` 击穿、累积内存与流式回流**：
   - 更新 `chat-page-footer.tsx`、`chat-page-content.tsx`、`chat-message-bubble.tsx`、`chat-thinking.tsx`、`creator-test-chat.tsx`；
   - 更新 `use-chat-page-actions.ts`、`choice-gate.ts`、`use-chat-history.ts`、`use-conversation-turn.ts`、`use-chat-page.ts`。
5. **后端 `listMessages` 直连 Postgres**：
   - 更新 `packages/backend/src/infrastructure/repositories/conversation-history-reads.ts`；
   - 同步更新 `packages/backend/src/infrastructure/repositories/conversation-history-postprocess.test.ts` 的直连断言与错误映射覆盖。
6. **全量质量门禁与复杂度收口**：
   - 运行 `pnpm lint:raw-sql`、`pnpm lint:complexity`（确保无新增超 500 行文件或超 120 行函数）；
   - 运行 `reply-renderer` / `frontend` / `backend` typecheck、test、lint、build（含 `build:web` / `build:android`）。

## 2. 验证清单（覆盖失败路径与消费者）

- **静态与契约检查**：
  - `pnpm lint:raw-sql`
  - `pnpm lint:complexity`
- **`@miniapp/reply-renderer`**：
  - `pnpm --filter @miniapp/reply-renderer test`
  - `pnpm --filter @miniapp/reply-renderer typecheck`（如有脚本）
- **`@miniapp/frontend`**（涵盖 `/chat/:id` 与 `/chat/:id/test` 两个 `ChatMessageList` 消费者）：
  - `pnpm --filter @miniapp/frontend typecheck`
  - `pnpm --filter @miniapp/frontend test`
  - `pnpm --filter @miniapp/frontend lint`
  - `pnpm --filter @miniapp/frontend build`
  - `pnpm --filter @miniapp/frontend build:web`
  - `pnpm --filter @miniapp/frontend build:android`
- **`@miniapp/backend`**：
  - `pnpm --filter @miniapp/backend typecheck`
  - `pnpm --filter @miniapp/backend test`
- **失败路径与人工场景**：
  - `listMessages` 返回 `P0002`（会话不存在）/ `22023`（参数非法）/ `AbortError` / 瞬时传输断连重试；
  - 长对话（100+ 轮）上翻加载 50 条不跳位、左侧进度条拖拽跳转到视口外轮次、流式吐字贴底不闪烁、播放语音滚出视口不中断、切字号后高度自动重测。
