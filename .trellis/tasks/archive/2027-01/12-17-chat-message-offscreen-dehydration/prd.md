# PRD：会话长对话离屏脱水与三端内存优化

## 1. 背景与目标

在 `12-17-chat-long-session-render-perf` 消除长会话打字与流式期间的 JS/React 全量重渲染后，当用户在 **Telegram（iOS 16/17/18 & Android WebView）、Web 端与 Android 独立壳** 持续进行 **100–200+ 条消息**的多轮长对话（或反复上翻查看历史）时，所有历史富文本、图片、`<audio preload="metadata">` 语音条仍常驻 DOM，仍会导致：

1. 视口外累积数千至上万个 DOM 节点，造成快速滚动掉帧、软键盘弹起与切字号时浏览器全量 Reflow；
2. 历史消息里的图片与音频解码缓冲持续占用 WebView 内存，在低端 Android 与 iOS WebView 下增大闪退/卡顿风险；
3. 连续百轮以上不退出对话页时，内存中的消息数组无限增长。

本任务目标是在 **零新增第三方依赖、不破坏任何既有交互** 的前提下，让三端在 100–200+ 条长对话中保持 DOM 封顶、滚动无跳动、回滚秒现与内存受控。

## 2. 核心需求

1. **高度锁定式离屏脱水（三端共享）**：
   - 使用单个 `IntersectionObserver`（大缓冲区 `rootMargin`）感知消息是否在活跃视口附近；
   - 仅当已加载可见消息数超过阈值（如 > 24 条）且某条历史消息**已实测出真实高度**后，滚出缓冲区才卸载内部 `<ChatMessageBubble>`，保留精确等高的占位容器；
   - 保持 `[data-chat-turn]` 锚点始终在文档流中，确保左侧 [ChatScrollRail](file:///g:/JobLib/ST_miniapp/packages/frontend/src/components/chat/chat-scroll-rail.tsx) 刻度测量/跳转与 `useEarlierPageScroll` 翻页保位完全兼容；
   - **严格豁免（永不脱水）**：末尾最近 10 条消息、正在流式输出的消息、正在行内编辑的消息、正在播放语音的消息、尚未完成首次高度测量的消息。
2. **`ReplyRenderer` 有界编译缓存**：
   - 为已编译/消毒后的富文本渲染结果建立有界 LRU 内存缓存（如 200 条），历史消息滚回视口重新挂载时直接命中缓存，避免重新调用 Worker 与 DOMPurify。
3. **切字号与容器宽度变更安全重算**：
   - 字号档位（`useReplySizeStore`）或滚动容器宽度明显变化时，平滑失效旧实测高度并保留安全占位，不影响可见区 `useKeepReadingPlace` 锚定。
4. **贴底超限软裁剪（保底上限）**：
   - 在保证 100–200 条完整页内浏览的前提下，当用户处于**贴底状态**、非流式且非编辑态，且已加载消息超过高水位（240 条）时，自动将最老的轮次裁剪回 200 条并将 `hasMoreEarlier` 置为 `true`；用户之后若向上翻页，沿用既有 `before_turn_index` 翻页逻辑无缝拉回，无数据丢失。

## 3. 非目标与约束

- 不引入 `@tanstack/react-virtual`、`react-virtuoso` 等重型虚拟滚动库；
- 不依赖 iOS < 18 不支持的 `content-visibility: auto` 作为主机制；
- 不改后端 API 与数据库结构；
- 不改变创作者试聊页（`creator-test-chat.tsx`）与普通对话页的用户可见交互、文案与身份/鉴权边界；
- 不更新 AI玩法助手手册（已与用户确认）。

## 4. 验收标准

- 100–200 条消息加载后，实际挂载的 `<ChatMessageBubble>` 维持在缓冲区附近（约 12–24 条），离屏节点高度锁定、滚动无明显跳动；
- 播放某条历史消息语音时向上/向下大幅滚动，语音播放不中断；
- 滚出视口再滚回已渲染过的富文本回复，直接命中缓存，不闪回未渲染态、不重跑 Worker；
- 左侧对话进度条 `ChatScrollRail` 拖拽预览与松手跳转、`useEarlierPageScroll` 向上翻页保位、修改字号保位、行内编辑、分支与点赞功能均正常；
- 贴底连续聊超过 240 条后自动温和收窄至 200 条且可上翻继续加载更早历史；
- `reply-renderer test`、`frontend typecheck/lint/test/build/build:web/build:android` 与 `pnpm lint:complexity`（本次改动文件 0 超标）全部通过。
