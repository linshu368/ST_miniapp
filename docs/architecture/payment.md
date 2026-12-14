# 支付

> 本文只写现状，是 [架构说明](../ARCHITECTURE.md) 的业务细节部分；改到这块时再读。历史做法查 git 历史。

## 入账路径（TTZF 易支付）

**支付入账路径**（TTZF 易支付，支付宝/微信 CNY）：`POST /api/epay/mapi.php` 建单；本地先以 `status = 'creating'` + `merchant_pid` 预占单号，网关返回 `code=1` 并落库 `provider_transaction_id` 后才推进为 `pending`；网关明确拒单直接 `creating → failed`（不进对账队列）；建单超时或响应/写库不确定时保留 `creating` 并显式入队对账，无交易号也可按商户单号恢复。用户订单列表 `GET /api/payment/orders` 默认隐藏 `creating` 中间态，使 `pending/completed/expired` 与商户后台 1:1 对齐。`GET /api/payment/notify/ttzf` 用应用密钥验证小写 MD5，校验 pid、本环境订单、渠道、交易号及精确金额；建单不发送可选 param，回调/查单不依赖其回传，旧通知扩展仍参与验签。轮询、回跳和 Worker 用 `GET /api/epay/api.php`（act=order）查单，只有 status=1 可结算。按用户指定协议，查询 key 仅进入服务端 HTTPS 请求，不输出到日志/异常/遥测，也不跟随重定向。所有可信结果仍进入 `PaymentSettlement.settlePaidOrder`，平台单号先 CAS 绑定，再复用订单行锁与 `fulfillment_applied` 原子履约（`complete_payment_order` 同时兼容 `creating` 与 `pending`）。新订单 `EP` + 30 位随机十六进制，旧 Vexutopia 单只保留历史，不发送到 TTZF。只有可信查单确认未付且超过本地期限才置 expired，晚付可重开；不批量关闭未知结果。回跳参数从不直接入账，退款只告警不自动扣回。支付告警 v4 使用建单/查单错误、已验签 TRADE_ERROR 与退款通知；关闭 PAYMENT_ENABLED 仅停止新建单，不停止配置完整时的回调/查单。

支付查单兼容性：TTZF 成功响应可能返回 `pid: null` 或省略 pid，后端仅在非空时核对应用 ID；查单请求仍携带 pid/key，签名通知仍要求 pid。查单的订单号、渠道、交易号及精确金额校验继续生效，主动查单和对账 Worker 复用同一修复；

**支付通道**：运营配置 `miniapp_payment_plans.payment_channels` 的支付宝、微信可以同时关闭（用于停新单）。全关后充值页和 VIP 页不提供支付方式，创建订单被拒绝，已有订单查询不变。数据库校验在 `admin.validate_payment_plans_config`，应用校验在 shared `PaymentChannelsConfigSchema`。

**支付中转页服务端解包桥接与智能回跳**：`POST /api/payment/orders` 建单并行预加载套餐与 VIP 策略（消除重复串行查库），上游建单超时放宽至 `15s`（前端 `22s` + `critical` 队列，降低上游尾延迟导致的 `504` 建单失败）；建单后后端在 `PaymentCheckoutBridge` 中立即生成无状态加密票据（`AES-256-GCM + deflate`，含 `returnSurface: 'telegram' | 'web'`，密钥优先取 `PAYMENT_BRIDGE_SECRET`，未配时自动复用 `TTZF_APP_KEY`）并返回自有域名桥接 URL（`PAYMENT_BRIDGE_BASE_URL`，如 `https://api.stmini.new.tg/api/payment/bridge`，未配置时优先复用 `PAYMENT_NOTIFY_URL` 同源），同时在后台异步并行解包并缓存于本机内存（与客户端切换浏览器/TLS 握手重叠）。`GET /api/payment/bridge` 优先命中本机预热缓存；若跨实例/跨服务/重启未命中内存，则直接解密无状态票据按需解包；仅在票据创建超过 5 秒后的回访场景下才查库判断已支付（避免首次跳转多一次 DB 往返），已 `completed` 时 Web 端直接 302 回订单页、TG 端直接渲染已到账确认页不再重复拉起支付。桥接页由服务端按 `returnSurface` 派生回跳地址（Web 回到 `webOrigin/profile/recharge/{orderId}?payment=returned`，TG 在外部系统浏览器中直出 `tg://resolve?domain=<bot>&appname=<shortName>&startapp=payment_return_<orderId>` 避免把用户带去 `t.me` 网页卡死，并提供 `https://t.me` 一键复制与第三方客户端切回提示），内嵌零外部依赖回跳检测脚本（`visibilitychange`/`pageshow`/`focus` + 3.5s 静默兜底）轮询 `GET /api/payment/bridge/status?t=`。`/api/payment/return/web` 在普通外部浏览器中**直接 302 秒跳订单页**并异步触发后台查单（不阻塞重定向，前端订单页同时以 `critical` 优先级拉取详情）；仅在支付宝/微信内置浏览器内同步查单渲染到账确认页，且不调用 `event.preventDefault()` 吞掉无权 `openInBrowser` 点击，提供打开、复制链接与关闭容器按钮；内置钱包浏览器内严格不输出 `tg://`。解包仅放行白名单上游（默认 `payment.kyren.io` 与 `TTZF_BASE_URL` host）：支付宝移动端优先跳官方 `wapPayUrl` 唤起原生 SafePay（避免 `appId=20000067` 困在内置浏览器并触发拦截页，保留 `alipays://` 降级按钮）；微信 `checkmweb` 优先附带自有域名 `redirect_url` 提取 `weixin://wap/pay?...`（若白名单拒绝则立刻回退原始 `checkmwebUrl`）。`PAYMENT_BRIDGE_ENABLED` 默认开启（设为 `false` 可一键回退直连）。

## 对账、过期与探测

**后台对账调度**：`claim_payment_reconcile_jobs` 保持 SKIP LOCKED 和指数退避（Worker 每 1 分钟一轮，单笔退避基准 60 秒封顶 2 小时），在 DB 层夹紧创建后 **4 小时**窗口、按 `merchant_pid` 隔离跨商户任务，自动将超过 4 小时且无平台单号的孤儿 `creating` 单收口为 `failed`，并过滤 `unpaid_confirmations >= 3`。`record_payment_reconcile_unpaid(order_id,claimed_at)` 用订单/任务行锁、当前领取 CAS 和 `last_unpaid_claim_at` 防重；仅到期后的明确 unpaid 增加计数，资金事实不在任务表中。`ops.payment_events` 仅供一次有界历史回填和既有告警，产品请求不读取。自动停查不封锁验签回调或用户主动查单；已确认付款的在途结算继续完成。后台可恢复外呼失败仍记录 failed，仅日志显式 warn；严重故障保持 error。前端用户等待页查单轮询保持原处理不变。

支付上游主动探测由独立 `stminiapp-payment-availability-probe` Cron 承载。每半小时复用 TTZF 网关创建 1 元待付单后丢弃，不经过用户充值用例、订单仓库或对账。`PAYMENT_PROBE_ENABLED` 环境变量默认关闭；结果交给 `features/payment/availability/strategies/index.ts` 组合的一个或多个策略，默认策略通过原有 AlertPublisher/outbox 发布，原 `payment-alert-monitor` 负责飞书投递。新规则精确允许 P1/恢复，旧规则保持；无新数据库对象或公开 API。配置、故障边界与新增策略步骤见 [支付探测说明](../payment-availability-probe.md)。
