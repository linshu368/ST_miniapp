# 技术设计：长会话流式拆段、三端冷启首包瘦身与限流加固

## 1. 复用调研

| 已有实现                                       | 位置                                                                            | 决策                 | 理由                                                                                                                                                           |
| ---------------------------------------------- | ------------------------------------------------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `afterFirstScreen()`                           | `packages/frontend/src/lib/after-first-screen.ts`                               | **复用**             | 已被 `providers.tsx` 用于延后 Sentry Tracing/Replay，直接复用来延后 `@grafana/faro-web-sdk` 加载，保持首屏统一调度边界。                                       |
| `grafana.ts` 64 条内存队列                     | `packages/frontend/src/lib/perf/grafana.ts:307`                                 | **复用并解耦初始化** | 已有在途缓冲队列，仅需去掉 `initialize.ts:26` 与首次 `record()` 时立即触发 `loadSdk()` 的调用，改由 `afterFirstScreen()` 显式触发 `flushDeferredTelemetry()`。 |
| `withPostgresAdvisoryLease` / `runObservedJob` | `packages/backend/src/lib/postgres-advisory-lease.ts`, `platform/observability` | **复用**             | `bio-link-daily-scan` 等任务已验证的多副本互斥模式，直接复用于 `product-auth/cleanup.ts`。                                                                     |
| `supabasePublicImageUrl`                       | `packages/frontend/src/lib/supabase-image.ts`（或既有封面工具）                 | **复用**             | 直接补入 `CreatorAnalytics` 封面与 `decoding="async"`，无需另建图片缩放工具。                                                                                  |

## 2. 核心设计方案

### 2.1 长会话流式拆段与主线程零回流

