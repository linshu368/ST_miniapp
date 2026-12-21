# 技术设计：支付宝支付跳转与回跳卡顿修复及三端适配

## 1. 复用调研

| 已有模块           | 文件路径                                                                          | 决策         | 说明                                                                                                                          |
| ------------------ | --------------------------------------------------------------------------------- | ------------ | ----------------------------------------------------------------------------------------------------------------------------- |
| 支付桥接编排       | `packages/backend/src/infrastructure/payment/payment-checkout-bridge.ts`          | **扩展**     | 复用既有 `PaymentCheckoutBridge`、`PaymentBridgeStore` 与 `BridgeOutcomeSummary`，调整超时预算并透出分步耗时与 WAP 解析状态。 |
| 支付宝 HTTP 预解析 | `packages/backend/src/infrastructure/payment/payment-checkout-bridge-http.ts`     | **扩展**     | 改造 `resolveAlipayWapRedirect` 返回结构化 `AlipayRedirectResult` 替代裸 `string \| null`。                                   |
| 桥接页与脚本       | `packages/backend/src/routes/payment-bridge-page.ts`、`payment-bridge-scripts.ts` | **最小调整** | 复用零外部依赖 HTML 与三端回跳逻辑，增强 `form.submit` 降级态文案与重试体验，不改现有 Telegram / Web / Android 协议。         |
| 回跳路由与对账     | `packages/backend/src/routes/payment-callbacks.ts`、`payment-return-page.ts`      | **扩展**     | 复用 `reconcileWithGateway`、`recordPaymentOperationEvent` 与各端渲染函数，引入统一有界对账辅助函数 `reconcileWithinBudget`。 |
| 支付日志与事件     | `packages/backend/src/features/payment/usecases/PaymentOperationEvents.ts`        | **直接复用** | 为 `/api/payment/return/web` 与 `/api/payment/return/android` 复用同一 `recordPaymentOperationEvent`。                        |

---

## 2. 详细设计

### 2.1 桥接解包超时与结构化降级（`payment-checkout-bridge*.ts`）

1. **超时调整**：
   - `UPSTREAM_TIMEOUT_MS`: `3_000` → `5_000`（实测 Kyren 建单尾延迟 3–7s，3s 拉取中转 HTML 易误杀并把用户 302 裸跳到国内受限的 `payment.kyren.io`）。
   - `ALIPAY_REDIRECT_TIMEOUT_MS`: `2_200` → `4_500`（实测跨区到 `alipayplus.com` / `antom.com` 偶发 >2.2s；因建单时已异步并发启动解包，放宽到 4.5s 与手机切换浏览器/TLS 握手时间重叠，显著提高 `wapPayUrl` + `appDeeplink` 命中率）。
2. **`resolveAlipayWapRedirect` 返回结构化结果**：
   ```ts
   export type AlipayRedirectResult =
     | { ok: true; url: string; durationMs: number }
     | {
         ok: false;
         reason: 'timeout' | 'non_redirect' | 'disallowed_host' | 'network';
         status?: number;
         durationMs: number;
       };
   ```

   - `unwrapAlipay` 记录 `kyrenFetchMs`、`alipayRedirectMs`、`wapRedirectResolved`、`wapRedirectReason`，并一并传给 `BridgeOutcomeSummary`（`payment.bridge.wrapped` 日志可见；若 `wapRedirectResolved === false`，同时在日志字段标明原因，便于区分「整包失败降级回 kyren」与「仅 WAP 预解析超时降级为 form.submit」）。
3. **跨副本缓存命中观测**：
   - 在 `PaymentCheckoutBridge.resolveToken(token)` 返回的 `BridgeResolvedEntry` 或伴随诊断信息中标注 `cacheHit: boolean`（命中内存 `PaymentBridgeStore` vs 无状态加密票据 `decodeBridgeTicket` 同步现解），在 `payment.ts` 的 `handleBridge` 打一条受控结构化日志（`payment.bridge.served`：`cacheHit`、`status`、`durationMs`、`paymentType`、`returnSurface`），便于确认是否存在跨副本/跨服务域导致 5s 同步等待。

### 2.2 中转页三端适配与降级保护（`payment-bridge-page.ts` & `payment-bridge-scripts.ts`）

- 移动端支付宝：
  - 若 `data.wapPayUrl` 存在：保持先跳 `wapPayUrl` 拉起官方安全支付，1800ms 未离屏时高亮 `#app-btn`（「直接唤起支付宝 App」）；
  - 若 `data.wapPayUrl` 为 `null`（降级 `form.submit`）：`hint` 提示「正在安全连接支付宝，如超过 3 秒无响应请点击下方按钮重试」，点击 `#open-btn` 可重新提交表单，且 2500ms 仍在本页时高亮 `#open-btn` 与 `#return-btn` 减少用户困惑；
