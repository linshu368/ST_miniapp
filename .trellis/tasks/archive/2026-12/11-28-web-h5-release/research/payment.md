# Web 充值、VIP 与回跳技术细案

## 现状与复用决策

- packages/backend/src/routes/payment.ts 使用 TG preHandler 创建、读取和列举订单。RechargeUseCase 按服务端套餐快照建本地订单，再以现有 EpayPaymentGateway 调 TTZF，当前代码链路支持仓库已启用的支付宝/微信渠道。现行出款配置、商户号、实际可付渠道及费率分别由 TEST/生产校验。以仓库已配置规则解析既有 VIP 套餐。
- EpayPaymentGateway 使用配置中的 return_url，现有 payment-callbacks.ts 首选 TG miniapp 链接。Web 需要自己的回跳目标。通知 /api/payment/notify/ttzf、主动查单、PaymentSettlement、payment_reconcile_jobs、钱包账本和告警仍由原所有者管理。版本库中的业务约束见 [Backend 支付模块](../../../spec/backend/app/modules/business/wallet-payment.md)。
- 前端复用 lib/api/payment.ts、Recharge/VIP 和订单 React Query；lib/payment/open-created-payment.ts 目前调用 Telegram opener，Web 由浏览器导航 adapter 打开 HTTPS 收银台。

## 建单、支付、返回、确认

1. 用户先登录。GET plans 继续由后端权威配置提供，Web 建单以现有 POST /api/payment/orders 为入口，按 verified principal 的 UUID 开单。Web/TG 回跳渠道由已验证凭据来源和具体 route 推导，客户端不能提交任意返回 URL、金额、钱包或用户 ID。TG 身份在 Web 也是 Web checkout。provider 只接入 env 白名单所指定的回跳和回调配置。
2. RechargeUseCase 和 gateway 仅增加受限的 Web return preset。优先使用每订单 provider return_url 覆盖和已有订单号规划，省去新增账务列。P0 验证实际 TTZF 是否接受该 origin/path 且能安全返回；若只支持单一固定回跳，再评审用受限的持久化返回渠道与白名单路由。任何新增列或幂等对象先完成数据库落位评审。TG 原 return 语义、旧单与在途单继续由原路径处理。
3. Web 在有效用户提交后校验 pay_url 按当前支付 URL 规则，仅开 HTTPS。把前端恢复状态绑定账户 scope 和订单。优先同标签前往收银台，减少弹窗拦截和回跳状态丢失。回跳进入固定 Web 页面，不以金额、状态、orderId 参数确认到账。未登录先恢复 Web 会话，确认资源拥有者后才查询订单；未知/不可见订单回自有订单清单。Web 回跳只引导用户回到有鉴权的查询，避免给公开 URL 加一条无主订单查单路径。
4. 可信验签回调和主动查单继续核对商户、订单号、渠道、交易号和精确金额/状态后进入 PaymentSettlement。数据库订单锁与 fulfillment_applied 负责实际结算一次；网络失败、回跳、轮询或并发回调不能代替可信支付事实。Web 保持原 pending/completed/expired/failed 状态约定，展示已支付待到账与失败/取消时依实际服务端状态。到账后精准失效钱包、VIP、消费或订单 query。
5. 用户点击侧限制重复提交，建单 timeout/未知结果只恢复订单详情或列表，现有系统无跨客户端同请求建单令牌。P0 若发现浏览器双提交需要更强业务保障，先评估附加 client_request_id 的兼容设计、存储归属与并发测试；不以重试 POST 兜底。重复查单合并、抖动退避、最长等待后给明确查询入口。既有自动对账不随 Web 开关下线。告警与追踪只记有限状态、渠道、return surface 与耗时，不记录签名、参数全量、checkout token 或私钥。

## 必验与回退

- TEST 按实际启用渠道分别通过桌面、Android Chrome、iOS Safari 的收银台和 Web 返回，覆盖取消、延迟回调、无回跳、已登录/需重登、切账号、无订单、金额或渠道不符、未知建单结果、晚到通知、旧 TG 订单返回和退款现行行为。
- 并发运行主动查单、验签回调和对账 Worker，核对单次钱包入账、VIP 的既有权益赠送和前后对账。不把页面 UI 的模拟到账作为真实支付证据。
- Web 新建单独立开关关停时，支付通知、查询、已有处理和 TG 建单保持其各自权限。生产准备独立环境回跳/公网站、有效应用配置和上一稳定兼容镜像。若错账、重复入账、回跳到错容器或渠道异常，先关闭 Web 新单，保留已存在的有效订单履约。
