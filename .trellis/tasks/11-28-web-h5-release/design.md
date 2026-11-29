# Web/H5 一期技术设计

## 设计输入与已确认边界

原始 [Web/H5 设计稿](research/01-Web-H5设计稿.md) 记录架构背景。当前确认优先于源稿中的范围与建议：一期做 Web 和 Telegram 兼容，Android 二期拆分；Web 覆盖全部既有用户端功能与现有支付，Telegram 专属功能要求 Telegram 身份，各环境沿用各自既有 Supabase Auth。规划签收基线为 842c4021ede2，代码与计划证据见 [仓库基线](research/baseline.md)。

## 架构与最小改造

2026-11-29 用户确认后续拓扑：独立 Vercel Web 项目 → 同一环境既有 Railway Backend → 既有 Supabase/业务服务。Web 使用 build:web 静态产物和 vercel.web.json，Mini App 原项目/入口继续保留；本任务不为 Web 复制 Backend 或数据库。浏览器构建的 NEXT_PUBLIC_API_URL 指向该 Railway API 的公开 HTTPS 地址。正式身份入口使用同站自定义 Web/API 域名，后端精确允许 Web Origin，分别配置 OIDC 和支付回跳；不能仅因 vercel.app 预览能打开页面就认定 SameSite=Lax Cookie 可用。当前用户仅授权保留本地改动，此决定不等于创建远端项目或部署授权。

- 同一环境的 Web 与 Mini App 连接同一个 Backend 和 Supabase。Telegram ID 与邮箱 Auth subject 分别映射业务 UUID，资源授权按真实账号执行。公开角色、剧场和发布内容沿用同一权威目录，个人推荐、收藏、权益和私有资源仍按账号授权。身份解析、公开与私有读模型及迁移验收见 [账号和内容设计](research/account-boundary.md)。
- packages/frontend 保留 Telegram 的 Next 14 App Router、standalone 构建、早期启动、st_landing rewrite 和原 TG URL。新增同包 Web Vite/History 入口及 build:web；先对 Frontend Next-only 规范做经评审的范围限定更新。把现有路由的业务主体按域下沉到共享 Screen，薄路由负责解析路径、注入 transport 与 capability。以角色 → 聊天纵切验证跨构建依赖和退路后再迁移。Web 不拉入 Telegram SDK 或原生桥。复用 React 18、Tailwind/Radix、Query、Zustand、reply-renderer、现有媒体/定时与草稿工具。避免另建 API 客户端、路由框架、运营后台或复制页面。
- Web 和 TG 用同一业务 path 与强类型导航规则。Web 的 SPA fallback 只处理 HTML 导航，assets/API 各自响应。界面复用现有组件、主题与内容顺序。H5 保留底栏、原操作位置和触屏交互；PC 使用相同导航组件和入口，通过居中限宽、容器留白和已有弹层的合适宽度适配。桌面独立侧栏移出一期设计。布局按可用宽度响应，功能权限仍由端策略控制。细节与验收见 [自适应设计](research/responsive-ui.md)。
- 端策略使用共享 RouteId 和 FeatureId、按宿主/账户域/可信能力的有限枚举，以及统一后端判断。Backend 通过 runtime-config 读取工程策略的版本化 Git 单源。仅发布不含身份数据的 GET /api/client-policy 快照，按 surface/schema_version 区分缓存，ETag、保守缺省、懒加载。客户端可见性不授予权限，Backend 检查已验证 Principal、角色/媒体/订单归属及平台证据。支付、生成、身份开关分开并可单渠道停止新操作。既有 TG 页面可用性继续按原规则。
- 整理 REST/SSE 到现有 lib/api 的统一凭据准备函数，覆盖 creator polish、首字补报、业务 telemetry 与 Web 支付。TG 走原 initData；Web 私有请求走同站不同 HTTPS host 的产品 Cookie，public 请求省略凭据。REST/SSE 保留优先级、Abort、序列解析、断流恢复、React Query 和错误处理。Next 大厅公开代理保持现有 cache 行为，Web 验证 CDN 公开缓存等价，缺失时评审最小公开 GET 代理。禁止把私有 Query 写入共享缓存。
- 私有资源按 env/realm/UUID/auth epoch 隔离。账号退出/切换顺序为冻结新私有请求、取消 Query/流及轮询、清理本地状态并排除迟到写入、创建新 scope。草稿、追剧、图片、订单状态、收银台临时链接、创作恢复、喜好与首字补报明确各自的设备或账号 owner；绝不把未知旧缓存并入新账号。同 TG 账号跨端依靠既有服务端数据同步，设备级状态按原语义。
- Telegram 专属能力通过已有上游的规范入口跳转与后端验真，页面回到前台后有限刷新。TG OIDC 登录证明账号身份，入群、Bot 是否允许联系、奖励资格与发放仍逐项读取既有权威。纯 Mini App 宿主能力以浏览器下载/分享/导航提供 Web 等价，必须在 TG 容器完成的动作引导进入原入口。邮箱使用者需退出或安全切换到独立 TG 账号以使用 Telegram 专属功能。

