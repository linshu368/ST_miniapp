# Web/H5 实施与验收记录

2026-11-29 Resend TEST 已接入：使用用户 1.ts 的 sending-only key 与其选择的 resend.dev 测试发件人，经私密 Supabase Management 配置成功同步 SMTP 和 13 类中文邮件；非密钥字段/模板回读一致，SMTP AUTH 235、TLS 验证通过，未发送真实邮件。发信额度从 2/h 改为 30/h，原认证/通知开关和 Admin redirect 保留。用户要求同步的三个 Resend 变量已写入 Railway pr-1273，回读名称存在，管理 token 没有复制；重部署 546a6035-e2a2-4d73-9cb3-7ae45ccd3e33 SUCCESS，单副本在线。配置工具回归 13 项（含 45 个离线布局场景）、全仓 typecheck、Web build、复杂度/日志规划通过，窄屏/桌面截图已查看。密钥输入/私密 env/旧值快照/预览产物已忽略 Git；本地未提交/push。实际新邮件、非测试发件人、多账号隔离、真实 Admin 邮件和收件兼容尚未签收；详情见 docs/web-h5-release.md 与 ops/auth-email/README.md。

2026-11-29 后续线上诊断：回跳补丁 b1d26558 已由后续发布成功部署 pr-1273，替代下方早期“本地未发布”状态。远端合成无效 token 的手动跳转探测先返回 localhost，用户改配置后已返回 Web 根地址；未使用真实 token 或发送邮件。最新 provider 日志有两次 429，原统一 503 的提示已在本地改为现有 RATE_LIMITED，SMTP/具体配额仍未知。既有 product-auth 4 文件/42 项、Backend typecheck、日志/复杂度及规划门禁通过；本次无 UI/契约/数据库/部署变更，不新增测试文件。只记录无身份数据的日志摘要；未提交或部署本次限流提示补丁，真实发信待配额恢复后人工验证。

2026-11-29 邮件回跳本地修复：signup resend 与 recovery 原来均省略 SDK 回跳参数，已改为 runtime-config 中精确白名单 Web Origin 的根地址，缺失/非法地址在建号与发送前拒绝。扩展既有 email.test.ts 六项回归，无新测试文件；product-auth 4 文件/40 项及 Backend 全量非 integration 198 文件/2202 项通过，pnpm -r typecheck、Web build、backend logging guard、complexity、日志规划门禁及 Prettier 通过。复杂度、Browserslist/Tailwind/HLS chunk 仅有原有警告。本次没有新数据库对象或迁移；未提交、push、部署后端、修改远端 Auth URL 或发送真实邮件。当前工具缺 Auth 配置管理能力/管理凭据且浏览器连接不可用，TEST Site URL/精确 Redirect URLs 和新邮件仍待验证。已排查产品注册/重发/恢复、CLI/Auth 及仓库 localhost 引用，结论见 docs/web-h5-release.md 邮件回跳说明；未使用或保存用户提供的一次性验证链接。

2026-11-29 后续 TEST 配置修复：Web 指向 `pr-1273`，邮箱能力开启后仍因开发免登录返回 Dev 身份。已在该环境关闭绕过，部署 `e596da85-0dc3-4725-bf96-f6972c5ebd87` SUCCESS，单副本在线。在线无凭据 session 返回 401，邮箱能力与 Web client-policy 仍开启，原测试身份不再自动注入；不改用户数据。既有 backend auth/product-auth 回归 18 项、本地 Web 手机/窄屏/桌面登录与注册恢复回归 6 项通过。Vercel 连接权限和浏览器控制仍阻止直接线上页面观测，真实邮件与跨站 Cookie 未签收。此记录更新下方早期候选与等待部署的历史状态；详细发布证据见 `docs/web-h5-release.md`。

2026-11-29，工作分支 `feat_web_android`，本地候选。任务保持 `in_progress`，未提交、未 push、未部署；TEST/生产未执行新迁移，邮箱/OIDC/Web 新单默认关闭。以下结果来自本地源码与虚构 fixture，不代表 AC1–AC5 已全部签收。

