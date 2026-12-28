# Frontend 应用规范

> 当前业务、基础设施和公共能力的实现位置与调用链见 [功能模块现状索引](./modules/index.md)；模块文件描述当前事实，本目录其他文件继续承载编码规范。

适用于 `packages/frontend`。Mini App 保留 Next.js 14 App Router；Web 版用同包 Vite 装配，复用现有 Page/业务组件，以 `src/web/` 注入浏览器导航和能力，不携带 Next 服务端运行时或 Telegram SDK。边界、默认关闭的认证和发布门禁见 [Web/H5 说明](../../../../docs/web-h5-release.md)。`docs/ARCHITECTURE.md` 明确 SillyTavern、iframe、postMessage bridge 已退场；不得恢复 `lib/bridge`、ST mirror 或平行规则来源。

## 专题导航

影像广场推荐/固定两列/视频P95的契约见[运行说明](../../../../docs/media-plaza-feed-ranking.md)。

| 文档                                                          | 必读场景                                                           |
| ------------------------------------------------------------- | ------------------------------------------------------------------ |
| [架构、路由与文件职责](./architecture-routes-and-files.md)    | 所有 Frontend 任务                                                 |
| [页面、组件与使用规范](./pages-components-and-ui.md)          | 页面、聊天、大厅、支付、个人中心、UI                               |
| [API、数据流与状态管理](./api-dataflow-and-state.md)          | React Query、SSE、Zustand、Telegram、表单、Session Replay 敏感边界 |
| [测试、质量、性能与部署](./testing-quality-and-deployment.md) | 测试、可访问性、性能、Sentry、Vercel                               |
| [规范约定](./frontend-rules.md)                               | 工程相关约束                                                       |

## 不可谈判规则

1. React 18 函数组件 + TypeScript strict；Mini App 使用 Next.js App Router，Web 只在已批准的同包 Vite 装配边界复用页面。禁止 class、Pages Router 和 `any`。
2. 服务端数据通过 `src/lib/api/` 的 React Query query/mutation；业务组件不得直接 `fetch/axios`，不得用 `useEffect` 取服务端数据。
3. 对外 DTO 来自 `@miniapp/shared`；不得使用数据库行类型或 import 其他应用包。
4. 状态职责：局部交互 `useState/useReducer`；跨组件客户端状态 Zustand；服务器缓存 React Query；URL 可分享状态放路由/search params。
5. 样式用 Tailwind 和现有 shadcn/Radix；除 `app/globals.css` 等既有全局入口外不新增 CSS/SCSS。先复用已有组件，不引入 Redux/MUI/AntD/styled-components/GraphQL/Socket.io 等替代栈。
6. 运行创作者写的网页和脚本，只用 `lib/advanced-chat/frame-script.ts` 的双层沙箱窗口，从里面收的消息只有高度和复制两种；改它必须跑 `ui-tests/tests/advanced-frame.spec.ts`。我们自己的页面和业务数据不走 iframe。旧的 ST bridge（`platformAction`、`useSTEvent`、`@repo/bridge-protocol`）已删除，不再使用。
7. 未经需求明确，不重做 UX、文案、布局或视觉。关键交互必须覆盖 loading/error/empty/disabled/success 和移动端安全区。
8. 功能规划须完成 [日志接入声明](../../backend/app/logging-integration-planning.md)：明确关联的 Backend 事件及响应 X-Request-Id/X-Trace-Id；不把浏览器日志视为服务端证据，不把用户/业务 ID 自动加入 Sentry/Faro 标签。正文与 Replay 边界继续按专题规范执行。

## 最低质量检查

```bash
pnpm --filter @miniapp/frontend typecheck
pnpm --filter @miniapp/frontend test
pnpm --filter @miniapp/frontend lint
pnpm --filter @miniapp/frontend build
```

按改动规模运行；跨 shared 契约需同时运行 shared tests 和 Backend/其他消费者 typecheck。视觉变更必须人工验证 Telegram WebView、常规移动浏览器、窄屏、软键盘与 reduced motion。