## 双认证与演进

用户随后要求新增变量同步 Railway：只向 pr-1273 主 API 同步 RESEND_API_KEY、RESEND_FROM_EMAIL、RESEND_SENDER_NAME，并在 IaC preserve/服务端示例登记；Supabase Management token 仅留本地，不赋予业务进程账号管理权限。Railway 保存部署运维镜像，实际发送仍由已同步的 Supabase SMTP 执行；修改镜像后需运行 Auth 同步工具，不新增业务启动时的管理 API 写入或另一套发信状态源。

2026-11-29 Resend 与模板方案：复用 Supabase Auth 的验证码/验证/恢复及现有 product-auth，不在 Backend 复制 OTP、发送身份或新增 Resend SDK。通过官方 Management API 仅为明确 TEST 项目同步 Resend SMTP 与 13 类邮件主题/正文；配置工具读取私密 SUPABASE_ACCESS_TOKEN，Resend key 优先读私密环境，其次从用户 1.ts 只解析字面值、绝不执行文件。RESEND_FROM_EMAIL 为发件人入口，用户明确先保留 resend.dev；该限制由 Resend 自身执行，测试域不能作为全体用户发信签收。CLI 采用离线 preview → 只读 plan → 显式 apply，拒绝生产目标、未知输入、换行注入与非 HTTPS Web Origin；保留现有 redirect allowlist、认证与通知开关，仅添加当前精确 Web 根地址并同步 Site URL，现有邮件限额不足 30/h 时为自定义 SMTP 调到 30/h，不覆盖更高现值。单次写入有 10 秒期限，无写重试；结果未知先只读复核，配置漂移拒绝继续，不记录响应正文或凭据。新脚本/模板只为本项目 Auth 配置，不建供应商通用框架；一个邮件外壳和固定 13 类文案，支持保留 Go 模板占位符。产品注册/恢复在 RedirectTo 等于可信 Web 根地址时优先 OTP 与无凭据的对应页面链接，其他调用保留 ConfirmationURL 兼容行为，避免消费产品恢复 OTP 后无法设置密码。通知模板不启用新通知。无数据库变更，无应用额外外呼、重试、并发/事务或补偿需求；成功回读非密钥字段/模板摘要，恢复保留原配置私密快照并按同次 diff 人工恢复，不回退账号数据。安全风险确认需新增 Node 配置工具回归，覆盖只读无写、生产拒绝、秘密不输出、模板变量/用途、漂移拒绝、超时无重试及写后验证。移动与 API P95 继续沿任务声明，SMTP 投递耗时另在 TEST 实际新邮件验证；缺域名/管理凭据时记录阻碍但独立完成可审查模板与配置工具。

