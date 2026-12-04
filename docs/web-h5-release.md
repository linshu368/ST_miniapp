# Web/H5 接入与验收

## 游客先聊 5 轮（第二步，2026-12-04 规划）

游客点「开始对话」：注册抽屉下方多一行「先以游客身份聊聊」。选了就建一个**游客临时身份**直接进对话；所有角色合计 5 轮（重新生成不算轮，但总生成最多 10 次），5 轮内不再弹。第 6 句被拦，弹只能注册的抽屉（标题「已经聊了 5 轮」），打的字保留；注册/登录整页刷新后回到原对话自动发出。只看不聊的游客不建身份；Telegram 小程序不变。

- **身份**：`POST /api/auth/guest` 调 `app_core.issue_guest_session` 建 `users` 行（tg_id 空、无注册星尘）+ `app_core.guest_identities` + method=`guest` 的会话（同一个 `__Host-st_session` Cookie）。已有有效会话就复用，不重复建。北京时间每天全站最多 600 个，满了回 429 `GUEST_CAPACITY`（抽屉换成一句"今天游客名额满了"）。**不做 IP 限制**（用户定）。
- **接口边界**：游客会话只在路由 `config: { guestChat: true }` 的接口生效：会话检查、对话建/列/分组/详情、发消息、重新生成、取消、首字回执、读生成设置。其余必须登录的接口回 403 `ACCOUNT_REQUIRED`，可选登录的公开读把游客当匿名，业务代码见不到游客身份。前端守卫（`guest-guard.ts`）按同一清单放行；点赞、分支、改消息、模型/设置写入等仍弹注册。
- **额度与模型**：发送前按 `chat_history` 数收到回复的 (会话, 轮次)（上游失败的不算轮）与全部行数（失败重试也算生成），满了回 403 `guest_turn_limit`；游客强制关思考，模型固定畅聊基准 `free-gemini-3-flash-preview`，按"刚注册"判定开放、不读注册时间与实验分组（不进 12-03 实验）、不写设置；免费模型不可用回 503 `guest_chat_unavailable`，**绝不落到付费模型**。
- **认领**：邮箱验证码/密码登录时带上本机游客 Cookie，`issue_email_session` 在同一事务里处理：新邮箱直接用游客 UUID 当账号并把注册时间改为现在（畅聊试用从注册起算）；已登录过的老账号把游客的对话、记忆与状态快照搬过去（作为新对话，不合并、不搬钱包）。随后撤销游客会话。重复认领只生效一次；游客 Cookie 过期或已认领按普通登录处理。Telegram 登录不认领（Web 端 Telegram 登录当前未开放）。
- **日志**：`auth.guest.session`（issued / reused / capacity）、`auth.guest.claimed`（claim_new / merge_existing）、`conversation.guest.limit_reached`、`free_zone.guest_unavailable`。
- **验证**：`bash scripts/test-web-guest-chat-migration.sh`（一次性 PG17：签发与名额、读取、新邮箱认领、老账号搬迁、重复认领、旧四参数调用、两次执行、替换前函数与生产 md5 一致）；`pnpm test:ui:web --grep 游客先聊`（选游客→5 轮→第 6 句本地拦下→注册后原对话自动发出，390/320px）。模拟页面不能证明真实模型、真实邮件与 P95。
- **发布顺序**：迁移（TEST → 生产，一次一个文件）→ 后端 → Web。迁移只加不删：旧四参数 `issue_email_session` 由新五参数版本替代，旧后端照常可用（第五参数有默认值）。回滚：回退 Web 即恢复"开始对话就弹注册"；后端新接口无人调用即无影响；数据库函数可前向修复，游客数据量小可保留。

## 游客先逛 + 邮箱验证码登录（2026-12-04）

替代下方 11-29 的「邮箱三入口」流程（旧的填密码注册、找回密码、单独验证邮箱接口和表单已删除）。

- **游客**：Web 没登录不再跳登录页。公开内容照常看：角色列表/详情/点赞数/评论、作者页、小说书单/详情/章节（付费书按试读）、影像作品流/详情/已分享视频播放、心愿墙、会员价格。「我的」「对话」是游客版，私人页（订单、充值、创作空间、聊天等直链）显示"登录后查看"。后端这些读接口改为 `optionalProductAuth`；需要用户参数的读 RPC 用永远对不上真人的匿名观察者 ID（`lib/viewer.ts`），写接口全部仍要登录。
- **前端请求守卫**（`lib/api/guest-guard.ts`）：游客时公开读照常发；其他读和后台写（推荐曝光、阅读进度、时长上报等）不发、静默失败；用户操作（点赞、收藏、评论、开始对话、开通等）不发并弹登录抽屉。
- **登录**：新老用户同一个入口，邮箱 → 6 位验证码 → 登录（新邮箱自动建号）；下方小字「用密码登录」。`POST /api/auth/email/code {email, purpose:'signin'}`：已确认账号走 Supabase Magic Link 模板发登录码，新邮箱/未确认账号建未确认身份后走 Confirm signup 模板发注册码；保留邮箱、非产品账号、密码修改中的账号回"已受理"但不发信。`POST /api/auth/email/signin {email, token}` 校验后签发 30 天会话。
- **设置密码**：「我的」邮箱账号的「设置密码」，`POST /api/auth/email/password`，规则至少 6 位、字母和数字都要有（用户定，不加别的要求）；沿用版本栅栏，改完撤销其他设备、本机重签。
- **退出登录**留在「我的」（游客版）。会话检查遇到失效 Cookie 时顺手清掉，避免坏 Cookie 让游客读接口全部 401。

