# 设计

## 复用调研

- `use-chat-message-scroll.ts`：贴底阈值 120px、`showLatestJump`、`hasUnseenReply`、`loadEarlier`（带锚点的前插保位）、`returnToLatest`。复用：「更早」直接调 `loadEarlier`；按钮沿用 `showLatestJump`。改动：`hasUnseenReply` 的触发从「回复有任何变化」改成「回复从进行中变为结束」。
- `chat-message-list.tsx`：滚动容器 `scrollRef` / `contentRef`、`LatestJumpButton`。新组件挂在同一个相对定位容器里，和按钮并列。
- `chat-message-bubble.tsx`：消息只有可编辑时才带 `id=chat-message-*`，不能用来定位轮次。因此在 `MessageRows` 每轮第一条消息前加一个 0 高度锚点 `data-chat-turn`，不改布局。`Avatar` 是私有组件，按钮用同样写法的小头像，不导出它。
- `use-pull-down-close.ts`：直接改 DOM、不走 React 重渲染的手势写法。进度条按这个思路做。
- `lib/telegram` 的 haptic：复用现有 `useHaptic`。
- 不复用：`ChatGuide`、`ChatPureMode` 与本功能无关。没有现成的虚拟列表或滚动条组件。

## 方案

新文件 `chat-scroll-rail.tsx`（组件），以及 `chat-scroll-rail-model.ts`（纯函数：窗口计算、二分查找当前轮、预览文本）。

- 状态源：轮次位置 `tops[]` 和元素引用缓存在 ref 里，变脏时再量。会把它标脏的情况：
  - 内容 ResizeObserver 触发；
  - 会话改变（轮次 key 变化）。
- 只在需要时测量：滚动帧发现已脏，或按下时。每次测量对每个锚点调用一次 getBoundingClientRect，加上 scrollTop。
- 滚动：被动监听，用 rAF 节流，只读 scrollTop 并二分查找当前轮，然后切换 13 个槽位的 class。
- 显示与隐藏：切换 class，1.1 秒后淡出；淡出后 hit 区设为 pointer-events:none。
- 拖动：指针捕获加 touch-action:none。卡片内容在按下或切换轮次时，从 messagesRef 里按 turn_index 取出，只拼一轮。
- 跳转：设置 scrollTop，再给目标用户气泡加 class `chat-turn-flash`，700ms 后去掉。
- 「更早」：记下要跳到「新页最后一轮」，然后调 `loadEarlier()`。首条 id 变化后，在 useEffect（晚于父组件 layout 里的保位）里跳过去。loadingEarlier 结束而首条未变（失败），就清掉待跳。
- memo：组件只接收稳定的 ref、原始值和 key，消息流式更新不会让它重渲染。
- 回到最新：`replyPending = awaitingFirstToken || 最后一条是 streaming 的角色消息`。从 true 变为 false 时，如果不在底部，就设 `hasUnseenReply = true`。原来那种「回复有变化就算」的写法删掉。贴底跟随逻辑不动。

## 可靠性

- 纯前端，无新请求、无写入、无并发写。加载更早失败时沿用现有表现（按钮可重试），进度条只清掉待跳状态。
- DOM 测量在组件卸载、会话切换时清空。锚点失效（元素已不在 DOM）就重新测量。
- reduced motion：淡入淡出、闪金边、弹出动效全部关闭，只切换状态。

## 最小充分

- 不做虚拟列表、不做全量缩略图、不做书签/搜索。标记数固定为 13。
- 不新增 store；不新增接口和埋点。

## 演进与恢复

- 纯前端发布，Vercel 两个项目（Mini App、Web）。出问题时回滚前端部署，或 forward-fix。无数据迁移。

## 可验证性

见 `task.md`。
