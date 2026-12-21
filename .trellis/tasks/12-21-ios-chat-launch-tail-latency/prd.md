# PRD：iOS 冷启动与会话页长尾毛刺专项治理

## 1. 背景与线上实证（2026-12-21 Grafana 48h）

- **主体显著变快，但 iOS 尾部显著恶化**：
  - `/chats` 冷启动 `st_page_launch`：
    - Android P95：`12,354ms → 8,899ms`（**-28.0%**）
    - **iOS P50**：`3,464ms → 2,368ms`（**-31.6%**，主体明显提速！）
    - **iOS P95**：`9,614ms → 13,977ms`（**+45.4%**，N=146；纯新版 `b7b67b47` 仍为 **`13,097ms`**）
  - `/chat/:id` 站内导航 `st_page_navigation`：
    - Android P95：`2,681ms → 1,889ms`（**-29.5%**，已达成 ≤2,200ms）
    - **iOS P95**：`2,522ms → 3,099ms`（**+22.9%**，N=158，纯新版 `b7b67b47` **`3,033ms`**，距 ≤1,600ms 目标差距大；P50 **`988ms`** vs Android `593ms`）
  - 旁证：客户端 `st_api_queue` P95 iOS（`1,020ms`）高于 Android（`760ms`）；`st_api_total` `auth` P95 `3,389ms`（`headers` 占 `3,115ms`）；iOS `/characters` 站内导航 P95 也从 `1,708ms → 2,543ms`（`b7b67b47` 为 `1,867ms`）。
- **疑似方向（需依赖样本下钻 + Sentry LOAF/Trace 确认，禁止猜测）**：
  1. iOS WebKit（WKWebView）预检缓存上限仅 `600s`（低于 Chromium 的 `7200s`），叠加代理/弱网下冷 TLS 握手耗时尖峰。
  2. iOS WKWebView 下 `ChatMessageList` / `ReplyRenderer` / `useChatOffscreenDehydration`（`IntersectionObserver` + `ResizeObserver` + DOMPurify）或富文本 Worker `TIMEOUT` 导致主线程长帧阻塞。
  3. `/chats` 冷启首屏 JS chunk 在 iOS Safari 解析执行或 `st_api_total` 重试退避放大尾部。

## 2. 需求目标与范围

- **在范围内**：
  - 通过 Loki 分段指标（`st_page_navigation_breakdown`、`st_api_headers`、`st_api_queue`、网络类型 `context_net_type`、分时段与慢样本）与 Sentry（待登录后补充 `ui.long-animation-frame`、`ui.interaction.click`、`reply.postprocess_fallback`、Trace）精准归因 iOS 长尾前 10% 慢样本。
  - 基于实证根因落地最小充分修复（预计集中在 `packages/frontend/src/components/chat/`、`packages/reply-renderer/` 或启动/网络预连接层）。
- **不在范围内**：
  - 未完成慢样本归因前不做大规模虚拟列表重构或盲目改写渲染架构。

## 3. 验收标准

1. **归因产出**：
   - 明确 iOS `/chats` 冷启前 10% 慢样本主要卡在「`auth`/网络建连」、「JS 启动执行」、「API 排队」还是「页面挂载渲染」。
   - 明确 iOS `/chat/:id` 导航 `navigation_to_mount_ms` vs `mount_to_ready_ms` 占比及 Sentry LOAF 主阻塞栈（待 Sentry 登录后补齐）。
2. **性能目标**：
   - `/chats` iOS 冷启动 `st_page_launch` P95 **`13,977ms → ≤6,000ms`**（N≥100）。
   - `/chat/:id` iOS 站内导航 `st_page_navigation` P95 **`3,099ms → ≤1,600ms`**（N≥100）。
   - 对应 `st_page_stall` 次数不上升。
3. **质量门禁**：
   - 按实际改动范围运行 `frontend` / `reply-renderer` `typecheck`、`test`、`build`、`lint:complexity` 及 `pnpm test:ui --grep "@chat"`。
