# 仓库基线与设计沿革

- 本任务在 feat_web_android 分支创建，初始提交 ffe9b8721aab。规划期间分支合入 dev，规划签收基线为 842c4021ede2。只新增本任务目录。早期共用 Supabase Auth 决定仍可从 Git 提交 ffe9b8721aab 的 11-26 P1 计划核对。
- 选定源稿 [11 月 26 日 Web/H5 设计](01-Web-H5设计稿.md) 原文 SHA-256 为 D7A3AD4FD3CE39E6F75D33EFE2C6B8F520DF13BE207C2B28FB94138B24D1EFC8。其独立 Auth 建议、Android 同期及 Web 首批较小范围被当前确认替换，兼容和复用建议保留。
- packages/frontend/next.config.mjs 第 39/49 行为 standalone 与 rewrite。src/app/providers.tsx 直接初始化 Telegram，src/app/api/lobby-characters/route.ts 管公开目录代理。src/lib/api/client.ts 与 conversation-stream.ts 都注入 TG 数据。src/lib/api/characters.ts、models.ts、creator-characters.ts 等用 TG 解析身份分缓存。查真实代码所有消费者。
- packages/backend/src/middleware/auth.ts 第 106 行以 Telegram 验签绑定 request.user。packages/backend/src/lib/user.ts 经现有 traffic.enter_user 解析业务 UUID。prisma/schema.prisma 的 tg_id 唯一且非空。业务写入、旧触发器和依赖视图由 W0 逐域检查。历史 migration 名称与当前 schema 不同，实际名称以目标 catalog 为准。
- Admin 通过 packages/backend/src/features/admin-access/session.ts 对 provider token 检查角色和环境；Admin CLI 通过服务端 generateLink/verifyOtp。保护现有 Auth 用户及邮箱规则、邮件配额和共享配置是独立发布门槛。
- payment.ts、payment-callbacks.ts、RechargeUseCase、EpayPaymentGateway、PaymentSettlement 和前端 open-created-payment.ts 是支付主要迁移边界。当前代码可信通知和查单共享结算，旧 TG 返回优先走 TG 链接。详情见 [支付细案](payment.md)。
- free-zone/access.ts、access-facts.ts、usage-limit.ts 表明畅聊依赖注册时间、配置、福利/会员、模型及限额。仓库不能证明生产当前额度。沿既有资格做 TEST 验证，不新增一种邮箱首充或权益规则。
- 最新合入版本有聊天恢复/故事记忆、通知列表及客服异常处理变化，另增加内部 Telegram 群签到入口。27 个页面入口计数未变，已补入功能台账。客服代理当前按业务 UUID 调用 upstream，Web 站内客服按此验证两个账户域，依赖 Bot 的回访和转发仍需真实 TG 身份。
- 真实 TEST/生产 Schema、商户配置、SMTP、域名、OIDC Bot、浏览器支付和 Grafana P95 本次未操作取证。区分源码、版本化文档、实际环境值。以发布前后的真实环境记录为签收依据。