2026-11-29 用户在提交/推送及 TEST 验收授权问题中明确选择「先保留本地改动」。本轮只交付当前工作区，不提交、push、创建 PR 或进行远端迁移/部署；后续外部发布步骤需新的明确授权。现有检查结果保留，任务不因本地候选通过而标记完成。

随后用户要求开始处理独立 Vercel Web 项目部署。只读连接核对发现当前 Vercel 仅可见团队 `wanghangcheng's projects`，其项目列表只有 `infra-docs`；用户明确要求换另一个 Vercel。尚未在该团队创建项目、设置变量或部署，等待目标账号连接后核对团队再继续。Railway development API 域名已重新只读核对，仍沿用现有服务。该启动指令不等于生产数据库迁移或生产发布批准。

## 已落地

- 同包独立 Vite Web 构建，懒加载既有页面及动态参数；保留 Next Mini App。构建边界阻止 Next/TG SDK 运行时混入 Web，复用统一导航、主题、聊天、创作与个人中心。
- 邮箱注册、验证码验证、登录、重发、找回和重置；产品 Auth 来源标记及 Admin/保留邮箱隔离。Secure HttpOnly Cookie、精确 Origin、混合凭据拒绝、恢复栅栏、有限会话和定时清理。
- Telegram 原 initData 验签确认后进入原首页。浏览器匿名转登录页；失效 Telegram 不展示私人 readers 或邮箱登录。Web OIDC 的 PKCE/state/nonce/JWT/profile.id 验证及原 UUID 映射已实现，真实同源验收前关闭。
- 通用接口接可信 UUID；入群/邀请/Bot 证据保留 Telegram 身份要求。Cookie REST 与 SSE、浏览器下载、Web 支付返回 preset、所属订单恢复路径、切号后新文档及跨标签退出已接入。
- 两份扩展迁移及 registry/ACL/生命周期、部署示例、Railway preserve 和独立 `vercel.web.json` 已同步。`.nvmrc` 和 Docker 配方统一 Node 22。

## 已通过的本地检查

- `pnpm -r typecheck`：全部 workspace 消费者通过。
- Shared：29 文件、422 项；Frontend：85 文件、1016 项；Backend：198 文件、2196 项。后端全量命令为 `pnpm --filter @miniapp/backend exec vitest run --exclude '**/*.integration.test.ts' --maxWorkers=4 --testTimeout=20000`，不包含真库集成。
- Cookie 损坏/重复及 TG 证据资格断言，`pnpm --filter @miniapp/backend exec vitest run src/features/product-auth --maxWorkers=2`：4 文件、34 项通过；匿名目录/守卫定向 39 项通过，均已包含在最终后端全量结果。
- `pnpm --filter @miniapp/shared test:auth-migration`：在 PGlite PostgreSQL 17.5 执行两份原 migration 与对应 SQL 测试，验证身份唯一、邮箱零 TG 赠送、旧 TG 连续性、恢复版本、吊销、会话上限、state 重放、清理和 ACL。没有多连接锁竞争证据。
- Mini App Next 连续两次生产构建通过，第二次构建前发现 standalone 的 112 个链接全部指向产物外；包装器安全移除旧产物后依赖包哨兵仍存在，随后的 Web Vite 构建通过。Admin 生产构建通过。Web 包含运行时依赖边界检查，HLS 懒加载块仍有体积提示；现有 Next img/hook 与 Tailwind/Browserslist 提示未扩大为新豁免。根因及预防见 research/reliability-review.md。
- `pnpm test:ui:web`：390px、320px、1440px 全部 15 项通过（含截图）。覆盖匿名直链、错误登录重试、登录后回原页、跨标签退出、失效 TG、A→B→A 背景隔离、验证/重置表单与外站 returnTo 拒绝。人工查看桌面登录与窄屏个人中心截图后，补充余额不被说明文字挤成省略号的换行适配，并复跑三端登录流程。
- Web 390px 既有业务分组 81 项通过。320px/1440px 扩大回归 164 项中初跑 159 项通过；5 个桌面失败来自触屏/居中宽度/首屏容量假设，调整为对应设备的相同业务断言后，4 项定向复验和剩余公共目录场景复验通过。
- 角色创作/心愿/新人/账户扩大回归：390px/1440px 初跑 72 项中 68 项通过；4 个 onboarding 场景的旧 local-browser seed 改为已确认 fixture 账号作用域后，4 项定向复验全通过。320px 对应的 35 项全通过。包含审核拒绝/格式错误、发布丢响应、润色停止/刷新恢复、草稿冲突恢复、心愿重试、账号背景隔离。
- `pnpm test:ui --grep 'Telegram原生返回|@startup' --project android`：13 项通过，包括无 JS 公开框架、原生 ready、原生返回层级、首页 rewrite、History 受限恢复与原支付入口。剧场断言与现行退役占位页一致，不重开旧播放功能。
- `pnpm test:ui:fixtures`：12 项通过。`lint:imports`、`lint:legacy`、`lint:migrations`、`lint:complexity`、`lint:backend-logging`、`logging:validate` 和本任务日志规划门禁通过。复杂度基线收紧到 17 文件/72 函数；DB 契约检查只有 6 条既有 20261118 警告。
- Windows `pnpm lint:imports` 原脚本的引号传参失败；使用 Node spawn 将相同 ESLint 参数逐项传入后通过，未改变规则。
- `vercel.web.json` 属性通过官方 Vercel JSON schema 校验（其当前混合 meta-schema 按 draft-07 语义校验），Railway IaC 语法及全部 WEB\_\* preserve 覆盖通过；没有应用远端配置。
- `pnpm install --frozen-lockfile --force` 通过。Next 14 Windows junction 清理缺陷曾删掉依赖，现已用固定路径的 Node rm 构建前清理修复并通过连续构建，不再以重装依赖作为最终修复。

