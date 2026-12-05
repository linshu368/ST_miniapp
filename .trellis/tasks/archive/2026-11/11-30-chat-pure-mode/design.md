# 设计：对话页纯净模式

## 复用调研

| 检索对象                                                                | 结论                                                                                     |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `stores/reply-size-store.ts`（Zustand + localStorage）                  | 复用同一写法新建 `stores/chat-pure-mode-store.ts`：`enabled` 持久化、`summoned` 只在内存 |
| `components/chat/chat-top-bar.tsx` `IconButton`                         | 复用做开关按钮；纯净时顶栏改为 absolute 浮层                                             |
| `components/chat/chat-composer.tsx` `leftSlot` / `ChatReplyPreferences` | 纯净时把同一组件挪进浮层，不复制组件，不丢偏好抽屉内的输入状态（一直挂载，只切可见性）   |
| `components/chat/chat-message-bubble.tsx`                               | 加 `pure` 属性：收头像名字、思考、用户消息操作；空内容生成中只显示呼吸点                 |
| `ChatPageFooter`（chat-page-content.tsx）                               | 纯净时只渲染 `ChatRegenerateButton`                                                      |
| `components/status-bar/chat-status-panel.tsx` `StatusTab`/提示          | 纯净未叫出时隐藏入口和一次性提示，改放一条透明的右边缘滑动区                             |
| `lib/telegram/hooks.ts` `useTelegramBackButton(…, 'dialog')`            | 复用：叫出时注册 dialog 层返回                                                           |
| `lib/perf/grafana.ts` `recordEngineeringEvent` + `grafana-schema.ts`    | 复用：新增事件 `chat.pure_mode`（属性 `pure_mode: on/off`）看开关使用量                  |
| 后端 / shared 契约 / 数据库                                             | 不涉及：开关存本机，不需要跨设备同步                                                     |

## 方案

- 状态源只有一个 store。`ChatPageContent` 挂载时 hydrate、卸载时把 `summoned` 复位。
- 只在对话页生效：`ChatMessageList`/`ChatMessageBubble` 通过 prop 接收 `pure`，不直接读 store（组件被其他页面复用时不受影响）；顶栏、输入区、状态面板只在对话页使用，直接读 store。
- 叫出判定放在消息滚动容器上：pointerdown 记下当时是否有输入框聚焦和起点；click 时排除交互元素（button/a/input/textarea/select/summary/label/[role=button]）、有选中文字、刚才键盘开着；纵向位移 >10px 的 touchmove 或 wheel 收起。
- 顶栏/浮层/状态入口隐藏用 `invisible + opacity-0 + translate`，保持挂载；`invisible` 同时去掉指针和键盘焦点。

## 拒绝的做法

- 不做账号级同步（加表/接口）：用户只要求本机记住，和字号、背景一致。
- 不为纯净模式另写一套消息组件或选项样式（方案二已被否）。
- 不做定时自动收起。

## 可靠性

纯前端渲染状态，无网络调用、无重试/幂等/并发问题。localStorage 读写失败时按关闭处理（与字号一致），不影响聊天。

## 发布与回滚

默认关闭，用户不点就和线上一致。出问题直接回退前端提交；本机残留的 localStorage 键无害。