- **三端回跳策略严格保持并验证**：
  - `telegram`: iOS Safari 禁用自动 JS `location.replace`（保留手势点击 + 复制链接）；Android 外部浏览器自动 `tg://resolve`；
  - `web`: 外部浏览器自动 `location.replace(webOrigin/profile/recharge/:id?payment=returned)`；
  - `android`: 国产安卓浏览器统一优先 `mijing://payment-return` 不自动弹 `intent://`，原生 Chrome 900ms 兜底 `intent://`。

### 2.3 三端回跳页有界对账（`payment-callbacks.ts`）

抽一个 ~25 行的内部辅助函数 `reconcileWithinBudget`：

```ts
async function reconcileWithinBudget(input: {
  orderId: string;
  orders: MiniappPaymentOrderRepository;
  gateway: EpayPaymentGateway;
  log: ReturnType<typeof requestLogger>;
  budgetMs: number;
  errorEvent: string;
  errorMsg: string;
}): Promise<boolean>;
```

- 启动 `reconcilePromise = (async () => { ... return order.status === 'completed'; })()`（注意：**不给 `reconcileWithGateway` 传会在 `budgetMs` 时 abort 的 signal**，让超时后后台对账可安全完成入账，不浪费已发出的查单请求！同时用 `.catch(...)` 兜底吞掉未处理 rejection 并记录 `{ err }` 日志）。
- 使用 `Promise.race([reconcilePromise, timerPromise(budgetMs)])`（清理 `clearTimeout` 防句柄泄漏）：
  - 预算内查完（线上 `payment_query` P50 仅 `80ms`、P95 `379ms`，95%+ 订单都会在预算内直接返回 `paid=true`！）：立刻带 `paid=true` 渲染页面；
  - 预算耗尽（上游慢/抖动）：立刻以 `paid=false` 渲染回跳页，把用户无延迟送回 Telegram / Web / Android 订单页，后台 `reconcilePromise` 继续完成入账，同时订单页 2s 轮询立即接管。
- 各端预算：
  - `/api/payment/return`（TG 外部/钱包页）：`1_500ms`；`resolveTelegramBotUsername()` 超时收敛至 `2_000ms`；
  - `/api/payment/return/android`：外部浏览器 `1_200ms`，钱包内置页 `1_500ms`；
  - `/api/payment/return/web`：外部浏览器保持既有非阻塞 302 + 后台查单不变，钱包内置页 `1_500ms`。
- 补齐 `/api/payment/return/web` 与 `/api/payment/return/android` 的 `recordPaymentOperationEvent`（`event_kind: 'return'`, `stage: 'callback'`, `trigger: 'return'`, `source: 'gateway'`），并在 `event_key` 中带端前缀（`return:web:...` / `return:android:...`）避免碰撞。

---

## 3. 可靠性设计

- **超时**：Kyren GET `5_000ms`、Alipay redirect POST `4_500ms`、TG `getMe` `2_000ms`、回跳页渲染等待对账上限 `1_200–1_500ms`（均带 `clearTimeout` / `AbortSignal.timeout`）。
- **重试与幂等**：不新增非幂等写重试；`reconcileWithGateway` 本身按订单幂等结算，后台完成安全。
- **并发与事务**：不改动钱包入账事务与锁顺序；`PaymentBridgeStore` 并发同 token 复用同一 in-flight `Promise`。
- **降级与隔离**：`resolveAlipayWapRedirect` 失败降级为 `form.submit`；`fetchBoundedHtml` 失败降级为 302 原始链接；回跳查单超时降级为立即导航回系统订单页由订单页轮询确认；任何旁路事件/日志失败不阻塞支付导航。
- **可观测性**：复用现有 Pino `requestLogger`（`payment.bridge.wrapped`、`payment.bridge.fallback`、`payment.bridge.served`、`payment.return.*`）及 `recordPaymentOperationEvent`；全面打通 Grafana OTLP / Sentry 分段指标与看板由 Task 2（`12-21-payment-funnel-observability`）承接。

---

## 4. 最小充分方案

- 只改现有 `payment-checkout-bridge*.ts`、`payment.ts`、`payment-bridge-page.ts`、`payment-bridge-scripts.ts`、`payment-callbacks.ts` 共 6 个已有文件，不引入新依赖、不新增数据库表/列、不改变共享 DTO 契约。
- 拒绝过度设计：不把 `PaymentBridgeStore` 迁往 Redis/Postgres（当前单副本为主、先通过 `cacheHit` 指标实证是否真存在跨副本未命中再决定是否需要共享缓存）。

---

## 5. 演进与恢复

- **发布顺序**：纯后端兼容改造，直接随 `dev` / `main` 部署即可，无需前端同步强绑定或数据库迁移。
- **停止条件**：若上线后 `payment.bridge.fallback` 比例升高、或任一端回跳出现 5xx / 无法回跳，立即回滚该提交。
- **回滚**：支持直接 `git revert` 单提交回滚，无数据结构变更残留；另可通过环境变量 `PAYMENT_BRIDGE_ENABLED=false` 一键旁路桥接页。