**生产上线前必须先做**（Supabase 控制台，生产项目；本仓库同步工具只允许 TEST）：

1. Authentication → Emails：把 Confirm signup、Magic Link 两个模板的主题和正文换成 `node ops/auth-email/sync.mjs --preview` 生成的版本（两个主题都是「【秘境】你的登录验证码」，正文只有验证码、没有按钮）。旧模板里写的是"填写邮箱、密码和验证码"，Magic Link 只有链接没有验证码，不换的话老用户收不到可输入的码。
2. Authentication → Providers → Email：Email OTP Length 必须是 6（前端是 6 格）；Minimum password length 不高于 6、Password requirements 选无（否则「设置密码」会被 Supabase 拒绝）。

发布顺序：后端 → 生产邮件模板/设置 → Web。回滚：回退 Web 即恢复登录墙；后端新接口无人调用即无影响。

## 注册验证码表单发布（2026-11-29）

用户反馈线上仍无验证码输入框及60秒发送按钮。核对Vercel实况：此前 `dpl_8udFLWwfN9ywHYTQurkBqb9y1B5R` 使用旧提交 `5f7b2b03`，域名/API切换没有带上新版表单；不是输入框条件隐藏。当前分支与远端均为 `88f841e3b5eb2422bbb717bbadb3909dfdbdfd0a`，本轮直接部署该明确提交，无产品代码变更、Git提交/push或数据库迁移。

目标仍为独立 `st-miniapp-web` / TEST Railway `pr-1273` / TEST Auth `zoqelpfhurwehlvypryl`。部署 `dpl_CndiFofaGzpsoKzizE3wc7XLpU2D` READY，`stmini.new.tg`和旧Web别名已指向新版。线上 `assets/email-auth-screen-DI1TMUm9.js`包含 `auth-code`、获取验证码、`s 后重发`，不含旧提交按钮文案；入口JS保持 `https://api.stmini.new.tg`。注册/找回/登录直链200，缺失asset/API均404，匿名session401且精确CORS正确。用空body检查code与register/confirm均400 BAD_REQUEST，未发信或创建主体。

Auth只读确认官方 `smtp.resend.com:465`、用户名resend、发件人 `noreply@stmini.new.tg`、发送间隔60秒。先plan再用现有sync工具apply并回读13模板及非密钥字段，Site URL改为 `https://stmini.new.tg/`，保留旧站/Admin白名单及通知/认证开关；私密非密钥旧值快照由工具保存。恢复按本次快照恢复相关Auth字段并回滚上述旧Web部署，不删合法用户/会话。以后同步须显式指定 `WEB_ORIGIN=https://stmini.new.tg`，避免私密本地默认值回退旧站。

验证：`pnpm -r typecheck`、Web build、`pnpm test:ui:web` 21/21（三宽度含60→1→可重发、错码、失败、结果未知）、既有email.test.ts 30/30、邮件工具13/13通过。人工查看320px注册截图，三行与发送按钮无横向裁切。构建仅既有Browserslist/Tailwind/chunk警告。线上浏览器工具连接超时，线上证据为部署和HTTP/资源核验，本地截图不能当作线上交互验证。未发送真实验收邮件；真实收件、OTP/密码登录、系统键盘和Android/iOS P95尚未签收，不能把本地测试当成这些结论。既有本地 `@web-auth` 已覆盖此完整流程。

2026-11-29，任务为 `.trellis/tasks/11-28-web-h5-release`。初始候选的邮箱、OIDC 和支付均默认关闭；后续 TEST 配置与状态以本文部署记录为准，尚未签收生产发布或真实供应商验收。

## 入口与构建

`packages/frontend` 保留 Next Mini App，另提供 Vite Web 入口。Web 按路由懒加载已有 Page 组件，浏览器导航、Link、Image、dynamic 由 `src/web/` 装配；不复制业务页面，不打包 Telegram SDK。动态路由同时提供 params 和 searchParams。当前剧场已在原代码退役，Web 延续占位页及旧链接回退，不重新开放视频目录。

Mini App 的 `build` 通过 `scripts/build-miniapp.mjs` 调用原 Next CLI。在 Windows 上先用不跟随链接的 Node rm 清理固定 `.next/standalone`，避免 Next 14 的递归清理沿 pnpm junction 删掉原依赖；Linux/CI 仍直接执行原构建语义。不要直接反复调用裸 `next build` 绕过此保护。背景与草稿的账户隔离由已确认的 `accountScope` 统一提供，不能回退到旧 `local`/`local-browser` 共用作用域。

