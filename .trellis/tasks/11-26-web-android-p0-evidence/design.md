# P0 验证设计

## 取证边界

- 本地先做 Git、迁移、路由和测试盘点。远端核查按 TEST 和 production 分开，Supabase MCP 只在目标确认后做只读结构采集。预生产功能操作仅用经指定的隔离 TEST 资源，不能读取真实用户行或输出邮件/凭据/IP。
- 源码事实见 [父任务基线](../11-26-web-android-rollout/research/baseline.md)。归档快照和旧文档只供定位。一次受控实验记录实际版本、结果、时间、样本及失败原因。

## 试验与交付形状

- **E1 TG 归属**。INIT 与 OIDC 分别验签，同测试账号比较 profile.id 与 Mini App user.id。以经过安全校验的相等布尔、匿名样本号和 UUID 相等断言归档。另测拒绝授权、缺 id、无效 state、不同测试 Bot/audience；核对站外新登录不会写 miniapp_entered_at。目标是证据签收，缺任一成立条件站外 TG 保持关闭。
- **E2 共用 Auth 隔离**。盘点 Auth 配置、Admin UI password login、CLI generateLink/verifyOtp、admin.admin_users、环境 ACL、Data API grants、模板及限额。从受控 TEST 覆盖受保护邮箱拦截、可信 product marker、重复注册、已存在未标记账户、OTP、恢复未知结果、两个账户平行请求、Admin 原登录以及产品凭据无法访问管理面。评估服务端创建未确认产品用户后原生 resend/verify 的实际语义。供应商有权限或模板冲突时记录替代路径影响，先不开邮箱功能。
- **E3 数据及业务**。用 rg 搜 requireTelegramAuth、request.user、getOrCreateDbUser、tg_id、p_tg_id、TelegramUser。输出每个 HTTP/RPC/trigger/view 的当前身份来源、空 tg 行表现、权限 owner、目标分类、风险、验证方法。重点检查首次插入奖励触发器、NOT NULL/唯一索引、Admin、cs_feed、分析、账单和 Bot。核对 traffic 命名现状。
- **E4 客户端通路**。用稳定同站 TEST 域验证 Web Cookie/CORS 与 logout；APK 验证实际 Origin、证书与 assetlinks、冷/热回跳、系统禁用验证和外部浏览器 fallback。以本地资产验证浏览器 fetch ReadableStream 在真实链路有首 chunk，获取真机上限和压缩/代理缓冲证据。SSE 同步记录请求建立到首 chunk 与首字，完整流时长独立。
- **E5 生产基线**。取上线前七天的实际 release；Android 和 iOS 的 TG/H5、Android 安装版分组。记录来源/样本数/窗口/网络。涉及部署/版本要求时以实际 lockfile、容器镜像和官方 SDK 文档核实，不自动调整 CI 或环境。