2026-11-29 发信限流修复补充：线上 fetch 日志已确认 Supabase 发信返回 429，而 sendEmailCode 原来统一转换为 503。仅在本函数将 provider 的 429/已知发信限流码映射为现有 RATE_LIMITED 和固定中文提示，分别说明请求频繁或发送额度不足，不解析/透传上游 message，也不承诺未经核实的恢复时间。复用 ProductAuthError、现有 HTTP/Pino 终态和 fetch upstream_status；不新建日志、依赖、状态源、配置或 API。原注册/重发/恢复权限、超时与无重试保持；发信失败保留已创建主体，不删用户或自动重放建号，恢复栅栏和密码变更不在范围内。扩展已有 email.test.ts 对 signup/recovery 两条路径验证限流分类、单次调用和其他错误仍为 503。移动/API P95 沿原声明，无新外呼或界面变更。限流额度属远端 Auth/SMTP 配置，当前管理工具不可读，不根据 429 推测具体额度或自动放宽；真实新邮件待配额恢复后人工验证。

2026-11-29 邮件回跳修复补充（用户要求）：复用 `getProductAuthConfig` 的 Web Origin/精确白名单、`settings.ts` 和现有邮箱 provider；注册及重发 signup 显式传 `options.emailRedirectTo`，recovery 显式传 `redirectTo`，均为可信 Web 根地址。配置不在白名单时在创建主体/发送邮件前以固定 503 停止，禁止回退到 Supabase Site URL、FRONTEND_URL 或请求参数。无新增依赖、文件、状态源、数据库或公开 API；原 5 秒外呼、有限限频、来源/Admin 隔离、OTP 与恢复栅栏保持，发送未知结果不重放。无新并发/事务/补偿需求，注册前校验避免配置错误留下新主体；沿现有 HTTP 终态和 auth.email.provider 记录阶段/结果，不记录邮箱、凭据或回跳参数。部署前单独确认 TEST Auth 的 Site URL/Redirect URLs，保留 Admin 地址；先放行精确 Web 根地址，再部署 Backend。只修本地代码不代表远端管理配置已生效，旧邮件不自动改变；验证用新邮件，不使用用户贴出的凭据。移动页面/API 沿任务现有 P95 声明，无新增网络调用；回退停止受影响发信并保留已有身份，不恢复错误回跳。