`pnpm --filter @miniapp/frontend build` 构建 Mini App；`pnpm --filter @miniapp/frontend build:web` 构建 `dist-web/`。Web 构建要求明确的公开 `NEXT_PUBLIC_API_URL`，只注入 `NEXT_PUBLIC_*`，不注入宿主 secret。静态托管须将已登记的 HTML 导航回退到 index.html，静态资源缺失应返回 404，`/api/*` 不得回退 HTML。Web 大厅直接调用 Backend 公共目录，沿用其公开缓存头且省略凭据；Next 原同源代理继续保留。

普通浏览器先读产品会话，无登录信息进入 `/auth/login`，保留受限的站内 returnTo。注册、邮箱验证、找回与重置页独立可达。Telegram 启动使用原 initData 验签路径，经后端会话查询确认后自动进入原首页，不展示邮箱登录；过期或错误身份显示重新打开/验证提示，暂时依赖故障显示重试，不降级成另一账号。SDK 留在旧 storage 的启动参数不再用来选择浏览器身份。

Web 手机保持现有导航和操作顺序；宽屏主内容居中限宽，登录表单适配键盘焦点。主题脚本在首帧之前执行。浏览器下载使用标准文件链接，支付同标签打开前记下所属订单恢复路径。

## 身份与安全边界

- 邮箱由本环境 Supabase Auth 验证密码、signup/recovery OTP；服务端 `app_metadata.product_realm=web` 标记产品来源。已存在但没有产品来源的主体、Admin 账号和 CLI 保留邮箱不会被重新标记或用于产品恢复。
- `auth.users.raw_app_meta_data.product_realm` 已登记 registry，是外部 Supabase 平台受保护来源 claim 的 JSON 契约例外；不向平台表加业务列。PR 须说明此来源过滤例外，业务身份、会话和恢复状态仍以 app_core 真列为准。
- 邮箱根 UUID 独立于 Telegram；OIDC 只使用已签名的 profile.id，经 `app_core.ensure_user` 找到原 Telegram UUID，不采用 sub、不补写 Mini App 进入归因、不用空资料覆盖原 TG 资料。
- `__Host-st_session` 为 Secure/HttpOnly/SameSite=Lax/host-only；数据库仅存随机值的 SHA256。写操作要求精确产品 Origin；混合 initData/Cookie、损坏或重复 Cookie 不降级到匿名或开发身份。
- REST、聊天 SSE、创作润色共用这两种凭据语义。公共请求不带凭据。新账号挂载私人 readers 前先确认会话；切号/退出重新加载文档，其他浏览器标签同步失效；Mini App 不参与浏览器 Cookie 的切号广播。草稿、推荐、模型回退、追剧、名字及支付临时链接按真实账号隔离，不收编未知旧浏览器缓存。
- 密码恢复先取得 subject 级互斥、提升版本并吊销会话，再更新上游密码。明确的弱密码拒绝释放本次栅栏，旧会话仍失效；超时或结果未知保持栅栏，停止自动重试，支持人员须先核实上游终态，再经受审阅的恢复操作处理。
- OIDC 使用 PKCE S256、短期 state/浏览器 Cookie 绑定、nonce、固定 JWKS、RS256、issuer/audience/时效校验和一次 claim。nonce 真实回传与两个 TEST TG 账号的 ID 同源验收未通过前不得开放。
- 入群、邀请和 Bot 证据接口单独要求 Telegram 身份，邮箱收到明确 403。公开内容和通用业务仍按 UUID、归属和既有权益执行。

认证限流在进程内保留有界一分钟窗口：同一规范化邮箱最多十二次，入口 IP 采用较高容量上限，避免 Railway 共用代理地址误封所有用户。多副本/邮件总配额须由发布环境另行验证；此实现不声称提供跨副本全局配额。

## 部署配置与顺序

### 2026-11-29 独立 Web 测试部署

后续默认开发身份问题已修复：`pr-1273` 开启邮箱认证时仍保留开发免登录，导致无 Cookie/Telegram 凭据的 `/api/auth/session` 返回 Dev 身份，前端据此跳过登录页。已关闭目标环境的开发绕过；部署 `e596da85-0dc3-4725-bf96-f6972c5ebd87` SUCCESS，单副本在线，无告警。修复后以 Web 精确 Origin、无任何身份凭据的 HTTPS 请求验证 session=401、capabilities/client-policy 的 email=true/telegram=false。后端既有鉴权与产品会话回归共 18 项通过；本地既有 Web 匿名直链、注册验证/找回流程在 390/320/1440px 共 6 项通过。未修改产品代码或用户数据；刷新网页后丢弃旧客户端会话缓存。在线浏览器控制不可用、当前 Vercel 连接无该项目访问权，因此没有把本地 UI 结果写成线上截图验收。

