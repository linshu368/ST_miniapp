# 执行计划：长会话流式拆段、三端冷启首包瘦身与限流加固

## 1. 分阶段实施

### Phase 1：聊天流式拆段、去回流与状态栏退避

1. 改造 `packages/frontend/src/components/chat/chat-markdown.tsx`：按 `\n\n`（兼容 fenced code block）拆分已完成段落与活跃尾段，已完成段落使用 `memo` 锁定。
2. 改造 `packages/frontend/src/hooks/use-conversation-turn.ts`：将每帧重建 8s `setTimeout` 替换为 `lastProgressAtRef` + 单一定时器；短路流式帧上的全量扫描。
3. 改造 `packages/frontend/src/components/chat/use-chat-offscreen-dehydration.tsx`、`chat-message-bubble.tsx` 与 `packages/reply-renderer/src/ReplyRenderer.tsx`：`ResizeObserver` 改读 `borderBoxSize`/`contentRect.height`、复水命中缓存跳过 `useStayOnScreen`、`WeakMap` artifact ID 键化缓存。
4. 优化 `packages/frontend/src/components/chat/chat-composer.tsx` 减少单行连续打字时的 `height='auto'` 强制回流。
5. 改造 `packages/frontend/src/lib/api/status-bar.ts`（传 `signal`、`background` 优先级、阶梯退避轮询与上限）并在 `api-timing.ts` / `grafana-schema.ts` 单列 `status_bar`。

### Phase 2：三端冷启首包瘦身与可观测打通

1. 改造 `packages/frontend/src/lib/sentry/initialize.ts`、`lib/perf/grafana.ts`、`app/providers.tsx`、`web/main.tsx`：延后 `@grafana/faro-web-sdk` 动态导入至 `afterFirstScreen()`，扩大内存缓冲至 128 条并在加载完成后冲洗。
2. 改造 `packages/frontend/src/web/routes.ts`、`web/main.tsx`、`web/link.tsx`、`vite.web.config.ts`：静态缓存 `React.lazy` 组件、配置 `manualChunks` 与 Sentry tree-shake、实现意图预取、补图片 Storage `preconnect`（同步更新 `app/layout.tsx`）。
3. 补齐 `CreatorAnalytics` 与 `ChatMessageBubble` 图片 `decoding="async"`、封面缩放与模块级 `Intl.DateTimeFormat`；核对并文档化 Web / Android 生产 `NEXT_PUBLIC_GRAFANA_*` 环境变量配置。

### Phase 3：后端限流与多副本防重

1. 在 `packages/backend/src/app.ts` 启用 `trustProxy`，优化 `features/product-auth/limits.ts` 清理策略（移除每次 POST 的 `O(N)` Map 扫描），为 `starter-chips`、`tag-counts`、`creator/analytics` 接入按用户/IP 限流（标准 429 契约 + 脱敏日志）。
2. 为 `packages/backend/src/features/product-auth/cleanup.ts` 接入 `withPostgresAdvisoryLease` + `runObservedJob`。

## 2. 验证清单

```bash
pnpm --filter @miniapp/reply-renderer test
pnpm --filter @miniapp/frontend typecheck
pnpm --filter @miniapp/frontend test
pnpm --filter @miniapp/frontend build
pnpm --filter @miniapp/frontend build:web
pnpm --filter @miniapp/backend typecheck
pnpm --filter @miniapp/backend test
pnpm lint:backend-logging
pnpm lint:complexity
pnpm test:ui --grep "@chat|@roleplay|@navigation"
```

- **专项失败/边界验证**：
  - 流式输出含多段落 + 未闭合代码块（` ``` `）时不破坏 Markdown 渲染。
  - 离屏复水滚动回归：来回快速滚动 60+ 轮会话无高度跳动、无 `ResizeObserver` 报错、无 `ChatMarkdown -> ReplyRenderer` 闪烁。
  - 状态栏轮询退避达到上限后自动停止，切离页面立即 abort。
  - 模拟高频请求触发 429 限流，核对返回标准 `fail('RATE_LIMITED', ...)`、`Retry-After` 头与 Pino 日志中无明文 IP。
  - 对比 `build:web` 产物体积与 chunk 拆分，验证主入口不再包含 Sentry/Radix 全家桶，且 Faro 延后加载后冷启事件完整上报。
