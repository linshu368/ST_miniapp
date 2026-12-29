# Web 与手机 H5 设计稿

基线为 2026-11-26 的 ST_miniapp 本地 HEAD c06971003ba5。本文含三端共同的工程、身份、业务策略和服务端设计。Android 原生工程、安装与升级见 [02 Android APK 设计稿](02-Android-APK设计稿.md)。两份是待评审设计。以下新路径、接口、阈值和工期都是设计值。

## 一　总体设计

### 1. 产品形态

同一 Web URL 适配桌面、平板与手机，手机 H5 无需另开站点或账号。Telegram Mini App 继续以现有产品界面、入口和 Telegram 认证方式服务。Android 用本地打包的页面进入同一业务后端。三端按实际宿主显示入口、文案及按钮，同一业务页面只有一份主体代码，专属页面由各入口注册。登录渠道与运行端分开处理。

- Telegram Mini App 仍以 Telegram 签名的 initData 确认 tgid。Web 或 Android 选“使用 Telegram 登录”，由 Backend 完成 Telegram OIDC 后，归入相同 tgid 的原用户 UUID、历史、钱包和权益。当前设备无法使用的渠道能力由策略处理。
- Web 或 Android 选邮箱注册和登录，以已验证的 Supabase Auth subject 映射独立业务 UUID。两端同一邮箱账号共享自己的历史、钱包和权益。邮箱账号与 Telegram 账号互不绑定，保留独立数据。账户切换采用先退出当前会话、清理私有状态、再选择登录方式。
- 第一批对外验收覆盖登录及恢复、人物大厅与公开角色、会话列表和聊天、收藏、个人中心与余额只读。依赖 Telegram 容器、第三方支付或高成本媒资的功能按下文逐项开放。既有 Telegram 发布通道继续独立运行。
- 应用服务仍由 Fastify Backend 和 Supabase 提供。公共站和 APK 发行站属于用户侧部署范围。运营/Admin 接口、界面和 CLI 不承担本项目的策略发布或登录。iOS 原生发行不在范围内，iOS Safari 和 Telegram iOS 是 Web 与兼容验收对象。

### 2. 当前代码与架构选择