## 真实环境与剩余门禁

- W0/AC2：Supabase MCP 缺 link_id、CLI 无访问 token；随后通过本地明确的 TEST 连接与强制 READ ONLY 事务只读核对了前置 catalog，详见 research/test-auth-catalog.md（直连证据，不标作 MCP 的 TEST-DB）。只读 Railway 项目/环境/域名显示 development API 地址存在，但没有确认独立 Web 同站 HTTPS 域和受控邮箱。未修改远端变量或部署。
- 静态 consumer 检查：`ST_cs_platform/packages/server/src/domain/users.ts` 的 `tg_id` 为 nullable，客服 App 路径按 UUID，Bot 转发对空 TG ID 显式跳过。TEST catalog 中 cs_feed 身份/资料视图按 UUID，不滤除 null tg_id，未引入邮箱或 Auth subject；仍需 Admin、analytics、迁移后权限和一次账务验证。
- W1/AC2：真实 SMTP/OTP 模板与 Admin 邮件互不影响；两个邮箱与两个 TG 账号的双向资源越权、两个 TG 双端同 UUID、恢复并发/未知结果、多连接建号锁竞争、迁移 shape/锁/容量和按日对账尚未完成。
- W2/W4/AC1/AC3：相同 fixture 自动化已覆盖大量原流程，不能替代全部 27 路由关键动作、两种身份、真实 Android/iOS 系统键盘、Safari 媒体/上传/保存、Telegram 入群/Bot 写权限与延迟恢复。剧场退役按当前产品事实记录。
- W3/AC4：TTZF 每个实际启用渠道、充值/VIP、真实回跳/取消/延迟/错账户、通知与 Worker 并发一次履约未取证；Web 新单保持关闭。
- W5/AC5：Node 22 Docker 镜像构建/Prisma/健康检查、独立 Web 托管直链/缓存/404、同站 Cookie、真实 SSE 分块、受控灰度、回滚演练及生产发布未完成。本机无 Docker。
- Android/iOS 页面/API P95 基线仍为 `null`；按 task.json 既定真实来源、首日/七日和样本门槛验收。没有用 fixture 补零或推算生产 P95。

## 下一轮可执行顺序

