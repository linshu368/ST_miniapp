# 任务分解：客服消息代理接口延迟飙升治理

- [ ] 查询近 48h `support.proxy.completed` / `failed` 日志（注：Grafana Loki 未收录 `st-miniapp-backend` stdout pino 日志，需在 Railway 控制台按 `hasImage` / `payloadSizeBucket` 核对）
- [x] 在 `support.ts` 补充 `hasImage` 与 `payloadSizeBucket`（`none`/`small`/`medium`/`large`）日志字段区分带图上传与纯文本读写
- [x] 在 `cs-service.ts` 新增 `CS_SERVICE_READ_TIMEOUT_MS = 4_000`，`GET /api/support/messages` 使用短超时并在超时时快速返回 `503 SERVICE_UNAVAILABLE` 且不重试
- [ ] 如上线后日志确认主因在 `ST_cs_platform` Vercel 上游，整理证据单跨仓库跟进
- [x] 更新并扩充 `support-cs-proxy.test.ts`，验证 4s 读超时 503、非超时 500、大小分桶及不泄漏正文/base64，并通过 backend `typecheck` / `test` / `lint:backend-logging`
