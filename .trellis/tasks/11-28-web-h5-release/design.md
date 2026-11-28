# Web/H5 一期技术设计

## 设计输入与已确认边界

原始 [Web/H5 设计稿](research/01-Web-H5设计稿.md) 记录架构背景。当前确认优先于源稿中的范围与建议：一期做 Web 和 Telegram 兼容，Android 二期拆分；Web 覆盖全部既有用户端功能与现有支付，Telegram 专属功能要求 Telegram 身份，各环境沿用各自既有 Supabase Auth。规划签收基线为 842c4021ede2，代码与计划证据见 [仓库基线](research/baseline.md)。

## 架构与最小改造

- 同一环境的 Web 与 Mini App 连接同一个 Backend 和 Supabase。Telegram ID 与邮箱 Auth subject 分别映射业务 UUID，资源授权按真实账号执行。公开角色、剧场和发布内容沿用同一权威目录，个人推荐、收藏、权益和私有资源仍按账号授权。身份解析、公开与私有读模型及迁移验收见 [账号和内容设计](research/account-boundary.md)。
- packages/frontend 保留 Telegram 的 Next 14 App Router、standalone 构建、早期启动、st_landing rewrite 和原 TG URL。新增同包 Web Vite/History 入口及 build:web；先对 Frontend Next-only 规范做经评审的范围限定更新。把现有路由的业务主体按域下沉到共享 Screen，薄路由负责解析路径、注入 transport 与 capability。以角色 → 聊天纵切验证跨构建依赖和退路后再迁移。Web 不拉入 Telegram SDK 或原生桥。复用 React 18、Tailwind/Radix、Query、Zustand、reply-renderer、现有媒体/定时与草稿工具。避免另建 API 客户端、路由框架、运营后台或复制页面。
- Web 和 TG 用同一业务 path 与强类型导航规则。Web 的 SPA fallback 只处理 HTML 导航，assets/API 各自响应。界面复用现有组件、主题与内容顺序。H5 保留底栏、原操作位置和触屏交互；PC 使用相同导航组件和入口，通过居中限宽、容器留白和已有弹层的合适宽度适配。桌面独立侧栏移出一期设计。布局按可用宽度响应，功能权限仍由端策略控制。细节与验收见 [自适应设计](research/responsive-ui.md)。
- 端策略使用共享 RouteId 和 FeatureId、按宿主/账户域/可信能力的有限枚举，以及统一后端判断。Backend 通过 runtime-config 读取工程策略的版本化 Git 单源。仅发布不含身份数据的 GET /api/client-policy 快照，按 surface/schema_version 区分缓存，ETag、保守缺省、懒加载。客户端可见性不授予权限，Backend 检查已验证 Principal、角色/媒体/订单归属及平台证据。支付、生成、身份开关分开并可单渠道停止新操作。既有 TG 页面可用性继续按原规则。
- 整理 REST/SSE 到现有 lib/api 的统一凭据准备函数，覆盖 creator polish、首字补报、业务 telemetry 与 Web 支付。TG 走原 initData；Web 私有请求走同站不同 HTTPS host 的产品 Cookie，public 请求省略凭据。REST/SSE 保留优先级、Abort、序列解析、断流恢复、React Query 和错误处理。Next 大厅公开代理保持现有 cache 行为，Web 验证 CDN 公开缓存等价，缺失时评审最小公开 GET 代理。禁止把私有 Query 写入共享缓存。
- 私有资源按 env/realm/UUID/auth epoch 隔离。账号退出/切换顺序为冻结新私有请求、取消 Query/流及轮询、清理本地状态并排除迟到写入、创建新 scope。草稿、追剧、图片、订单状态、收银台临时链接、创作恢复、喜好与首字补报明确各自的设备或账号 owner；绝不把未知旧缓存并入新账号。同 TG 账号跨端依靠既有服务端数据同步，设备级状态按原语义。
- Telegram 专属能力通过已有上游的规范入口跳转与后端验真，页面回到前台后有限刷新。TG OIDC 登录证明账号身份，入群、Bot 是否允许联系、奖励资格与发放仍逐项读取既有权威。纯 Mini App 宿主能力以浏览器下载/分享/导航提供 Web 等价，必须在 TG 容器完成的动作引导进入原入口。邮箱使用者需退出或安全切换到独立 TG 账号以使用 Telegram 专属功能。

## 双认证与演进

