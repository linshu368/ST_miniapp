# 任务分解：CORS 预检占比 36.4% 进一步压缩治理

- [ ] 采样统计 `unmatched`（75,447 次 2xx）Top 15 路由模板与触发预检的请求头
- [ ] 检查 Sentry `tracePropagationTargets` 是否对公开/简单 GET 注入了 `sentry-trace`/`baggage`
- [ ] 将确无个人态依赖的公开只读 GET 统一标注 `auth: 'public'` 以命中 `simpleCorsGet`
- [ ] 评估 Telegram MiniApp 高频接口走同源反代消除预检的净延迟收益与 SSE 兼容性
- [ ] 执行前后端单测/typecheck 并复核发布后 48h `unmatched` 占比
