# 技术设计：iOS 冷启动与会话页长尾毛刺专项治理

## 1. 复用调研

| 现有能力                                        | 位置                                                                                                    | 决策           | 理由                                                                                                                 |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------- |
| `st_page_navigation_breakdown` 事件             | `packages/frontend/src/lib/perf/grafana.ts:39`                                                          | **复用**       | 已拆分 `navigation_to_mount_ms` 与 `mount_to_ready_ms`，直接用于定位 iOS `/chat/:id` 慢在路由挂载还是进房数据/渲染。 |
| `useChatOffscreenDehydration` / `ReplyRenderer` | `packages/frontend/src/components/chat/use-chat-offscreen-dehydration.tsx` / `packages/reply-renderer/` | **按实证排查** | 重点核查 iOS WKWebView 下 `IntersectionObserver` / 高度回写 / Worker 超时降级主线程耗时。                            |
| Sentry LOAF & INP                               | Sentry 平台（待登录后接入）                                                                             | **复用**       | 定位 iOS 长动画帧来源脚本与点击卡顿调用栈。                                                                          |

## 2. 排查与收敛策略（证据驱动）

### 阶段 1：Loki 慢样本拆解（立即可执行）

- 对近 48h `context_tg_platform="ios"` 的 `/chats` `st_page_launch`（`duration_ms > 8000`）按 `context_net_type`、时间桶、同窗口 `st_api_headers`/`st_api_queue` 分布分组，确认是否为少数用户弱网尖峰还是系统性回归。
- 对 `/chat/:id` iOS `st_page_navigation_breakdown` 计算 `navigation_to_mount_ms` vs `mount_to_ready_ms` 的 P50/P95。
- 对比 `b7b67b47` 上线前后的 iOS `/chat/:id` 分布（确认是否由 `12-17` 离屏脱水或 `12-18` 拆段改动引入回归）。

### 阶段 2：Sentry 主线程与 Worker 下钻（依赖 `multi-surface-observability-gaps` 完成 Sentry 鉴权）

- 拉取 iOS `/chat/:id` `ui.long-animation-frame`、`ui.interaction.click` 与 `reply.postprocess_fallback`（区分 `TIMEOUT` vs `WORKER_START_TIMEOUT`）。

### 阶段 3：最小充分修复

- 若卡在 **iOS 渲染/Worker**：收敛 WKWebView 同步回流、放宽误杀健康 Worker 的主线程计时判定或避免冷启复水抖动。
- 若卡在 **`navigation_to_mount_ms`**：排查 iOS 动态路由 chunk 预取策略。
- 若卡在 **弱网/冷连接/预检**：与 `cors-preflight-reduction` 协同推进。

## 3. 可靠性、演进与回滚

- 按实证分小 PR 修复，禁止无数据支撑的大重构；保留 `Android` 与 `iOS` 同口径 24–48h 回归对比。
