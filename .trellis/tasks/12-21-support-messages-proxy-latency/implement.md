# 执行计划：客服消息代理接口延迟飙升治理

1. **生产日志取证**：
   - 在 Railway 查询近 48h `event="support.proxy.completed"` 与 `"support.proxy.failed"`，按 `operation` 拆分 `identityMs` / `upstreamMs` / `totalMs` P50/P95 及超时率。
2. **补齐细分字段**：
   - 在 `packages/backend/src/routes/support.ts` 为 `messages.send` 日志补充 `hasImage` 与 `payloadSizeBucket`（不含正文/图片内容）。
3. **收敛超时与降级策略**：
   - 基于取证结果优化 `cs-service.ts` 超时分级与 `GET` 读路径有界重试/503 快速失败（确保不改变信封契约）。
   - 若确认主因在 `ST_cs_platform` Vercel 上游，整理复现窗口与指标提交跨仓库跟进项。
4. **验证**：
   - 运行 `pnpm --filter @miniapp/backend test -- support-cs-proxy`、`pnpm --filter @miniapp/backend typecheck`、`pnpm lint:backend-logging`、`pnpm lint:complexity`。
   - 人工验证客服页进房拉消息、发纯文本、发图片与弱网超时提示。
5. **发布后 24–48h 核对**：
   - 核对 Prometheus `/api/support/messages` P95 与 `support.proxy.completed` 按 `hasImage` 分组的 `upstreamMs`。
