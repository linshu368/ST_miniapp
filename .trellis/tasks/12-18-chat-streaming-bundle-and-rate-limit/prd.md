# PRD：长会话流式拆段、三端冷启首包瘦身与限流加固

## 1. 背景与线上实证（Sentry + Grafana 48h）

完成 P0 队列/N+1 与后端慢接口直连后，Sentry 与 Grafana 48h 实测仍暴露出 **3 类影响长会话流畅度、冷启加载与三端抗压能力的系统级短板**：

1. **长会话流式主线程卡顿与状态栏轮询放大**：
   - Sentry 实测 `/chat/:characterId` 的主线程长动画帧（`ui.long-animation-frame`）48h 达 **1,625 次，P95 = `930 ms`**；点击交互延迟（`ui.interaction.click`）P95 = **`391 ms`**（远超 200ms 警戒线）；且线上已出现 `ResizeObserver loop limit exceeded` 报错。
   - 代码层面：`ChatMarkdown` 流式每帧全量重跑 Showdown + DOMPurify（$O(L^2)$）；`useConversationTurn` 每帧销毁重建 8s `setTimeout` 并全量扫描 `messages`；`useChatOffscreenDehydration` 在 `ResizeObserver` 回调内读 `el.offsetHeight` 触发同步回流，复水时 `useStayOnScreen` 重置导致先渲染 `ChatMarkdown` 再闪切 `ReplyRenderer`；`ChatComposer` 每按键强制回流。
   - **富文本 Worker 超时降级高发（Sentry `ourlogs` 48h `reply.postprocess_fallback` 共 496 次：485 次 `TIMEOUT` + 11 次 `WORKER_START_TIMEOUT`）**：`worker-scheduler.ts` 超时后会直接 `disposeWorker()` 杀掉整个 Worker，导致下一条消息重新冷启拉取 chunk（弱网下还出现 `importScripts` 失败报错），且主线程长帧阻塞期间容易误触发 1s 主线程计时器杀掉健康 Worker。
   - 状态栏 `useConversationStatusQuery` 每 2 秒轮询一次（无 `signal`、占 `normal` 槽），48h 打出 **22,932 次后端请求**（全站第二大业务接口，是实际发消息数的 2.3 倍）并落入 `other` 遥测盲区。
2. **冷启 JS 脚本与首图加载重、Web/Android SPA 切页闪烁与遥测 0 样本**：
   - Sentry `miniapp_startup_slow` 25 条同次启动样本显示：`next_script_fetch_union` P50 = `2,605 ms`、**P95 = `9,047 ms`**（**Next.js MiniApp** 首屏并发拉取 31–32 个 JS chunk，传输体达 **399–443 KB gzip**，且 `next.config.mjs` 未配置 `experimental.optimizePackageImports`）；`@grafana/faro-web-sdk` 仍在 `initialize.ts:26` 模块求值期立即加载抢占首屏带宽。
   - `/api/lobby-characters`（Next.js Vercel 代理路由）在 Sentry 48h 产生 **188 次 Android `slow_request`**，叠加了一次额外 Serverless 跳转。
   - `/characters` 首图收敛 `st_page_critical_visual` P95 达 **`4,182 ms`（Android）/ `4,133 ms`（iOS）**，页面缺少图片 Storage 域名的 `<link rel="preconnect">`。
   - Web/Android SPA 中 `web/main.tsx:117` 每次 `pathname` 变化都重建 `React.lazy` 导致整树卸载闪屏；`vite.web.config.ts` 未配置 `manualChunks`；`web/link.tsx` 忽略了 `prefetch`；且 Web 与 Android 独立壳在 Grafana 生产遥测均为 **0 样本**。
3. **三端放量下的后端限流与多副本安全缺口**：
   - Fastify 未设 `trustProxy`，`request.ip` 恒为 Railway 代理 IP；`starter-chips`（调 OpenRouter）、`tag-counts`、`creator/analytics` 缺少按用户/IP 限流；`product-auth/cleanup.ts` 缺 advisory lock，多副本部署会重复执行清理。

## 2. 需求目标

1. **流式输出降为 $O(L)$ 且消除主线程回流抖动**：流式 Markdown 按段落锁定缓存、去掉每帧定时器与 `offsetHeight` 强制回流、消除离屏复水闪烁并精简 `ReplyRenderer` 缓存内存键。
2. **收敛状态栏轮询开销并补齐可观测分组**：状态栏轮询改为退避策略 + 传 `signal` + `background` 优先级，并在 `api-timing.ts` 单列 `status_bar`。
3. **压降三端冷启首包抢占与首图耗时**：Faro SDK 延后到 `afterFirstScreen()`；Web/Android 静态缓存 `React.lazy`、配置 `manualChunks` 与意图预取；三端补齐图片 CDN `preconnect` 并打通 Web/Android Faro 生产上报。
4. **加固后端限流与多副本防重**：启用 Fastify `trustProxy`，为核心重接口与 LLM 轻接口补按用户/IP 限流，为 `product-auth/cleanup` 补 advisory lock。

## 3. 验收标准

1. **性能与流量目标（发布后 24–48h）**：
   - Sentry `/chat/:characterId` `ui.long-animation-frame` P95 `930ms → <= 200ms`，`ui.interaction.click` P95 `391ms → <= 150ms`，`ResizeObserver loop limit exceeded` 归零。
   - `/api/conversations/:sessionId/status` 48h 请求量下降 `>= 40%`，且 `st_api_total` 中可独立观测 `status_bar`。
   - `/characters` 首图 `st_page_critical_visual` P95：Android `4,182ms → <= 2,800ms`，iOS `4,133ms → <= 2,600ms`。
   - Web 与 Android 独立壳在 Grafana Loki 中恢复稳定可见的 `st_page_launch` / `st_page_navigation` 样本。
2. **质量与安全门禁**：
   - 限流触发返回标准 429 契约，不误伤正常用户且日志不输出明文 IP。
   - `pnpm --filter @miniapp/reply-renderer test`、`pnpm --filter @miniapp/frontend typecheck/test/build/build:web`、`pnpm --filter @miniapp/backend typecheck/test`、`pnpm lint:backend-logging`、`pnpm lint:complexity` 全绿。