1. 确认独立 TEST Web/API 同站 HTTPS 域、受控测试邮箱与连接目标；密钥留部署环境，不进对话或文档。
2. 当前迁移只在工作区，需先依仓库规则取得提交/push 的明确授权，远端 workflow 才能读取本次文件。按现有单文件迁移 workflow 先逐份 TEST preflight、执行和 shape/ACL/账务复核，再发兼容 Backend、Node 22 镜像和关闭开关的 Web 候选。
3. 先邮箱/Admin、再 TG OIDC 双账号、再四账号资源隔离、真实 SSE 与每渠道支付。对应证据合格后才打开各开关。
4. 延续现有 `packages/ui-tests` 固定流程；较大 Web 流程已纳入 `@web-auth`，建议继续补真实验收发现的账号切换、键盘/媒体与支付失败恢复状态，不另建临时脚本。
5. 完成 AC1–AC5 后再签收任务并准备生产差异审批；当前不得标记完成。

## 2026-11-29 邮箱三入口本地验收

用户确认继续使用resend.dev测试发件人。本轮未提交/推送/部署、未执行SQL、未新增或改写Railway变量、未发送真实验收邮件，也未提前同步新版远端模板。

根因证据：确认TEST项目后，用管理API只读核对Auth SMTP为Resend、发送间隔60秒、每小时30封；12:23–12:27 UTC Auth错误日志出现SMTP550，明确是测试域不允许给账号自身以外的收件地址发送。Railway对应调用为上游500；重复注册则上游email_exists422，但旧业务分支返回成功未发信。只记录类别，不保留邮箱/主体/原始日志。

已实现注册、登录、忘记密码三个入口；register/forgot三行单页验证后提交。新增shared code/registration DTO与兼容API；随机暂存密码只在signup OTP通过后替换，复用凭据互斥/版本与旧会话吊销。OTP失败不改密，改密或栅栏结果未知提示支持核实并保持保护。邮箱摘要有界60秒冷却，未知发送不成功且不立刻再发；既有Admin/TG边界及旧API保留。新版confirmation/recovery邮件链接register/forgot、说明用途步骤，其他消费者的ConfirmationURL不变。

验证结果：

- shared：29文件、422测试通过。
- Backend全量：198文件、2216测试通过（两项后续安全用例加入前）；最终product-auth专项4文件、56测试通过。全量用vitest run --exclude '\*_/_.integration.test.ts' --testTimeout=15000 --maxWorkers=2。默认5秒下聊天route动态import曾超时并连带mock串扰，隔离5秒仍有首用导入超时；调测试超时并限制并行后完整通过，未改产品超时/旧测试或跳过用例。
- Frontend：85文件、1016测试通过（--maxWorkers=2）。首次与构建并行时Grafana真实SDK导入一项5秒超时，单文件38测试和限制并发后的全量均通过。
- pnpm -r typecheck全仓通过；后续Backend改密失败路径调整单独重跑Backend typecheck。
- pnpm test:ui:web：18/18，320/390/1440三宽度。覆盖三行表单、60→1→可重发、错码修正提交、注册及改密终态、发送失败无成功提示且可重试、旧URL、安全returnTo、登录/退出/跨标签/账号缓存和失效TG。已人工查看320注册和1440找回截图，主操作无横向裁切。
- node --test ops/auth-email/sync.test.mjs：13/13，45种离线邮件布局检查；--preview生成新版预览。
- Web build和Mini App build通过，frontend lint通过（仅既有图片/hooks警告），日志guard通过437文件，complexity通过（原17文件/72函数基线警告），规划logging gate与git diff --check通过。新文件独立检查不超过500行，单函数不超过120行。
- pnpm lint:imports脚本在Windows丢失--rule参数花括号引号，原命令退出2；以Node spawnSync参数数组执行同一eslint参数检查通过，未更改仓库脚本。
- pnpm install --offline --frozen-lockfile --ignore-scripts通过。新增react-hook-form固定7.92.0，lock仅新增所需条目，不升级其他依赖。变更文件私密凭据匹配扫描0项。

构建副作用：本次Mini App构建用PowerShell空环境变量时未能阻止Next从.env.local加载Sentry上传配置，现有构建钩子上传了sourcemap至现有release；没有发布应用。后续需在Node父进程显式设置process.env.SENTRY_AUTH_TOKEN为空字符串再导入build-miniapp.mjs，避免PowerShell把空值变量删除。

