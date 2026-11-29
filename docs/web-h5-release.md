# Web/H5 接入与验收

2026-11-29 本地候选，任务为 `.trellis/tasks/11-28-web-h5-release`。数据库迁移尚未在 TEST/生产执行，Web 邮箱、OIDC 和支付均默认关闭；本文的实现说明不代表已发布或已通过真实供应商验收。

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

本地预览复用 `pnpm preview:ui:web`；登录、手机/窄屏/桌面使用 `pnpm test:ui:web`。`ST_WEB_REGRESSION=true` 可复用已有聊天、大厅、个人中心、充值与影像分组；Next 无 JS 文档壳及 Telegram 原生返回保留在原 Mini App 分组，浏览器根入口另有明确断言。

`pnpm --filter @miniapp/shared test:auth-migration` 在内存 PostgreSQL 17.5 执行两份原 migration，核对身份、ACL、邮箱无 TG 赠送、恢复栅栏、会话数量、state 重放与清理。它不模拟 Supabase SMTP，也不能代替多连接锁竞争或远端 shape/容量验收。

当前结果及仍未签收项见任务 `verification.md`。真实邮件、两个 Telegram 账号跨端 UUID、四账号私有资源互访、支付渠道/VIP/重复履约、Safari/Android 系统键盘、媒体保存、生产发布和每端 P95 仍需在明确环境取证。指标沿用现有 Faro/Sentry/Pino，增加有限 Web/OS 与认证分组；真实基线缺样本保持 null，不从 fixture 生成生产 P95。
