# 任务分解：iOS 冷启动与会话页长尾毛刺专项治理

- [x] 查询 Loki iOS `/chats` 冷启慢样本（总 N=148，其中 `>8000ms` 占 `13` 次 = `8.8%`）与 `conversation_groups` 分端耗时（iOS `headers` P95 `2,738ms` vs Android `1,726ms`）
- [x] 查询 iOS `/chat/:id` `st_page_navigation_breakdown` 对比 Android（见 [ios-tail-audit.md](./ios-tail-audit.md)：API 耗时相近，差距集中在 **`mount_to_ready_ms` P50 `816ms` vs Android `383ms`（翻倍）**）
- [ ] 待完成 Sentry 登录后补充 iOS `/chat/:id` `ui.long-animation-frame`、INP 与 `reply.postprocess_fallback` 分布，锁定客户端 +433ms 阻塞栈
- [ ] 与 `cors-preflight-reduction` 同源反代评估协同收敛 iOS `/chats` 冷启网络尾部
