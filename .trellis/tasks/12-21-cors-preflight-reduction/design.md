# 技术设计：CORS 预检占比 36.4% 进一步压缩治理

## 1. 复用调研

| 现有能力             | 位置                                              | 决策           | 理由                                                                                                                  |
| -------------------- | ------------------------------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------- |
| `simpleCorsGet` 判定 | `packages/frontend/src/lib/api/client.ts:282-290` | **复用并扩展** | 现有机制安全成熟，仅需扩大公开读与安全 GET 命中面。                                                                   |
| `registerCors`       | `packages/backend/src/lib/cors.ts`                | **复用**       | 已设 `maxAge: 7200` 与严格 Origin 白名单；补观测确认预检热点（如按 `Access-Control-Request-Method` / 路径模板聚合）。 |

## 2. 方案设计

1. **阶段 1：精准采样 `OPTIONS` 分布（避免猜路由）**：
   - 在 `cors.ts` 或 Railway 访问日志中抽样统计近 24h `OPTIONS` 请求 Top 15 路径模板与 `access-control-request-headers` 组合（脱敏，不记完整 query 值/ID）。
   - 确认 `unmatched`（75,658 次）中有多少是真实 `OPTIONS` 预检、多少是探测/404（近 48h `unmatched` 2xx = 75,447，4xx = 211，几乎全是 `OPTIONS`！）。
2. **阶段 2：方案 A（低风险快速收益）**：
   - 对不需要个人态的 GET 接口统一标记 `auth: 'public'`，使其走 `simpleCorsGet`（不附带 `X-Init-Data`、`X-Request-Id`、`X-Client-Surface`）。
   - 对 `/api/v1/conversations/:id/status` 等带高频动态参数但只需 Cookie 鉴权的 Web/Android 请求评估去除非必要自定义头（仅保留 Cookie 鉴权，响应头仍返回 `X-Request-Id` / `X-Trace-Id`）。
   - 核查 Sentry browser tracing `tracePropagationTargets` 是否对后端发了 `sentry-trace` / `baggage` 额外触发预检或破坏 Simple GET。
3. **阶段 3：方案 B（评估文档）**：
   - 评估 Telegram MiniApp 同源反代（`frontend` 域名下 `/backend/*` → Railway）的收益（**彻底消灭 7.5 万次 `OPTIONS` 预检**）、风险（多一跳 Serverless/Edge 延迟、冷启、流式 SSE 兼容与 `X-Forwarded-For`）。若延迟净收益为正，单列任务实施。

## 3. 安全与回滚

- **安全底线**：仅对幂等只读且不依赖用户态/CSRF 保护的公开 GET 放宽自定义头；`auth: 'public'` 必须确保服务端路由确实不读取用户身份或已做安全降级。
- **回滚**：前端 `simpleCorsGet` 与 `auth: 'public'` 为纯配置级改动，可独立回滚。