1. 在 packages/shared/src/api 定义产品 auth/session、Web 平台策略和兼容扩展后的支付 DTO。现存 TG guard 与 handler 保留入口。通用业务通过可信 Principal 的业务 UUID 调用原 repo/usecase；拒绝混合凭据，optional auth 只在缺少凭据时视为匿名。Admin、Bot、内部 webhook 按已有独立规则，产品凭据和 Supabase 用户标记不能赋予管理权限。
2. Web 服务端提供 POST /api/auth/email/register、resend、verify、login、recovery/start、recovery/confirm，GET /api/auth/session，POST /api/auth/logout。注册/重发/找回防归属枚举；成功/已存在根据接口约定返回一致确认。只在邮箱验证及密码登录成功后按受信 subject 映射业务账号。去掉 TG 专属赠送依赖并保留经实际配置校验的通用畅聊、签到、会员等权益。验证无资格、余额不足、套餐已下架、限额到顶的现有错误与 UI 行为。
3. 共用项目试验先用受控 Admin、保留邮箱和非产品历史账号。产品入口先在受限 Backend 校验保留规则和已知 Auth 来源。产品来源标记只由服务端写受保护的 app_metadata，Auth 用户已有但无产品来源时保持原类型。校验 Admin 作者的角色/环境、本项目 Admin UI/CLI 与邮件、配额、公开自助恢复路径。拟先试服务端创建未确认产品账号，再验证 OTP 重发及校验；生产 Auth 配置变化按单独 diff 审核，相关能力隔离失败则保持关闭。每次调用有 deadline 与分类错误，外呼未知或 OTP 被消费时不给自动重试入口。厂商协议参见 [密码登录](https://supabase.com/docs/guides/auth/passwords) 和 [邮件模板](https://supabase.com/docs/guides/auth/auth-email-templates)。
4. TG 站外登录走 Backend OIDC auth code + PKCE S256。state 绑定短期事务及 Web Cookie，同一回调只 claim 一次。验 provider 签名、issuer、audience、有效期、固定 JWKS 入口和已证实的 nonce 行为。profile.id 与 sub 独立，先用两个 TEST 账号证明与 Mini App user.id 同源。Backend 用已验证的 Telegram ID 解析原 UUID，签发绑定 Telegram 账户的产品会话。后续普通业务使用该 UUID，Telegram 专属操作使用从该身份映射读到的可信 Telegram ID。回跳安全 303 到白名单相对 path。维持不同的站外与真实 Mini App/Bot/邀请归因。参见 [Telegram 官方登录](https://core.telegram.org/bots/telegram-login)。
5. Cookie 用 \_\_Host 前缀、Secure/HttpOnly/SameSite=Lax、Path=/、host-only。用户站点和 API 同站不同 HTTPS host，CORS 精确允许 origin，写请求验证 Origin，授权回调走绑定的 state。产品会话为服务端随机值，数据库仅保留 digest，有边界的会话总数和 TTL，注销即时吊销。Auth/私有响应 no-store，凭据不进客户端持久化、投递日志或 URL。失败的 session reader 返回可恢复 503，暂时错误与真实 401 区分。同站性未验证前固定 TEST 域或 fixture。
6. app_core.users（E）维持根 UUID，兼容扩展 tg_id 可空，非空唯一和旧 TG 建号/归因规则保留。app_core.email_identities（E）按 Auth subject 唯一映射 app_core.users，授予 Backend 所有权与读写 scope。app_core.auth_sessions（S）保存 digest、业务 UUID、认证方法、有效/撤销；过期/撤销后候选保留 7 天。app_core.telegram_login_states（S）保存短期 state/流程绑定、加密 PKCE 和 claim，候选 5 分钟有效、终态 24 小时清理。app_core.email_credential_states（S）保存按已验证 subject 的恢复栅栏，账号生命周期内且允许未生成业务 UUID。只从 Backend 受限写入，读者为身份/恢复模块。所有对象 RLS、grant 和 registry 与迁移同行，参考 [数据库契约](../../../docs/db/CONTRACT.md) 与 [登记](../../../docs/db/registry.yaml)。
7. 首次建号用数据库事务、唯一键和冲突后读取，确保同一来源并发只有一份根/映射，按时间限制重试。密码恢复优先设置栅栏及吊销既有会话，再按固定 subject 更新密码，旧登录校验记录不能跨栅栏签发。外呼结果不明时保留安全状态直至核实上游终态。旧版本能读 nullable 数据及新会话上线前不启新账号。核验触发器、CS/analytics 输出、账务和各 consumer 的空 tgid 形状，保留 forward-fix 镜像。

## 支付、媒体和发布风险

- 支付细案见 [现有模式迁移](research/payment.md)。保留 TTZF 和现有渠道/计费，Web 专属返回地址由 Backend 决定。回跳、主动查单、Worker 与通知共用支付权威，服务端验签后结算并一次履约。Web 跳转失败保留订单恢复，不盲重试建单。相同 TG 账户的历史单继续互通。
- 创作、语音、播放归属按功能台账逐域推进。下载文件、内容上传和 HLS/Range 验证真实 Chrome/Safari。外呼超时、低状态重试、并发容量和计费在既有功能域守卫；第三方回执未知只恢复读取。React Query 使用正确 cache 作用域，避免媒体 URL、播放签名和错误前端遥测泄露。
- 服务端复用 Pino HTTP 终态和 ALS 关联，增加认证/策略阶段及 Web 支付渠道标签。保留排障 request/trace、耗时、结果和有限枚举；邮箱、密码、OTP、provider token、initData、支付地址参数和媒体签名禁止进入日志或 Replay。
- 技术验证分波，正式全功能放量要等 RLS/隔离、TG 无回归、各功能消费和真实渠道测试完成。发生错绑、越权、重复扣账或非必要性能回归时停 Web 功能/入口。回滚优先切到兼容 Backend，不回退破坏已有账户或账务的 DB 结构。
