# 执行计划：iOS 冷启动与会话页长尾毛刺专项治理

1. **Loki iOS 慢样本分段取证**：
   - 查询 iOS `/chats` `st_page_launch > 8000ms` 样本的 `net_type`、时间分布与样本量占比（排除个别极慢用户拉高 P95 的假象）。
   - 查询 iOS `/chat/:id` `st_page_navigation_breakdown`（`navigation_to_mount_ms` vs `mount_to_ready_ms`）及 `st_api_total` / `st_api_headers`。
2. **Sentry 主线程阻塞与 Worker 降级定位**（完成 Sentry 登录后）：
   - 对比 iOS `/chat/:id` 优化前（LOAF P95 `930ms`、INP `391ms`）与当前值，锁定 Top 阻塞函数。
3. **实施最小充分修复**：
   - 根据取证结果只修 Top 1–2 根因（不扩大改造范围）。
4. **验证与回归**：
   - 运行受影响包 `typecheck` / `test` / `build` / `lint:complexity` 及 `pnpm test:ui --grep "@chat"`。
   - 发布后 48h 复核 Grafana iOS `/chats` `st_page_launch` P95 与 `/chat/:id` `st_page_navigation` P95（均须 N≥100 才判稳态）。
