# Implement Plan：支付中转页服务端解包与自有域名桥接

## 执行步骤

1. **配置扩展**：在 `packages/backend/src/platform/config.ts` 新增 `payment.bridge` 配置（`enabled`、`baseUrl`、`upstreamHosts`）。
2. **解包与存储模块**：新增 `packages/backend/src/infrastructure/payment/payment-checkout-bridge.ts`，实现：
   - 支付宝 `payInfoStr`（含 `redirectActionForm`）解析与白名单校验；
   - 微信 `wechat-h5` -> `checkmweb`（带 `Referer`）-> `weixin://wap/pay?...` 两步解包与校验；
   - 有界流式读取（64KB）与 `clientFetch` 统一出口观测；
   - 进程内 TTL + 容量上限 `PaymentBridgeStore`。
3. **桥接 HTML 渲染模块**：新增 `packages/backend/src/routes/payment-bridge-page.ts`，输出零外部依赖的支付宝自动表单页、微信深链唤起/引导页及 410 过期提示页。
4. **路由集成**：
   - 在 `packages/backend/src/routes/payment.ts` 的 `POST /api/payment/orders` 接入 `bridge.wrapPaymentUrl` 与结构化日志（`payment.bridge.wrapped` / `payment.bridge.fallback`）；
   - 注册 `GET /api/payment/bridge/:token` 路由。
5. **可选同域转发**：在 `packages/frontend/next.config.mjs` 的 `rewrites().beforeFiles` 增加 `/pay-bridge/:token` 转发规则，支持通过 `stmini.new.tg/pay-bridge/:token` 访问。
6. **文档同步**：更新 `docs/architecture/payment.md` 记录桥接解包与环境变量行为。
7. **测试与验证**：
   - 针对核心解析/安全白名单/降级/渲染逻辑补充单元测试（支付高风险安全与契约校验）；
   - 执行 `pnpm --filter @miniapp/backend typecheck`、`pnpm --filter @miniapp/backend test`、`pnpm lint:backend-logging`、`pnpm lint:complexity`。
