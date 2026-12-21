# 执行计划：CORS 预检占比 36.4% 进一步压缩治理

1. **取证 `OPTIONS` 热点分布**：
   - 统计 `unmatched` 2xx 的 Top 15 路由模板与触发 `Access-Control-Request-Headers`，确认 `sentry-trace`/`baggage`/`X-Init-Data`/`X-Request-Id` 各自占比。
2. **核查并扩展 `auth: 'public'` 与 `simpleCorsGet`**：
   - 梳理全仓可公开只读 GET 接口，核实后端无私有态依赖后切 `auth: 'public'`。
   - 检查 Sentry `tracePropagationTargets` 配置对预检的影响。
3. **输出同源反代可行性评估（方案 B）**：
   - 对比 Vercel Rewrite / Cloudflare Worker 与直连 Railway 的 RTT 与 SSE 兼容性，决定是否另开任务推进。
4. **验证**：
   - 运行 `pnpm --filter @miniapp/frontend typecheck`、`pnpm --filter @miniapp/frontend test`、`pnpm --filter @miniapp/backend test`。
   - 人工用 DevTools Network 验证公开 GET 不再发 `OPTIONS`，非法 Origin 仍返回 403。
5. **发布后 24–48h 核对**：
   - Prometheus 核对 `unmatched` / 总请求比值变化（`36.4% → ≤20%`）。