1. 在 packages/shared/src/api 定义产品 auth/session、Web 平台策略和兼容扩展后的支付 DTO。现存 TG guard 与 handler 保留入口。通用业务通过可信 Principal 的业务 UUID 调用原 repo/usecase；拒绝混合凭据，optional auth 只在缺少凭据时视为匿名。Admin、Bot、内部 webhook 按已有独立规则，产品凭据和 Supabase 用户标记不能赋予管理权限。
2. Web 服务端提供 POST /api/auth/email/register、resend、verify、login、recovery/start、recovery/confirm，GET /api/auth/session，POST /api/auth/logout。注册/重发/找回防归属枚举；成功/已存在根据接口约定返回一致确认。只在邮箱验证及密码登录成功后按受信 subject 映射业务账号。去掉 TG 专属赠送依赖并保留经实际配置校验的通用畅聊、签到、会员等权益。验证无资格、余额不足、套餐已下架、限额到顶的现有错误与 UI 行为。
3. 共用项目试验先用受控 Admin、保留邮箱和非产品历史账号。产品入口先在受限 Backend 校验保留规则和已知 Auth 来源。产品来源标记只由服务端写受保护的 app_metadata，Auth 用户已有但无产品来源时保持原类型。校验 Admin 作者的角色/环境、本项目 Admin UI/CLI 与邮件、配额、公开自助恢复路径。拟先试服务端创建未确认产品账号，再验证 OTP 重发及校验；生产 Auth 配置变化按单独 diff 审核，相关能力隔离失败则保持关闭。每次调用有 deadline 与分类错误，外呼未知或 OTP 被消费时不给自动重试入口。厂商协议参见 [密码登录](https://supabase.com/docs/guides/auth/passwords) 和 [邮件模板](https://supabase.com/docs/guides/auth/auth-email-templates)。
4. TG 站外登录走 Backend OIDC auth code + PKCE S256。state 绑定短期事务及 Web Cookie，同一回调只 claim 一次。验 provider 签名、issuer、audience、有效期、固定 JWKS 入口和已证实的 nonce 行为。profile.id 与 sub 独立，先用两个 TEST 账号证明与 Mini App user.id 同源。Backend 用已验证的 Telegram ID 解析原 UUID，签发绑定 Telegram 账户的产品会话。后续普通业务使用该 UUID，Telegram 专属操作使用从该身份映射读到的可信 Telegram ID。回跳安全 303 到白名单相对 path。维持不同的站外与真实 Mini App/Bot/邀请归因。参见 [Telegram 官方登录](https://core.telegram.org/bots/telegram-login)。
5. Cookie 用 \_\_Host 前缀、Secure/HttpOnly/SameSite=Lax、Path=/、host-only。用户站点和 API 同站不同 HTTPS host，CORS 精确允许 origin，写请求验证 Origin，授权回调走绑定的 state。产品会话为服务端随机值，数据库仅保留 digest，有边界的会话总数和 TTL，注销即时吊销。Auth/私有响应 no-store，凭据不进客户端持久化、投递日志或 URL。失败的 session reader 返回可恢复 503，暂时错误与真实 401 区分。同站性未验证前固定 TEST 域或 fixture。
6. app_core.users（E）维持根 UUID，兼容扩展 tg_id 可空，非空唯一和旧 TG 建号/归因规则保留。app_core.email_identities（E）按 Auth subject 唯一映射 app_core.users，授予 Backend 所有权与读写 scope。app_core.auth_sessions（S）保存 digest、业务 UUID、认证方法、有效/撤销；过期/撤销后候选保留 7 天。app_core.telegram_login_states（S）保存短期 state/流程绑定、加密 PKCE 和 claim，候选 5 分钟有效、终态 24 小时清理。app_core.email_credential_states（S）保存按已验证 subject 的恢复栅栏，账号生命周期内且允许未生成业务 UUID。只从 Backend 受限写入，读者为身份/恢复模块。所有对象 RLS、grant 和 registry 与迁移同行，参考 [数据库契约](../../../docs/db/CONTRACT.md) 与 [登记](../../../docs/db/registry.yaml)。
7. 首次建号用数据库事务、唯一键和冲突后读取，确保同一来源并发只有一份根/映射，按时间限制重试。密码恢复优先设置栅栏及吊销既有会话，再按固定 subject 更新密码，旧登录校验记录不能跨栅栏签发。外呼结果不明时保留安全状态直至核实上游终态。旧版本能读 nullable 数据及新会话上线前不启新账号。核验触发器、CS/analytics 输出、账务和各 consumer 的空 tgid 形状，保留 forward-fix 镜像。

## 支付、媒体和发布风险

### 2026-11-29 实施落位与启动

最小充分装配：保留现有 Page 作为共享 Screen，由 Vite glob 懒加载并明确传入动态 params/searchParams；仅 Next 导航、Link/Image/dynamic 和 TG 能力通过 `src/web/` 适配，构建时检查不得混入 Next/TG SDK 运行时。没有批量移动 27 个页面或创建平行业务组件，降低两端行为漂移。相同 fixture 验证既有功能，平台外呼和真实设备另行验收。源码显示剧场已在本分支退役，因此 C3 按当前占位页及旧链接回退验收，原计划中的播放能力不能记录为本轮已签收。未更改上游退役决定。

用户本次明确要求开始实施并完成原任务，沿用本版范围与设计。任务已通过 start 的日志和移动性能门禁。

邮箱纵切首先使用 app_core.email_identities（E，受信 Auth subject 到业务 UUID，账号生命周期）、app_core.auth_sessions（S，digest 会话，七天有效，终态七天保留）、app_core.email_credential_states（S，subject 级版本与恢复互斥，账号生命周期）。权威读写模块是 Backend features/product-auth；只允许 service_role 调用受限 RPC。email_identities 对 app_core.users 为同域 FK，对 auth.users 是受限平台根引用。会话引用邮箱身份和用户；凭据状态只有 subject，不复制密码、邮箱或 provider token。既有 TG 建号入口保持原样，邮箱建号用 issue_email_session 的事务与 subject 锁保证唯一；新用户不触发 TG 注册赠送。

新增函数 find_product_email、issue_email_session、read_product_session、revoke_product_session、begin_email_recovery、finish_email_recovery 均落 app_core，固定 pg_catalog search_path，撤销 PUBLIC/anon/authenticated，仅 service_role 执行。查询现有 Auth subject 时同时要求受保护 app_metadata.product_realm=web 且无 admin.admin_users。恢复先互斥、提升版本并撤销会话，再外呼更新密码；结果未知维持阻断，不自动释放或重试。确认失败须支持人员核实 provider 结果后按 subject 恢复，不能从页面绕过。

Supabase 平台 `auth.users` 坐标是 external × E，生命周期随 Auth subject；新增受保护 `raw_app_meta_data.product_realm=web` 由 Backend product-auth 的 admin.createUser 仅在新建主体时写入，无普通客户端写者，无邮箱/TG 合并或对旧 Admin 的重新标记。该 JSON key 属 provider-owned 来源 claim，不能通过修改 Supabase 平台表新增业务真列替代；作为来源过滤的明确外部 JSON 契约例外登记 registry，并在 PR 说明。业务 user_id、subject、method、版本和恢复栅栏均为 app_core 真列，不建立平行业务状态来源。

迁移扩展 users.tg_id 为 nullable（不回填、不删列），短 lock_timeout 失败停止；先用隔离 PG 验证完整事务、ACL、零 TG 赠送、并发与旧 TG 行，再走现有单文件 TEST workflow。MCP 缺 link_id；后续以明确 TEST 连接只读采集前置 catalog（research/test-auth-catalog.md），不宣称已执行或已签收 W0。Web 邮箱开关默认关闭直到 TEST/Admin/邮件配置和真实流程通过。回滚关闭新登录和新建号，保留 session/身份对象和 nullable 列，使用兼容后端 forward-fix。

OIDC 紧随独立兼容迁移：app_core.auth_login_states（S，Backend product-auth 权威写入；state/Cookie/nonce 仅摘要，PKCE AES-GCM 密文，五分钟有效、终态一天保留）。采用平台无关表名，替代原计划的 telegram_login_states；无跨域 FK。auth_sessions 增加 method 和可空 subject，Telegram 会话仅引用原 users，邮箱会话仍有 subject。只由已验证 RS256、固定 issuer/audience/JWKS、profile.id、nonce 的 Backend 调用签发 RPC；不采用 sub 冒充 Telegram ID。Telegram Web 会话读原 UUID，普通请求不补 Mini App 入口归因、不用空 profile 覆盖 Telegram 资料。nonce 的真实回传和两名 TEST 用户同源验收未通过前，独立开关保持关闭。回调 state 原子 claim 一次，不重试 token POST，网络未知重开新流程；来源、Cookie 同站和 BotFather 设置属于真实发布门禁。

- 支付细案见 [现有模式迁移](research/payment.md)。保留 TTZF 和现有渠道/计费，Web 专属返回地址由 Backend 决定。回跳、主动查单、Worker 与通知共用支付权威，服务端验签后结算并一次履约。Web 跳转失败保留订单恢复，不盲重试建单。相同 TG 账户的历史单继续互通。
- 创作、语音、播放归属按功能台账逐域推进。下载文件、内容上传和 HLS/Range 验证真实 Chrome/Safari。外呼超时、低状态重试、并发容量和计费在既有功能域守卫；第三方回执未知只恢复读取。React Query 使用正确 cache 作用域，避免媒体 URL、播放签名和错误前端遥测泄露。
- 服务端复用 Pino HTTP 终态和 ALS 关联，增加认证/策略阶段及 Web 支付渠道标签。保留排障 request/trace、耗时、结果和有限枚举；邮箱、密码、OTP、provider token、initData、支付地址参数和媒体签名禁止进入日志或 Replay。
- 技术验证分波，正式全功能放量要等 RLS/隔离、TG 无回归、各功能消费和真实渠道测试完成。发生错绑、越权、重复扣账或非必要性能回归时停 Web 功能/入口。回滚优先切到兼容 Backend，不回退破坏已有账户或账务的 DB 结构。

## 2026-11-29 邮箱三入口调整（当前方案）

复用调研：复用shared auth schema、product-auth provider/repository、凭据恢复栅栏、React Query、EmailAuthScreen/Button/Input、UI product-auth fixture和13类ops模板。扩展code与register/confirm端点，保留旧端点；无数据库迁移、OTP存储、自建队列或Resend SDK。前端当前无RHF，与spec不一致；此表单增加固定版本RHF和shared Zod校验。

注册code只接收邮箱，缺失主体时创建随机不可知密码的unconfirmed web Auth暂存主体，无业务根/钱包；既有未验证主体允许重新请求。已确认/保留邮箱/非产品身份拒绝，不能静默成功。OTP验证受保护subject后复用begin/finish_email_recovery互斥与版本栅栏写入最终密码；错码不写密码，更新未知保留栅栏并交支持核实，可确定密码拒绝释放栅栏但不恢复旧会话，重新走找回。旧未验证主体的已知密码最多在OTP确认与栅栏之间存在极短窗口，栅栏立即吊销该窗口的任何会话，新客户端随机暂存密码避免此窗口可被利用。

冷却由Supabase smtp_max_frequency=60跨副本强制，并用进程内hash(email)60s预占阻止并发，两个用途共用；明确失败释放，未知结果保留。5000项上限，过期回收，不驱逐活跃限制。各外呼5s，无自动重试；客户端按绝对截止逐秒显示，429后保守等待60s，其他错误可重试。OTP持久化/有效期仍由Auth负责，无新增状态源；不新增事务框架。Admin邮件回跳分支保留。

TEST证据：12:23–12:27 UTC Auth日志SMTP550明确拒绝非Resend账号自身收件地址；原existing/reserved分支没有发送却返回200。Auth的60秒/30封每小时已配置。用户确认继续测试发件人，不修改成无所有权验证。

发布顺序：兼容Backend→两类产品邮件模板→Web。旧verify/reset URL展示对应新表单，旧OTP仍可用；关闭email开关或回退兼容代码停止新操作，保留合法主体，无生产操作/提交/push。日志复用auth.email.provider及HTTP terminal，固定阶段/错误码/耗时关联request与trace，无邮箱、密码、OTP、原始provider错误；沿既有默认关闭告警。Android/iOS P95沿原目标与null基线，无真实样本不推定。

## 自定义域名候选

stmini.new.tg绑定现有Vercel项目，api.stmini.new.tg绑定Railway pr-1273，实现Secure/Lax Cookie同站而不扩大Cookie Domain。DNS具体值只取平台返回值；在权威DNS新增网站/API记录和Resend实际DKIM、send子域SPF/MX，保留无关记录，不猜IP、公钥、区域或更换NS。Resend先Verified，再替换发件人和Auth模板/回跳，PAT只留本地；保留Admin allowlist及旧站回跳，精确CORS/Origin不放宽为通配。

当前Vercel连接只授权其他团队，目标team_5enSiAZSqTPMaNX5ehTSGv1J请求403且团队授权入口404；Resend Key是sending-only，浏览器host未连接，Cloudflare连接无该zone。DNS网络不可达不等于域名不存在。缺DNS管理平台及目标账号访问时只准备候选，不切换线上发件人/Origin。发布后检查DNS/TLS、匿名401、精确CORS、Cookie登录及真实OTP；失败保留旧别名和旧配置可回退。无数据库迁移或新变量名。

用户已确认DNS管理平台是https://my.dnshe.com/，后续仅在该平台管理指定子域，不在无相关zone的Cloudflare写入。DNS记录名称的相对/全名规则以DNSHe当前表单或API实况为准。