1. packages/frontend 是 React 18 + Next 14 App Router。next.config.mjs 配置 standalone 与 st_landing cookie rewrite。src/app/api/lobby-characters/route.ts 是运行时代理，现有动态路由包括 /chat/[characterId]、/creators/[id] 等。src/app/providers.tsx 启动 Telegram SDK、捕获入口参数并安排首屏后副作用。现有前端直接导出成 APK 会失去运行时代理、rewrite 和未预生成的动态路由。保留 Next 薄入口，新增轻量 Vite SPA 构建。［[Next 14 静态导出限制](https://nextjs.org/docs/14/app/building-your-application/deploying/static-exports)］
2. src/lib/api/client.ts 已提供 REST、并发、超时和错误处理。conversation-stream.ts 单独负责 POST SSE。两处均直接取 Telegram 凭据，需要收敛到同一个端能力与身份注入边界。保留 React Query、Zustand、Tailwind/Radix、既有业务组件和 @miniapp/reply-renderer。
3. Backend 的 middleware/auth.ts 解析 X-Init-Data，request.user 目前代表 TelegramUser。lib/user.ts 经 traffic.enter_user 解析 app_core.users.id 且已有有界缓存和并发合并。Prisma MiniappUser.tg_id 目前必填且唯一；关键数据和业务权限使用用户 UUID，部分路由、增长、Bot、客服、分析及缓存仍使用 tgid，必须逐处盘点。
4. README 与架构把部署说明描述为 Vercel 前端、Railway 后端、Supabase。当前仓库根要求 Node ≥22，Dockerfile 仍有 Node 20；按构建类型单独验证并对齐，保留上一镜像。本文基于仓库源码与配置，实际远端项目和数据库结构由实施者分别核验 TEST 与 production。
5. 11 月 25 日方案把全端 Vite 切换作为终态，同时规定站外仅邮箱登录。本版依据本次目标引入站外 Telegram OIDC，并把现有 Telegram 的 Next 入口从新端上线关键路径中移出。两种入口成本集中在路由装配、构建和平台适配，日常功能仍维护一份主体。是否合并入口可在后续单独评估。

### 3. 目标目录与依赖

```text
packages/frontend/
  src/app/                    现有 Next Telegram 路由与 SSR 外壳
  src/standalone/             Web/Android SPA 入口、路由装配与启动
  src/screens/                从路由文件下沉的共享页面主体，按业务域拆
  src/platform/               宿主能力、导航接口与平台实现
  src/components/             现有组件，由页面主体和宿主共用
  src/lib/api/                既有 Query hooks、共享 REST/SSE transport
  index.html / vite.config.ts  新站外构建输入
packages/android/             薄原生工程、签名流水线入口、消费已构建资源
packages/shared/src/api/      会话、公开端策略等 DTO 与运行时 schema
packages/backend/            新登录校验、业务鉴权、策略解析及既有业务
packages/shared/migrations/   数据库变更的唯一来源
```

同一个 frontend workspace 提供 build:tg、build:web、build:android-web 三种构建产物，现有 build 命令维持 Next 的调用语义。Android 工程按工作流依赖静态构建产物，TypeScript 层不跨应用 import。Biz Screen 依赖共享组件与 hooks，屏幕不 import Next、Telegram SDK 或 Capacitor。next/link、next/navigation、next/image 与浏览器/原生 API 留在各自入口或平台适配器。尽量以页面 props 明确传 route params、search params 和返回行为，组件确需调用时使用平台 context。以 import guard 防止业务组件和站外构建拉入 Next、Telegram SDK 或整站原生插件依赖。

### 4. 推进路线、工期和主要难点

- P0 现状盘点与可行性验证，4–6 人日。对照两个真实测试账号的 Telegram id，跑真机 POST SSE、跨子域 Cookie 和崩溃冷启动回跳，清点 DB 约束、钱包初始化、客服和分析 consumer。门槛是能证明现有账户归属、正确链路和兼容回退。
- P1 共用身份、业务权限、策略及主链路服务端，12–18 人日。并发建号、密码恢复、跨渠道会话与既有 tgid 路由分级是主要风险。P0 无法证明 ID 映射时，允许继续开发邮箱和公共页面，Telegram 站外按钮保留关闭。
- P2 Web/H5 共用前端、核心页面和端策略，10–15 人日。风险集中在抽离 Router、Cookie 与账户缓存隔离、大厅缓存和前台恢复。P1 稳定 DTO 后可并行开发。
- P3 Android 安装版与真机验收，9–14 人日，由 Android 设计稿独立展开。
- P4 三端联调、数据回归、性能治理与灰度，6–10 人日。合计 41–63 人日，两名开发及兼职 QA 在域名、测试 Bot、邮件和签名资源就绪时约 5–8 个工作周。包含核心能力与灰度，未计支付/媒资/创作全面开放、供应商开户和外部排期。已列入逐项迁移清单的扩展模块需另按验收结果拆期估算。

## 二　同文件多端运行与策略管理

### 5. 路由和能力模型

建立稳定 RouteId 和 FeatureId。共享 route descriptor 仅描述 slug、参数 schema、auth 模式、feature、导航元数据及惰性 loader，Next wrapper 复用 screen，Web/Android 共用 SPA 路由定义。Web 使用 History 路由。Android 使用本地 hash 路由，由宿主把经验证的 HTTPS App Link 翻译成内部路由。按路由表检查重名、冲突、缺少策略项和缺省 fallback。公开/需登录/需宿主是三种明确准入状态，页面进入与按钮展示使用同一策略函数，两者发生变化时同步处理。

```text
运行端 surface     telegram | web | android
账户域 realm       telegram | email | anonymous
凭据入口 method    telegram_init_data | telegram_oidc | email_password
宿主能力 capability  browserNavigation / telegramBack / telegramInvoice /
                    nativeBack / nativeShare / nativePhotoPicker ...
~~

共用 Screen + route feature + 具名 action
  → 本地可见性策略 show | hide | disabled
  → 原生可用性与账户态
  → Backend 按真实 principal、资源归属、功能约束再次判定
```

把路由白名单和 action 的取值约束写入 TS 注册表。显式特例只出现在平台注册、策略行或 action slot。会员与账务仍由后端按现有规则判断，前端传来的 header、平台枚举和 APK 版本只用于兼容与展示，不能授予权限。需要 Telegram WebApp 宿主的请求仍要求真实 initData，社区和 Bot 权限还须按既有资格接口判断。站外 Telegram 登录同一账号，也须走站外宿主策略。

- 共享 /characters、/creators/:id、/chats、/chat/:characterId 和 /profile 使用同一 Screen。角色和创作者公开访问有限，已有私有详情严格走可选认证及授权。受限路由直接输入也落明确的登录、无权或功能未开放页，避免只有导航隐藏。
- 站外共用 /auth/login、/auth/register、/auth/verify-email、/auth/forgot、/auth/reset。/download/android 只由 Web 注册，Android 另有回跳、离线和升级提示。Telegram 专属原 start_param 和 Bot 深链只由当前 Next 入口处理。专属页面只需在其路由装配中提供 loader，并在公共白名单约束允许的共享导航。
- /profile 下可使用同一个组件和 action id。Web 对允许的下载入口显示下载按钮，Android 显示版本与更新，Telegram 保留原入口。故障提示、退出、个人资料和历史订单展示组件按真实能力复用。
- 保持 URL 表层兼容。returnTo 只能是同端已注册的相对路径和白名单 query，含协议、外域、反斜线、编码异常及回跳路径的值回落安全首页。浏览器前进后退、刷新、直接访问、Tab 高亮都从同一路由状态推导。

### 6. 策略发布机制

工程策略由一个 Git 版本化文件维护。建议 packages/backend/src/platform/client-policy.ts 存全量规则，版本与生效范围显式声明，Backend 通过 runtime-config 统一提供解析快照。共享层仅定义协议、公认 ID 和保守缺省，禁止依赖 Backend 源码。GET /api/client-policy?surface=…&schema_version=1 返回 public allowlist 快照，字段为 schema_version、revision、surface、rules 和 android_min_supported_code。按 surface 分缓存键，ETag 支持 304，初始建议 max-age=60，URL 不包含账号。用户特定授权永远在业务响应内，公共策略不包含用户列表、底价或凭证。

PR 审查策略 diff、三端矩阵和受影响的 route/actions。CI 校验每个 feature 的缺省、无未知项、能力约束、配置样例和兼容性。Preview/Test 先验证，生产随 Backend 版本发布。阶段开放采用环境允许列表或明确的后端测试账号 permission，避免把测试账号名单送客户端。需要紧急回退时回推单一已审核策略或启动一个通过 runtime-config 生效的站外新功能总停用开关，维持旧数据可恢复。使用不含用户数据的 ETag 并按 schema_version 协商，客户端忽略未知 action，保留本地 baseline，远端错误不会阻塞公开首屏。站外敏感操作始终由后端当前规则拒绝，已安装旧客户端不会因为读到旧快照获得权限。

## 三　详细设计

### 7. 前端接线、缓存与自适应

1. 先在设计评审确认新的 frontend 规范允许 Vite 站外装配，更新 README、架构与专题 spec，再落产品代码。保留 Next 的原入口、early ready、st_landing 和代理。提取一条 /characters → /chat/[characterId] 的纵切作为样板，Screen 无宿主依赖，route wrapper 从 Next/SPA 转换参数。Webpack 和 Vite 同时验证 React 单例、Tailwind 扫描、worker 与 SVG/图片资源引用。Vite public 配置独立注入，生产构建缺失 API origin 直接失败。［[Vite 构建](https://vite.dev/guide/build)］
2. 在 src/lib/api 建立统一的 prepareRequest，输入 public、optional、required 与 AbortSignal，返回受限 URL、凭据模式和 headers。Next 在真实 Telegram context 注入 X-Init-Data，Web 的 optional/required 请求对 API 同站子域使用 credentials: include，Android 用内存中的 Bearer。public 模式强制 credentials: omit、无 Authorization 和 X-Init-Data。REST client、conversation-stream.ts、creator-characters.ts 的流式润色、first-token 报告及遥测逐个接入。公开 CDN、签名媒体调用延续 omit 且不传产品会话。450ms 大厅公开首批替代路径及公开缓存继续存在，Web SPA 的同源公开代理需提供相同筛选、CDN cache key 和错误边界，或由后端提供验证等价的直连公开缓存。优先验证直连再选定。禁止把整个地址空间做 GET 回退，只有可路由的 HTML 导航才回 SPA，API、assets、APK、assetlinks 和错误请求各走原服务。
3. 新入口并行绘制公共页面和请求 /api/auth/session，无会话时 guest 可读公开内容。回到受保护页面显示骨架，直至识别身份再调私有 Query；会话服务 503 显示可恢复状态，保留登录态提示。已登录主体缓存以环境、realm、uuid 和 auth epoch 隔离。迁移 useTelegramUser、queryKey、Zustand 镜像、预取快照、编辑草稿和待补报首字回执的调用点。旧 Telegram 本地草稿沿原 tgid 命名空间读取，核对归属后按需搬移。登出或跨主体时先取消旧 Query/SSE，再切 epoch、卸载私有树、清理本地私有镜像，迟到回调拒绝写入。Web 多标签发出无身份数据的失效信号并复核服务端。
4. 桌面宽度 ≥1024 CSS px 使用侧栏和有最大行长的内容容器，768–1023 保留紧凑编辑区与可收起导航，≤767 采用移动底栏和单列/两列内容布局，320px 保证基本入口和聊天发送可用。按 viewport/container 尺寸排版，与 surface 无关。页面复用 Tailwind token、现有字体与主题。Web 登录页提供邮箱、密码、密码可见性、登录/注册、找回、独立 Telegram 按钮、帮助与取消态。输入可由密码管理器识别，键盘和屏幕阅读器可达，错误可回读且不丢焦点，地址栏缩放与 reduced motion 保留。移动端以 dvh 与安全区定位底栏，聊天输入与软键盘协作，桌面聊天限宽且支持键盘操作。
5. GET 私有和 auth callback、session 一律 private/no-store，凭据不进前端 Web storage、URL、Replay、缓存或错误上下文。文本流复用现有分块解析、首字计时、重生成、取消与恢复。401 拒绝时先校验当前 epoch，一律不自动重放付费 POST。传输超时与生成状态分离，恢复走既有请求/会话详情，余额按后端结果更新。

### 8. Backend 身份与会话的最小契约

在 packages/shared/src/api/auth-session.ts 定义 route input/output、验证 schema 和可公开错误码，平台策略另定义 client-policy.ts。外部返回复用既有 envelope，私有 SessionSummary 仅包含 user_id、account_realm、method、display_name 可空、expires_at。Android 签发接口另返回 access_token；Web 只通过 Set-Cookie 接收会话。不得把 email、provider token、Telegram profile 原文或 DB row 当通用 DTO。每个 Fastify 注册标记 @frontend-ready。

候选统一接口如下。服务端可按 POST 输入选 Web 或 Android 发行类型，CORS、Cookie/Authorization、OAuth proof 与 endpoint 的绑定约束必须相应成立。Web 登录状态以服务端读到 Cookie 为准。

- POST /api/auth/email/register 接受 email、password、delivery，发送验证邮件，正常与已注册统一 202。POST /api/auth/email/resend 接受 email，统一返回 202，遵守冷却和上游限频。POST /api/auth/email/verify 接受 email、code、delivery，消费注册 OTP；首版返回已验证，回登录页输入密码。
- POST /api/auth/email/login 接受 email、password、delivery，凭据及邮箱已验证后签发产品会话。POST /api/auth/email/recovery/start 接受 email 统一 202。POST /api/auth/email/recovery/confirm 接受 email、code、new_password，完成密码更新并撤销当前邮箱账号的所有产品会话，返回成功后重新登录。
- POST /api/auth/telegram/start 受理 delivery、Web 的 return_to 或 Android 的 app_challenge，返回 authorization_url、Android flow_id 和 expires_at。GET /api/auth/telegram/callback 接供应商 code/state。POST /api/auth/telegram/android/exchange 接受 flow_id、app_verifier 并签发 Android 产品会话。站外网页登录与 APK 回跳详见下文及 Android 文档。
- GET /api/auth/session 返回现会话或 401。POST /api/auth/logout 吊销当前产品会话并清 Cookie，本地 Android 删除加密令牌。401 过期回到登录；403 能力/归属拒绝；409 并发或流程已用；429 频控并有 Retry-After；502/503/504 依既有错误约定归因上游和超时。详细供应商错误仅安全记录；组合、缺失与无效凭据分开验收。

Backend 维护可信 Principal，含业务 UUID、realm、method、受验证的 TG 绑定信息及可选会话标识。站外通用鉴权按请求选择一种凭据并拒绝混合；旧 requireTelegramAuth 给现有 TG-only route 保留原语义。新增 requireProductPrincipal、optionalProductPrincipal 和 TG capability guard。可选鉴权只在无凭据时允许 guest，错误凭据不能回落匿名。逐域把 getOrCreateDbUser(request.user) 等 use case 升级为按 UUID 的业务输入，避免塞假 TelegramUser。TG 已验证映射只在改造过的路由使用新 getter，业务 UUID 解析按请求延迟且共用 Promise；未改造的路由保持原认证契约。网关对旧 Telegram fixtures、Bot webhook、客服内部代理与 Admin 使用原入口，任何公开注册都无权触达管理。

接口实现的首个契约提交应锁定以下行为。

- email 用 trim 后交给 provider 做识别，保留地址语义。密码保留用户输入，长度边界同时按 UTF-8 字节、provider 设置与界面反馈校验。OTP 按项目模板约定格式。email、OTP、password 只在受限 POST body 传递。register、resend、recovery/start 统一 202，verify 与 recovery/confirm 成功返回 204，登录返回 200。客户端根据公开错误选择重试或流转。
- Telegram start 的 return_to 和 app_challenge 按 delivery 互斥，Android challenge 必须是规范 S256 base64url。服务端向固定 Telegram OAuth endpoint 构造授权 URL。Android exchange 在可兑换前返回 409 FLOW_PENDING，终态错误返回 410 FLOW_EXPIRED/FLOW_USED 或 403 FLOW_PROOF_INVALID 等稳定枚举，在 shared 中登记。浏览器 callback 用 303，错误目标统一回 Web 登录页。客户端从产品 session 获取 Principal 摘要。
- 浏览器产品认证调用先核对实际生产与稳定 TEST 的同站 HTTPS origin，临时预览使用固定 TEST 认证域或 mock fixture。CORS 白名单、产品 Cookie 写操作的 Origin 校验和 Auth callback 的 state 校验是独立门槛。对新 handler 增加日志脱敏回归，同时检查站点代理、Railway、Sentry 与 Faro 的输出。

### 9. 邮箱密码、会话及并发

- Supabase Auth 处理密码、邮箱验证、OTP、邮件模板和限频。建议每个环境使用独立的产品 Auth 项目，业务数据库继续使用对应环境现有 Supabase，以隔离公开注册和现有 Admin Auth 账号命名空间。Backend 通过固定 Auth 项目 origin 访问，使用无自动持久化/刷新且不跨请求共享 session 的 client。Supabase Auth token 仅在 Backend 瞬时使用，邮箱用户标识只读服务侧已验证的 subject。锁定实际邮件模板、SMTP、密码长度与字节上限并对照 Auth 设置测试注册、resend、recovery 的 SDK 行为。UI 发送后让用户输入验证码，不拼含凭据的邮件链接。［[密码登录](https://supabase.com/docs/guides/auth/passwords) · [邮件模板](https://supabase.com/docs/guides/auth/auth-email-templates) · [OTP 验证](https://supabase.com/docs/reference/javascript/auth-verifyotp) · [SMTP](https://supabase.com/docs/guides/auth/auth-smtp)］
- 在验证成功后的首次 password login 按 Auth subject 建用户。后台创建/读取使用唯一约束、事务锁、冲突后二次读取。相同 subject 两副本并发只保留一个根用户，建号失败一并回滚映射及根行。重复注册不得改现有密码。按 IP 与账号盲化键限制注册/登录/验证码，组合现有共享限频和 provider 限频；以 provider 的全局限额抗多副本。整组 auth handler 限制 body 和并发，推荐外呼单次 3 秒、单流程最多 8 秒，实际依据 TEST 调整。写入或一次性 OTP/authorization code 消费遇未知结果不自动重放。
- 产品会话使用 CSPRNG 生成 256-bit 不透明 token。库里只有 digest，带状态索引按 digest 安全查找，不跨请求缓存授权结果。候选绝对有效期 14 天，登录再次签发，无滑动续期与 refresh token，服务端立即吊销。每个用户可配上限（起始 10 个活动会话），同事务淘汰最旧会话。Web Cookie 用 \_\_Host-st_session，Secure/HttpOnly/SameSite=Lax、Path=/、无 Domain，和前端使用同一注册域下 HTTPS 的两个子域；POST 等写操作校验精确 Origin，Web Cookie 分支对缺 Origin 的写请求同样拒绝。独立 Auth 回跳 GET 只靠一次性状态和绑定 Cookie。Android 用同款服务端会话但不同 transport，只通过 Bearer；服务端分别验证用途和 payload，不把 Origin 当授权依据。
- 后端查会话用索引单次读，连同最小 principal 投影，现有 TG 路径不增加 session 查询。使用容量受控的既有连接池，设置 qps、等待超时和失败可观测性。认证存储超时返回 503，客户端保留重试入口。定期有限清理过期/吊销会话与过期事务，复用现有调度能力；清理失败不影响已经过期的拒绝。
- 密码恢复先验证 recovery OTP，再以每用户短事务进入恢复状态并撤销全部产品会话，随后用认证提供方的 recovery 凭据更新密码。每次登录在 provider 校验前记录由业务 DB 提供的起始时间，发行阶段锁定 credential state，拒绝恢复中或校验开始时间早于最近恢复完成的登录。外呼超时或更新后本地提交失败保留恢复栅栏，用户可用新 OTP 重进流程，尝试有唯一 ID 和有界占用，旧尝试结果不能解除新栅栏。产品提供方的 session、响应和密码不持久化。已验证邮箱尚未建业务账号时，用认证 subject 定位恢复栅栏，恢复完成也不提前创建根用户。一个 subject 同时只允许一项上游密码更新。遇到超时且未知是否写入时保留恢复栅栏，核对供应商审计和上一请求终态后才准许写入型恢复，仅凭本地锁过期不得让旧请求和新请求并行。P0 用受控故障验证最终生效密码和撤销行为，无法核定终态时维持会话拒绝并交由受保护的支持流程处理。账户禁用同样先阻止产品会话及签发，邮箱与 Telegram 账户各自处理。

### 10. Web Telegram OIDC 完整时序

1. Web 登录页点 Telegram，POST start 发送允许的 return_to，校验浏览器 Origin。服务端生成 flow、state、PKCE S256 verifier，写入短 TTL 状态；分配或复用浏览器的 HttpOnly/Secure/SameSite=Lax 流程绑定 Cookie，按 flow 校验。初始有效期 5 分钟，state 关联允许的回跳及发行渠道。已登录用户需先退出再发起，重复点击防抖。前端对明示的 Telegram OAuth origin 执行顶级导航。
2. BotFather 注册这个环境的精确站点/Backend HTTPS 回调地址及 client。请求 openid profile，用于取得签名资料 id。保存登录 client secret 于 Backend，沿用同 Bot/身份约定，测试与生产分离。采用受维护 OIDC/JWT 库，令牌交换、签名、固定 issuer、audience、允许算法、exp/iat 及已配置的时钟偏差均校验；若实际 provider 支持 authorization code flow 的 nonce，则发送并验签校验，在验证未证实前不把 nonce 当成已生效的保障。JWKS 按 kid 有界缓存，未知 kid 限频刷新一次。［[Telegram 官方 OIDC](https://core.telegram.org/bots/telegram-login)］
3. 回调先验证浏览器绑定与 state，原子 claim 供单副本交换授权码，通过后解析经签名的 profile id。官方 payload 的 sub 与 id 示例不同。以 P0 同账号实验证明 profile id 与 Mini App user.id 对应，并拒绝缺失、非法与不精确的 id，不转用 sub、显示名或手机号。独立记录验证来源供关联审计。旧的 X-Init-Data HMAC 与时间窗按当前协议继续工作。［[Telegram Mini Apps 签名](https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app)］
4. OIDC 复用 tgid 的 app_core.ensure_user 及内部 UUID。站外入口只记站外身份来源，原 miniapp_entered_at、Bot 首启和邀请 start_param 由原入口记录。使用已核实的非 Mini App 归因路径或直接通过同一 ensure 处理身份，防止把 Web 登录算成真实 Mini App 进入。旧账户不更新归因与权益，Telegram OIDC 新账户只触发既有 TG 真正建号一次。Web 回调成功设置产品会话 Cookie，303 到已校验的 Web URL，失败只传枚举结果；callback 全链路无缓存且无 Referrer。供应商协议回调带 authorization code/state，边缘、HTTP request URL、代理和日志只留路由模板，禁止把这些 query 传播至业务页。授权取消、回调重放、上游错误或浏览器绑定丢失提示重新开始。

### 11. Supabase 落位、业务权限与旧数据

- app_core.users 继续为 E 类根实体。对 tgid 做必要的可空扩展并保留 UNIQUE 与原 TG 正数校验，根 UUID 原地保留。非空 TG 行仍由原 ensure_user 管理。app_core.email_identities 为 E，主键 auth_subject（跨项目逻辑引用），user_id 唯一 FK。权威写入为 Backend/features/auth 的原子建号入口，读者为 email resolver，生命周期与业务账号一致。确认产品库没有其他写入路径可以制造无身份的用户行，不以异步补偿创建第二根。
- app_core.auth_sessions 为 S，字段为 token digest、user_id FK、method、transport、created_at、expires_at、revoked_at；用于校验、按用户限额和吊销，索引覆盖查找、删除和到期清理。建议标记吊销/到期后保留最多 7 天用于排障与清理。app_core.telegram_login_states 为 S，由 OIDC 服务写/read，含 state_digest、绑定摘要、交付类型、短期 PKCE verifier（使用服务端密钥加密）、有效期和一次性状态，已验证结果只保留交付必要 UUID。处于 Android 待兑换最长 2 分钟，所有终态最长 24 小时回收。app_core.email_credential_states 为 S，以 auth_subject 为主键，仅密码恢复与会话签发读取/写入。按恢复状态、尝试编号与完成时间管理，允许已验证但尚未建业务账号的 subject 存在。与邮箱账号一起管理，删除或停用时显式清理并撤销会话。跨域不新增账务归属。
- 数据库函数如 app_core.ensure_email_user 属 app_core 身份，事务内查映射、按 subject 串行创建根和映射，采用受控 Backend 调用授权。SQL 落位遵循 CONTRACT §3.2/§7，所有新对象逐项登记 registry，启用 RLS、最小授权并验证 anon/authenticated 无直访。避免创建 public 表或向客户端开放业务 Data API。迁移顺序为加对象与 ACL → 验证所有调用者可兼容空 tgid → 放行空 tgid 并上线 Backend → 灰度创建邮箱用户。Supabase migration 一次执行一文件，记录 TEST 和生产各自的 shape、RLS、索引、行锁和前后行为。接到新用户后只能回退到能处理混合用户的兼容构建，不能恢复 NOT NULL；保留账务与新数据。
- P0 搜索 request.user、getOrCreateDbUser、tg_id、p_tg_id、TelegramUser、权威触发器、cs_feed、分析和所有直接 SQL 的读写者。分类记录为通用 UUID、TG 身份、Telegram 宿主以及内部凭据四类。确认当前用户插入触发器涉及的赠送/钱包初始化。保留 TG 现有初始奖励，首期邮箱账号不给 TG 专属奖励；如触发器目前对全表发放，按已批准初始化策略分支且通过账务对账。钱包、扣费、生成、履约按原业务流程和 UUID；邮箱、Telegram 奖励和邀请各自守门，现有归因、数字商品、外部收银台先保留在已验证渠道。新端只读余额与已授权权益可用，新建支付在独立渠道与真实回调验收后开放。
- 通用角色详情、会话/聊天、收藏、设置、余额、通知及现有支持 UUID 的内容功能逐项迁移。/profile/invite、TG 社区绑定、Bot 可达提醒及客服 Telegram 转发按原资格限制；邮箱客服首期使用静态帮助入口，需动态工单时另验客服契约。cs_feed 外部列和权限保持兼容，分析统计显式区分账户域与实际 surface，邮箱地址和新 Auth subject 不进入现有外部视图或监控标签。

### 12. 页面迁移地图

- 首期公共与导航。迁移 /characters、/creators/:id 和入口导航，复用角色列表/卡片、公开作者、推荐/收藏 hooks。公开列表故障保留公共缓存降级；推荐、收藏、私有详情按 Principal 区隔。
- 首期对话。迁移 /chats 和 /chat/:characterId，复用会话列表、分组、固定历史分页、回复渲染、模型和首字观察。会话权限、取消、断线恢复、前后台、重生成、选择与单次计费逐项验证。语音页 /chat/:characterId/voice/:messageId 在播放、权限、生成计费验证后开放。
- 首期个人中心。迁移 /profile 与可用的 /profile/messages、/profile/messages/:id、/profile/spending、/profile/orders。先让登录与账户退出、余额和历史可用。/profile/recharge、/profile/recharge/:orderId、/vip 新建路径按渠道默认关闭，已有权益与订单读保留原归属。/profile/support、/profile/invite 按能力接站内帮助或原 TG 流程。
- 第二批内容。/dramas、/dramas/:id、/watch 按媒体签名、Range、字幕和前后台续播开放。/wishes、/wishes/:id 复用匿名公开与作者关联规则。/create、/create/studio/:conversationId、/create/work/:workId、/creation、/creation/data、/creation/characters/new、/creation/characters/:id/edit 按文件权限、草稿归属、生成费用、可恢复状态和创作者权限分别开关。各端打开深链与切账号必做。首期未开放的页面有明确可访问入口状态，按核心到高风险的顺序逐步补齐。

## 四　AI 分步实施与验收

### 13. 工作包交接顺序

1. T0〔只读/TEST spike〕形成物证清单。保存各现有路由消费者、周期和升降级策略，实测匹配 tgid、跨域 Cookie、APK origin/SSE 和包级依赖。盘点 TEST 与生产结构，标明来自迁移、版本库或已核实远端。通过条件为两账号一一对应、登录回跳不会污染现有 TG 标记、串流时首 chunk 可观测。资源未就绪时分支隔离对应功能。
2. T1〔shared/迁移〕先写 DTO 与错误消费规则，再写新数据库对象和兼容校验。并发建号进行真实本地 PostgreSQL 双连接验证，检查失败原子性、角色权限、旧 TG 行以及现有钱包触发器。扩展前验证旧版本部署仍能读取，切换前核对所有外部和下游选择器。命令与输出写回 Trellis 的 implement.md/task.md。
3. T2〔后端认证〕Implement email provider、session store、OIDC、统一 auth guard。先验证登陆回调/找回竞态，再扩展角色可选认证、会话和账务 caller。正反例覆盖混合凭据、过期、签名/绑定错误、隔离、直接请求受限接口、清理与服务不可用。可靠性评估含限流、连接池、事务、重试未知结果和告警。
4. T3〔前端纵切〕以 TG wrapper、Web History 和 Android Hash 共同编译同一 Screen，补 transport、Query scope、策略 resolver、登录页。先用现有 UI fixture 跑一条登录 → 角色 → 聊天 → 退出，重用对应 Playwright 流程并加入跨账号缓存与策略路由案例。随后迁移其余首期界面。
5. T4〔部署与回归〕TEST 先生成迁移证据，再发兼容 Backend、Web Preview 与 APK 内测，保留当前 TG 前端作为控制。发布后比较真实设备/网络指标，达到预算并跑通串流/计费/会话恢复。生产独立审核迁移和授权，先后端再 Web 与 Android，最后逐功能放行。
6. 失败停止条件包括任何错绑/跨账号数据、错误扣账、过期凭据被接收、已上量原 TG 回归或串流经过代理被缓冲。关闭站外登录或目标功能，保留已有对象与账务，切回兼容镜像/策略，修复后再升流量。

现有可执行检查包括 pnpm lint:imports、pnpm --filter @miniapp/shared test、pnpm --filter @miniapp/backend test、pnpm --filter @miniapp/frontend test、pnpm --filter @miniapp/frontend lint、pnpm --filter @miniapp/frontend build、pnpm -r typecheck、pnpm lint:complexity、pnpm lint:backend-logging、pnpm lint:db-contract。扩展现有测试使用 pnpm test:ui --grep '@chat|@profile|@roleplay|@image'，各包新增的 Vite/发行命令在相应工作包建立后加入 CI。建议将跨账号重新登录、网页/真机回跳、路由与策略降级纳入 packages/ui-tests，扩展现有虚构 HTTP/SSE fixture。实际验证码、TG 键盘、安装、真实账务和签名仍必须通过独立的 TEST/真机档。

### 14. Android/iOS 影响与性能、日志门禁

- 基线来源为现有 Sentry/Grafana/Faro 的归档版本与分端时间窗。新 Web H5、APK、登录和策略 API 未有同口径真实样本，基线写 null 并记录原因。Telegram Android 与 iOS 的页面进入、聊天可用、POST SSE 首字和既有 API 分别取改动前七天、按 host/OS/release 的实测。正式目标是既有 TG 同口径 P95 回归小于 5% 且不扩大原 4 秒卡住率。新增 H5 Android/iOS 的登录可输入 P95 初始目标 ≤2.5 秒，角色大厅或聊天可用 ≤3.5 秒；GET session/strategy P95 ≤500ms，首次聊天 SSE 额外 transport/auth 开销 P95 ≤150ms。邮箱/Telegram 外呼验证 P95 ≤2 秒作为服务端预算，邮件投递与用户授权时间单列。Android 安装版预算在其设计稿中定义。新端和老端的目标与数据分开填报，避免将实验室值写成生产基线。
- 发布后两阶段对比，首 24 小时检查明显故障，七天做主判断。每端关键分组至少 200 个有效样本才判断达标；低样本写入缺口，保持灰度并延长观察。按网络、冷/暖启动、WebView/Safari/Chrome 版本拆分，失败、超时和断流单列，前后台恢复不混入冷启动。预算包括首入口 gzip JS 增量，TG 初始预算 ≤20 KiB 增量；新站首入口公共 JS 初始目标 ≤240 KiB，重模块按 route 拆，查询和加载沿用优先级系统。
- 日志复用 Backend Pino/observability 的 HTTP 终态与 ALS，联动 X-Request-Id/X-Trace-Id。明确增加 auth.email.provider、auth.oidc.callback、auth.session.issued/revoked、client_policy.resolve 与既有 SSE 终态的事件计划。成功 info，凭据/策略拒绝分类且限频，超时或失效降级 warn，结构冲突、已验证错绑或权限异常 error。允许字段为 operation、method、surface、outcome、公开错误码、duration_ms、revision 与 request/trace 范围。本地原始异常交给安全投影的 { err }；邮箱、密码、OTP、授权码、initData、URL query、会话凭据、聊天正文不采集。已有 Faro/Sentry 只加有限枚举版本维度。高频失败率和错绑/扣账错误使用既有告警体系，按 TEST 样本定阈值，告警投递不改变认证结果。
- 真正进入开发时按项目规范写入 task.json.meta.mobile_performance 与 logging_integration、PRD、design.md、implement.md 和 task.md。分别填写 Android/iOS 影响页面、接口 P95 与量测窗口，通过门禁并完成项目评审后再启动。此设计采用源码工作区、既有设计及官方协议作为依据。测试与生产账号映射、SMTP、远端配置、真机及性能看板仍待按实施清单验证。

## 五　关键源码定位

- Frontend 入口与构建，packages/frontend/next.config.mjs、src/app/providers.tsx、src/app/api/lobby-characters/route.ts、src/lib/landing-route.ts。
- Frontend API 与性能，packages/frontend/src/lib/api/client.ts、conversation-stream.ts、route-query-isolation.ts 和 src/lib/perf/。
- Backend 身份和权限，packages/backend/src/middleware/auth.ts、src/lib/user.ts、src/lib/cors.ts、prisma/schema.prisma、src/features/admin-access/session.ts。
- 数据结构与发布，docs/db/CONTRACT.md、docs/db/registry.yaml、packages/shared/migrations/20261117_db_reorg_p3a_user_attributions.sql、packages/shared/migrations/README.md、docs/ARCHITECTURE.md 的部署章节。旧 migration 曾使用 miniapp_traffic，当前源码调用 traffic。实际对象名以目标环境迁移账本和只读 catalog 为准。