本次根因属于跨层配置契约与远端验收缺口：前端的已登录分支符合 API 返回，但开启邮箱能力时未同步关闭开发绕过；仅验证能力接口无法发现匿名身份被注入。后续部署按匿名 session → 能力策略 → 登录表单 → 真实邮件/会话逐层验证，不修改开发种子 UUID、不另建登录页。现有 UI 场景继续用于重复验收，另保留在线无凭据检查；跨站 Cookie 与真实邮件尚未签收。

- 团队：`3213527545-4308s-projects`；新项目：`st-miniapp-web`（`prj_aOo33bF2btiKYdIuw3XYTdxPGozE`）。原 Mini App 项目未修改。
- 入口：https://st-miniapp-web.vercel.app ；Vercel production target 仅表示该项目主域名，后端仍是测试环境 Railway `pr-1273`（`98a977d8-f51d-4c22-a9d2-7304f76d59af`）。
- 源码：`feat_web_android` 的 `5f7b2b03f5bdfa010ed1f5f244df4498c099e681`；部署 `dpl_DBV9pbqh3xqt7EX7xP3z6EAgMd7n`，状态 READY，构建约 26 秒。
- 配置：仓库根、Other preset、Node 22；`pnpm install --frozen-lockfile` → `pnpm --filter @miniapp/frontend build:web` → `packages/frontend/dist-web`。公开 `NEXT_PUBLIC_API_URL` 在 production/preview/development 指向 https://stminiapp-pr-1273.up.railway.app 。
- 该次为 API 指定 Git 提交部署，没有配置 Git 推送自动发布。API 未加载自定义文件名；`vercel.web.json` 的有限页面回退及缓存语义已在项目 Routing Rules 登记，版本 `39cb889a-b895-46c9-8b31-a90e5f271087`。后续维护须同步项目规则，或经 CLI 显式选择该文件。
- 验证：本地 Web build 与 Frontend typecheck 通过；受保护访问下 `/`、`/auth/login`、`/profile/orders` 返回 200；真实 JS 资源 200 且包含指定后端地址，静态缓存一年；缺失 assets/API 返回 404；文档需重新验证。后端对新主域名返回精确 CORS Origin 和 credentials=true；未修改 Railway 变量。部署后 error/fatal runtime 日志查询无记录，仅静态站点不能据此断言浏览器没有错误。
- Vercel 默认访问保护保留。后端 capabilities 实测 email=false、telegram=false；本轮未执行迁移、开启登录或修改支付设置。此前匿名 session 检查返回 Dev 身份，故仍按受保护测试环境处理；同站自定义域名、真实登录/REST/SSE/支付、Android/iOS P95 均未签收。
- 恢复：新项目没有前一版本可回滚；发生异常时停止该项目访问或暂停项目，保留原 Mini App 与 Railway 服务。后续恢复到本次已知提交再验证，不能把测试主域名作为正式开放的验收证据。

随后按用户要求同步 Railway `pr-1273` 的 Web Origin、白名单、Telegram/支付回跳、三项关闭开关和安全生成的状态加密密钥，共八项变量；未用空值覆盖 OIDC Client ID/Secret，也未复制 Bot Token 作为 OIDC 凭据。后续用户明确要求开启邮箱认证，仅更新邮箱开关；部署 `661225a4-d0e6-4aef-90c9-88cd40c0d783` 已 SUCCESS，单副本在线，无告警，HTTPS 能力接口返回 email=true、telegram=false，精确 CORS Origin 与 credentials=true 已复核。插件回读确认变量名存在，但 OAuth 不返回变量值；状态密钥不写入文档或源码。TEST 只读连接确认四张认证表及邮箱查找/签发 RPC 现已存在，本轮未执行迁移，也不据此推定完整迁移账本、SMTP 或真实登录验收完成。OIDC/Web 支付仍关闭；默认托管域名跨站与 SameSite=Lax 的限制仍需解决。需要停止新邮箱认证时关闭邮箱开关并重新部署，保留已有身份、会话和在途业务数据。

2026-11-29 用户确认：Web/H5 统一部署到新的独立 Vercel 项目，继续复用同一环境的 Railway Backend 及其 Supabase/业务服务。Web 独立管理项目和域名，Telegram Mini App 沿用原项目与入口。具体 Vercel 项目名称、Web/API 域名及发布分支后续确定；本次仅记录该部署安排，仍按用户要求保留本地改动。

Vercel Web 构建时显式设置公开 NEXT_PUBLIC_API_URL 为对应环境 Railway API 的 HTTPS 地址。正式登录要求 Web/API 使用同站自定义域名；Railway Backend 将 Web 的精确 Origin 加入 WEB_AUTH_ORIGINS，并设置 WEB_ORIGIN、OIDC callback 和 Web 支付 return preset。默认 vercel.app 与 up.railway.app 的页面连通不等于当前 SameSite=Lax 产品 Cookie 已可用于跨站请求，必须按现有门禁实际验证登录、REST/SSE 和回跳。

