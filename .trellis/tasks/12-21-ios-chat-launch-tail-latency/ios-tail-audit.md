# iOS 冷启动与 `/chat/:id` 导航长尾归因（2026-12-21 Grafana 48h）

## 1. `/chats` 冷启动 `st_page_launch` 分布

- 近 48h iOS `/chats` 总冷启样本：**`148`** 次；其中 **`> 8,000ms` 慢样本 `13` 次（占比 `8.8%`）**。
- 因 iOS Safari 不支持 Network Information API，所有样本 `context_net_type` 均为 `unknown`。
- **`GET /api/v1/conversations/groups` 客户端分端耗时（48h）**：
  - P50：Android **`475ms`** vs iOS **`717ms`**（iOS **+51.0%**）
  - P95：Android **`1,881ms`** vs iOS **`2,750ms`**（iOS **+46.2%**），其中 `st_api_headers` 高达 **`2,738ms`**（**99.5% 为网络/TLS/CORS 预检等待**）

## 2. `/chat/:id` 站内导航分段（`st_page_navigation_breakdown` 48h）

| 指标                                              |         Android |             iOS |                       iOS 差异 |
| ------------------------------------------------- | --------------: | --------------: | -----------------------------: |
| `navigation_to_mount_ms` P50                      |          `86ms` |      **`77ms`** | **-10.5%**（路由挂载本身极快） |
| `navigation_to_mount_ms` P95                      |         `726ms` |       `1,157ms` |       +59.3%（尾部少量慢挂载） |
| **`mount_to_ready_ms` P50**                       |     **`383ms`** |     **`816ms`** |      **+112.8%（中位翻倍！）** |
| **`mount_to_ready_ms` P95**                       |   **`1,446ms`** |   **`1,961ms`** |                     **+35.6%** |
| `conversation_detail` `st_api_total` P50          |         `419ms` |         `485ms` |                       仅 +66ms |
| `conversation_detail` `st_api_total` P95          |       `1,234ms` |   **`1,197ms`** |          **-3.0%（iOS 更快）** |
| `conversations`（建会话）`st_api_total` P50 / P95 | `514 / 1,379ms` | `558 / 1,399ms` |                       基本一致 |

## 3. 核心归因结论

1. **iOS `/chats` 冷启长尾主因是网络建连 + `conversation_groups` `headers` 慢（P95 `2,738ms`）**：与 `cors-preflight-reduction` 的 **WKWebView 600s 预检缓存 + 跨站冷连接** 高度同源，建议优先通过 **同源反代（方案 B）** 一并解决。
2. **iOS `/chat/:id` 存在明显客户端 `mount_to_ready` 翻倍现象（`383ms → 816ms` P50）**：
   - API 本身（`conversation_detail` P50 `485ms` / P95 `1,197ms`）与 Android 几乎无差异；
   - **+433ms–515ms 差距发生在组件挂载 → `session.ready` 之间**（疑似 WKWebView 下 `createConversation` + `conversationQuery` 串行等待、或是 JS 主线程解析/长帧/Worker `TIMEOUT` 阻塞）；
   - **精确 JS 阻塞栈需待 Sentry 鉴权登录后** 结合 iOS `/chat/:id` `ui.long-animation-frame` 与 `ui.interaction.click` 锁定，避免盲改渲染架构。