未签收：真实验证码收件（当前测试域限制）、真实OTP和密码登录端到端、Vercel与Railway跨站Cookie、真实Android/iOS键盘和P95。发布顺序仍为兼容Backend→模板diff/apply/readback→Web，无数据库迁移或新增环境变量。全部原功能首发门禁继续适用。

### 最终补充：发送未知与自定义域名

发送上游5xx、网络失败归为AUTH_EMAIL_UNCONFIRMED，保留60秒冷却，前端显示错误及倒计时，不报成功。最新product-auth为56测试通过，Web固定回归21/21（含三个宽度的未知结果恢复）。此前18/18为新增此场景前的结果。

域名用户指定stmini.new.tg，DNS平台DNSHe。已准备ops/env/auth-email.custom-domain.env.example，使用现有私密文件和该覆盖文件执行TEST --plan成功，未apply。Railway pr-1273已新增api.stmini.new.tg:8080并list_domains回读；待DNS记录和TLS，真实返回记录写入忽略产物output/auth-email/custom-domain-dns.json。原公共域仍保留，Origin/API/SMTP变量尚未切换。

未完成的外部操作：DNSHe写入（无浏览器/凭据）、Resend域名添加/Verified（现有Key仅发信）、Vercel主站绑定（目标team权限403，授权入口用ID和slug均404）。已向用户请求恢复浏览器并登录目标账号。连接Cloudflare未找到相关zone，未写Cloudflare。当前网络DNS查询不可达，不当作域名无解析证据。

### 启用用户确认已验证的Resend发件域

用户确认Resend已验证。已最小化PATCH TEST Auth smtp_admin_email到noreply@stmini.new.tg，回读一致，所有模板/主题、Site URL/allowlist和确认开关未改变；未读出/更换SMTP secret，未发真实邮件。私密.env已同步，Railway pr-1273对应变量已保存，skipDeploys=true且非staged；配置镜像等下次部署载入，不影响Auth SMTP即时使用新发件人。原发送Key只有sending权限，不能独立查询域验证状态。

网站诊断：HTTP stmini.new.tg返回Vercel404，x-vercel-error为DEPLOYMENT_NOT_FOUND；HTTPS本机ECONNRESET，公共DNS查询超时。该证据说明HTTP到达Vercel但尚未正常路由到部署，不能仅据此断定TLS或DNS的唯一原因。目标Vercel团队API继续403，无写入。暂不将邮件回跳切到尚不可用新站。

## 2026-11-29 注册验证码线上缺失修复

直接发布远端已存在的88f841e3，无产品代码修改。Vercel dpl_CndiFofaGzpsoKzizE3wc7XLpU2D READY，主站别名已切换。TEST Backend两个新端点空body均400；SMTP官方Resend、465端口、发件人noreply@stmini.new.tg、60秒频控均回读确认。现有工具plan→apply→readback同步13模板、新Site URL与保留的旧/Admin白名单。未发送邮件、创建账号、提交/push或迁移。

验证：全仓typecheck、Web build、Web固定UI21/21、email.test30/30、邮件工具13/13通过；320px截图已查看。线上资源确认验证码输入/发送/倒计时，旧文案消失且API为同站地址；三入口200、缺失资源/API404、匿名session401及精确CORS正确。浏览器连接超时，未声称线上交互或真实邮件通过。真实收件、OTP登录、Cookie完整流程与Android/iOS P95仍待独立验收；原任务仍in_progress。

根因类别C（变更传播遗漏）及E（隐含假设）：原域名/API部署刻意复用5f7b2b03，所以新表单即使在分支且Backend在线也不会自动出现在独立Web。此前检查域名、API和健康并不足以证明功能源码已上线。复用既有流程无需再造表单或邮件SDK；注册及找回共享组件，两者一并核验。预防项已写Frontend部署spec：发布核对精确SHA、线上auth chunk、同站API及Backend→模板→Web顺序，真实邮件另行验收。本次详细部署与恢复证据见docs/web-h5-release.md。