独立 Web 使用仓库根的 `vercel.web.json`（Other preset，根目录为仓库根），构建输出为 `packages/frontend/dist-web`。在确认独立 Web 项目后选择此配置；CLI 从仓库根显式传 `--local-config vercel.web.json`，不覆盖已有 Mini App 项目。只有登记的页面前缀回退 index；`/api/*`、缺失的 `/assets/*` 保持 404。配置格式依据 [Vercel 静态配置](https://vercel.com/docs/project-configuration/vercel-json) 与 [CLI local-config](https://vercel.com/docs/cli/global-options)。实际线上直链、缓存和 404 仍需 TEST 验证。

`.nvmrc`、Backend 和本地 Mini App Docker 配方统一到 Node 22，对齐 workspace engines。当前本机 Node 24 已通过应用构建；本机没有 Docker，Node 22 镜像构建/健康检查是 TEST 发布前未完成项，不能把本机应用构建当成镜像验收。`.railway/railway.ts` 已登记 Web 配置的 preserve 名称，未应用远端变更；完整示例位于 `ops/env/backend.env.production.example`。

Backend 的配置读取仍只经 `platform/runtime-config.ts`。新增变量均在 `.env.example` 登记：产品 HTTPS Origin 白名单、独立 Web Origin、邮箱/OIDC/支付开关、OIDC Client ID/Secret/固定 callback、PKCE 状态加密 key、Web 支付 return preset。密钥只能保留在部署变量，不放进浏览器、文档、日志或 URL。

同一环境的 Web/API 应使用经确认的同站 HTTPS 域名。先确认 TEST 目标，再按现有 Database Migration workflow **逐文件**执行：

1. `20261129_product_email_auth.sql`：nullable tg_id、邮箱身份、恢复栅栏和产品会话、邮箱不领 TG 注册赠送。
2. `20261129_product_telegram_auth.sql`：Telegram 会话、OIDC state 与有界清理。应用同时兼容旧 TG 数据，功能打开前两份都必须存在。

每份先核对 shape、函数 owner/ACL/RLS、触发器、CS/analytics 及账务消费者，再做关键读写和按日对账。发布兼容 Backend，再部署 Web，最后根据受控 TEST 证据逐项打开功能。不要修改已执行 migration。故障恢复先停受影响的新登录/新单，保留在途订单结算和已有身份数据；不要恢复 users.tg_id 非空约束或删除合法邮箱账号，使用兼容镜像或 forward-fix。

Supabase signup/recovery 邮件须包含可供本页面输入的 OTP，同时验证 Admin 原有登录/找回邮件、保留邮箱、SMTP 配额与隔离。配置不成立时邮箱开关保持关闭。

Web TTZF preset 固定为 Backend `/api/payment/return/web`，回跳只导向受鉴权订单页，不确认付款。建单、通知、主动查单、Worker、钱包和 VIP 仍走现有权威。单独关闭 Web 新单后，旧单查询和可信通知继续工作。

## 可重复验证与未完成证据

### Resend SMTP 与邮件模板（2026-11-29，TEST 已同步）

用户提供本地 1.ts 发信示例并明确先继续使用 resend.dev、增加可替换发件人环境变量。只解析其 Resend 字面密钥，不执行示例；该文件和 scripts/.env.resend.local 均忽略 Git，管理 token 只在本地配置工具中使用。密钥权限为 sending-only，读取域名被拒绝不代表密钥无效；测试发件人不能用于全体注册用户。

新增 ops/auth-email：13 类认证/安全文案和共用 HTML 外壳，产品注册/恢复优先 OTP 与无凭据页面链接，其他调用保留 provider ConfirmationURL，未开启新通知或改变验证策略。所有邮件都有品牌、用途、操作说明和非本人操作提示，主题不包含 OTP。通过 --preview 离线审查、--plan 只读差异、--apply 单次受控更新；SMTP/FROM_EMAIL/SENDER_NAME 与模板由 Management API 配置，保留既有 Admin/其他 redirect。无新增数据库对象、依赖或 Backend 发信实现。

当前 TEST 已成功写入并回读非密钥字段和全部模板。原 SMTP 未自定义、发信额度为 2/h；现在为 Resend SMTP 465 和 30/h。另用 TLS 连接进行 SMTP AUTH，返回 235 且证书验证通过，没有 MAIL FROM/RCPT TO/DATA、没有投递邮件。秘密不参与明文回读；旧非密钥字段快照仅在已忽略的 ops/exports/auth-email 中保存，恢复旧 SMTP 需原秘密存储中的密码。真实收件、垃圾箱、验证码过期与原 Admin 场景仍需人工验收，不用配置回读替代。

用户另要求新增变量同步 Railway：pr-1273 主 API 已写入 RESEND_API_KEY、RESEND_FROM_EMAIL、RESEND_SENDER_NAME，插件回读三项名称存在，Management token 不在服务变量中；IaC preserve/后端示例已登记。部署 546a6035-e2a2-4d73-9cb3-7ae45ccd3e33 SUCCESS，单副本在线，无告警。实际发送仍由 Supabase SMTP 完成，修改 Railway 镜像后须再次同步 Auth 配置；不新增启动管理写入或自动发信。

本地 13 项配置/凭据/模板回归通过，包含 13 类产品邮件及两类链接调用分支在 320/390/960px 的 45 个离线布局检查；实看窄屏注册及桌面安全通知截图无溢出。全仓 typecheck、Web build、复杂度及日志规划检查通过。模板输出位于已忽略的 output/auth-email，说明与命令见 ops/auth-email/README.md；本次未提交/push 本地工具与模板，不影响已经通过管理 API 同步的 TEST 配置。

### 邮件回跳地址修复（2026-11-29）

后续实况覆盖下方初次本地交付记录：回跳修复已提交为 b1d26558，并成功部署到 pr-1273（a223ca9c-355c-4be0-8502-b3a9345d7a94）。首次远端合成无效 token 探测中，默认回跳和显式 Web 根地址均返回 localhost；用户修改配置后，再次同类探测已返回 Web 根地址。探测仅使用固定无效值且不跟随跳转，没有使用真实验证链接、创建会话、发送邮件或修改账号；结果证明回跳策略，不能代替新邮件端到端验证。本轮未直接修改远端 Auth 管理配置。

根因：注册后的 signup 邮件和重发共用 sendEmailCode，但原 resend 未传 options.emailRedirectTo；恢复邮件原 resetPasswordForEmail 也未传 redirectTo。Supabase 会使用项目 Site URL，因而可能把用户带到 localhost；本次没有读取远端 Auth 管理配置，不能把邮件中的地址写成已核实的配置实况。

本地修复：settings.emailRedirectUrl 仅从现有 runtime-config 取 Web Origin，并要求它属于精确 HTTPS 产品白名单，返回根路径；两类 SDK 调用显式使用它。注册在创建未确认主体之前检查配置；发送时同样检查，不向默认地址降级，也不增加外呼或重试。无新增表、凭据存储或公开接口，Admin/CLI、Telegram OIDC 和支付回跳保持原边界。保留原有 auth.email.provider 与 HTTP 终态事件，只记录阶段/结果/错误分类，不记录邮件、token 或回跳 URL。

TEST 部署前在 Supabase Auth → URL Configuration 将 Site URL 指向当前 Web 根地址，并把相同根地址加入 Redirect URLs；保留现有 Admin 地址和其他确有消费者的地址，不用跨项目通配符。当前目标为 https://st-miniapp-web.vercel.app/ 。Supabase 插件没有 Auth 配置管理工具，本地没有管理 token，浏览器控制也不可用，因此本次未修改此远端设置，亦未提交或部署本地补丁。先完成精确 allowlist 再发布 Backend，之后由用户重发新的确认/恢复邮件核验；旧邮件的链接不会被自动修改。本次未发送真实邮件、未打开或保存用户提供的一次性凭据。

同类排查：本地 supabase/config.toml 的 loopback Site URL 服务本地开发，不能当托管 TEST 配置；platform/config 的 frontendUrl 默认值只在未配置时提供开发/CORS来源；generation/upstream 的 HTTP-Referer 是模型请求头，不生成 Auth 邮件。Admin CLI 的 generateLink 在服务端立即兑换且不发邮件，不迁移到产品回跳逻辑。仓库产品发信调用均已覆盖；邮件模板仍需保留 OTP 及现有 Admin 流程，链接点击确认不等于签发产品 Cookie 会话。

### 发信限流（2026-11-29，提示补丁本地未发布）

Railway pr-1273 日志：北京时间 18:40:59、18:44:27 的 provider 请求返回 200；18:45:50、18:45:57 返回 429。仅投影时间、operation、stage、status、耗时和结果，日志没有邮箱，不能把所有事件绑定到某个用户。现有 sendEmailCode 把一切 provider 错误转换成 503，已在本地修复：429/已知发送频率或额度限制返回现有 RATE_LIMITED 与固定文案；其他错误保留 503，原超时、无重试与账号保护保持。不解析上游 message，不猜测 Retry-After 或恢复时间。

用户尚不确定 SMTP 类型，当前连接无法读取 Auth 管理配置，所以具体冷却/小时额度仍未知；默认服务当前官方限额为每小时两封，不代表本项目已核实采用该配置。检查 TEST Auth → Rate Limits 和 SMTP，按实际服务配额处理，不能通过持续重发、自动扩额或换账号绕过限制。扩展既有 signup/recovery 回归验证三类限流、原文不泄漏和单次调用；product-auth 42 项、Backend typecheck、日志/复杂度与规划门禁通过。没有为排障重发真实邮件，也未发布此提示补丁。

本地预览复用 `pnpm preview:ui:web`；登录、手机/窄屏/桌面使用 `pnpm test:ui:web`。`ST_WEB_REGRESSION=true` 可复用已有聊天、大厅、个人中心、充值与影像分组；Next 无 JS 文档壳及 Telegram 原生返回保留在原 Mini App 分组，浏览器根入口另有明确断言。

`pnpm --filter @miniapp/shared test:auth-migration` 在内存 PostgreSQL 17.5 执行两份原 migration，核对身份、ACL、邮箱无 TG 赠送、恢复栅栏、会话数量、state 重放与清理。它不模拟 Supabase SMTP，也不能代替多连接锁竞争或远端 shape/容量验收。

当前结果及仍未签收项见任务 `verification.md`。真实邮件、两个 Telegram 账号跨端 UUID、四账号私有资源互访、支付渠道/VIP/重复履约、Safari/Android 系统键盘、媒体保存、生产发布和每端 P95 仍需在明确环境取证。指标沿用现有 Faro/Sentry/Pino，增加有限 Web/OS 与认证分组；真实基线缺样本保持 null，不从 fixture 生成生产 P95。

## 邮箱三入口流程（2026-11-29）

当前本地候选保留登录、注册、忘记密码三个入口。注册为邮箱/密码/邮箱验证码，找回为邮箱/新密码/邮箱验证码；点击获取验证码后，成功受理倒计时60秒，验证码通过后才完成注册或修改密码。旧verify-email/reset链接兼容到对应表单，独立验证入口移除。

新增POST /api/auth/email/code接收email和purpose(register/recovery)，成功返回accepted与retryAfterSeconds；POST /api/auth/email/register/confirm接收email/password/token。原login和recovery/confirm及旧API保留。后端创建的暂存身份密码随机，最终密码只在所有权验证后设置；版本栅栏复用既有恢复RPC，未知更新结果需支持核实，不自动解除。无迁移、新增环境变量或Railway变量写入。

排障证据：TEST Auth 12:23–12:27 UTC日志明确SMTP550，Resend测试域拒绝非账号自身邮箱；已注册邮箱导致的无发信200也已确认并修正。用户继续选择resend.dev，因此当前配置仍只能给Resend账号自己的邮箱测试。要向其他用户投递，后续配置已验证域名的RESEND_FROM_EMAIL，再用既有ops/auth-email同步工具更新Supabase SMTP。不要把Railway配置镜像当成Auth已更新，也不要把SMTP认证成功当成邮件送达。

发布顺序是兼容Backend→新版两类邮件模板→Web，模板指向register/forgot并解释用途和步骤，其他消费者保留ConfirmationURL分支。本轮只保留本地代码，不推送/部署，也不提前更改远端模板以免与旧表单不匹配。部署时先node ops/auth-email/sync.mjs --plan核对差异，再--apply并回读；不需要重跑SQL。此前跨站Cookie和真实邮箱收件/登录尚未签收，不能由fixture或build推定完成。

## stmini.new.tg 自定义域名候选

2026-11-29 同站 API 后续完成：用户手动添加的 api CNAME、\_railway-verify.api TXT 已分别经本机、1.1.1.1、8.8.8.8和权威DNS核对。Railway首次仍为VALIDATING_OWNERSHIP且返回默认证书；请求重新签发后转为verified=true、CERTIFICATE_STATUS_TYPE_VALID，真实TLS校验通过，SAN为api.stmini.new.tg。DNSHe单独签发的证书无需上传，本链路由Railway托管。Vercel NEXT_PUBLIC_API_URL已从Railway公共域改为https://api.stmini.new.tg（production/preview/development），以原已部署源码5f7b2b03重新构建，部署dpl_8udFLWwfN9ywHYTQurkBqb9y1B5R READY；没有顺带发布本地其他功能提交。线上JS确认新API地址且无旧pr-1273地址。首页、登录及订单直链200，缺失assets/API仍404；同站API匿名session401、capabilities200/email=true、登录预检204均带精确CORS，未授权Origin仍403。未创建测试账号、发送邮件或验证真实登录Cookie，实际账号登录/REST/SSE/支付仍需验收；线上error/fatal runtime查询无记录，不代表浏览器无错误。恢复应同时还原NEXT_PUBLIC_API_URL与对应Web部署，并保留Railway域名、现有会话及认证数据；回退公共Railway域仅能恢复旧测试入口，不能视为同站Cookie方案。

2026-11-29 后续实况：网站域名已在 Vercel 验证，HTTPS 首页返回200。本轮复现新 Origin 请求 Railway 被 CORS 拒绝403；已仅在 pr-1273 将 FRONTEND_URL、WEB_ORIGIN 指向 https://stmini.new.tg，WEB_AUTH_ORIGINS 设置为旧 Web Vercel Origin 与新 Origin 两项，保留其他变量及认证/支付开关。部署 081e2f20-acaf-4b0f-9cb8-44d31856f7b9（88f841e）SUCCESS。新 Origin 的匿名 session=401 且带精确 allow-origin/credentials，capabilities=200/email=true，登录预检=204；未授权 Origin 仍403，无放宽通配符或启用开发免登录。未发送真实邮件或使用真实账号。本轮浏览器 DNS 写入未确认成功，用户接手 DNS：api CNAME 与 \_railway-verify.api TXT 须按 Railway 当前要求添加，API HTTPS及证书未就绪前不切 Vercel NEXT_PUBLIC_API_URL；现有前端仍指向 Railway 公共域，因此实际登录 Cookie 仍待同站 API 与真实浏览器验证。真实 Android/iOS P95 无新增样本，不能用此接口检查代替性能签收。恢复可将这三项公开配置按变更前部署/平台历史恢复，再部署并复查原来源；仅回滚镜像不恢复环境变量。

DNS平台由用户确认为DNSHe（https://my.dnshe.com/）。目标网站https://stmini.new.tg，建议API为https://api.stmini.new.tg，发件人为noreply@stmini.new.tg，继续连接Railway pr-1273和TEST Auth。当前尚未写远端：Vercel目标团队权限不足且授权入口404，Resend Key为仅发信，浏览器host未连接。DNS查询失败属于本机网络不可达，不能判定域名无解析。

DNSHe的免费域名API与独立DNS解析API是两套接口，不可混用；免费域名文档支持CNAME/MX/TXT及name相对名称（@或空为当前子域本身），实际以账号页面和返回记录为准。仅在stmini.new.tg范围修改，不操作new.tg的其他用户子域。

准备顺序：Vercel现有Web项目添加stmini.new.tg并获取实际DNS/验证值；Railway现有pr-1273添加api.stmini.new.tg并获取实际CNAME/TXT；Resend添加stmini.new.tg并获取DKIM、send子域SPF TXT/MX。DNSHe写入这些精确记录，等待域名验证、两个HTTPS证书和Resend Verified后，再切应用/发件人配置。主站记录与发信记录位于不同名称，不覆盖已有无关MX/TXT，也不把整个域名所有解析替换成网站CNAME。

Vercel公开构建变量NEXT_PUBLIC_API_URL切到https://api.stmini.new.tg并部署；Railway同一环境WEB_ORIGIN为https://stmini.new.tg，WEB_AUTH_ORIGINS过渡保留https://st-miniapp-web.vercel.app及https://stmini.new.tg，RESEND_FROM_EMAIL切noreply@stmini.new.tg，其余开关保持。Supabase Site URL为新站根，redirect allowlist新增精确根且保留旧站和Admin；13模板以新站渲染。发件域Verified前不切SMTP sender；新域/API证书未ready不切前端API。

候选非私密覆盖文件：ops/env/auth-email.custom-domain.env.example。先加载scripts/.env.resend.local，再加载该文件，可用node --env-file=scripts/.env.resend.local --env-file=ops/env/auth-email.custom-domain.env.example ops/auth-email/sync.mjs --plan进行只读规划；已执行plan且没有apply。密钥只来自私密文件，无新增变量名。切换需要将三个Resend镜像变量同步Railway并更新Auth实际SMTP，不能只改镜像。恢复保留旧站域名/Origin/回跳，必要时切回原API构建和旧发件配置；不删除合法账号。

Railway准备已执行：pr-1273新增api.stmini.new.tg（port8080，domain id 2945f6dd-5b68-4939-856a-a28b6df41b4d），CNAME目标d14ozf70.up.railway.app；平台另要求所有权TXT，实际记录见忽略产物output/auth-email/custom-domain-dns.json。已list_domains回读新别名；证书处于VALIDATING_OWNERSHIP，DNSHe尚未写入。原Railway公共域仍保留，未切应用Origin/API/SMTP。

## 已验证发件域启用（2026-11-29）

2026-11-29 发件域更新：用户确认Resend域名已验证后，TEST Auth的smtp_admin_email已切为noreply@stmini.new.tg并回读一致；SMTP凭据、13类模板、Site URL和回跳白名单保持。Railway pr-1273的RESEND_FROM_EMAIL镜像已保存，skipDeploys=true，下次部署载入；实际发信由Supabase SMTP即时使用新配置。未发送真实验收邮件。stmini.new.tg的HTTP返回Vercel DEPLOYMENT_NOT_FOUND，主站绑定仍未完成，邮件回跳继续保留现有Vercel根地址。

仅PATCH TEST配置的smtp_admin_email，没有运行全量模板sync。配置管理请求前确认SMTP host/user；变更后重新GET，核对sender，以及Site URL/redirect allowlist、确认开关和全部主题/正文未变化。私密scripts/.env.resend.local已同步新发件人；候选custom-domain覆盖文件中的WEB_ORIGIN仍只供新站就绪后切换，当前不可直接apply该覆盖。此前resend.dev限制属于历史状态；当前域验证由用户确认，现有sending-only key不能独立查询Domains状态，真实收件结果仍须用户重新发起验证码验证。
