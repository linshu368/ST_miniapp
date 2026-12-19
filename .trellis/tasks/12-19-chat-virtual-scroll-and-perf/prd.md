# PRD：长会话可见区虚拟滚动、前端卡顿根治与 listMessages 直连 Postgres

## 1. 背景与问题

2026-12-17/18 上线长对话离屏脱水与流式拆段优化后，线上仍有重度玩家反馈：

- 玩久了仍有明显发卡感，**退出聊天页再重新进入才会缓和**；
- 新对话聊近百轮没问题，但**有长历史记录的老对话聊小几十轮就开始卡顿**。

结合 2026-12-18 12:00–12-19 12:00 生产遥测（`7d01e7e4`）与代码审计，确认存在 4 类根因：

1. **DOM 卸载不够彻底**：现有离屏脱水保留了全部已加载行的外层节点与观察器（最多 240 行），末尾 10 条固定挂载 + 1200px 缓冲在长回复老会话中常驻 15–25 条重型富文本气泡；上翻拉取 50 条历史时会瞬间同步挂载 50 条气泡再异步脱水。
2. **样式重算与 `React.memo` 击穿**：每个挂载的 `ReplyRenderer` 都注入重复的基础 `<style>`；每轮「点发送 → `start` → `done` → 详情刷新」4 个节点反复击穿所有在屏 `ChatMessageBubble` 的 `memo`；点发送切换 `interactive` 还会触发 `composeAppliedView` 全量重解析。
3. **随轮次累积的客户端状态**：`thinkingState.messages`、`lock.consumed`、高度缓存未被软裁剪同步清理，且流式思考每帧同步读 `scrollHeight` 强制回流、全量重建 `thinkingByMessage`。
4. **老会话每轮收口/翻页接口抖动**：后端 `ConversationHistoryReads.listMessages` 仍通过 `supabase-js` REST（经 Cloudflare）调用 `list_chat_message_page`，生产 24h `GET /api/v1/conversations/:id` P95 达 Android `1354ms` / iOS `1744ms`。

## 2. 需求目标与范围

1. **三端可见区虚拟滚动（Telegram / Web / Android 共有）**：
   - 在 `packages/frontend` 引入 `@tanstack/react-virtual`，将 `ChatMessageList` 升级为真正的可见区域虚拟滚动，仅挂载视口内 + 少量 overscan + 严格豁免行（流式、行内编辑、正在播音、末尾最后一条），真实 DOM 恒定 O(1)。
   - 保持并适配：上翻加载更早消息无跳动保位、左侧进度条 `ChatScrollRail` 拖拽预览与精确跳转、流式自动贴底、改字号与屏幕宽度变化自适应、编辑/删除/分支/点赞/快捷选项/语音播放与试聊页 `CreatorTestChat` 完全兼容。
   - 收紧贴底软裁剪水位（trigger `160` → target `120`），并在裁剪时联动清理 `thinkingState` 与 `choiceLock.consumed`。
2. **消除 `<style>` 重复注入与 `interactive` 重编译**：
   - `ReplyRenderer` 支持共享基础样式（容器级只挂一份 `BASE_CSS + THEME_BOUNDARY_CSS`），并把 `interactive` 与 `onChoice` 改为 Context 注入，避免点发送/结束时重跑 `composeAppliedView`。
3. **根治每轮 4 次 `React.memo` 击穿与流式回流**：
   - 稳定 `renderFooter`、`onChoice`（移除 `dataUpdatedAt`/`gates`/`lastMessageId` 对历史气泡的穿透）、`ChatMessageBubble` 内部操作回调及 `AssistantReplyBody` 记忆化；
   - 稳定 `useChatHistory` 未变化消息的对象引用；
   - 有界化 `thinkingState`、分离 persisted/live thinking 计算、将 `ChatThinking` 自动滚底合入 `rAF`，减少流式程序滚底触发的冗余同步布局读。
4. **后端 `listMessages` 迁至直连 Postgres**：
   - `ConversationHistoryReads.listMessages` 改走 `queryRestShapedRows` 直连调用 `experience.list_chat_message_page(...)`，保留 `readConversationPage` 的超时、取消与有限重试语义以及全部 SQLSTATE 错误映射。
5. **不做项**：本次不改模型路由、首字兜底阈值或 `story_memory` 水位配置，不新增数据库 migration，不改动对外 shared API 契约。

## 3. 验收标准

- 长会话（100–200+ 条消息）及老会话上翻加载 50 条历史后，DOM 中实际挂载的 `<ChatMessageBubble>` 仅覆盖可视区 + 小 overscan + 豁免行（典型 <= 10 条）。
- 左侧进度条 `ChatScrollRail` 可正常显示轮次、预览并跳转到任意已加载轮次（含视口外未挂载轮次）。
- 点发送、收首字、收尾刷新时，历史已渲染气泡不重跑 `composeAppliedView`、不重复注入 `BASE_CSS`。
- `listMessages` 直连 SQL 通过 `pnpm lint:raw-sql`，单测与错误处理语义完全等价。
- 全部质量门禁通过：`pnpm lint:raw-sql`、`pnpm lint:complexity`、`pnpm --filter @miniapp/reply-renderer test`、`pnpm --filter @miniapp/frontend typecheck/test/lint/build/build:web/build:android`、`pnpm --filter @miniapp/backend typecheck/test`。
