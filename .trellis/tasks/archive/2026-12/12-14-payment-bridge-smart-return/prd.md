# PRD：支付桥接页智能回跳与回跳页兜底优化（TG / Web）

## 背景与问题

支付宝与微信支付完成后无法稳定跳回对应页面：

1. 微信 H5 支付（`weixin://wap/pay`）天然不会打开 `return_url`，付完只切回发起支付的浏览器页（当前为静态 `/api/payment/bridge` 死页面）。
2. 支付宝移动端唤起 App 付完切回浏览器或 PC 端扫码付完后，桥接页不会检测状态也不会自动跳回。
3. 支付宝/微信内置浏览器直接落到 `/api/payment/return` 时，按钮点击未绑定 JSBridge 手势，自动调用被拦截时点按钮也跳不出内置浏览器；Web 端落到 `/api/payment/return/web` 时因内置浏览器无登录 Cookie，直接跳转订单页会被鉴权拦截。

## 需求目标（同时支持 TG 与 Web）

1. **方案 A：智能回跳桥接页**：
   - 无状态加密票据新增 `returnSurface`（`'telegram' | 'web'`），目标回跳 URL 由服务端按受信任配置派生，禁止开放重定向；
   - 新增 `GET /api/payment/bridge/status?t=<token>`：校验票据后复用 `reconcileWithGateway` 查单，仅返回非敏感状态 `{ status, paid }`；
   - 桥接页在移动端监听 `visibilitychange` / `pageshow` / `focus`，切回浏览器自动查单并短轮询（最多 12 次），确认 `paid=true` 后自动 `location.replace(returnUrl)`；PC 扫码模式按 3s 轮询自动跳回；同时提供显式「我已完成支付，返回…」手动按钮。
2. **方案 B：回跳页兜底优化**：
   - `/api/payment/return` 钱包内置浏览器页的按钮点击绑定 `click` 手势触发 `AlipayJSBridge.call('openInBrowser')` / `WeixinJSBridge.invoke('openUrlByExtBrowser')`；
   - `/api/payment/return/web` 补齐主动查单；检测到支付宝/微信内置浏览器时展示支付确认态与「在系统浏览器打开订单页」按钮，避免无 Cookie 强跳进登录页。

## 验收标准

- [ ] 微信/支付宝桥接页均包含 `statusUrl`、`returnUrl`、切回检测与显式返回按钮；TG 端回跳 `/api/payment/return?order_id=...&external=1`，Web 端回跳 `${webOrigin}/profile/recharge/${orderId}?payment=returned`。
- [ ] `GET /api/payment/bridge/status?t=` 对无效/过期票据返回 410，对有效票据触发主动查单并只返回 `{ status, paid }`。
- [ ] `/api/payment/return` 钱包页按钮绑定点击手势调用 JSBridge；`/api/payment/return/web` 在钱包内置浏览器下触发查单并渲染无 Cookie 友好页，普通浏览器保持自动跳回 Web 订单页。
- [ ] 全量支付单测、全仓 `typecheck`、`lint:backend-logging`、`lint:complexity` 全部通过。
