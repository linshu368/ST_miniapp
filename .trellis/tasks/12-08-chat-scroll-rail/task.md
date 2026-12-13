# 任务

- [x] `chat-scroll-rail-model.ts`：窗口计算、二分查找、预览文本（纯函数，补单测）
- [x] `chat-scroll-rail.tsx`：标记、卡片、手势、「更早」、跳转闪金边
- [x] `chat-message-list.tsx`：每轮锚点、挂进度条、回到最新改头像胶囊
- [x] `use-chat-message-scroll.ts`：有结果才算新回复
- [x] `globals.css`：闪金边、弹出动效、reduced motion
- [x] 验证：frontend typecheck / lint / test / complexity / build
- [x] UI 验收（ui-tests 的 mock 补放行 X-Client-Surface 头，否则预览页登录请求被 CORS 拦下）：`pnpm preview:ui` 长对话场景，检查滑动、拖动、取消、更早、回到最新两种状态、昼夜两种主题、纯净模式
- [ ] 发布：dev PR → main PR → 两个 Vercel 部署核对 → 同步回 dev