1. **流式 `ChatMarkdown` 段落级记忆化（[chat-markdown.tsx](../../../packages/frontend/src/components/chat/chat-markdown.tsx)）**：
   - 将流式正文按 `\n\n`（避开未闭合 fenced code block ` ``` `）拆分为「已完成前置段落数组」与「当前活跃尾段」。
   - 每个已完成段落渲染独立 `memo(MarkdownBlock)`，流式追加新字时仅尾段重新执行 Showdown + DOMPurify，复杂度从 $O(L^2)$ 降至 $O(L)$；流式结束切到 `ReplyRenderer` 保持既有逻辑不变。
2. **消除 `useConversationTurn` 每帧定时器与全表扫描（[use-conversation-turn.ts](../../../packages/frontend/src/hooks/use-conversation-turn.ts)）**：
   - 用 `lastProgressAtRef` 记录最近一次 chunk/thinking 到达时间，仅在开始流式时启动单个低频检查定时器（每 1–2s 检查 `Date.now() - lastProgressAtRef.current >= 8000`），彻底移除每帧 `clearTimeout` + `setTimeout` + `setReplyStalled(false)`。
   - `useLayoutEffect` 在已提交首字且状态为 `streaming` 时 O(1) 检查 `messages.at(-1)` 短路；`prunePersistedStreamingTurns` 仅在 `persistedMessages` 引用变化时触发。
3. **优化离屏脱水、`ReplyRenderer` 缓存与输入框回流**：
   - [use-chat-offscreen-dehydration.tsx](../../../packages/frontend/src/components/chat/use-chat-offscreen-dehydration.tsx)：`ResizeObserver` 回调改读 `entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height`，禁止调用 `el.offsetHeight` 强制同步回流；跳过正在流式输出的行。
   - [chat-message-bubble.tsx](../../../packages/frontend/src/components/chat/chat-message-bubble.tsx) & [ReplyRenderer.tsx](../../../packages/reply-renderer/src/ReplyRenderer.tsx) & [worker-scheduler.ts](../../../packages/reply-renderer/src/worker-scheduler.ts)：
     - 暴露轻量的 `hasCompiledReplyCache(key)` 检查，复水时命中缓存直接跳过 `useStayOnScreen` 渲染 `ReplyRenderer`（消除先渲染 `ChatMarkdown` 再闪切的双重解析与跳动）；`artifactSignature` 改用 `WeakMap<object, number>` 分配稳定整型 ID + 轻量内容哈希，替代每轮 `JSON.stringify(artifact)` 与缓存整份大字符串键。
     - 治理 485 次 `reply.postprocess_fallback`（`TIMEOUT`）与 11 次 `WORKER_START_TIMEOUT`：在 `postprocess.worker.ts` 内部按 artifact 版本缓存编译后的正则/规则，避免逐消息重复编译；在 `worker-scheduler.ts` 中允许 Worker 心跳/首启重试并在确认仅单次慢处理时不盲目连锁杀掉刚启动的健康 Worker。
   - [chat-composer.tsx](../../../packages/frontend/src/components/chat/chat-composer.tsx)：仅在字符数减少、包含换行变化或估算高度超单行时才重置 `height = 'auto'` 重测 `scrollHeight`，减少单行连续打字的强制回流。
4. **状态栏轮询退避与可观测归类**：
   - [status-bar.ts](../../../packages/frontend/src/lib/api/status-bar.ts)：`useConversationStatusQuery` 的 `queryFn` 传入 `{ signal }` 并标记 `queuePriority: 'background'`；`refetchInterval` 按连续 `updating` 次数执行阶梯退避（2s → 3s → 4s → 5s，单次最长轮询上限 90s 防死循环）。
   - [api-timing.ts](../../../packages/frontend/src/lib/perf/api-timing.ts) & `grafana-schema.ts`：单列 `status_bar` 路由分组（匹配 `/api/conversations/:id/status` 与 `/api/characters/:id/status-bar`），从 `other` 剥离。

### 2.2 三端冷启首包瘦身与 SPA 导航优化

1. **Next.js MiniApp 首屏 31–32 chunk（443KB gzip）瘦身 & 评估 `/api/lobby-characters` 代理跳数**：
   - [next.config.mjs](../../../packages/frontend/next.config.mjs)：增加 `experimental.optimizePackageImports`（覆盖 `lucide-react`、`@radix-ui/react-dialog`、`@radix-ui/react-popover`、`@radix-ui/react-select`、`@radix-ui/react-tabs`、`@radix-ui/react-switch` 等），并审计 `app/layout.tsx`、`app/(main)/layout.tsx`、`/chats` 首屏静态 import 树，将非首屏弹窗/工具抽屉移入 `dynamic(..., { ssr: false })`，压降 `next_script_fetch_union`（P95 `9,047ms`）。
   - 核查 `/api/lobby-characters`（Sentry Android `slow_request` 188 次）在简单 GET 免 CORS 预检落地后是否可直连后端，消除额外 Vercel Serverless 转发跳数。
2. **延后 `@grafana/faro-web-sdk` 加载**：
   - [initialize.ts](../../../packages/frontend/src/lib/sentry/initialize.ts) & [grafana.ts](../../../packages/frontend/src/lib/perf/grafana.ts)：冷启阶段只写入内存缓冲队列（扩至 128 条防首屏溢出），在 `providers.tsx` 与 `web/main.tsx` 的 `afterFirstScreen()` 回调中统一触发 `loadDeferredEngineeringTelemetry()` 动态加载 Faro SDK 并冲洗早期测量（确保 `st_page_launch` 不丢）。
3. **Web / Android SPA 路由与打包优化**：
   - [src/web/routes.ts](../../../packages/frontend/src/web/routes.ts) & [src/web/main.tsx](../../../packages/frontend/src/web/main.tsx)：在 `webRoutes` 初始化阶段为每条路由静态创建一次 `Component: lazy(load)`，`main.tsx` 直接渲染 `route.Component` 不再按 `pathname` 重建 `lazy()`。
   - [src/web/link.tsx](../../../packages/frontend/src/web/link.tsx)：支持 `onPointerEnter` / `onTouchStart` 触发对应 `webRoute.load()` chunk 预取。
   - [vite.web.config.ts](../../../packages/frontend/vite.web.config.ts)：配置 `build.rollupOptions.output.manualChunks`（拆出 `vendor-react`、`vendor-radix`、`vendor-query`、`vendor-sentry`）并补齐 `__SENTRY_DEBUG__: false` 等 tree-shake 宏；补齐图片 CDN / Supabase Storage `preconnect`（同步在 `app/layout.tsx` 补充）。
   - [creator-analytics.tsx](../../../packages/frontend/src/components/creation/creator-analytics.tsx) & [chat-message-bubble.tsx](../../../packages/frontend/src/components/chat/chat-message-bubble.tsx)：为头像与作品封面补 `decoding="async"`，封面走缩放 URL，`Intl.DateTimeFormat` 提至模块级单例。
4. **打通 Web 与 Android 独立壳生产遥测**：
   - 核查并整理 Web（Vercel）与 Android（Capacitor 构建脚本/文档）的 `NEXT_PUBLIC_GRAFANA_*` 环境变量注入清单，确保 `context_surface=web/android` 在 Grafana 看板可见。

### 2.3 后端限流与多副本稳定性加固

1. **Fastify `trustProxy` 与关键接口限流**：
   - [app.ts](../../../packages/backend/src/app.ts)：显式配置 `trustProxy: true`（匹配 Railway 单跳/代理头，并仅用于限流与安全日志），确保 `request.ip` 区分真实终端而非共享代理 IP。
   - [limits.ts](../../../packages/backend/src/features/product-auth/limits.ts) & 新增轻量有界滑动/固定窗口限流 helper（定期清理而非每次请求 `O(N)` 扫描）：覆盖 `/api/v1/users/onboarding/starter-chips`（防刷 OpenRouter）、`/api/image-plaza/feed/tag-counts`、`/api/creator/analytics` 及公开列表突发抓取；触发返回标准 429 + `Retry-After`，日志不落明文 IP。
2. **多副本清理任务加锁**：
   - [product-auth/cleanup.ts](../../../packages/backend/src/features/product-auth/cleanup.ts)：使用 `withPostgresAdvisoryLease` + `runObservedJob` 包裹每小时清理，避免多副本竞争同一批过期行。

## 3. 可靠性、演进与回滚

- **Faro 延后加载兜底**：若用户在 `afterFirstScreen()` 之前离开页面，监听 `pagehide` 尽力尝试轻量 flush 或接受极短未完成浏览样本丢失（符合现有 `st_page_terminal` 离页不进成功 P95 口径）。
- **限流误伤防控**：限流阈值按 48h 生产峰值 5–10× 设宽裕余量，正常高频玩家与创作者不会触碰；支持通过配置或快速回滚关闭。
- **兼容性**：零数据库 DDL 迁移，零破坏性 API 变更，前后端可分步发布与独立回滚。
