# 任务分解：长会话流式拆段、三端冷启首包瘦身与限流加固

- [x] **T1**：`chat-markdown.tsx` 实现流式段落级（`\n\n` + 代码块安全）memo 拆段渲染，将流式解析开销从 $O(L^2)$ 降至 $O(L)$。
- [x] **T2**：`use-conversation-turn.ts` 移除每帧 8s `setTimeout` 重建并短路流式帧全量扫描；`chat-composer.tsx` 消除单行连续打字的同步 `scrollHeight` 回流。
- [x] **T3**：`use-chat-offscreen-dehydration.tsx` 改用 `borderBoxSize`/`contentRect.height` 消除 `offsetHeight` 回流；`ReplyRenderer.tsx`、`worker-scheduler.ts` 与 `postprocess.worker.ts` 缓存编译规则与防误杀健康 Worker（治理 485 次 `TIMEOUT` 降级）、使用 `WeakMap` artifact ID 键化缓存并在缓存命中时跳过 `useStayOnScreen` 防止复水闪烁。
- [x] **T4**：`status-bar.ts` 为状态栏轮询补齐 `signal`、`background` 优先级与阶梯退避上限；`api-timing.ts` / `grafana-schema.ts` 单列 `status_bar` 路由分组。
- [x] **T5**：Next.js MiniApp 首包瘦身（`next.config.mjs` `optimizePackageImports` + 审计 `app/(main)/layout.tsx` & `/chats` 首屏 31–32 chunk 依赖 + 评估 `/api/lobby-characters` 代理跳数）；将 `@grafana/faro-web-sdk` 动态导入延后至 `afterFirstScreen()`；补齐 Next.js & Vite 图片 Storage `preconnect`、图片 `decoding="async"` 与 `CreatorAnalytics` 封面缩放/日期格式化单例。
- [x] **T6**：Web / Android SPA 静态缓存 `webRoutes` 的 `React.lazy`、`web/link.tsx` 补意图预取、`vite.web.config.ts` 配置 `manualChunks` 与 Sentry tree-shake，并核对三端 `NEXT_PUBLIC_GRAFANA_*` 上报配置。
- [x] **T7**：后端 `app.ts` 启用 `trustProxy`，优化 `product-auth/limits.ts` 清理并为 `starter-chips`/`tag-counts`/`creator/analytics` 补限流；`product-auth/cleanup.ts` 接入 advisory lock + `runObservedJob`。
- [x] **T8**：执行全量构建、单测、日志/复杂度静态检查与长会话流式/限流/分包回归验收。
