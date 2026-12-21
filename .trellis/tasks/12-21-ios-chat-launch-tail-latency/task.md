# 任务分解：iOS 冷启动与会话页长尾毛刺专项治理

- [ ] 查询 Loki iOS `/chats` 冷启慢样本（`>8000ms`）按 `net_type` / 时间分布归因，区分个体弱网 vs 系统回归
- [ ] 查询 iOS `/chat/:id` `st_page_navigation_breakdown`（mount vs ready 耗时占比）
- [ ] 完成 Sentry 登录后补充 iOS `/chat/:id` LOAF、INP 与 `reply.postprocess_fallback` 分布
- [ ] 针对确认的 Top 1–2 根因落地最小充分修复
- [ ] 执行对应验证、UI 回归及发布后 48h iOS P95 复核
