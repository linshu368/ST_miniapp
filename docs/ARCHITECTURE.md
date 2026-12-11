# ST_miniAPP 架构说明

2026-12-11 支付通道允许同时关闭（本地候选）：运营配置 `miniapp_payment_plans.payment_channels` 不再要求至少开启一个通道。数据库校验在 `admin.validate_payment_plans_config`（迁移 `20261211_payment_channels_allow_all_closed.sql`，未远端执行），应用校验在 shared `PaymentChannelsConfigSchema`。全关后充值页和 VIP 页不提供支付方式，创建订单会被拒绝；已有订单查询不变。先发后端再发布全关配置，否则旧后端会把套餐接口判为无效。

2026-11-29 注册表单发布补充：独立Web已部署 `88f841e3`（`dpl_CndiFofaGzpsoKzizE3wc7XLpU2D`），覆盖下文仅部署旧源码的历史状态。注册/找回单页验证码与60秒重发已进入线上资源；Backend兼容端点已在线。TEST Auth保持官方Resend SMTP，由现有工具同步13模板、Site URL至新站根并保留旧/Admin白名单。真实收件、OTP及账号Cookie未签收，见 [发布记录](web-h5-release.md#注册验证码表单发布2026-11-29)。

2026-11-29 同站域名完成状态：浏览器stmini.new.tg → API api.stmini.new.tg → 原Railway pr-1273；API由Railway托管TLS，域名所有权与证书实测均通过。Web部署dpl_8udFLWwfN9ywHYTQurkBqb9y1B5R复用原5f7b2b03源码，仅切公开API构建变量，不包含本地后续功能。匿名会话/CORS与预检已验证，真实账号Cookie及业务流程仍待验收，见 [运行说明](web-h5-release.md#stmininewtg-自定义域名候选)。

2026-11-29 自定义域名状态补充：stmini.new.tg 已通过 Vercel 验证；Railway pr-1273 的 FRONTEND_URL/WEB_ORIGIN 已切至该精确 Origin，产品来源过渡保留旧 Vercel Origin。部署后新 Origin 的匿名会话401、capabilities200、预检204及未授权来源403均已验证。api.stmini.new.tg DNS由用户配置；前端仍用Railway公共域，Cookie同站链路未完成，不视作真实登录验收，详见 [运行说明](web-h5-release.md#stmininewtg-自定义域名候选)。

2026-11-29 发件域更新：用户确认Resend域名已验证后，TEST Auth的smtp_admin_email已切为noreply@stmini.new.tg并回读一致；SMTP凭据、13类模板、Site URL和回跳白名单保持。Railway pr-1273的RESEND_FROM_EMAIL镜像已保存，skipDeploys=true，下次部署载入；实际发信由Supabase SMTP即时使用新配置。未发送真实验收邮件。stmini.new.tg的HTTP返回Vercel DEPLOYMENT_NOT_FOUND，主站绑定仍未完成，邮件回跳继续保留现有Vercel根地址。

2026-11-29 邮箱三入口本地更新：Frontend 使用 RHF 与 shared Zod 校验，在注册/找回单页完成邮箱、密码和 OTP。新增兼容 code 与 register/confirm API，发码只暂存随机密码的未验证 Auth 主体；OTP通过后复用既有凭据版本与恢复栅栏设置最终密码，无新增数据库对象。服务端有界邮箱摘要冷却与 Supabase 60秒 SMTP 频控共同防重发，发送拒绝不再返回成功，无自动重试。Admin/TG和旧API保留。TEST SMTP 550已确认是resend.dev收件人限制；真实邮件与跨站Cookie仍需单独验收，本轮尚未部署。见 [运行说明](web-h5-release.md#邮箱三入口流程2026-11-29)。

2026-11-29 Resend 邮件接入：Supabase Auth 仍负责 OTP、账号验证与恢复，由其自定义 SMTP 通过 Resend 投递；Backend 不新增 OTP 或 Resend SDK。ops/auth-email 的固定文案/邮件外壳与 TEST 同步工具管理 13 类主题/正文，私密环境提供 RESEND_FROM_EMAIL 和发信凭据，Supabase 账号管理 token 不进入业务进程。Railway 主 API 仅按用户要求保存三项 Resend 运维配置镜像，IaC preserve 同步登记；变更镜像后须同步 Auth 配置，不在应用启动时执行管理写入。TEST 远端 SMTP/模板已回读一致、SMTP AUTH 235 且 TLS 校验通过；resend.dev 仍是用户选择的自收件测试限制，真实邮件和正式域名验收未完成。见 [接入说明](../ops/auth-email/README.md)。

2026-11-29 邮件认证更新：Backend product-auth 显式回跳修复已随 `b1d26558` 部署 TEST `pr-1273`，远端 Auth 回跳策略已实测返回 Web 根地址；Supabase 的 Site URL/allowlist 仍是独立部署配置。最新发信上游 429，在本地将发信频率/额度限制保留为现有 RATE_LIMITED，其他错误仍为 503，无自动重试或新增外呼；此后续错误提示补丁尚未发布。SMTP 类型及具体限额不可从 Railway 变量或本地 config.toml 推定，参见 [运行说明](web-h5-release.md)。

2026-11-29 TEST 配置更新：Railway `pr-1273` 已同步独立 Web 的 Origin、认证/支付回跳及状态加密配置，并按用户要求开启邮箱认证；最新部署 SUCCESS、单副本在线，capabilities 返回 email=true、telegram=false。TEST 认证表和邮箱 RPC 已只读确认存在，本轮未执行迁移；SMTP、跨站 Cookie 和真实登录尚未验收。以下本地候选及首次部署关闭开关的描述保留为历史记录，当前证据见 [运行说明](web-h5-release.md)。

2026-11-29 远端状态补充：独立 Vercel `st-miniapp-web` 已以 Node 22 构建提交 `5f7b2b03`，浏览器 API 指向 Railway `pr-1273`。Web 静态部署已 READY，页面路由和缓存由独立项目 Routing Rules 配置；原 Mini App 项目未修改。认证开关、同站 Cookie、迁移及真实业务验收仍不能由静态部署结果推定完成，详见 [部署记录](web-h5-release.md#2026-11-29-独立-web-测试部署)。

2026-11-29 Web/H5 本地候选：Frontend 增加 Vite 浏览器装配并复用既有页面，Next Mini App 的公开启动壳及原 initData 验签保留。Backend 增加独立产品 Cookie、邮箱 Auth subject 映射、TG OIDC 原 UUID 映射和公开端策略；普通业务按 UUID，TG 证据接口单独限制。独立静态 Web 使用 `vercel.web.json`，Node 22 配方及 Railway Web 变量声明已同步但未远端应用。两份 app_core 兼容迁移、支付 preset、默认关闭的功能和未签收发布证据见 [运行说明](web-h5-release.md)。新增身份不代表 TEST/生产已迁移或已开放。

2026-11-26 Relay schema guard 修正（本地候选）：两份 11-24 SQL 与原验证脚本统一要求当前 `analytics`，移除旧布局回退，运行时代码与数据库形状不变。Supabase MCP 分别确认生产/TEST 已有 relay 扩展且旧 schema 已删除；本轮未执行远端 SQL，已执行迁移不可因 CI 修复重跑或覆盖 checksum。见[运行说明](relay-providers.md#迁移验证与恢复)。

2026-11-25 聊天详情与恢复拆分（本地候选）：聊天首屏取最近 3 轮，向上查看时才翻旧页。详情不再等待流式恢复，既有后台任务收口并通过原详情轮询更新。见[读取和恢复说明](chat-history-first-entry.md#2026-11-25-详情与同步恢复拆分)。

2026-11-25 聊天入口优化（本地候选）：有界路由预热和loading、当前会话历史就绪后放行次要请求、复用账号/会话角色缓存、同visit导航分段。私有历史策略和服务端恢复保持；本次未发布，按用户要求不做本地UI测试，见[缓存与验收说明](chat-history-first-entry.md#2026-11-25-聊天路由与客户端缓存本地候选)。11-23基础优化已在本轮线上c046f213观测到，旧未部署标注属于当时记录。

2026-11-24 OneXModel 配置修复（仓库候选）：按用户要求，调用、管理凭证与可选代理统一使用 `ONEXM_*`，不保留旧前缀回退；复用现有 registry/runtime 和适配层，Docker 启动入口保持原样。生产目录缺 Key 已由关联日志确认；API 与余额 worker 的 Railway 变量须同步改名并部署对应代码，尚未远端修改或验收。见[运行说明](relay-providers.md)。

2026-11-24 本地候选：Packy / OneXModel 通过已预留的 provider registry/runtime/directory 接入现有 generation 出口，复用 `ops.llm_calls` 与 `ops.llm_cost_jobs`、Admin 发布/CLI 和余额 worker。TEST 已确认使用 `analytics`，两份 SQL 已按当前函数原文修正并本地验证；目录增加明确非聊天模态否决，避免将协议兼容的生图型号列入聊天。两家指定模型均通过真实流式调用，发布与验证边界见[接入说明](relay-providers.md)。

2026-11-23 本地候选：聊天预检的权威准入移到已有开轮登记事务，billing.usage_charges保存通用/专项预留；统一扣款消费自身并保护其他预留。余额不足由扣费RPC原子记永久失败和零实扣，统一insufficient_balance，充值不得重开；stale部分索引和发布边界见[运行说明](chat-sync-wallet-safety.md)。未远端迁移或部署。

2026-11-23 交互补齐候选：Frontend通过既有QueryClient的模型/偏好mutationKey协调提交与发送，未保存草稿不阻塞对话；模型成功后确认选中态，取消的旧目录请求不持久化。语音组合hook按会话隔离读取状态，未确认时不生成，错误只重试GET，已有音频保持播放。历史接口与服务端权威配置/计费规则不变，无新HTTP/RPC/数据库对象；说明见[历史与交互运行说明](chat-history-first-entry.md)。

2026-11-23 本地候选：聊天详情采用原接口的最小必要并行读取，不新增聚合RPC；首屏最近10轮，保留旧页与版本去重，服务端8秒/客户端逻辑GET 10秒截止。stale streaming按created_at/id单批最多50行循环扫描，不再限定24小时；其他结算/元数据来源保留原24小时窗口，GET同步恢复保留。真实Pino输出固定用途、阶段和失败原因；容量与线上P95待验证，见[运行说明](chat-history-first-entry.md)。

2026-11-20 剧情记忆本地候选：`compress-job.ts` 负责分块提交，`compress-chunk.ts` 负责最多三次主校验/精简，`compression-attempt.ts` 汇总安全字数/限制/结果；调用仍在 generation。worker 每轮最多处理三条，但只在上一条收尾后领取下一条；部分提交后失败保留真实覆盖进度，finish 未知或 lease_lost 不报成功。无 SQL/公共 API/UI 变化；现有 retry_guard 各环境执行状态仍需独立核验，详见[运行说明](story-memory-compression.md)。

2026-11-19 本地候选：会话读取只识别自身连接关闭的确切取消，真实身份/数据库失败保留；角色编辑从授权详情取得owner并等待本地草稿，工程口径为creator_draft_ready_v2。影像feed保持共享query key，视频交付每轮最多4块、逐块fence、20秒后不再起新块及30秒有界停止，取源/创建/在途调用仍沿原超时，未知外部写结果保留保护。Providers将设置同步器移至现有后台chunk，无新增数据/API/配置契约；发布与验证见[第二轮说明](mobile-performance-round2.md)。

2026-11-18 视频提示词5000字（本地候选）：shared请求上限与工作室输入同步为5000，图片入口仍2000；media_plaza.image_plaza_messages的content CHECK扩为1–5000，不改计费、权限或历史正文。先迁移后发布消费者，远端尚未执行，见[运行手册](video-plaza-stream.md#视频提示词5000字)。

2026-11-18 影像广场本地候选：推荐通过media_plaza.image_plaza_feed_scores派生排名及revision游标统一图片/视频模型均衡，旧works.initial_feed_order保留兼容；最新独立按分享时间。Frontend固定两列、短列稳定追加，活动视频复用HLS/ABR并镜像Sentry/Faro真实帧与失败终态。新增迁移未远端执行，发布顺序、恢复和P95窗口见[运行说明](media-plaza-feed-ranking.md)。

2026-11-17 广场视频 TEST 修复：详情播放复用 Backend 的 DRAMA_STREAM 三项签名配置，Railway 预览环境必须单独配置；本地 `.env` 不随镜像发布。`pr-566` 已补齐五项 Stream 配置并验证12个已发布作品。视频预扣经 `billing.reserve_media_plaza_video → billing.apply_wallet_debit`，后者的完整重定义必须保留视频调用方的类型白名单；新守卫修复已在 TEST 生效（仓库账本未登记），只扩展该类型，现行专项优先和权限核验通过；后续真实任务被 Venice queue 的402拒绝。见 [运行手册](video-plaza-stream.md)。

2026-11-16 内容链候选：`/chats` 的公开摘要lookup仅订阅已有Query/持久快照，补缺详情在enrich/导航安静窗后以normal执行，按既有用户+session key短期内存复用。分组RPC只对自身取消期限或已知依赖超时返回503/folders_unavailable，未知编程/权限错误保留；groups和flat共用250ms可取消的可选summary预算。自动推荐open/resume总预算1500ms，手动刷新/撤回（包括兼容open）保持5000ms，UUID和viewer隔离不变。HTTP契约不新增字段，无SQL迁移；先兼容Backend再Frontend，生产验收与条件性D/E变更见 [实施说明](../.trellis/tasks/11-12-overnight-page-performance/content-path-optimization-2026-11-16.md)。

2026-11-16 MiniApp 冷启动专项（本地候选）：`/` 按 landing cookie 内部 rewrite 到已有静态 `/chats` 或 `/characters`，返回一个文档；Providers 根据实际路由树保持 SSR 框架一致，捕获 Telegram 启动上下文后用原生 History API 同步规范路径，再挂业务。可见会话列表第一页使用预留 critical 槽，分页维持 normal；groups 遥测独立于 conversation_detail，历史指标不能直接混比。未改变后端/鉴权/私人缓存，生产效果需发布后验证。见 [专项说明](../.trellis/tasks/11-12-overnight-page-performance/cold-start-optimization-2026-11-16.md)。

2026-11-16 日志目录集中（本地未部署）：Pino、Sentry/后台观测接线和规则统一位于 `platform/observability/`，旧 lib 入口仅重导出。规则唯一来源为目录内 alert-rules.json，配置中心只读取总开关/secret；不再读取 LOG_ALERT_RULES。sdk.ts 导出不触发应用启动的 factory/契约，框架、文件及通知渠道由项目装配，参见 [模块说明](../packages/backend/src/platform/observability/README.md)。

Railway 展示补充（本地未部署）：统一 Pino 出口由可注入纯展示工厂和项目中文词表生成首行；HTTP 注册模板/任务名随 ALS 继承，原事件码与告警匹配不变。探测和预检投影真实标量结果，不读取正文、不新增查询/重试。SDK 导出工厂，词表留在项目适配；不恢复原始错误消息或增加日志存储。

2026-11-16 本地日志补全：数据库转换保留 cause，安全出口继续去除原始消息；支付对账的执行及汇总位于同一轮次根上下文。大厅 Next.js 代理只透传有界请求 ID、回传受控链路头，并在自身部署 stdout 记录固定摘要，与 Backend Railway 日志按请求关联。无新增日志存储、SQL、业务重试或公开 API；详情见 [运行说明](backend-observability-runtime.md)。

2026-11-14 日志合并审计（本地未部署）：补齐媒体/影像对象、逐实体 worker、支付/群身份、增长/问卷事件及欢迎语 transport；共享与大厅专用 Prisma 复用同一观测扩展，pg lease 观测原连接/锁/清理调用，不新增 SQL/池或修改事务。字段和安全出口见 [运行时日志](backend-observability-runtime.md)。

本地候选（2026-11-14，未部署）：Backend `platform/observability` 统一上下文和基础事件，Railway 捕获 stdout；请求内补充已验证用户及角色/创作/短剧/单集/会话关联，business_module 与技术 module 分开。复用身份缓存和已有业务记录，不新增查库；新增身份不进入 Sentry/告警/指标标签。日志告警默认关闭，开启后按配置直接通知，无新增存储/outbox。原支付告警与可选工程 OTLP 保持独立。覆盖、兼容边界和发布验证见 [运行时日志](backend-observability-runtime.md)。

本地候选（2026-11-11，未部署）：聊天历史读取采用索引选轮次后加载小型展示投影；原 admission 事务维护精确身份/开场白，旧 writer 仅使投影失效，有限人工回填覆盖旧记录。原 prompt、账务、分支与上下文窗口语义保持不变。读写切换及恢复见 [聊天历史优化说明](chat-history-read-performance.md)，正式 TEST/生产覆盖与 Android/iOS 不退化验收仍是发布门槛。

> 本文档描述项目当前架构（2026-09-30 更新，基于 2026-08-12 自研引擎版重写）。
> **数据库落位（schema 归属、数据性质、新表新列、外部读者）以 [`docs/db/CONTRACT.md`](db/CONTRACT.md) 与 [`docs/db/registry.yaml`](db/registry.yaml) 为准**；本文数据库部分只留概要，冲突时以契约为准。ST 替换动机、归属地图原稿、099 割接剧本已移出工作区，取回方式见 §12。
>
> **状态口径**（每条能力都带标注，不标注即为 ✅）：
>
> | 标注 | 含义                    |
> | ---- | ----------------------- |
> | ✅   | 已落地并有测试/回归覆盖 |
> | ⏳   | 在建或待建              |
> | ❌   | 明确不做 / 已删除       |
>
> 当前进度：**自研引擎已全量上线，ST 链路（代码、schema、部署单元）已全部退场**；M5 自研聊天 UI、M6 切换（`chat_engine_mode` 开关已用完即删，083）均已交付；上下文截断已由按轮数泄洪（077）换成正文字数水位 + 会话长期记忆（20261110）。
> **Schema 划分一阶段已在生产落地**（2026-08-28 C3 割接完成，099 执行 9.4 秒、API 停机约 38 分钟）：原 `miniapp` schema 的 22 表 + 1 视图 + 24 函数已按归属域分布到 `app_core` / `miniapp_features` / `experience` / `billing` / `cs_platform`，`miniapp` 只剩空壳待批次 D 删除。
> **图片广场 M1 已在 TEST、Production 落地**（2026-10-27 用户确认）：8 张图片表和 3 个图片 RPC 已迁到第九域 `media_plaza` 并完成 PostgREST 暴露；后端直接访问新 schema，不保留旧路径兼容。
> 语音消息生成链路已上线（080）；按次计费首版（101/102）曾整体回退（PR #298，test 库用 104 清理），随后以 **105_voice_billing_atomic** 重做落地，由 `runtime_config.voice_billing_enabled` 开关控制（默认关，详见 §4.6）。
> 2026-09 新增两条增长链路：裂变邀请（105–109，`routes/invite.ts`）与官方社群入群奖励（108/109，`routes/community.ts`），发奖全部在数据库 RPC 内完成（见 §1 铁律 6）。
> 角色回复图片生成的代码与 test migration 已落地，但 `image_generation_enabled` 默认关闭；真实 DeepSeek/Grok、Telegram 真机及 production 发布尚未验收，不视为现网已开放。
> AI 回复后处理、Admin Demo 复现工作台和 TEST/PR 真机链路已完成验收；Production migration 与发布仍是独立门禁。

---

⏳ **2026-10-16 图片广场配置兼容修复（MIGRATION，未部署）**：`20261016_reconcile_image_plaza_managed_config_keys.sql` 将 Admin managed-key 入口包装为“当前白名单 OR 四个图片广场 key”，两表 CHECK 保留原表达式并接入修复后的入口。避免平台规则槽位静态名单覆盖图片广场 key；保留现有 validator、专用后处理边界、RLS 和业务行。TEST 保存/发布及 Production 均需独立门禁。

**2026-10-30 用户角色创作与11-02 AI审核**：`app_core.character_creations` 保存作者草稿、可见性和审核revision，`character_access_grants` 固定历史收藏/使用资格，`character_cover_assets` 保存私有持久封面身份。作者更新只改变卡片；`app_core.character_versions` 持有不可变内容，`experience.chat_sessions.character_version_id` 在第一条真实用户轮次写入事务内绑定，空会话不固定，分支继承。生成、换回复、角色附图和已聊详情读取相同版本，官方卡原行为保持。保存草稿不会覆盖已发布runtime。11-02 AI审核通过服务端已存draft_runtime后，以固定approved/reason结果及expected_revision提交CAS发布；拒绝/格式异常均不替换卡级已发布内容。历史待审已由项目所有者另行授权直接通过，新提交继续AI审核。审核正文由managed text key creator_character_review_prompt维护，JSON schema、严格解析、权限和结果字段由代码固定；固定验收使用模拟结果；Admin一级「角色卡审核」维护规则，独立试审API复用相同模型和硬编码协议，可使用未发布正文且不改配置或卡；旧人工待审页面、列表/详情/人工决定HTTP入口已退场，不再由运营逐卡审批。当前仅审核文字资料。本人创作、封面和润色通过独立鉴权API；展示DTO不包含私有system prompt。润色复用generation既有provider transport，独立于用户收费聊天，不写聊天历史；预设与背景由shared固定Markdown组合。

创作者收益复用真实文本扣费RPC：不可变计费快照携带作者和卡ID，`billing.character_creator_rewards` 以永久charge key去重，40%实扣经现有专项奖励入口到账，退款在同一事务回收；已花奖励记内部待抵扣，下次收益冲抵，不能阻止用户退款。作者自用折扣只给在大厅公开的卡（与 `can_discover_character` 同口径：ready+public+有已通过版本+上架未归档），6折，与现有VIP折扣取更优惠者，不叠加；私密卡无作者折扣，VIP照常（2026-12-09 起，原为不分公开私密8折）。判定在 `features/generation/creator-billing.ts` 的 `isCreatorSelfDiscount`，生成计费、模型目录显示价与付费钱包拦截共用；畅聊「仅限自创」只看作者身份。`/creation` 前端及运营审核页使用shared契约；角色创作已于10-30上线；本次AI审核的两份迁移与应用发布顺序见migrations/README；本地隔离验证不替代真实供应商验证，实际执行证据见对应任务。

## 1. 架构铁律（违反即拦截）

⏳ **2026-10-29 回复点赞（本地增量，未发布）**：`experience.chat_message_likes(session_id,message_id)` 保存会话主人对固定实际回复版本的点赞，分支不复制，重生成以新history ID独立反馈。`set_chat_message_like` 按归属/完成态验证并与开轮共用会话锁；显式布尔目标可幂等重试，写入不触发聊天统计或计费。角色社交查询通过 `experience.get_character_reply_like_counts` 批量读取角色回复总赞，加上原角色卡直接赞，返回大厅统一累计数量。`session_chat_history` 只末尾追加 `liked`，消息列表选择，模型上下文不选择；不额外为每条消息查询。受限RPC拥有写权，service只可读取新表，浏览器无直接数据库权限。迁移需先分支后点赞，恢复时可忽略个人点赞投影并保留数据。

短剧 CDN 对照复用正常 `/api/dramas/:id/play`：Telegram 鉴权与归属校验后，根据固定实验 HMAC 分配约 20% Bunny、80% Supabase；实验内去重键只在服务器日志中生成。生产／TEST 的源、目录、CDN 签名与缓存隔离；CDN 只获对象级短期源能力，不获项目密钥。两组同一播放器与策略，每次新播放／重试都确认当前路径，关闭后不能消费旧 Bunny 预取地址。起播、未缓冲快进和恢复链经 shared 白名单传到现有 Pino；超过 5 秒继续记录真实结果。接收接口保持不写分析库，seek 不混入 startup 工程统计，不新增表／迁移／实验平台。独立实验页面/API已移除。实现与发布步骤见 [生产对照操作说明](../ops/drama-cdn-rollout.md)；代码不代表生产已启用或每次 5 秒目标已达成。

离线数据运维补充：2026-10-19 的 Civitai seed TEST 导出最初复用 `experience.import_image_plaza_seed_work` 初始化目标作品；M1 后该 RPC 位于 `media_plaza`。该流程不迁移测试用户/点赞/账务，图片实体必须独立迁移。2026-10-20 新增离线 Storage 工具，固定 TEST → 本地 SHA-256 暂存 → production 仅新增上传/回读校验，有限并发且不覆盖冲突对象。该工具不改变运行时边界，不自动执行生产 SQL；实际完成状态以任务/report 为准。操作方法见 [seed 迁移说明](../ops/image-plaza-seed-migration.md)。

1. **对外数据形状先定义在 `packages/shared/`**，再写 handler。backend 不得在包内私定对外类型。
2. **每条路由注册上方必须有 `@frontend-ready: true|false — 原因`**，半成品要写出带业务含义的原因。
3. **应用包互不 import**：`frontend` / `backend` / `admin` 之间没有 import 关系，跨进程一律走 HTTP。根目录 `.eslintrc.json` 拦包名与相对路径；已退场包由 `pnpm lint:legacy` 拦截。
4. **DB 类型不进前端**：前端、运营台与内部 SPA 只消费 `shared/api/*` 契约，不接触数据库行类型。
5. **前端不在组件里 fetch**：服务端数据统一走 `frontend/src/lib/api/` 的 React Query hooks；跨组件状态用 Zustand，局部状态用 `useState`。
6. **生成与计费只有一个出口**：任何要调聊天 LLM 的路径都必须走 `backend/src/features/generation/`（**含实扣**：`settle.ts` 与 `sync-job.ts` 两条结算路径也都在这个模块里）。禁止在别处另起一套"转发 + 扣费 + 落库"，否则计费口径必然漂移。刻意例外包括语音写稿（`features/voice/`）：不同供应商、非流式、抽取任务、按次计费，理由写在 `voice-draft.ts` 与 `voice/billing.ts` 头注释里。 图片广场作品提示词翻译和标签分类也是独立的非流式辅助任务：统一位于 `generation/image-plaza-prompt-translate.ts` 与 `generation/image-plaza-tagging.ts`，不生成聊天回复、不读写聊天历史，也不进入用户聊天计费。legacy guard 仅按文件豁免这两个适配器及既有打标端点测试，不放开目录。
   同类纪律还有三条，一并由 CI 的 legacy guard 拦（见 §7.5）：`experience.chat_history` 只由 `ConversationHistoryRepository` 读写；支付到账只由 `PaymentSettlement.settlePaidOrder` 入账；OpenRouter 用量统计只由 `generation/openrouter-metadata.ts` 读取。
   **现行应用的星尘发放（注册 / 签到 / 运营赠送 / 邀请 / 社群）只发生在数据库 `SECURITY DEFINER` RPC 内**，且对应发奖 RPC 的「钱包 upsert + `bonus_credits` 加值 + `wallet_ledger` 记账」都收口在唯一入口 **`billing.grant_bonus_credits`**（`20260911_billing_grant_bonus_credits.sql`）；业务判定（配置、去重、上限、通知、审计）留在各 RPC。应用层只调 RPC、不做手动余额加减。CI 由 legacy guard `wallet-bonus-grant` 拦新迁移里再出现 `bonus_credits = bonus_credits + …`（见 §7.5）。充值入账（动 `main_credits` 与支付字段）是另一条已收口的路径，不走这个入口。发奖 RPC 的挂点：简介挂链接每日星尘在 `features/bio-link/`（`billing.grant_bio_link_reward`，2026-12-10）；社群入群在 `routes/community.ts`（webhook 自动 + 既有成员手动校验）。2026-12-10 起拉新奖励不再发星尘、改送邀请人免费畅聊（`features/growth/invite-rewards.ts` 两段式：`traffic.check_*` 只读判定 → 后端算邀请人畅聊顺延起点 → `traffic.grant_invite_reward` 锁关系复判、记台账、发畅聊），挂点为 `generation/settle.ts` 每轮结算后、`PaymentSettlement.settlePaidOrder` 入账后、`/api/invite/bind` 绑定成功后。
   签到自然日更新（本地实现，远端未执行）：`20261030_checkin_calendar_day.sql` 仅调整既有签到 RPC 的时间条件和 `next_claim_at`，按 Asia/Shanghai 每天 00:00 恢复，取得账户/会员锁后采集当前时间；奖励分档、发放事务和权限保持。Backend GET 使用 shared `getNextDailyCheckinAt`，Frontend 到期回读一次并复用前台恢复刷新。无新增表、cron、余额重置或旧事实回填。
7. **`runtime_config` 只有一个读取入口**：`backend/src/platform/runtime-config.ts`（表在 `app_core.runtime_config`）。模型目录、定价、平台规则模板都从这里取，不允许并行实现第二套读法。
8. **数据库按业务域 × 数据性质落位，规则见 `docs/db/CONTRACT.md`，每张表登记在 `docs/db/registry.yaml`**；**新表必须声明归属域**（迁移文件头部注释 `-- domain: xxx`）；**跨域访问只准走 RPC / repository / API**，不得直接 SELECT/JOIN 另一个域的表。允许的惯例：指向根实体（`users` / `characters`）的 FK；`analytics` 只读其他域，任何域不得反向读它。存量豁免（收口前不再新增同类）：
   - `experience.user_chat_stats`（用户累计轮次）由 experience 链路回写；
   - `features.lobby_ranking_scores` 由 lobby 定时任务直接聚合 `experience.chat_history`；
   - `experience.chat_history.llm_charge_id` 软引用 `billing.usage_charges`（旧扣费表与轮次计费列已在 6b-1c 收缩删除）；按编号回查由 `idx_chat_history_llm_charge_id` 非空部分索引支持，禁止在计费门禁扫描整张历史表。
   - `notifications.created_by` FK → `admin.admin_users`。
9. **迁移不随部署自动执行**：`packages/shared/migrations/*.sql` 由 GitHub Actions `Database Migration` 手动逐个触发；`mode=inspect` 只读互证，`mode=apply` 查账本、执行、记账在同一次调用里。执行状态在 `supabase_migrations.repo_migrations`（首次）和 `repo_migration_events`（含 `force_rerun` 历史）。2026-09-10 起新迁移命名 `YYYYMMDD_描述.sql`（CI 拦旧式编号）；历史存量存在重号（见 §7.4），**不要按序号推断内容**。改库只有仓库迁移一条路，禁止 Management API / Studio 直改。生产禁止跑 `104_rollback_voice_billing.sql`。
10. **TypeScript 严格模式，禁止 `any`**。

---

## 2. 架构总览

```
┌────────────────────────────────────────────────────────────────────────────────┐
│ 用户（Telegram Mini App WebView）              内部运营                          │
│ ┌──────────────────────────────────────┐ ┌──────────────────────────────────┐  │
│ │ packages/frontend  Next.js App Router │ │ admin                            │  │
│ │  (main) 大厅 / 聊天 / 创作 / 我的      │ │ 运营配置/角色卡/公告/发布历史     │  │
│ │  /chat/[characterId] 会话页（自研 UI） │ └──────────────────┬───────────────┘  │
│ │    ├ 消息区：SSE 流式 / markdown /     │                    │                  │
│ │    │ 重生成 / 语音气泡                 │                    │                  │
│ │    └ 工具箱：生成偏好 / 模型 / 语音 / 图片│                    │ Supabase         │
│ │  lib/api + React Query + Zustand      │                    │ session          │
│ └───────────────┬──────────────────────┘                    │                  │
└─────────────────┼───────────────────────────────────────────┼──────────────────┘
                  │ ① REST + SSE（X-Init-Data）                │ ④
                  ▼                                            ▼
        ┌──────────────────────────────────────────────────────────────────┐
        │ packages/backend（Fastify 5，Railway stminiapp）                  │
        │                                                                   │
        │  对话链路（核心）                                                  │
        │   routes/conversations.ts  /api/v1/conversations/*  REST + SSE    │
        │     └ features/conversations  编排：预建轮次 → 字数水位 →          │
        │         │                     组 prompt → 生成                    │
        │         ├ features/engine      prompt 组装（纯函数）              │
        │         └ features/generation  定档报价 → 余额预检 → 上游 → 落库  │
        │   routes/voice.ts  语音消息生成（features/voice，开关控计费）      │
        │   routes/images.ts 图片描述/异步出图（DB 租约 worker，默认关闭）   │
        │                                                                   │
        │  平台业务：characters / favorites / wallet / payment /          │
        │            settings / models / notifications / support            │
        │  运营与增长：/api/growth/miniapp-entry ·                           │
        │             /api/telegram/webhook · invite/* · community/*        │
        │  进程内任务：chat-history-sync（30s）· 大厅排序重算（24h）         │
        └──────┬──────────────────────────┬───────────────┬────────────────┘
               │ ③ Prisma + supabase-js   │ ② HTTPS(SSE)  │ ⑥ HTTPS
               ▼                          ▼               ▼
┌────────────────────────────────────┐ ┌──────────────┐ ┌──────────────────┐
│ Supabase（PostgreSQL + Storage）    │ │ OpenRouter   │ │ MiniMax TTS      │
│  九域布局（media_plaza M1 之后）：   │ │ （LLM 上游）  │ │ DeepSeek（写稿）  │
│  ├ app_core      用户/角色卡/配置   │ │ 平台真实 key │ │ （语音链路上游）  │
│  ├ experience    会话/chat_history/ │ │ 只在 backend │ └──────────────────┘
│  │               语音元数据          │ └──────────────┘
│  ├ billing       钱包/订单/计费/额度 │
│  ├ features 收藏/签到/通知/  │      ⑤ Telegram Bot webhook
│  │               通知/排序分         │      → /api/telegram/webhook
│  ├ cs_platform   旧回访/客服（已停用）│
│  ├ traffic  渠道归因         │  Railway 另有支付任务；development 另有提醒 Cron：
│  ├ analytics 看数视图        │   · payment-reconcile-cron（常驻对账）
│  ├ admin         运营台账号/审计     │   · payment-cron（*/5 过期任务）
│  ├ media_plaza   图片/视频广场       │   · vip-reminder-cron（仅 development）
│                                    │
│  └ miniapp       空壳（待删）        │
│  Storage: character-assets /        │
│           miniapp-chat-voice / images │
└────────────────────────────────────┘
```

### 链路编号

| 编号 | 方向                          | 用途                                                                                                 |
| ---- | ----------------------------- | ---------------------------------------------------------------------------------------------------- |
| ①    | frontend → backend（HTTP/SSE) | 全部业务 REST；对话发消息与重生成是 `text/event-stream`                                              |
| ②    | backend → 模型平台            | OpenRouter / Venice / Surplus Intelligence，统一走 features/generation；真实 key 只在 backend 进程内 |
| ③    | backend ⇆ Supabase            | Prisma（`app_core` / `features` / `billing`）+ supabase-js 按域客户端（RPC / 其余 schema）           |
| ④    | admin → backend               | 运营台 REST；admin 走 Supabase 会话                                                                  |
| ⑤    | Telegram → backend            | Bot `/start` 归因；其余私聊消息（文字 / 图片）转发给独立客服服务（`CS_SERVICE_URL`）                 |
| ⑥    | backend → MiniMax / DeepSeek  | 语音链路：DeepSeek 写台词稿，MiniMax 合成音频落 Storage                                              |

---

## 3. 包清单

支付上游主动探测由独立 `stminiapp-payment-availability-probe` Cron 承载（本地实现，部署/启用单独验收）。每半小时复用 TTZF 网关创建 1 元待付单后丢弃，不经过用户充值用例、订单仓库或对账。`PAYMENT_PROBE_ENABLED` 环境变量默认关闭；结果交给 `features/payment/availability/strategies/index.ts` 组合的一个或多个策略，默认策略通过原有 AlertPublisher/outbox 发布，原 `payment-alert-monitor` 负责飞书投递。新规则精确允许 P1/恢复，旧规则保持；无新数据库对象或公开 API。配置、故障边界与新增策略步骤见 [支付探测说明](payment-availability-probe.md)。

支付查单兼容性：TTZF 成功响应可能返回 `pid: null` 或省略 pid，后端仅在非空时核对应用 ID；查单请求仍携带 pid/key，签名通知仍要求 pid。查单的订单号、渠道、交易号及精确金额校验继续生效，主动查单和对账 Worker 复用同一修复；无需数据库迁移。

调用前准备减负候选（2026-10-30）：conversation owner复用单轮用户设置、平台规则和目录快照，execute使用同一冻结计费上下文，VIP与配置读取并行。既有experience.begin_chat_generation_observation扩展可选charge_id/history，初次原子持久化身份、最终原子冻结prompt/报价，原5次往返变2次；不新增表/任务/扫描。兼容migration先于backend发布，尚未生产验收。关键身份不能改为后台保存，超时免扣、停止、额度释放及一次结算边界保持原语义，详见docs/first-token-fallback.md。

### 3.1 契约层

`shared/src/api/` 包含 `envelope`（统一响应包络）、`characters`、`favorites`、**`conversations`**（含 SSE）、**`text-postprocess`**（草稿、发布、版本快照与诊断）、**`voice`**、**`images`**（配置、中文描述、attempt 与会话聚合）、`models`、`settings`、`wallet`、`payment`（含 `PaymentSettlementSource`）、`notifications`、`support`、`growth`（仅入口归因）、`invite`（裂变邀请）、`community`（官方社群奖励）、`health`、`lobby-pinned-characters`、`lobby-ranking-params`、`word-count-tiers`。

> ST 时代的 `chats` / `st-session` / `simulation` 契约已随 ST 清理删除。曾计划的独立 `api-contract` 包不建 ❌，职责留在 `shared/api`。
> `db-types` 包（Supabase schema 镜像）已随 ST 清理整包删除 ❌；`batch-lab` 内部调试包已退场 ❌，当前 `packages/` 有 5 个包。

### 3.2 应用层

| 包               | 职责                                                                                                                                                                                             | dev 端口 | 部署                    |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------- | ----------------------- |
| `frontend`       | Next.js 14 App Router：大厅 / 会话页（自研聊天 UI）/ 充值 / 消息中心；React Query + Zustand；Telegram Mini App SDK                                                                               | 3000     | Vercel                  |
| `backend`        | Fastify 5：对话 REST + SSE、prompt 引擎、生成与计费出口、语音生成、平台业务 REST、客服代理 / 归因 / Bot webhook                                                                                  | 3001     | Railway（容器内 :8080） |
| `admin`          | 运营后台网页：按 7 组菜单管理运营配置（模型与计费 / 对话与回复 / 角色与大厅 / 充值与会员 / 用户增长 / 图片）、角色卡与上架布局、公告、邀请海报与邀请明细、发布历史。Vite + React + AntD + Refine | 3003     | Vercel                  |
| `admin-client`   | 运营后台网页与 CLI 共用的纯 TS 库：managed config 注册表与 zod 校验、菜单分组 `ADMIN_MENU_GROUPS`、Admin RPC / `/api/admin/*` 调用；不含 UI、不读环境变量                                        | —        | 随消费者构建            |
| `admin-cli`      | 生产运营平台命令行（`pnpm admin`）：本人账号登录，经后端 Supabase 代理调用与网页相同的 RPC；写操作需确认（`--yes`），`--json` 稳定输出供 AI 助手使用                                             | —        | 随仓库分发，本地运行    |
| `reply-renderer` | Frontend/Admin 共用的安全回复渲染：Markdown、受限 HTML/CSS、状态折叠与可信 choice；不读 API/数据库、不编译 source。React 源码包                                                                  | —        | 随消费者构建            |

### 3.3 依赖方向（强制）

```
契约层：
  shared ──► 可被任意应用包 import

应用层：
  frontend     ──► shared
  backend      ──► shared, prisma-client, supabase-js
  admin        ──► shared, admin-client
  admin-cli    ──► shared, admin-client
  admin-client ──► shared, supabase-js
  frontend/admin ──► reply-renderer ──► shared

禁止：
  ✗ 应用包 → 应用包（跨进程一律 HTTP）
  ✗ 契约层 → 应用包
  ✗ 前端 / 运营台 → 数据库行类型
  ✗ 任何 import 环
```

---

## 4. 对话链路（核心）

这是本项目唯一的"业务执行引擎"：角色切换、会话管理、消息生成全部发生在 backend 进程里。

### 4.1 分层

| 层             | 位置                                                      | 性质                                                                                                    |
| -------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 路由与鉴权     | `routes/conversations.ts`                                 | 统一 `requireTelegramAuth`；ownership 落在仓库层                                                        |
| 编排           | `features/conversations/`                                 | `generate.ts`（一轮生成）/ `history.ts` / `sse.ts` / `errors.ts`；记忆与水位在 `features/story-memory/` |
| Prompt 组装    | `features/engine/`                                        | 纯函数，无 IO（唯一有 IO 的是读平台规则的 `platform-instructions.ts`）                                  |
| 生成与计费出口 | `features/generation/`                                    | 定档报价 → 余额预检 → 上游转发 + SSE tap → 终态落库与实扣                                               |
| 持久化         | `ChatSessionRepository` / `ConversationHistoryRepository` | supabase-js（`experience` 域）+ 原子 RPC                                                                |

### 4.2 接口清单（`/api/v1`）

| 方法 / 路径                                 | 职责                                                                         |
| ------------------------------------------- | ---------------------------------------------------------------------------- |
| `POST /api/v1/conversations`                | 建会话，返回 session + 虚拟 turn 0 开场白，不写 chat_history                 |
| `GET /api/v1/conversations`                 | 会话列表（跨角色，支持 `character_id` 过滤 + 分页，置顶优先），直读 DB       |
| `GET /api/v1/conversations/:id`             | 会话详情 + 消息分页（`before_turn_index` 向前翻页）                          |
| `PATCH /api/v1/conversations/:id`           | 重命名（`title: null` = 恢复角色名默认）与**置顶**（`pinned: boolean`）      |
| `DELETE /api/v1/conversations/:id`          | 软删（`deleted_at`）                                                         |
| `POST /api/v1/conversations/:id/messages`   | **发消息 + SSE 流式回复**                                                    |
| `POST /api/v1/conversations/:id/regenerate` | 重生成最后一轮，同样 SSE                                                     |
| `POST /api/v1/conversations/:id/cancel`     | 绑定具体 assistant_message_id 取消回复，返回服务端实际终态；待确认可重试     |
| `GET` · `PATCH /api/v1/generation-config`   | 用户生成配置读写（三个 `pref_*` + 档位表；改模型走 `/api/v1/models/select`） |

SSE 事件契约定义在 `shared/src/api/conversations.ts`：`start`（带 message id / turn_index / revision）→ `delta`（增量片段，非累积）→ `done`（终态 + finish_reason），流开始后才发生的错误走 `error` 事件。

语音消息端点在 `routes/voice.ts`（见 §4.6）。
图片消息端点在 `routes/images.ts`（见 §4.7）。

### 4.3 一轮生成的执行序列

```
1. requireTelegramAuth → userId；校验 session 归属
2. 并行取数：模型解析 / 角色卡 / 用户生成配置 / 昵称 / 平台规则模板 / 记忆配置；
   最新会话记忆另行并行读取（用到时最多再等 50ms，失败即不注入，永不阻塞）
3. RPC start_chat_history_turn（或 start_chat_history_regeneration）
   → 会话行锁内分配 turn_index、插入 status='streaming' 的 chat_history 行（不再推进窗口）
4. 读窗口内（turn_index ∈ [窗口起点, 本轮)）各轮最大 revision；按正文字数双水位与记忆覆盖决定窗口
   （先压缩后截断），并不等待地调用 advance_story_memory_window（前移/提高压缩目标）；
   首轮用角色卡开场白，之后从首轮 prompt 快照恢复（开场白不计水位、始终保留）
5. features/engine 组 messages（会话记忆作为紧跟角色卡的独立 system 消息），把完整 prompt 快照写回本轮 history 字段
6. features/generation execute()：定档扣费额 → 余额预检
   · 预检不过 → 收口成 insufficient_balance，路由返回 HTTP 402 JSON
   · 上游非 2xx / 连不上 → 路由返回 HTTP 502 JSON
   · 上游 2xx → onStreamOpen 回调，此时才写 SSE 响应头并下发 start 事件
7. 边转发 delta 边累积；客户端断开不终止后端，继续 drain 到 [DONE]；显式取消通过持久化标记停止上游
8. 终态：计费前以数据库条件更新竞争取消/正常完成
   同一条 chat_history 的正文与状态；实扣与 OpenRouter 元数据异步补齐
   （`generation/settle.ts` 即时写 + `generation/sync-job.ts` 30 秒轮询回捞 24h 内元数据不全或结算未完成的行）
```

**硬约束**：SSE 首字节写出之前不能有任何可能失败的判定。402（余额不足）、409（会话忙 / 不可重生成）、404 全部以 HTTP 状态码 + JSON 返回；响应头一旦发出就只能降级成流内 `error` 事件。所以响应头推迟到上游已 2xx 的 `onStreamOpen` 才写——不是等第一个 token，否则客户端要白等一整个上游首 token 延迟才能挂上占位气泡。

取消契约为 `{ assistant_message_id: string, reason?: user_stop | first_token_timeout }` → `{ message: ChatMessage }`（统一 envelope），只允许本人会话内对应当前回复。取消CAS RPC先按服务端请求政策和截止事实设置 `streaming.llm_finish_reason=user_cancelled|timeout|cancelled`，正常完成只能在没有取消标记时抢占终态；取消确认后为 `stream_interrupted`，已有正文保留，计费回捞不得覆盖业务原因；新主动停止沿用原报价，旧取消/系统失败免扣。取消接口有限等待；暂未确认不释放 UI 占用，允许重试。活跃生成整体截止 110 秒，预留清理余量；详情查询与开轮前按 120 秒回收残留生成并释放对应额度预留；开轮 RPC 传入较长陈旧阈值，防止历史 guard 绕过额度释放；不会把旧请求成功结果覆盖到新 revision。

新客户端 send/regenerate 携带可选 `request_id` UUID，后端将其作为辅助属性保留在 `chat_history.history` 首条快照记录，`ChatMessage.request_id` 可选公开给客户端。它只关联本次取消，不是计费或生成幂等键；上游 prompt 不包含该属性。首字前发现 ID 必须同时匹配 request_id/turn_index/revision，防止多端并发误取消；旧客户端/旧记录兼容。

前端 8 秒提示与真正终止分开；SSE 读流有客户端期限，取消/详情请求有超时。最新失败或取消回复下提供“重新生成”，复用数据库的 user_input；请求身份隔离保证切会话、取消后旧 delta/done/finally 不影响新回复。无需 migration，Backend 先发布；真实 TEST/Preview 和 Telegram/钱包验收仍需执行。

### 4.4 Prompt 组装（`features/engine`）

v1 是旧 bot `SimplePromptEngine` 的忠实移植，最终形状：

```
[system: 角色卡 system_prompt] + 历史（含虚拟 turn 0 开场白） + [user: 平台规则 + 本轮输入]
```

- **上下文长度与会话长期记忆（20261110，取代 077 按轮数泄洪）**：窗口按"正文字数"（用户输入 + 回复正文，去掉富回复尾部与空白）计量。超过高水位 U 时从窗口起点按完整轮次移除，退到低水位 L 以下；最近保底轮数（≥ 11，大于用户可编辑的最近 10 轮）永不移除；保底之外可移除轮数不足时不截断并记 `floor_binding`。窗口决策在 Backend（`features/story-memory/window-plan.ts`），起点仍持久化在 `chat_sessions.context_window_start_turn`、只增不减，由 `advance_story_memory_window` CAS 前移并在同一事务里提高 `experience.story_memory_jobs.target_end`。进程内 worker（`features/story-memory/worker.ts`，10 秒一轮，SKIP LOCKED + 15 分钟租约）把目标范围分块交给压缩模型（默认取生产兜底模型参数 `deepseek/deepseek-v4.1-flash-1017` + Together/crusoe，可单独配置，经 `features/generation/story-memory-compress.ts`），代码校验后逐块写入 `experience.story_memories` 新版本（全部保留）；失败按 2·2^(n-1) 分钟退避，连续 5 次后 failed、下次截断复活，连续 3 次失败发 Sentry 告警。采用"先压缩、后截断"：超过 U 时先请求压缩到目标轮次、窗口不动，记忆覆盖后的下一轮窗口前移与新记忆同时生效（prompt 前缀每周期只变一次、无空窗），等待中超过 U + (U-L)/2 才强制前移。生成时最新版本去掉 (T编号)、加一句边界说明，作为紧跟角色卡的独立 system 消息（不并入角色卡、不伪造对话轮次）；压缩输入只含旧档案、新章节与只读近期对话，不含角色卡与开场白；读取在准备阶段并行发出，用到时最多再等 50ms。参数与压缩 prompt 是运营 managed config（`story_memory_config` / `story_memory_prompt`），总开关关闭时停止生成与注入、截断照常。回放：`pnpm --filter @miniapp/backend story-memory:replay -- --session <id>`；迁移验收：`bash scripts/test-story-memory-migration.sh`。设计见 `.trellis/tasks/11-10-session-memory/`。

- **历史分支（2026-10-29，本地已实现，远端待迁移/发布）**：`POST /api/v1/conversations/:id/branch` 以完成回复为锚点，继承范围由 20261110 重写：取源会话中覆盖终点早于锚点的最新记忆版本，复制为分支 version 1（covered_end=0，去掉 T 标注），再继承其后到锚点的原文（最多 500 轮）并重新编号；没有记忆时从第 1 轮继承。`experience.chat_branch_turns` 固定引用实际 history ID，分支再分支同样展开为实际 ID；来源后续生成、重生成或软删除不改动已继承上下文。消息与上下文读取 `session_chat_history`，本分支新 revision 覆盖继承轮；计费、生成和分析继续读取原事实表，不把继承记录计作新生成。用户范围的事务 advisory lock、唯一请求键与单事务负责幂等/限速，来源会话仍验证所属用户。之后两个会话的窗口与记忆各自演进。继承媒体不复制，不带原请求关联 ID；新回复正常支持媒体。发布顺序：迁移 → Backend → Frontend；已有分支不能退回完全旧 Backend，隐藏入口后保留读取能力并 forward-fix。验收与边界见 `.trellis/tasks/10-29-conversation-branches/`。
- **不消费预设**：ST 酒馆格式的 `platform_presets` 已随 088 整体删除（数据留档在库外）。自建预设格式是待办（M4，见 §10）。
- **不注入 `first_mes`**：开场白由编排层放进 history，引擎再注入会每轮重复一条。
- **不做酒馆语义适配**：宏、世界书、正则、卡内嵌资源一律不支持，表现质量由 system prompt 与组装逻辑承担。
- 角色卡只取 `system_prompt`；`description` / `personality` / `scenario` / `mes_example` / `post_history_instructions` 已在接缝里占位但 v1 不进 prompt。

平台规则来自 `app_core.runtime_config` 五个 key，5 分钟 TTL 缓存、按 `version` 判活，缺失或格式损坏时逐 key 降级到内置兜底并打 `degraded` 标记。主体、三个富回复槽位和字数档位均可在 Admin 运营配置里编辑发布：

| key                     | 内容                                                                                                                                                                                              |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `system_instructions`   | 平台规则模板，必须包含 `{{CHOICE_RULES}}` / `{{WORD_COUNT}}` / `{{USER_CUSTOM_INSTRUCTIONS}}`；正文模型只写剧情正文和选项（状态栏、记忆栏由独立模型记录）；富回复机器协议来自 shared 的唯一事实源 |
| `choice_rules`          | 选项槽位的 full / concise / off 文案；`on_first_two_turns` 是兼容字段名，不代表当前固定两轮计数                                                                                                   |
| `pref_word_count_tiers` | 字数档位表（076 起可增删档位；`pref_word_count` 未选时跟随平台 default_tier）                                                                                                                     |

三个槽位的开关是用户级偏好，模式选择是会话级事实并随 revision 持久化在 `experience.chat_history`。每个会话第 1～3 个逻辑轮使用 full；第 4 轮起仅当上一逻辑轮最新 revision 的 `rich_reply_metadata.rich_reply_result` 为 `exact` 时使用 concise，`recovered`、`failed` 或缺失时恢复 full。关闭槽位使用 off。重生成根据被替换 revision 的诊断重新选择模式，而不是消费用户级计数；旧 `*_full_rules_remaining` 字段仅保留作应用回滚兼容。

回复风格目录独立存储在 `runtime_config.reply_style_options`，不属于上述模型平台规则。Admin“平台规则 → 回复风格”管理名称、说明、运营自填标记/文本、顺序和启停，沿用草稿/发布/历史/回滚。generation-config API仅公开已发布启用项的id/name/description；私有marker/rules不下发给前端。生成时引擎随平台规则一起读取该目录（同一版本缓存）：用户开启且启用的风格，rules 替换主体模板里对应 marker；其余 marker 清空，不把占位符原样发给模型；开启了但 marker 不在模板里的，rules 追加在模板末尾。风格按生成时的用户偏好取值，重生成用当前开关。用户选择存为 `miniapp_user_settings.pref_reply_styles` JSONB，专用service_role invoker RPC按id原子合并，前端同样按id乐观确认/回滚。空目录隐藏用户界面区域，新项目默认关闭。迁移 `20261023_reply_style_options.sql` 须先TEST后Production再部署消费者。

剧情模式目录存储在 `runtime_config.drive_mode_options`（shared `DriveModesConfigSchema`：1–8 档，每档 id/名称/说明/规则/启停/排序，另有默认档）。主体模板用 `{{DRIVE_RULES}}` 标出注入位置，引擎按用户 `miniapp_user_settings.pref_drive_mode` 取档（未选、停用、未知 id 回落默认档），模型每次只看到一档；目录缺失或损坏时注入 shared `FALLBACK_DRIVE_RULES`（等同上线前的防抢话）。模式已配置而模板缺占位符时记 `engine.drive_slot_missing` 并置 degraded。替换顺序：回复风格 marker → `{{DRIVE_RULES}}` → 固定占位符 → 用户手写偏好。generation-config API 只公开启用档位的 id/名称/说明；PATCH 只接受启用档位。每轮实际档位写入 `experience.chat_history.rich_reply_metadata.drive_mode`。迁移 `20261117_drive_mode.sql` 须先 TEST 后 Production，再部署消费者，最后发布运营配置；回滚先回滚主体模板，再回退代码。

叙述人称目录存储在 `runtime_config.narrative_person_config`（shared `NarrativePersonConfigSchema`：1–4 项，每项 id/按钮名/规则/末尾提醒/启停/排序，**没有默认项**）。用户在回复偏好里可选第一或第三人称，也可都不选；选择存 `app_core.user_preferences.pref_narrative_person`。主体模板用 `{{PERSON_RULES}}`、`{{PERSON_REMINDER}}` 标出位置；没选、所选已停用或目录缺失/损坏时两处都替换为空（与上线前一致）。选了而模板缺 `{{PERSON_RULES}}` 时规则追加到平台规则末尾并记 `engine.person_slot_missing`；目录损坏记 `engine.narrative_person_degraded`。替换顺序：回复风格 marker → `{{DRIVE_RULES}}` → 人称两处 → 固定占位符 → 用户手写偏好。每轮人称只记在 `conversation.instruction_slots.resolved.narrativePerson` 日志里。

用户自己加的回复风格存 `app_core.user_reply_styles`（每人最多 5 个在用，`app_core.create_user_reply_style` 按人加锁判上限，超限 SQLSTATE `P0409` → 409；删除只打 `deleted_at`，不再显示、不喂模型、不占名额）。接口 `POST/PATCH/DELETE /api/v1/custom-reply-styles` 需登录；列表随 generation-config 的 `config.custom_reply_styles` 下发。每轮准备阶段与偏好并行读取；开着的标签只把**具体要求原文**拼进 `{{USER_CUSTOM_INSTRUCTIONS}}`（文风偏好在前，按创建先后换行追加），标签名不喂；全部为空时仍是「暂无」。与预设风格的区别：预设风格的说明只给用户看，喂给模型的是运营配置的 marker/rules。每轮开着几个记在 `conversation.instruction_slots.resolved.customReplyStyles`。迁移 `20261209_user_reply_styles.sql` 先 TEST 后 Production 再部署消费者；回滚先回退后端再删函数和表。

故事里的 `{{user}}`（生成、长期记忆压缩、会话详情/列表/新建/分支的占位替换、前端 markdown 兜底）统一按 **`user_preferences.pref_story_name`（回复偏好里的「名字」，全局） > TG first_name > TG username > 「你」** 解析（`resolveStoryName` / `getStoryName`）。「我的」页公开昵称 `users.display_name` 同时是作者署名，不再进入故事。迁移 `20261202_narrative_person.sql` 把昵称与 TG 名不同的用户的昵称回填为故事名字，保持其称呼不变。

### 4.4.1 AI 回复后处理与展示

后处理不改变模型输入、生成计费或原始回复正文。模型输出协议以 `packages/shared/src/rich-reply-protocol.ts` 为唯一版本化事实源：固定 choices/status/memory 与中文引号对白先由 shared 解析为可信结构化 slot；原始回复不回写，已识别的畸形模块安全降级，边界不明确时保留原文；运营规则只处理其余文本。Admin 编辑的是版本化 source；Backend 发布时在可终止 Worker 中编译，并把 source 与 compiled artifact 原子写入 `app_core.text_postprocess_versions`。Frontend 与 Admin 的最终展示都复用 `@miniapp/reply-renderer`，renderer 只消费已校验 artifact 和原文，不接触发布 API、数据库或 source compiler。

规则 source 固定 schema/policy version，支持有界正则匹配、可信 capture/slot、受控 HTML AST 和作用域 CSS。HTML 模板不使用正向标签/展示属性枚举，普通语义结构默认可用；脚本、文档级/表单/媒体标签、事件属性、内联样式、外部资源和任意 URL 仍被明确拒绝。单条规则与整条消息都有属性、节点、输出、诊断和执行时限；Worker 超时/不可用、artifact 非法或版本缺失时，消费者展示完整原始 Markdown，不读时编译、不伪造 artifact、不回退到最新版本。

新发送和重生成由 `experience.start_chat_history_*_with_current_postprocess` 在开轮事务内读取正式指针并绑定不可变版本；SSE `start` 与历史 DTO 都携带可选 `postprocess_version`。Frontend 按消息实际版本批量读取快照，流式期间保持安全 Markdown，终态后才挂载 renderer。可信 choice 只允许最新完整 assistant 回复通过正常 `runTurn` 发送纯文本，并以同步锁防双击。

Admin `/api/admin/text-postprocess*` 提供状态/历史、草稿保存/丢弃、发布、回滚和 request lookup。保存不改变正式指针；发布/回滚使用 CAS 与 `request_id`，未知结果先查询权威 outcome。回滚基于目标 source 重新编译并创建新版本，绝不改写旧快照。TEST/PR 已完成工作台和 Telegram 真机验收；Production 迁移与发布尚未由该结论自动完成。

可选 `source.rich_reply` 随草稿/发布快照保存，编译成 `artifact.rich_reply_protocol = {version:3, enabled:true, recovery:...}`；无该字段继续编译 v2，既有 v1/v2 解析语义不变。配置包含三模块 EOF 策略、正常/降级标题副标题、协议标签别名与括号对、协议外层代码围栏兼容。v3 允许一个或多个完整有效选项点击，坏项残余仅显示文字；只归一化明确协议标记，slot 坐标始终映射回原文。仅当围栏内容全部为已识别协议模块时去掉围栏，并通过受信 `isolate_block` 恢复段落分隔；一般 Markdown block-context 安全校验不放宽。Backend 诊断使用该回复绑定 artifact 的同份配置，恢复结果不视为 exact。

`20261015_rich_reply_recovery_config.sql` 扩展 `admin.validate_text_postprocess_source/artifact`，保持私有权限并校验 recovery 与 source 身份绑定；不改历史快照、不回填业务数据。逐环境迁移 → Backend/Frontend/Admin 支持 v3 → 启用/保存/发布配置；旧客户端可能退回原文，必须先完成消费者部署再发布。回退应用前先发布不含新配置的旧 source；迁移保留兼容扩展。

### 4.5 生成与计费出口（`features/generation`）

| 文件                     | 职责                                                                                                                                                                                                            |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `resolve-model.ts`       | 权威模型解析：用户 `selected_model_id` → 模型目录 → `ResolvedModel`                                                                                                                                             |
| `precheck.ts`            | 定档扣费额与计费快照、余额预检（402 判定，不构造响应）                                                                                                                                                          |
| `upstream.ts`            | 上游转发原语 + SSE tap（逐字节透传、抓 `generation_id` / `finish_reason`、判 `[DONE]`）                                                                                                                         |
| `prompt-caching.ts`      | Anthropic `cache_control` 断点注入（system + 窗口内历史最后一条，不打本轮输入）                                                                                                                                 |
| `execute.ts`             | `GenerationService`：把上面串成一条出口，供对话链路直调                                                                                                                                                         |
| `apply-charge.ts`        | settle / sync-job 共用的定档扣费拼装：闸门标签 → `charge_llm_usage`（不回写 `chat_history`）。已 charged / free 的行可重入：RPC 幂等                                                                            |
| `settle.ts`              | 先落请求时定价快照 → 补用量元数据 → `applyLlmCharge` → 回写计费列与 `llm_billing_settled_at`；fire-and-forget。成功结算后顺带调拉新 3 轮奖励（`features/growth/invite-rewards.ts`，送邀请人畅聊，失败只打日志） |
| `sync-job.ts`            | 计费的第二条到达路径：30 秒轮询回捞 24h 内用量元数据不全**或结算未完成**的行。无 charge 行按快照补建；定档 pending / charged / free 都走 `applyLlmCharge`（历史 usage 对账仍走 `reconcileLlmUsage`）            |
| `openrouter-metadata.ts` | OpenRouter 用量统计（`/generation?id=`）的唯一读取与字段映射入口，settle / sync-job 共用                                                                                                                        |
| `venice-metadata.ts`     | Venice chat completion 终态 usage/token/时延映射与目录价格成本估算；结果由 `VeniceChatHistoryRepository` 幂等写独立明细表                                                                                       |

`settle.ts` 是 fire-and-forget 的：它第一步要等 OpenRouter 的异步用量统计（约 1.5 秒起），挂在请求里会让用户在回复已经流完之后继续等。它与请求内同步的 `finalizeTurn` 写同一行 `chat_history` 的**不同列**，列归属见 `ConversationHistoryRepository` 头注释，因此谁先落地都不会互相覆盖。

OpenRouter 的原始调用元数据写入 `experience.openrouter_chat_history`，通过唯一 `chat_history_id` 与主表一对一关联，父行删除时级联删除。获取 generation ID 后幂等建占位；结算和 24 小时回捞使用同一 mapper，并统一消费厂商原名：`provider_name`、`finish_reason`、`usage`、可选 `usage_cache`、四个 `native_tokens_*`、`latency`、`generation_time`、`model`。保留 `llm_generation_id` 与经过内容过滤的 `llm_generation_data`。计费函数单独返回金额/结算结果，主表仓储显式接收这些结果；上游 `finish_reason` 与主表业务 `llm_finish_reason` 各有归属，取消/超时优先。Venice 的字段映射与专表保持原有结构。

Surplus Intelligence 新增 `experience.surplusintelligence_chat_history`（本地实现，远端迁移与发布待单独验证）。实际非正文参数先冻结；响应按 body/stream/headers/request_record 保存厂商原名和受控嵌套字段，capture记录版本、完整性与排除/超限诊断，最大128KiB。ID与参数冲突拒绝，request ID不从generation ID猜测。Surplus输掉首字竞争时保留调用明细，OR胜者可有自己的明细；交付与固定档位结算只认原轮次和胜者快照。元数据恢复复用30秒调度的24h/50行窗口和每轮最多9次供应商读取预算，并发有界，不阻塞原计费恢复。新migration前向补齐catalog/provider CHECK及交付分支，不改历史迁移。接口与失败矩阵见 [Surplus调用规范](../.trellis/spec/backend/app/surplusintelligence-calls.md)。

四份历史 migration 提供原名结构，TEST/Production 已在 2026-10-16 T5 核验记账/checksum 一致；文件声明不等于部署证明。本地新增主表清退实现：生成前 await 请求快照/对应 provider 占位，header/SSE/non-stream 首次 ID 采用 NULL-only CAS 与结果未知读回，单操作 5s、总 10s、至多两次写；SSE 先保存已收到的文本快照，再 await ID，故障不清空已收到的正文。主表/current 读取显式业务列，finalizeTurn 不再接收 generation ID；业务 finish reason 与计费仍归主表。Venice mapper/表不变，ID 来自 Venice 明细。

回捞五路独立各限 50/24h/DB 5s：两个 provider 的未结算、无调用身份、OpenRouter 缺 metadata、超时 streaming；按 parent 去重，单源/单行失败隔离。metadata 完整但账/额度未结可直接用专表已存事实恢复；缺 OpenRouter key 不停 Venice。无 ID 且成功但原因不足的记录停止自动推断，已确定失败按原 charge_id 收口；重启超时沿既有终态/额度恢复。

本轮三份新 SQL 是 catch-up → provider views → 独立 12 列 DROP。current/已有 base_chat_bj 保留输出类型/基数/业务语义/权限，从对应专表取原始事实；current 保持 invoker，原 reader 仅补必要列权限。先部署本轮 Backend、确认所有旧 writer 退出和窗口覆盖，再切视图/独立 DROP；该主表 DROP 保留业务 llm_finish_reason、计费列与专表旧别名；专表别名另由下方 T9 清理。DROP 拒绝依赖/未保全事实/未经审阅旧 raw JSON/未分类账务或现代契约未收口旧字段，不要求中断专表已就绪、旧列为空的新 streaming 调用。删列后只能用已验证兼容 SHA 或 forward-fix，不直接回退旧 Backend，不执行 VACUUM FULL。当前仅本地完成，实际环境与恢复见 [T8 报告](../.trellis/tasks/10-15-openrouter-history-extract/research/t8-local-retirement-verification-2026-10-16.md) 和 [发布清单](../.trellis/tasks/10-15-openrouter-history-extract/production-release-checklist.md)。

T9 专表 contract：`20261016_openrouter_chat_history_drop_legacy_aliases.sql` 独立删除 OpenRouter 表 11 个重复旧别名，仅在原名为空且无冲突时保全类型化字段，超过 2000 候选停止；定点移除 8 个旧 CHECK，保留 canonical CHECK、ID/data、唯一/FK/ACL。未知依赖/冲突停止，待回捞空 metadata 不算失败。可先清专表再执行主表 12 列 contract；主表非空旧 JSON 与历史结算守卫原样保留，旧 raw JSON 不进入专表。两处真实本地删列回归与远端治理/运行门禁独立，删列后只允许兼容 SHA/forward-fix。

计费要点：

- 定档扣费（`billing_mode: 'fixed_tier'`，配置在 `runtime_config.llm_pricing_config`；模型目录不再有展示价、markup 与免费模型标记，免费聊天只走畅聊）。
- 实扣走 RPC `billing.charge_llm_usage`，幂等键是 `charge_id`。
- **finish_reason 计费闸门（081/082）**：固定档只有 `status=success`、`finish_reason='stop'` 且存在可见正文的自然收尾才扣星尘；finish_reason 未到时挂 `pending` 等 sync-job 回捞后结算；空回复、截断（length）、系统中断和上游错误不扣费；显式用户主动停止是受控例外，按持久化原价与权益结算。消费明细仍带 `reply_outcome`（complete / incomplete / empty）体验口径标签。
- **VIP 生成折扣与钱包分配**：有效会员的文本、语音和图片付费生成在受理时写入计费快照，按原价 × 已发布 `vip_text_discount_rate` 四舍五入为整数；免费体验仍优先且不叠加折扣，之后改配置不重算已受理快照。轻量文本先扣 `main_credits`，不足再扣 `bonus_credits`；标准/旗舰文本和媒体只扣 `main_credits`。余额不够则整笔拒绝。状态面板「立即更新」（2026-11-26 起所有人可用，每次 `STATUS_REFRESH_CREDITS`=6 星尘，不打 VIP 折扣）专项优先，经 `billing.charge_status_refresh`；先跑后扣，状态栏或记忆栏任一处记下新内容才扣，扣不到只记日志（见 `features/generation/status-refresh-billing.ts`）；每 3 轮的自动更新不收费。已扣费后的失败按各自既有退款/清理路径幂等收口，不在 route 里直接改余额。
- **完成态拆开**：用量元数据补齐 ≠ 结算完成。`billing.usage_charges.quote.snapshot` 保存请求时定价快照；`settled_at` 有值才表示扣费行存在、额度已收口、金额已回写（轮次表只存 `llm_charge_id`，结算结果经 `billing.record_chat_turn_charge` 写入）。短暂扣费 / 额度 / 回写失败时元数据仍可先落，回捞按快照补建，不重新定价。

### 4.6 语音消息（`features/voice`）✅ 生成链路 / ✅ 按次计费链路（开关默认关）

| 方法 / 路径                                                       | 职责                                                          |
| ----------------------------------------------------------------- | ------------------------------------------------------------- |
| `GET` · `PATCH /api/v1/voice/config`                              | 用户语音偏好（音色 `pref_voice_id`、倍速）                    |
| `GET /api/v1/conversations/:sessionId/voice`                      | 会话内语音状态批量查询（前端轮询）                            |
| `POST /api/v1/conversations/:sessionId/messages/:messageId/voice` | 生成语音（202 受理，异步执行；可带 `custom_text` 自定义台词） |

流水线：受理落 `experience.chat_message_audio` pending 行 → DeepSeek 写台词稿（有 `custom_text` 则跳过）→ MiniMax TTS 合成 → 音频落 Storage `miniapp-chat-voice` 桶 → markReady。前端在气泡底部提供生成 / 播放 / 再生成，另有自定义台词页 `/chat/[characterId]/voice/[messageId]`。

**计费状态**：首版按次扣费（PR #293，迁移 101/102）2026-08-28 整体 revert（PR #298），test 库用 `104_rollback_voice_billing.sql` 清理（生产从未执行 101/102，**不要在生产跑 104**）。随后以 `105_voice_billing_atomic.sql` 重做：`billing.charge_voice_usage` RPC 在 Storage 已有可播 URL 之后、`markReady` 之前原子扣费，幂等键 `charge_key = audio_id`，结果写回 `chat_message_audio.credits_charged / debit_ledger_id / charged_at`。应用侧入口是 `features/voice/billing.ts`（`precheckVoiceCredits` / `settleVoiceGeneration`），与聊天 LLM 计费刻意平行、不共用 `applyLlmCharge`。**是否真扣**由 `runtime_config.voice_billing_enabled` 决定（`voice-billing-config.ts` 读七个 `voice_*` key，默认 `enabled: false`、15 星尘/次）；这些 key **不在 admin 的 managed key 清单里**，目前只能走迁移改。语音成功免费次数另由已发布 `feature_free_trial_limits.voice` 控制，和初级图片分开计数；失败释放预留，不计成功次数。超过上限后只扣充值钱包。

### 4.7 角色回复图片（已下线）

9-29 关闭，11-19 下线（代码、接口、任务函数、扣费函数与 15 个配置 key 删除，`20261119_db_reorg_retire_chat_images.sql`），11-30 删除只读归档表 `experience.chat_message_images` 与存储桶 `miniapp-chat-images`（`20261130_db_reorg_cleanup.sql`）。当时的扣费记录仍在 `billing.wallet_ledger`。图片生成走图片广场；原设计按 Git 历史取回。

### 4.8 VIP 会员、策略与到期提醒

资格真相在 `billing.vip_memberships`。`GET /api/vip/status` 与 `POST /api/vip/entry-viewed` 由 `routes/vip.ts` 提供；`active` 只比较服务端 `valid_until` 与当前时间。`benefits` 把已发布折扣、非 VIP 新用户签到档（对比用）和 VIP 签到绝对额给未开通用户展示，缺字段时前端不补数字。一次性角标由 `entry-viewed` 在服务端记住。

商品、生成折扣、VIP 签到绝对额和媒体免费上限都在 Admin「VIP策略」里草稿/发布，经 `platform/runtime-config.ts` 读取。配置键是 `vip_purchase_enabled`、`vip_reminders_enabled`、`vip_plans_config`、`vip_text_discount_rate`、`vip_checkin_bonus_config`、`feature_free_trial_limits`；键名因兼容保留，但折扣同时适用于文本、语音与图片付费生成。非 VIP 签到分档由通用配置 `miniapp_checkin_new_user_credits`（注册≤14 天）与 `miniapp_checkin_veteran_credits`（注册>14 天）控制；遗留键 `miniapp_daily_checkin_bonus_credits` 保留可编辑但发奖不再读取。代码损坏回退是周卡 100 分 / 7 天、月卡 200 分 / 31 天 / 3000 专项星尘、折扣 0.95、VIP 签到绝对额 150、语音和初级图片各 3 次。周卡赠送固定为 0。已创建订单、已受理生成和已领取签到继续用各自快照。

`20260924_vip_plans_price_1_and_2_yuan.sql` 只改已发布配置和未发布草稿的 `price_cents`。任务日志没有记录该文件在 test 或 Production 的 apply；未执行前，页面价格仍是当时已发布值。T8 不补执行。

支付仍走现有入账路径，进入 `complete_payment_order`。VIP 订单履约延长会员并按商品快照发放专项星尘；同一订单重复确认只履约一次。购买开关关闭时不能新建 VIP 订单，已履约会员继续有效。

到期提醒脚本是 `packages/backend/src/scripts/send-vip-expiry-reminders.ts`。`--dry-run` 只计数。`--write` 还要求已发布 `vip_reminders_enabled` 恰好为 true。窗口是 Asia/Shanghai 的到期当天和提前 3 天，同一周期不重复插入。Railway development 的 `stminiapp-vip-reminder-cron` 以 `--write` 运行；production IaC 不声明该 Cron。消息详情是 `GET /api/notifications/:id`；`POST /api/notifications/read` 必须带具体 id，只提交 scope 会 400。历史通知正文不因续费改写。

**畅聊按身份开放（2026-11-17）**：`free_zone_config.access`（默认关）打开后，福利期之外畅聊只对三类人开放（北京时间）：`trial_since` 之后注册的新用户注册起 `trial_hours` 小时；有效会员最近一次开通/续费（`billing.vip_purchase_grants.granted_at`）起 `vip_welcome_days` 天；有效会员每周 `vip_weekly` 窗口（默认周四 12:00 起 15 小时）。判定是纯函数 `features/free-zone/access.ts`，用户事实由 `access-facts.ts` 惰性读取（注册时间、最近开通），读失败临时放行并打 `free_zone.access_facts_failed`。对用户关闭时沿用原替换逻辑：选着免费模型的直接换成付费默认模型照常生成计费；前端在「免费 → 付费」那一轮前加分隔线（按 `ChatMessage.credits_per_turn` 推导，即已有的 `chat_history.deduction_rate`，0 为免费轮；切换原因不落库）。VIP 增长弹窗改为跟着畅聊走：试用/会员期间不弹，试用或福利期刚结束 → 被切到付费的下一轮后弹一次，会员畅聊日 → 非会员打开即弹；频次见 `access.prompt`（默认间隔 3 天、每 3 次停 30 天），仍复用 `record_growth_prompt_event` 的 `prompt='vip'` 记录。原「累计 50 轮」触发已去掉。

**进群送畅聊（2026-12-02）**：官方社群入群奖励从 500 星尘改为 `access.community_days`（默认 3）天免费畅聊，`access` 打开时才生效。发放走 `features.grant_community_join_free_chat`（不碰钱包），起止落在 `features.community_reward_claims.free_chat_starts_at/ends_at`；起点 = `max(now, 此刻已开放且首尾相接的畅聊到期时间)`（体验、开通礼、福利期、畅聊日都算），由后端 `freeZoneCoveredUntil` 算好传入，所以体验期内进群不会吞掉体验。开通礼也顺延：在体验或进群畅聊期间开通，5 天从它们结束后开始（按开通时间之前已领的进群畅聊算）。access 判定把进群畅聊当作一段 `via='community'`；畅聊期间不弹 VIP，结束后弹一次 `community_ended`。进群弹窗除了 13 轮，新人体验刚结束（非会员、栏目已关）再弹一次 `context='trial_ended'`，不占 13 轮的 2 次额度。

**运营手动延长畅聊（2026-12-03）**：运营 CLI `pnpm -s admin free-zone extend <用户 UUID 或 Telegram ID> --hours N [--reason ...]` 给某个用户延长 N 小时（1–720），接在此刻已有畅聊（体验、进群、开通礼、畅聊日、福利期、之前的手动延长）首尾相接的到期时间之后，此刻没有就从现在起。落在 `features.free_chat_grants`（一次一行：起止、小时数、操作人、原因；函数 `grant_free_chat_manual` 只授 service_role），判定里是 `via='manual'` 段，需 `access.enabled` 才生效；接口 `POST /api/admin/free-zone/extend`（`dry_run` 只算不写，CLI 先用它给运营看差异）。写入不幂等，再执行一次再加一段。

**畅聊候选派单方式（2026-11-26）**：候选的 `route_objective`（运营平台线上状态表「派单」列）留空时，首发走统一的 Surplus 头（reliability、价格带 100%，从最便宜的卖家起算）；设了 latency（首字优先）或 reliability，首发按它排序，并把价格带放到 `FREE_ZONE_WIDE_TOLERANCE_PCT`（10000%，Surplus 服务端会截到允许的上限），让折扣底线以上的卖家都参与排序；价格上限仍由这个候选的 `X-Min-Discount` 把关，钉住的供应商白名单不变。实现：`surplus-route.ts` 的 `freeZonePrimaryRoute`。

**畅聊上下架与保上（2026-11-24 / 11-26）**：候选模型只由运营手动上架（固定一家 Surplus 供应商）或手动下架；真实请求连续被 Surplus 拒单（≥10 次且首尾 ≥10 分钟，`features/free-zone/unroutable-guard.ts`）自动下架。运营「保上」（`features.free_zone_models.pinned`，`POST /api/admin/free-zone/pin`，CLI `free-zone pin`）的模型在架期间不自动下架，连续拒单只记 `free_zone.unroutable_skipped`（`skip_reason=pinned`），这些轮次由兜底交付；手动下架同时取消保上。

**畅聊专用兜底（2026-11-26）**：`free_zone_config.fallback` 配了就给畅聊候选池轮次的首字兜底和出字后擦掉重写都改走 Surplus（模型目录「免费畅聊」板块的模型不用它，一律走付费档位兜底，2026-12-03；该板块也允许放 Surplus 模型，按「模型供应商路由」规则派单，和付费档一致）（默认 `deepseek-v4.1-flash-1017`），和模型目录里付费档位的兜底（OpenRouter）分开；留空沿用付费档位兜底。兜底按 `route_objective`（默认 latency）和 `price_tolerance_pct`（默认 1000）派单，`preferred_provider`（默认 mistral）、`backup_provider`（默认空）依次排在前面，只排序（`provider_order`）不限定；`min_discount_pct`（默认空，2026-12-11）设了就先带 `X-Min-Discount` 发，挡住涨价的卖家，被拒单（404 / 503）再去掉底线和点名、便宜的先上重发一次（`surplus-route.ts` 的 `sendWithSurplusFloor`，日志 `llm.surplus_floor.relaxed`），原价也兜；状态栏、写卡助手的兜底和记忆栏首发（与兜底同模型时）用同一条底线，`screening.blocked_providers` 随请求屏蔽；不计连续拒单、没有上下架。实现：`features/generation/surplus-route.ts` 生成首发 / 兜底各自的 Surplus 路由参数，建轮次冻结的兜底模型名允许 Surplus 写法（`begin_chat_generation_observation`，20261126\_…_begin 迁移；之前只认带斜杠的 OpenRouter 写法，11-26 首次打开时整段畅聊轮次建轮次失败约 8 分钟），兜底 attempt 用四参 `experience.prepare_chat_generation_fallback`（20261126 迁移），交付函数只在首发赢时写每轮那一行 Surplus 调用记录；Surplus 兜底和重写不代表 attempt（`ops.llm_calls.attempt_id` 为空），成本由 `call-costs` 按请求号查 Surplus 请求记录（`surplus-call-costs.ts`）；Surplus 兜底落败（首发后来先出字）不带落败片段，否则 `observe_chat_generation_attempt` 会以兜底身份再插一行代表 attempt 的 Surplus 台账、撞每轮唯一索引 `llm_calls_surplus_attempt_turn_idx`，整条观测回滚（11-26 打开后每小时约 7 次）。**所有 Surplus 请求**在 `upstream.forwardToUpstream` 统一带 `providers_blocked`，永远屏蔽阿里 `dashscope-cn`（`SURPLUS_ALWAYS_BLOCKED_PROVIDERS`）。

2026-09-24 产品确认 TEST 真机 VIP 验收通过。当时任务日志中的 TEST 状态是 `vip_purchase_enabled=true`、`vip_reminders_enabled=true`。Production 购买、提醒和数据都未按本任务打开，上线仍等 T9 的明确批准。

2026-11-17本地候选：广场视频统一Cloudflare Stream；Supabase保留稳定UID/链接、封面与业务事实。独立video_delivery_jobs承担TUS断点、租约/退避/未知隔离；发布及明确失败退款由RPC原子收敛。按artifact鉴权的HLS取址/MP4下载与工作室/详情共用播放器，业务日志模块image。TEST全部13条云资产已上传核验，数据库和应用切换尚未执行，生产不在本任务操作范围；顺序与恢复见[操作说明](video-plaza-stream.md)。

### 4.9 图片与视频创作广场（图片 M1 已执行；视频 migration/canary 待执行）

2026-11-18生产兼容SQL候选：`20261118_media_plaza_video_production_base.sql`保留当前ledger类型/NOT VALID、bonus-first、原图片来源规则与私有封面桶，分享从返利事实判断首发；`20261118_media_plaza_video_production_config.sql`沿用managed_config_keys/FK并扩展当前最外层validator，不新增包装链。旧视频M/J落位债务保留并登记，不增加逻辑字段。两文件仅完成隔离升级及4987条素材组合验证，未生产执行；先补Stream结构并发布混合行消费者，再导入素材，详见[生产上线清单](video-plaza-production-release.md)。

图片广场与角色回复图片完全独立：共享契约在 `shared/src/api/image-plaza.ts`，Backend 在 `features/image-plaza/` 与 `routes/image-plaza.ts`，Frontend 使用 `/create`、`/create/work/[workId]` 和 `/create/studio/[conversationId]`。报价、异步 Venice 生成、Storage、结算、分享返利、feed/详情/点赞/用同款都走这套独立链路；提示词在 textarea、shared schema、作品快照、attempt/message、数据库和上游调用中统一最多 2,000 字，不静默截断。Feed/config 始终返回图片与视频共用的启用标签目录，目录支持运营分组、顺序与 chip/grid 布局；单/多标签和计数都按配置 label 对 `snapshot.prompt_zh` 做转义后的字面包含匹配，「全部」不限制，不按作品 `tags` 数组筛选。分享时客户端未传标签即自动打标，不再读取已退役开关。

图片 M1 与 PostgREST 暴露已在 TEST、Production 完成，8 张图片表和 3 个图片 RPC 统一位于 `media_plaza`；Backend 不再探测或回退旧 schema。仓库已实现视频扩展，视频 M2/M3、Venice canary 与发布状态以原视频任务的执行记录为准；本次合并仅验证本地实现：图片与视频共用会话、作品投影、点赞及首次分享奖励；视频使用 10 分钟权威报价、预扣/失败退款、租约 worker、私有 `media-plaza-video` bucket 和 `ffmpeg +faststart`。列表只返回并签名 poster，详情/工作室才返回可直接放入 `<video src>` 的 MP4 签名 URL；浏览器依赖 HTTP Range，不走 fetch→blob。视频提示词不设业务字符上限，也不发送图片链路的自动优化字段。
模型目录的可选 `pricing_factors` 与 USD `standard_prices` 一起经过运营草稿、发布和回滚；Admin 重新打开读回保存参数，实际报价与扣费继续读取已发布的各档位 `credits`，不随参数编辑自动重算。

`media_plaza.image_plaza_works` 是公开作品投影，`media_plaza.image_plaza_artifacts` 保存自有 Storage 元数据。`origin=generated` 必须关联真实用户和已结算 attempt；`origin=civitai_seed` 不得伪造用户、会话、attempt 或账务，只在内部保存 Civitai source ID/URL/heat，公开 DTO 仅返回自有签名 URL、模型和作品快照。本地 `like_count` 始终只由 `media_plaza.image_plaza_likes` 重算，不能混入来源热度。分享返利仍只允许 generated artifact，并通过 `billing.grant_bonus_credits` 发放。

初始目录只允许用 `image-plaza:seed` 离线命令导入：默认 dry-run；真实 apply 必须有逐 ID 权利/内容/元数据审核清单、明确数据库目标、原图存储确认和 1–500 条显式批次。下载固定 HTTPS `image.civitai.com`，重定向仅允许 Civitai 精确主机白名单，并有有限超时/重试、普通图 20 MiB/seed 原图 50 MiB 上限和真实 MIME/尺寸校验；需要代理时显式使用 ProxyAgent，TLS 校验关闭则拒绝执行。图片转存私有 `image-plaza` bucket，并通过 `media_plaza.import_image_plaza_seed_work` 原子写 artifact/work。8,227 条源数据中 8,054 条通过 2,000 字长度门禁，test 已导入 8,032 条，22 条源站和官方 API 均不可用记录隔离；production 未写入。

---

## 5. 数据模型与真相归属

### 5.1 数据库分区

10 个本仓库管理的 schema（`app_core` / `experience` / `media_plaza` / `billing` / `features` / `traffic` / `admin` / `ops` / `analytics` / `cs_feed`）各管什么、新功能先挂哪些表、常见需求怎么落，见 [`docs/db/CONTRACT.md`](db/CONTRACT.md) §1–§2；每张表的现状见 [`docs/db/registry.yaml`](db/registry.yaml)。本文不再维护表清单。

已删除的 schema：`st_platform` / `st_users` / `st_infra`（088，含酒馆格式平台预设）、`growth`（089，归因功能收敛进 `miniapp_traffic`）、`miniapp_simulation`（090，保留 `characters.is_test`）。

钱的口径纪律：**支付金额以订单为准，星尘变动以流水为准，钱包余额只是可重建的当前状态；每次可计费动作的报价与实扣在 `billing.usage_charges`。**

短剧是既有外部归档域 `drama_archive`，基础表由独立 `telegram-video-archive` 管理，不代表九域治理已经扩展。本次仅通过 shared migration 扩展既有 `videos.created_at`，不创建新表／schema／RPC。`DramaRepository` 经 `dramas → ai_results.drama_id` 获取剧级文字，`assemble` 统一逐字段回退；可播视频最早时间输出为 `first_published_at`，前端在完整目录上组合搜索／分类并按该字段排序，点击后保存当前播放队列顺序。外部上传端负责后续时间写入，NULL 不伪造为当前时间。迁移先于消费者发布，TEST 的补录时间不是历史上传事实，Production 不随本次执行。详见[短剧目录与时间契约](../.trellis/spec/database/supabase/drama-catalog.md)。

本地短剧体验增量（尚未发布）：官方剧级点赞/评论表 `drama_archive.drama_likes`、`drama_archive.drama_comments` 和 `create_drama_comment` RPC 由 ST_miniapp backend 拥有，原归档表仍由独立上传端管理。两表仅依赖 `drama_archive.dramas(id)` 与 `app_core.users(id)`，不借用角色或影像互动表；删除根实体级联清理。service_role 只获得点赞 SELECT/INSERT/DELETE、评论 SELECT/UPDATE(deleted_at) 与发布 RPC EXECUTE，匿名/登录数据库角色不开放表或 RPC；后端 Telegram 鉴权后映射用户身份，删除附带作者条件，评论游标分页，展示匿名剧友名。发布 RPC 按用户事务锁限制每分钟3条并保证 UUID 重试幂等，软删除保留幂等/限流记录，不允许重试复活。前端 `lib/api/drama.ts` 管理互动服务器缓存；本设备收藏/观看记录仍由独立本地 store 管理。迁移先行、后端其次、前端最后；回滚应用先保留互动数据，移除表需另行确认。

### 5.2 会话存储

```
experience.chat_sessions  1 ─── N  experience.chat_history
```

- `chat_sessions`：一行一个会话，支持同一用户 × 同一角色多会话。`title` 创建时默认写角色名（079）；`pinned_at` 置顶（078）；`context_window_start_turn` 窗口起点（077，20261110 起由 Backend 按字数水位前移）；`message_count` / `last_message_at` / `last_message_preview` 由触发器维护；软删用 `deleted_at`。
- `chat_history`：一行 = 某 session 内一个逻辑 turn 的一个生成 revision，是**上下文与审计的事实来源**；和钱的关系只有 `llm_charge_id`（报价与实扣在 `billing.usage_charges`）。`postprocess_version` 可空：新 Backend 开轮成功时绑定正式版本，旧记录保留 `NULL` 且不回填。发给模型的完整 messages 不存库（11-23 起连 `ops` 里的 7 天快照也删了，没有读者）。
- `turn_index`：用户主动发起的轮次，从 1 递增，重生成不增加。`revision`：同一轮的生成版本，首次 0，重生成 +1，**最大 revision 即当前版本**。唯一索引 `(session_id, turn_index, revision)`。
- 开场白不单独落行：新会话由 API 返回虚拟 turn 0；首轮生成时进入 prompt 快照，之后从快照恢复。
- 消息分页走 `experience.list_chat_message_page` 与展示视图（`chat_history_display` 等），数据库侧固化每轮最大 revision。

原子开轮 RPC（`experience` 域）以 `chat_sessions FOR UPDATE` 为串行点：

| RPC                                                        | 作用                                                                      |
| ---------------------------------------------------------- | ------------------------------------------------------------------------- |
| `start_chat_history_turn`                                  | 锁 session、清理陈旧 streaming、分配 `max(turn_index)+1`、插入 revision 0 |
| `start_chat_history_regeneration`                          | 锁 session、校验是最后一轮、复用 `user_input`、插入 `max(revision)+1`     |
| `guard_chat_session_idle`                                  | 有 120 秒内的 `streaming` 行则抛 `55006`（→ 409）；陈旧行先收口再放行     |
| `advance_story_memory_window` 等四个记忆 RPC               | 窗口 CAS 前移 + 建任务、领取、CAS 提交版本、收尾退避（20261110）          |
| `start_chat_history_turn_with_current_postprocess`         | 同事务读取正式指针/快照并委托显式版本开轮 wrapper，成功返回非空版本       |
| `start_chat_history_regeneration_with_current_postprocess` | 同上，适用于最后一轮重生成                                                |

> ST 存量聊天记录**不迁移**：存量行只有 user_id + character_id 两维、没有 session 三元组，留档供运营与审计，不对用户呈现。

### 5.3 数据真相归属

| 数据               | 权威源                                                                                 | 备注                                                              |
| ------------------ | -------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| 用户身份           | `app_core.users`                                                                       | TG 身份与资料；归因在 `traffic.user_attributions`                 |
| 角色卡元数据       | `app_core.characters`（Prisma）                                                        | 大厅展示 + 引擎取数；`raw_card` 保留原始 JSON                     |
| 角色卡资源         | Supabase Storage `character-assets`                                                    | PNG / 头像；前端只读                                              |
| **会话**           | **`experience.chat_sessions`**                                                         | 置顶 / 标题 / 窗口起点 / 统计缓存                                 |
| **对话内容与轮次** | **`experience.chat_history`**                                                          | 上下文 / 计费 / 审计三用；ST 存量行 `session_id` 为 NULL          |
| 回复后处理版本快照 | `app_core.text_postprocess_versions` + `runtime_config` 正式指针                       | source/artifact 不可变；旧消息按自身版本展示，不按最新版本重解释  |
| 回复后处理运营过程 | `admin` 草稿 / 发布请求 / 审计对象                                                     | Admin 是唯一权威写入入口；发布事务原子切换 runtime 指针           |
| 语音消息           | `experience.chat_message_audio` + Storage `miniapp-chat-voice`                         | 每条 assistant 回复的 TTS 产物元数据                              |
| 图片广场作品       | `media_plaza.image_plaza_works` / `image_plaza_artifacts` + Storage `image-plaza`      | generated 与 seed 共用公开投影；source 字段仅内部可见             |
| 图片广场本地点赞   | `media_plaza.image_plaza_likes`                                                        | 唯一决定公开 `like_count`，与来源热度隔离                         |
| 用户生成配置       | `app_core.user_preferences`                                                            | 生成与语音偏好，每用户一行，无行 = 默认值                         |
| 钱包 / 订单 / 签到 | `billing.user_wallets` / `payment_orders` / `wallet_ledger`、`features.daily_checkins` | `payment_orders.settled_by` 记录入账路径（103）                   |
| VIP 资格与免费体验 | `billing.vip_memberships` / `vip_purchase_grants` / `feature_free_trials`              | 权益配置在 `runtime_config`；订单快照和已消费次数不随配置回滚改写 |
| 计费记录           | `billing.usage_charges`                                                                | 每次可计费动作一行、永久保留；文本的旧扣费表与轮次计费列已删      |
| 收藏 / 排序分      | `features.character_favorites` / `lobby_ranking_scores`                                | 排序分由 lobby 定时任务从 `chat_history` 聚合重算（074）          |
| 消息中心           | `features.notifications` / `notification_reads`                                        | —                                                                 |
| 平台运行时配置     | `app_core.runtime_config`                                                              | 模型目录、定价、平台规则三件套、充值套餐、大厅置顶与排序参数等    |
| 渠道归因           | `traffic.*`                                                                            | Bot `/start` 与 miniapp 进入上报                                  |
| 模型调用与成本     | `ops.llm_calls`                                                                        | 每次上游调用一行（首发与兜底），成本统一美元；只观测、不进扣费    |

**Prisma vs supabase-js 边界**：`schema.prisma` 只声明 `app_core` / `features` / `billing` 三个 schema 共 10 个 model（用户、角色卡、runtime_config、签到、订单、钱包、流水、计费）；`wish_roles` 历史表保留，但不再由 Prisma 映射；`experience`、`media_plaza`、`admin`、`traffic`、`ops`、`analytics` 以及所有 RPC 走 supabase-js **按域客户端**（`lib/supabase.ts` 的 `getDomainDb(域)`）或 raw SQL 全限定名。统一 `.schema('miniapp')` 的旧写法已废弃。

**对话准备阶段热路径直连**（2026-12-04，任务 `12-04-chat-prep-direct-db`）：`*.supabase.co` 的 REST 经过 Cloudflare，Railway 新加坡到 Cloudflare 链路劣化时每次往返多约 0.3s；Prisma 连的 Supavisor 不经过 Cloudflare。因此运行时配置读取（`runtime-config.ts`）和准备阶段的只读读取（偏好、昵称、角色设定 RPC、残留回复检查、VIP 会员、用户标记、钱包、角色卡作者）改走 Prisma：有完整 model 的用 model，其余用 `lib/db.ts` 的 `queryRestShapedRows`（`to_jsonb` 包装，行形状与 PostgREST 一致）。第二批（2026-12-07，任务 `12-07-chat-prep-direct-db-2`）把会话读取、开轮/重新生成 RPC（带会话行锁）、上下文窗口读取、角色卡 RPC、`begin_chat_generation_observation` 也改为直连，函数调用走 `lib/db.ts` 的 `callDbFunction`（返回与 `.rpc()` 同形的 `{ data, error }`，SQLSTATE 原样带回，业务错误码映射不变）。其余写入（取消、收尾、Surplus 预登记等）仍走 supabase-js。

---

## 6. 路由清单（backend，dev :3001 / prod :8080）

`src/app.ts` 注册全部路由插件，均使用完整路径字面量（不用 Fastify prefix）。CORS 允许 `FRONTEND_URL` / `ADMIN_PLATFORM_URL`。

| 路由文件                              | 主要路径                                                                                                                                                   | 鉴权                             |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| `conversations.ts`                    | `/api/v1/conversations*`、`/api/v1/generation-config`（见 §4.2）                                                                                           | `X-Init-Data`                    |
| `voice.ts`                            | `/api/v1/voice/config`、`/api/v1/conversations/:sessionId/voice`、`.../messages/:messageId/voice`（见 §4.6）                                               | `X-Init-Data`                    |
| `images.ts`                           | `/api/v1/images/config`、会话图片查询、`.../image-description`、`.../image`（见 §4.7）                                                                     | `X-Init-Data`                    |
| `image-plaza.ts`                      | `/api/image-plaza/*`：配置、feed/详情/点赞、会话/报价/参考图/attempt、分享                                                                                 | `X-Init-Data`                    |
| `characters.ts`                       | `GET /api/characters` · `/:id` · `/latest-badge` · `POST /latest-seen`                                                                                     | 列表公开，红点需鉴权             |
| `favorites.ts`                        | `GET /api/favorites` · `/ids`、`PUT`/`DELETE /api/favorites/:characterId`                                                                                  | `X-Init-Data`                    |
| `models.ts`                           | `GET /api/platform/openrouter/models`、`GET /api/v1/models/config`、`POST /api/v1/models/select`（旧 tiers 端点 `/api/platform/models` 已删）              | 部分公开                         |
| `settings.ts`                         | `GET`/`PATCH /api/users/settings`、`POST /api/users/avatar`                                                                                                | `X-Init-Data`                    |
| `wallet.ts`                           | `/api/wallet/balance` · `/spending` · `/checkin`                                                                                                           | `X-Init-Data`                    |
| `payment.ts` / `payment-callbacks.ts` | `/api/payment/plans` · `/orders*` · `/return` · `/notify/ttzf`                                                                                             | 易支付 GET 通知、MD5 验签        |
| `vip.ts`                              | `GET /api/vip/status` · `POST /api/vip/entry-viewed`                                                                                                       | `X-Init-Data`                    |
| `notifications.ts`                    | `/api/notifications` · `/unread-count` · `/:id` · `/read`（已读必须带消息 id）                                                                             | `X-Init-Data`                    |
| `support.ts`                          | `/api/support/conversation` · `/messages` · `/unread` · `/read`                                                                                            | `X-Init-Data`                    |
| `growth.ts`                           | `POST /api/growth/miniapp-entry`（089 之后仅剩入口归因；渠道链接管理与 click 重定向已下线）                                                                | `X-Init-Data`                    |
| `growth-prompts.ts`                   | `GET /api/growth/prompts`（增长弹窗资格）· `POST /api/growth/prompts/events`（展示/处理记录）                                                              | `X-Init-Data`                    |
| `invite.ts`                           | `GET /api/invite/entry-status` · `POST /api/invite/center-view` · `POST /api/invite/bind` · `GET /api/invite/stats`（裂变邀请；发奖全在 `traffic` RPC 内） | `X-Init-Data`                    |
| `bio-link.ts`                         | `POST /api/bio-link/check`（TG 简介挂链接：读简介、只认本人链接、每天首次发星尘；拉新战绩与新到账）                                                        | `X-Init-Data`                    |
| `community.ts`                        | `GET /api/community/entry` · `POST /api/community/verify-membership`（既有成员手动领奖）· `POST /api/telegram/community-webhook`（新成员入群自动发奖）     | `X-Init-Data` / TG secret        |
| `bot.ts`                              | `POST /api/internal/bot/start`、`POST /api/telegram/webhook`                                                                                               | 内部密钥 / TG secret             |
| `admin-supabase-proxy.ts`             | `POST /api/admin/character-assets/:characterId`、`POST /api/admin/invite-poster`（107 桶）、`ALL /api/admin/supabase/*`                                    | Supabase session                 |
| `text-postprocess.ts`                 | `/api/admin/text-postprocess*`：状态/历史、草稿保存/丢弃、发布、回滚、request lookup；`/api/v1/text-postprocess/versions` 批量读取不可变 artifact 快照     | Supabase session / `X-Init-Data` |
| `app.ts`                              | `GET /health`                                                                                                                                              | 公开                             |

frontend 自有 Route Handler：`GET /api/lobby-characters`（白名单 sort 参数后代理 backend 角色卡列表）。

**鉴权机制**：用户侧统一 `requireTelegramAuth`（`middleware/auth.ts`，读 `X-Init-Data` 做 HMAC-SHA256 校验；非生产可用 `MOCK_AUTH=1` / `DEV_AUTH_BYPASS=1` 旁路）。admin 用 Supabase 会话，客服服务调用靠共享密钥 `X-CS-Internal-Secret`（主后端 → 客服服务，见 `lib/cs-service.ts`），Bot 用 `X-Bot-Internal-Secret` 与 Telegram webhook secret。

大厅评分资格校准（本地候选）：仍由 `lobby-ranking-refresh-job` 的独立连接离线聚合、短事务覆盖 `features.lobby_ranking_scores`，不进入大厅请求路径。以每个用户首次向某卡发起聊天的历史时间为准，要求全平台首次有效聊天满24小时、至少10个有效逻辑轮次完成在先；成功且输入/回复非空才算资历，同轮重生成只算一次。完成时间优先使用不早于记录创建的结算时刻，旧记录缺失时退回创建时间，不能证明旧记录秒级真实完成先后。D30/R48原参数、合格用户的发起轮次统计和观察期保持；活动卡无合格用户仍输出零样本，不能沿用旧成熟资格。无schema/公开契约改动，发布后下次成功重算才生效，本地改动不等于线上已更新。

**进程内定时任务**（`app.ts` 启动，不走 HTTP）：`features/generation/sync-job.ts`（OpenRouter 计费回捞）、`features/image/job.ts`（角色回复图片 DB 租约 worker，可由 `IMAGE_WORKER_ENABLED` 关闭）、`features/image-plaza/job.ts`（图片广场 Venice worker，可由 `IMAGE_PLAZA_WORKER_ENABLED` 关闭）、`features/image-plaza/video-job.ts`（视频queue/retrieve/转存worker，默认关闭且媒体工具探测失败时不启动）、`lib/lobby-ranking-refresh-job.ts`（大厅排序重算）。支付对账与过期是独立 Railway 服务（见 §8）。

---

## 7. 工程约定

MiniApp 启动展示与业务数据分离：根 `Providers` 初始化前输出无请求的 `EntryShell`，角色/短剧列表复用骨架、短剧栏目及五项导航。RootLayout 在 HTML 中独立确认框架绘制机会并发送原生 ready，SDK 保留未支持路径的兜底与去重；`startup-timing.ts` 复用 Sentry distribution 按文档导航起点上报框架/ready 耗时，与 `page.ready.duration` 分开。`startup-phases.ts` 保留模块/render/SDK/bootstrap 节点并在 ready 后补报摘要；v2 阶段不承诺相加为框架耗时，详情与阈值见 [前端性能规范](../.trellis/spec/frontend/app/testing-quality-and-deployment.md#miniapp-启动框架与-p95)。第一、二点已上线（用户确认），第三点分包/展示拆分仅本地；具体边界见本文件末尾开屏章节。

### 7.1 前端

- Next.js 14 App Router，`src/app/` 下 `(main)` 分组在本地短剧新版中承载五入口（角色 `/characters` 与 `/chats` / AI短剧 `/dramas` / 中央播放首页 `/` / 生成 `/create` / 我的 `/profile`）；公共贴底导航共享高度、安全区和隐藏规则，会话页是 **`/chat/[characterId]?session=...`**（不在分组内，无底部导航），另有自定义语音台词页 `/chat/[characterId]/voice/[messageId]`。
- 自研聊天 UI（M5 已交付）：`components/chat/` 下消息列表 / 气泡 / markdown（showdown + DOMPurify）/ 输入区 / 重生成 / 语音播放条 / 会话抽屉 / 工具箱；SSE 客户端是 `lib/api/conversation-stream.ts` 的 `streamConversationTurn()`（旧 `apiStreamClient` 已删除）。会话页编排：`hooks/use-chat-session.ts` 管创建 / URL `?session=` / 失效重建，`hooks/use-conversation-turn.ts` 管发消息、重生成、abort、流式临时态与失败分流；语音生成仍留在 page。余额不足跳充值统一走 `lib/recharge-redirect.ts`（同时认 `insufficient_balance` 与 `INSUFFICIENT_CREDITS`）；`apiClient` 会把对话/语音的 402 裸形状收成带金额的 `ApiClientError`。
- 回复后处理快照由 `lib/api/text-postprocess.ts` 按消息版本批量读取；流式阶段保持 `ChatMarkdown`，终态由 `@miniapp/reply-renderer` 展示。缺失/非法 artifact、旧 `NULL` 版本或 Worker 失败均退化为完整原始 Markdown；不得在 Frontend 编译 source 或选择最新版本替代。
- 用户生成配置有编辑界面：模型档位在 `ChatTopBar` 的引擎胶囊里，由 `ChatModelSwitcher` 展开；工具箱不再放模型入口。角色回复图片通过消息操作行与独立 Sheet 交互。VIP 详情在 `/vip`，和星尘套餐在充值页互斥选择。
- 服务端数据一律 React Query，封装在 `src/lib/api/`；`client.ts` 是唯一 REST 客户端。
- 跨组件状态 Zustand：仅 `user-profile-store`（会话列表走 React Query，不进 store）。
- UI 用 Tailwind + shadcn/ui；表单按当前业务复杂度使用受控组件或本地状态。

### 7.2 后端目录

```
packages/backend/src/
├── app.ts / server.ts      # Fastify 组装与启动（含进程内定时任务）
├── instrumentation.ts      # Sentry 初始化（trace 采样 0.2，/health 不采）
├── middleware/auth.ts      # requireTelegramAuth
├── routes/                 # 路由（见 §6）
├── features/               # conversations / engine / generation / voice / image /
│                           # billing / lobby / payment / community
├── infrastructure/         # repositories / payment 网关
├── platform/               # config, runtime-config, model-tiers, openrouter-models
├── lib/                    # supabase(getDomainDb), user, ranking job, voice/image storage,
│                           # logger, sentry, notifications…
└── scripts/                # 运维脚本（支付对账/过期/回调日报）
```

**`lib/` 的边界**：只放跨 feature 的技术设施（DB 客户端、日志、存储、用户身份）。**带业务决策的代码一律进 `features/`**——尤其是花钱、扣费、落业务表的。历史上 LLM 实扣曾经藏在 `lib/chat-history-logger.ts` 里，照着链路读下来根本找不到钱在哪扣，现已收回 `features/generation/settle.ts`。

### 7.3 测试与回归

- 单元测试：Vitest，无凭证。CI `quality-gate` 跑 shared / backend / frontend / admin 的适用 `pnpm test`。backend 默认排除 `*.integration.test.ts`。
- 真库集成：`pnpm --filter @miniapp/backend test:integration`（`conversations.integration.test.ts`：会话、轮次、重生成、并发、软删除）。缺凭证时 skip，不把 skip 当成真库通过。
- 本地验不到的部分：真实上游的流式时序、中间层对 SSE 的缓冲（已按惯例下发 `X-Accel-Buffering: no`），需真机验。

### 7.4 迁移

文本后处理开轮 wrapper 以 `postgres` 身份绑定 `experience.chat_history.postprocess_version`，其外键检查会对 `app_core.text_postprocess_versions` 执行 `SELECT FOR KEY SHARE`，除 SELECT 外还需至少一列 UPDATE 权限。`20260929_fix_text_postprocess_snapshot_fk_lock.sql` 授予 owner `UPDATE(version)`，恢复 `service_role` 只读并撤销匿名/登录角色额外授权；现有 `ENABLE ALWAYS` 触发器继续拒绝快照 UPDATE/DELETE/TRUNCATE。该文件只改变 ACL，不回填、不改函数/外键，执行与部署仍分离。

新发送和重生成不再由 Backend 进程缓存决定版本。`experience.start_chat_history_*_with_current_postprocess` 在既有开轮事务内读取 `app_core.runtime_config.miniapp_text_postprocess_config` 权威指针，联结并校验对应不可变 artifact 快照，再委托显式版本 wrapper 绑定 `chat_history.postprocess_version`。同一发布并发下可见完整旧版或完整新版，不使用 `MAX(version)`；成功必返回非空版本，配置/RPC/快照异常则整轮失败且不留下半写。旧显式 wrapper 和 `NULL=不绑定` 语义继续服务兼容旧 Backend，应用顺序必须是 migration → Backend。

- 位置 `packages/shared/migrations/`（`archive/` 另存 087 删除的 admin RPC 定义备查）。
- **命名规则（2026-09-10 起）**：新迁移一律 `YYYYMMDD_描述.sql`。三位数字编号已停用并由 CI 拦截（`pnpm lint:migrations`，冻结清单在 `scripts/check-migration-filenames.mjs`）——历史上 021/030/031/032/053/065/086/088/092/093/095 撞号，100 号立规后 105/108/109 又各撞一对。
- **迁移账本**：`supabase_migrations.repo_migrations` 记录每个环境实际执行过的文件（filename / checksum / applied_by / applied_at）。这是平台 schema 上的仓库账本，不是八个业务域的表，也不是 CLI 的 `schema_migrations`。`Database Migration` workflow 的 `apply` 把查账本、执行 SQL、写账本放在同一次调用（`scripts/apply-repo-migration.sh`）：已记录且 checksum 一致则拒绝重跑；checksum 不一致报 `MIGRATION_CHECKSUM_DRIFT`（不要改旧文件再跑，写新迁移）；账本表不存在时除 `20260910_schema_migrations_ledger.sql` 外直接失败，不再静默放行。`force_rerun` 只允许文件未改时再执行一遍 SQL，**不覆盖**首次 `applied_at` / checksum，历史写在 `repo_migration_events`（`20260914_repo_migration_ledger_events.sql`）。Apply 与 Record 之间用 `repo_migration_claims` 认领，避免「库已变、账本没有」。`mode=inspect` 用仓库日期命名文件的 sha256 对账本，并探 R3 `grant_bonus_credits`、111 `st_handle` 可空、A 的结算两列。账本只覆盖 2026-09-10 后的新迁移，存量不回填。生产环境拒绝 `104_rollback_voice_billing.sql`。本地协议回归：`pnpm test:migration-ledger`。
- **历史存量编号必须小心**（均已冻结，仅供查档）：
  - 021 / 030 / 031 / 032 / 053 / 065 历史重号，同号无依赖，按文件名字母序执行；
  - 086 / 088 / 092 / 093 / 095 与 105 / 108 / 109 也各有两个文件，来自并行发布线，**同号但含义不同，不要按序号推断内容**；
  - 105–112 按文件名对号（两条并行线：裂变邀请 vs 语音计费 / 社群奖励）：`105_invite_program`（邀请三表 + RPC）/ `105_voice_billing_atomic`（语音扣费 RPC）；`106_invite_admin_query`；`107_invite_poster_bucket`；`108_invite_chat_round_reward` / `108_official_community_reward`；`109_invite_first_paid_reward` / `109_community_existing_member_reward`（整体替换 108 的 `grant_community_join_reward`）；`110_characters_add_persona_and_style`；`111` / `112` 为 `st_handle` 退场两步；
  - 101 / 102 缺号：语音计费迁移已随 PR #298 revert 从仓库删除，test 库用 104 回滚（生产从未执行，**不要在生产跑 104**）；
  - 099 有配套 `_rollback` 文件，是正向 + 回滚，不是撞号。
- 执行方式：GitHub Actions → `Database Migration` → 选 `mode`（`inspect` 只读 / `apply` 执行）→ 选环境 → `apply` 时填文件路径；生产需在 `confirm_production` 填 `RUN_PRODUCTION_MIGRATION`。workflow 会校验连接串 project ref（test = `zoqelpfhurwehlvypryl`，production = `wbtsfzozlmurljvglhpn`）。**改库只有这一条路**：禁止 Supabase Management API / Studio 直改表结构。
- **099 不是普通迁移**：test 与生产均已执行完毕。当时的停流量 / 前置 097/098 / 事务外收尾剧本是历史文档：`git show b4491cd^:docs/schema划分-一阶段执行计划.md`。

### 7.5 legacy guard（禁止旧链路的新引用）

`scripts/check-legacy-references.mjs`，本地跑 `pnpm lint:legacy`，CI 在 import guard 之后强制执行。

它解决的问题是：本仓经历过 ST 退场、schema 拆八域、growth 下线、支付方案变更等多轮迁移，靠人 review 记不住哪条链路已经死了。每条规则都对应一个**已经收口完成**的决定，命中即说明有人又开了第二条：

| 规则                          | 拦什么                                                                                                     |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `miniapp-schema-client`       | `.schema('miniapp')` / `getDomainDb('miniapp')`                                                            |
| `miniapp-schema-sql`          | `FROM/JOIN/INTO/UPDATE/TABLE miniapp.*`                                                                    |
| `dropped-schema-sql`          | `st_platform` / `st_users` / `st_infra` / `growth` / `miniapp_simulation` 限定名                           |
| `deleted-packages`            | `@miniapp/db-types` / `sync-engine` / `st-extension`、`@repo/bridge-protocol`                              |
| `retired-identifiers`         | `apiStreamClient` / `platform_presets` / `chat_engine_mode` / `routes/llm-proxy` / `deduct_wallet_credits` |
| `chat-history-writer`         | `ConversationHistoryRepository` 之外读写 `chat_history`                                                    |
| `llm-chat-upstream`           | `upstream.ts` 之外打 `/chat/completions`                                                                   |
| `openrouter-generation-api`   | `openrouter-metadata.ts` 之外读 OpenRouter 用量统计                                                        |
| `payment-settlement`          | `PaymentSettlement` 之外调 `complete_payment_order`                                                        |
| `llm-usage-charge`            | `apply-charge.ts` 之外调 `chargeLlmUsage`（settle / sync-job 必须走 `applyLlmCharge`）                     |
| `legacy-model-tiers-contract` | 旧模型档位契约与 `llm_model_tiers` 回退（模型目录只有 catalog 一种形状）                                   |
| `wallet-bonus-grant`          | `grant_bonus_credits` 之外出现 `bonus_credits = bonus_credits + …`（发奖 RPC 必须调唯一入口）              |

**扫描范围只含活代码**（`packages/*/src`、`scripts/`，以及 `packages/shared/migrations/` 下 **日期命名的新迁移**）。三位编号的历史迁移 SQL、`docs/`、`ops/` 快照按定义就是留档，刻意不扫——改已执行过的迁移比留着它更危险；新迁移在 PR 阶段尚未执行，正是拦「新迁移又开一条旧链路」的时机。

每条规则的 `allow` 清单就是「这条主路径本人 + 测试夹具」。**往 `allow` 里加文件等于宣布又多了一个出口**，必须在 PR 描述里写清业务上为什么必须独立。

---

## 8. 部署

| 单元         | 包 / 镜像                       | 说明                                                                                                                                                                                                          | 平台           |
| ------------ | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| 平台前端     | `packages/frontend`             | Vercel 构建部署，对外域名绑定 Vercel                                                                                                                                                                          | Vercel         |
| 运营后台     | `packages/admin`                | 独立 Vercel 项目（Vite 静态构建）                                                                                                                                                                             | Vercel         |
| miniapp 后端 | `ops/docker/Dockerfile.backend` | Railway 服务 **`stminiapp`**（唯一对外 HTTP），容器内 :8080                                                                                                                                                   | Railway        |
| 支付快速对账 | 同上镜像                        | Railway 服务 `stminiapp-payment-reconcile-cron`：每轮后等待 30 秒，最多 30 单、并发 3、派发预算 25 秒；按 payment_reconcile_jobs 领取 8 小时内易支付未履约订单；到期后 3 次明确待付停查（11-19 候选，先迁移） | Railway        |
| 支付过期任务 | 同上镜像                        | Railway Cron `stminiapp-payment-cron`：`*/5 * * * *` 跑过期前回溯对账 + 判过期                                                                                                                                | Railway        |
| VIP 到期提醒 | 同上镜像                        | Railway Cron `stminiapp-vip-reminder-cron`：development / production 均以 `20 * * * *` 执行 `--write`；各环境仍由 `vip_reminders_enabled` 控制真实写入                                                        | Railway        |
| 数据与存储   | 托管                            | PostgreSQL + Storage；test 与 production 两个项目                                                                                                                                                             | Supabase Cloud |

**流量路径**：用户或内部使用者 → Vercel（页面 / SPA）→ backend 公网域名 → Supabase / OpenRouter / MiniMax。浏览器直接把 `/api/*` 发往 backend 域名，中间**没有任何反代**（ST 时代的 nginx 网关已随收敛退场）。

> 跨域直连要求变量成对配好，任一侧配错即浏览器侧请求全挂：Frontend Vercel 的 `NEXT_PUBLIC_API_URL` = backend 公网域名（build 期固化，改后需 redeploy）；backend 的 `FRONTEND_URL` allowlist 对应 Vercel origin。

**Railway IaC**：`.railway/railway.ts` 声明 `development`（跟 `dev` 分支）与 `production`（跟 `main` 分支）。两个环境都包含上述三个常驻/支付服务与 VIP 提醒 Cron；提醒以 `--write` 运行，但各环境仍受自己的 `vip_reminders_enabled` 开关保护。改动需 `railway config plan/apply`，且渲染 production 必须显式 `RAILWAY_CONFIG_ENV=production`。**`main` 分支自动部署生产**（四个服务的 deployment trigger 均为 `branch=main`）——合并进 `main` 即上线，数据库迁移需在合并前按 §7.4 手动执行。对 `dev` 的 PR 打上 `preview` 标签后，由 `railway-pr-env.yml` 拉起 `pr-{N}` 临时环境（变量继承 development，指向 test 库；去标签或关闭 PR 时删除，未打标签不创建）；workflow 会把支付过期 Cron 校准为包内 `tsx` 启动命令，并删除 VIP 提醒 Cron，保证 TEST 只有 development 的单一提醒调度器。

**支付入账路径**（TTZF 易支付，支付宝/微信 CNY）：`POST /api/epay/mapi.php` 建单；`GET /api/payment/notify/ttzf` 用应用密钥验证小写 MD5，校验 pid、本环境订单、渠道、交易号及精确金额；建单不发送可选 param，回调/查单不依赖其回传，旧通知扩展仍参与验签。轮询、回跳和 Worker 用 `GET /api/epay/api.php`（act=order）查单，只有 status=1 可结算。按用户指定协议，查询 key 仅进入服务端 HTTPS 请求，不输出到日志/异常/遥测，也不跟随重定向。所有可信结果仍进入 `PaymentSettlement.settlePaidOrder`，平台单号先 CAS 绑定，再复用订单行锁与 `fulfillment_applied` 原子履约。新订单 `EP` + 30 位随机十六进制，旧 Vexutopia 单只保留历史，不发送到 TTZF。建单超时或响应/写库不确定时保留 pending；无交易号也可按商户单号恢复。只有可信查单确认未付且超过本地期限才置 expired，晚付可重开；不批量关闭未知结果。回跳参数从不直接入账，退款只告警不自动扣回。支付告警 v4 使用建单/查单错误、已验签 TRADE_ERROR 与退款通知；关闭 PAYMENT_ENABLED 仅停止新建单，不停止配置完整时的回调/查单。无新增数据库迁移；上线联调和真机验收见 `ops/railway/README.md`。

**体验监控**（Sentry org `wangqiao` / project `st-miniapp`，前后端共用，靠 `service` 标签区分）：p95/p99 来自 Sentry Metrics（全量，不受 trace 采样影响），"卡了"以 warning 事件表达并自带 Replay。前端 `src/lib/perf/` 记录请求耗时与超时（`apiClient` 默认 20 秒超时，图片/语音生成等长耗时接口例外）、页面可用耗时与 4 秒卡住（大厅/聊天列表/会话页/充值）、三个核心按钮 2.5 秒无反馈、资源加载失败；后端 `lib/perf-metrics.ts` 记录每路由耗时（对话/语音/图片生成单独 `kind=generation`）、Prisma 操作耗时（连接池超时标 `pool_timeout`）、事件循环延迟。采样：trace 0.2、Replay 会话 0.05、Replay 报错 1.0。指标清单、看板与排查流程见 `.trellis/tasks/10-21-sentry-ux-monitoring/dashboard-and-runbook.md`。阈值均为初值，待基线校准。

短剧性能的唯一计时owner仍为drama-timing/媒体观察器；shared `dramaTimingStages`集中阶段定义，`definition=drama_v3`与兼容报告version=2分开。Faro/Loki提供全量目录/启动/首帧/阶段、结果与有限诊断摘要；OTel复用原Backend auth/db_read/assemble/sign分段；Pino保留有界单次请求/媒体诊断。首页/详情归属与目录起点绑定原观察，构建release统一为实际SHA，身份和签名URL不进Faro标签。

短剧列表与播放通过鉴权 `POST /api/telemetry/drama-timing` 接收有界客户端报告并保留Pino日志。达到5000ms的播放终态以及同一次观察的迟到network报告，以受控JSON正文经现有工程OTLP队列→Alloy→Grafana Cloud Loki，事件名 `drama.startup_diagnostic`；strict shared白名单、32KiB报告上限、256项既有队列与2秒出口预算不变。观察/视频/会话ID仅放日志正文，不进入指标或stream标签。无需Frontend变更或五秒快照；原十秒slow仍兼容但不写此Loki详情流。路由不再构造分析DB队列、不调用原观察RPC；写库代码、导入器与 `DRAMA_TIMING_PERSIST_ENABLED` 已于 2026-11-04 删除，历史表、旧SQL看板与清理job已于 2026-11-17 删除。新看板详情追加到 `st-engineering-drama`，final与network不能重复计作两次启动。能力受TAO/WebView限制，limited/no_entry/unsupported不是0毫秒；出口关闭、过载或页面强退仍可能丢失，202只证明接口接收。源码不代表已上线，见[计时说明](drama-playback-timing.md)和[看板操作说明](grafana/drama-playback-runbook.md)。

构建模式NEXT_PUBLIC_DRAMA_TIMING_MODE默认legacy，保留全量旧POST；此路由在任何模式下都不再写分析库。验证后显式unified且Faro配置有效时，POST保留100%≥5秒/非成功与5%不足5秒成功诊断，不再上传start，全量性能统计不采样。purpose=diagnostic还由repository/import防止历史补录。旧表/SQL视图/历史看板/保留期job已于 2026-11-17 删除。Backend兼容→Frontend默认legacy→验证→独立授权unified；回滚Frontend模式legacy仅恢复上传量，不恢复DB写入。详见[短剧统一口径](drama-playback-timing.md)与[切换说明](grafana/drama-playback-runbook.md)。

**本地页面验收**：`packages/ui-tests` 以虚构公开DTO提供HTTP/SSE场景，浏览器运行真实Frontend。手动与自动验收使用独立端口、状态和Next缓存，不依赖数据库、模型或支付；见 [移动端验收说明](../packages/ui-tests/README.md)。

**CI/CD**（`.github/workflows/`）：`ci.yml`（仅 PR 触发：typecheck / lint / import guard / **legacy guard** / 测试；前端与 admin build 只在进 `main` 的 PR 上跑；main 合回 dev 的 `sync/*` PR 整体跳过）、`docker-build.yml`（仅 PR 且改动 Dockerfile、依赖清单、lockfile 或 Prisma schema 时构建 backend 镜像）、`db-migrate.yml`（手动迁移）、`railway-pr-env.yml`（PR 临时环境，需打 `preview` 标签）。Vercel 和 Railway 都直接从 GitHub commit 构建；仓库不再发布 GHCR 镜像。

> 运维遗留（需人工处理）：Railway production 控制台的 `nginx-pro` / `st-bundle-pro` / 卷 `st-data-pro` 与两侧 `ST_*` 变量待手动删除（见 `ops/railway/README.md`）；废弃的 `pr-276` 环境仍挂着一条 `branch=main` 的 trigger；`Dockerfile.frontend` 仍是隐式 pnpm 取包写法（backend 已在 PR #295 修复构建卡死）。

---

## 9. 边界与例外

- **旧 bot 体系**：`public.*` 的 bot 数据已迁出本库；残留的 `public` 函数（`compute_daily_metrics` 等）只改了限定名、存废另开评审。
- **simulation 测卡系统**：`miniapp_simulation` schema 已随 090 删除（保留 `characters.is_test` 标记），`shared/api/simulation` 契约已删。测卡系统自身的规划不由本项目裁决。
- **`analytics`**：看数专用，任何域不得把它变成运行时依赖（归属地图红线）。
- **平台预设**：ST 酒馆格式预设（`st_platform.platform_presets`）连同 admin 管理通路已全部删除（087/088），数据执行删除前已导出留档。自建预设格式见 §10 的 M4。

---

## 10. 完成度与待办

### 10.1 已落地

| 能力                                                                                      | 位置                                                                                                                                         |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 会话数据模型 + 轮次/重生成语义 + 原子 RPC                                                 | migrations 069~073 / 077~079、`ChatSessionRepository`、`ConversationHistoryRepository`                                                       |
| Prompt 引擎（含平台规则三件套与降级）                                                     | `features/engine/`                                                                                                                           |
| 正文字数水位 + 会话长期记忆 + Anthropic prompt cache                                      | 20261110、`features/story-memory/`、`prompt-caching.ts`                                                                                      |
| 生成与计费出口（含 finish_reason 计费闸门）                                               | `features/generation/` + 081/082                                                                                                             |
| 对话 REST + SSE（含置顶 / 标题 / 分页）                                                   | `routes/conversations.ts` + `features/conversations/`                                                                                        |
| AI 回复后处理（版本快照、Admin 工作台、Frontend/Admin 共用 renderer，TEST/PR 真机已验收） | `shared/src/text-postprocess`、`routes/text-postprocess.ts`、`packages/reply-renderer`、Frontend/Admin 接线、20260928–20260930 migrations    |
| 自研聊天 UI（M5：气泡 / markdown / 流式 / 重生成 / 工具箱）                               | `frontend/src/app/chat/` + `components/chat/`                                                                                                |
| 角色回复图片（代码/test migration 已落地，开关默认关，真实验收待完成）                    | `routes/images.ts` + `features/image/` + `features/generation/image-upstream.ts` + 20260914                                                  |
| 图片创作广场（独立 Venice 生成、分享返利、feed/详情/点赞/用同款、seed 导入能力）          | `routes/image-plaza.ts` + `features/image-plaza/` + Frontend `/create*` + 20261012/20261013 migrations                                       |
| 语音消息生成（DeepSeek 写稿 + MiniMax TTS）+ 按次计费链路（开关默认关）                   | `routes/voice.ts` + `features/voice/` + 080 / 105                                                                                            |
| 裂变邀请（邀请码 / 绑定 / 拉新送畅聊 / 运营台明细与海报）、简介挂链接                     | `routes/invite.ts` + `routes/bio-link.ts` + `features/growth/invite-rewards.ts` + `features/bio-link/` + 105~109、20261210 + admin           |
| 官方社群入群奖励（webhook 自动 + 既有成员手动校验）                                       | `routes/community.ts` + `features/community/` + 108 / 109                                                                                    |
| 大厅推荐排序 v3 + 运营置顶 + 排序参数运营化                                               | 074 / 088 / 093、`features/lobby/`                                                                                                           |
| 支付入账（Webhook/查单/批量对账）+ `settled_by` 溯源 + 平台信号告警                       | `features/payment/` + 103 + Railway 对账/过期/告警服务                                                                                       |
| VIP 会员、策略、折扣计费、媒体免费次数与到期提醒（TEST 真机已验收；Production 未开通）    | `routes/vip.ts`、`features/vip/`、`features/payment/`、`features/generation/`、Admin `VipStrategyView`、`20260921`–`20260924` VIP migrations |
| Schema 划分一阶段（八域物理布局，test + 生产）                                            | 097~099、`getDomainDb`、Prisma 多 schema                                                                                                     |
| 数据库集成测试                                                                            | `*.integration.test.ts`                                                                                                                      |
| 大厅 / 收藏 / 钱包 / 签到 / 消息中心 / 站内客服                                           | `routes/*` + `frontend/(main)/*`                                                                                                             |
| 运营后台（managed 配置 / 回复富文本工作台 / 角色卡 / 公告 / 发布历史 / 回访赠送）         | `packages/admin` + backend admin 通路                                                                                                        |

### 10.2 待办

| 项                             | 状态 | 说明                                                                                                                                            |
| ------------------------------ | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| VIP Production 发布            | ⏳   | 代码与 TEST 验收已完成。Production migration、购买开关、提醒 Cron 和提醒开关仍关闭，需产品在 T9 明确批准后逐项打开                              |
| 图片广场 test/Production 发布  | ⏳   | 三份 migration 已在 test 验证；8,032 条初始作品已导入，22 条不可用源资源隔离；真实 UI/provider canary 待完成，Production 另行授权               |
| Schema 划分批次 D 收口         | ⏳   | 观察期后删空壳 `miniapp` schema；补做需登录态的 7 项应用层验证（交接文档 §一）                                                                  |
| chat_history 列级瘦身          | ⏳   | `history` 列（TOAST ~10 GB）处置方案另立项；A 档 `llm_usage_cache`、B 档观测列待删（历史盘点：`git show b4491cd^:docs/schema划分专项.md` §2.5） |
| 语音按次计费开启               | ⏳   | 链路已随 105 落地，`voice_billing_enabled` 默认关；开启是运营决定，且该 key 尚未纳入 admin managed key，目前只能走迁移改                        |
| `llm_model_tiers` 回退分支删除 | ✅   | R1-B 已删除旧 key、旧契约、端点和双缓存；`model-tiers.ts` 只读 `llm_model_catalog`，故障时退到内置 `DEFAULT_CATALOG`，不是旧 tiers 回退         |
| M4 自建预设格式                | ⏳   | 明确不沿用 ST 格式；旧预设数据已删（088），从零设计                                                                                             |
| 角色卡人设字段进 prompt        | ⏳   | v1 只用 `system_prompt`，待新卡写法定稿后决定                                                                                                   |
| 支付 remediation 遗留          | ⏳   | 补账护栏与审计项见历史文档 `git show 7541a54^:docs/payment-missing-credits-remediation.md`                                                      |
| Railway 控制台遗留清理         | ⏳   | `nginx-pro` / `st-bundle-pro` / `st-data-pro` / `ST_*` 变量 / `pr-276` 环境，人工确认删除                                                       |
| `users.st_handle` 等遗留列     | ⏳   | 代码侧已停止写入、`st-bridge` 已删；剩迁移 111（DROP NOT NULL，**须先于代码上线**）与 112（DROP COLUMN，观察期后）                              |
| `Dockerfile.frontend` 取包层   | ⏳   | 与 backend 同款的构建卡死隐患，仅 `staging-*` 构建受影响                                                                                        |
| `api-contract` 独立包          | ❌   | 不建，职责留在 `shared/api`                                                                                                                     |

---

## 11. 环境变量（backend 主要项）

| 变量                                                                               | 用途                                                                          |
| ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `DATABASE_ENV` + `PROD_*` / `TEST_*` 变量组                                        | 选择环境并注入下面的标准名；非 prod 连生产库需 `ALLOW_PROD_DATABASE`          |
| `DATABASE_URL` / `DIRECT_URL`                                                      | Prisma 连接                                                                   |
| `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_PROJECT_REF`              | supabase-js 与环境隔离校验                                                    |
| `LLM_UPSTREAM_URL` / `LLM_API_KEY`                                                 | LLM 上游（默认 OpenRouter）与平台真实 key，仅 backend 持有                    |
| `VENICE_API_BASE_URL` / `VENICE_API_KEY`                                           | Venice OpenAI-compatible 上游与后端凭据                                       |
| `SURPLUS_API_BASE_URL` / `SURPLUS_API_KEY`                                         | Surplus Intelligence OpenAI-compatible 上游与后端凭据；Admin 浏览器不接触密钥 |
| `MINIMAX_API_KEY` / `MINIMAX_TTS_URL` / `MINIMAX_TIMEOUT_MS`                       | 语音合成上游                                                                  |
| `DEEPSEEK_API_KEY` / `DEEPSEEK_URL` / `DEEPSEEK_MODEL`                             | 语音台词写稿上游                                                              |
| `LIAOBOTS_AUTH` / `LIAOBOTS_BASE` / `GROK_MODEL`                                   | 图片 Grok/Liaobots 主上游；鉴权仅 backend secret                              |
| `REPLICATE_TOKEN` / `REPLICATE_BASE` / `Z_MODEL`                                   | Grok 失败后的 Replicate Z 图片降级通道                                        |
| `IMAGE_GENERATION_TIMEOUT_MS` / `IMAGE_DOWNLOAD_TIMEOUT_MS`                        | 图片 provider 与下载超时                                                      |
| `IMAGE_WORKER_ENABLED` / `IMAGE_WORKER_INTERVAL_MS` / `IMAGE_WORKER_LEASE_SECONDS` | 图片数据库任务 worker 与租约控制                                              |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_WEBHOOK_SECRET` / `BOT_INTERNAL_SECRET`           | InitData 验签、webhook 与 Bot 内部端点鉴权                                    |
| `TELEGRAM_COMMUNITY_BOT_TOKEN`                                                     | 官方社群 Bot：成员校验 `getChatMember` 与 community-webhook 密钥派生          |
| `CS_SERVICE_URL` / `CS_SERVICE_SECRET`                                             | 独立客服服务地址和共享密钥（Bot 转发与 `/api/support/*` 代理）                |
| `ADMIN_PLATFORM_URL`                                                               | 运营后台 CORS                                                                 |
| `FRONTEND_URL`                                                                     | CORS 与支付回跳                                                               |
| `PAYMENT_ENABLED` / `PAYMENT_RETURN_URL` / `PAYMENT_NOTIFY_URL` / `TTZF_*`         | 新建单开关、HTTPS 回跳/通知地址、易支付应用 ID/密钥及网关根地址               |
| `CHARACTER_STORAGE_BUCKET`                                                         | 角色卡资源 bucket（默认 `character-assets`）                                  |
| `DEFAULT_USER_AVATAR_URL`                                                          | 平台默认头像                                                                  |
| `CHAT_HISTORY_SYNC_ENABLED`                                                        | OpenRouter 用量回捞定时任务开关                                               |
| `LOBBY_RANKING_REFRESH_ENABLED`                                                    | 大厅推荐排序分每日重算开关                                                    |
| `SENTRY_DSN` / `SENTRY_ENVIRONMENT` / `SENTRY_RELEASE`                             | 异常上报（release 缺省回退 `RAILWAY_GIT_COMMIT_SHA`）                         |
| `MOCK_AUTH` / `DEV_AUTH_BYPASS` / `LOG_LEVEL` / `LOG_PRETTY`                       | 本地开发与回归脚本旁路                                                        |

Vercel 侧关键变量：`NEXT_PUBLIC_API_URL`（用户端 backend 公网域名）；`NEXT_PUBLIC_DRAMA_STREAM_ORIGIN`（Cloudflare Stream 播放域名 `https://customer-*.cloudflarestream.com`，与 backend `DRAMA_STREAM_HOST` 同值，只用于短剧起播 preconnect；缺失或格式不符时不输出提示，build 期固化，改后需 redeploy）。Backend CORS 对应变量由 `packages/backend/src/platform/config.ts` 解析；`ops/env/*.example` 示例文件比实际清单窄，以代码为准。

> ST 时代的 `ST_*` / `LLM_PROXY_TOKEN_SECRET` 等变量应用已不消费；Railway IaC 的 `preserve()` 与生产控制台可能仍留名，属待清理项（§10.2）。

---

## 12. 相关文档

**现行入口（当前 checkout 即可读）：**

| 文档                                   | 内容                                 |
| -------------------------------------- | ------------------------------------ |
| 本文件                                 | 架构铁律、包边界、九域、迁移与验证   |
| `ops/railway/README.md`                | Railway 部署拓扑与运维流程           |
| `packages/shared/migrations/README.md` | 迁移执行通道、命名、账本（操作备忘） |

各包 `CLAUDE.md` 已删除，后端/前端硬规则以本文铁律为准；后续模块上下文放到 spec，不要再在各包下恢复一份。

> **历史文档不在工作区。** 专项文档分两批清过：`b4491cd`（ST_remove / context-window / schema 划分计划）、`7541a54`（含 schema 归属地图等其余 14 份）。取回：`git show b4491cd^:docs/<文件名>` 或 `git show 7541a54^:docs/<文件名>`。下列条目只供追溯，**不是现行权威**。

| 历史文档                                                     | 当时内容                             | 取回                                                            |
| ------------------------------------------------------------ | ------------------------------------ | --------------------------------------------------------------- |
| `docs/ST_remove.md`                                          | ST 替换总方案                        | `git show b4491cd^:docs/ST_remove.md`                           |
| `docs/schema归属地图.md`                                     | 八域归属原稿（豁免已收回本文铁律 8） | `git show 7541a54^:docs/schema归属地图.md`                      |
| `docs/schema划分专项.md`                                     | miniapp 表盘点                       | `git show b4491cd^:docs/schema划分专项.md`                      |
| `docs/schema划分-一阶段执行计划.md`                          | 099 批次与回滚纪律                   | `git show b4491cd^:docs/schema划分-一阶段执行计划.md`           |
| `docs/schema划分-批次A进度交接.md`                           | A/B/C0~C3 执行记录                   | `git show 7541a54^:docs/schema划分-批次A进度交接.md`            |
| `docs/context-window-and-prompt-cache.md`                    | 双水位线与 prompt cache              | `git show b4491cd^:docs/context-window-and-prompt-cache.md`     |
| `docs/payment-missing-credits-remediation.md`                | 支付四路入账复盘                     | `git show 7541a54^:docs/payment-missing-credits-remediation.md` |
| `docs/st_handle退场方案.md`                                  | st_handle 退场步骤                   | `git show 7541a54^:docs/st_handle退场方案.md`                   |
| `packages/backend/CLAUDE.md` / `packages/frontend/CLAUDE.md` | 已删除的包级 AI 规则                 | git 历史                                                        |

### OpenRouter T10 历史处置与账务契约边界

新增历史处置SQL在同一事务内规范化OR受控诊断、仅补NULL厂商原名事实并清父表旧JSON。非白名单key、referer/外部用户/嵌套response及错误自由文本明确丢弃、不归档；类型/长度/非负数/整数范围、provider与ID验证，父表及专表JSON指纹CAS保护变化，最多2000候选且预算前不解TOAST。正文、业务finish_reason、计费快照/金额/charge/dedup/quota不写；Venice仅在既有明细事实保全后清父表冗余诊断，不改变mapper/表。

主表DROP文件在两库未执行，T10修正原过宽账务守卫：以schema账本checksum+applied_at定义引入快照前历史，明确终态账单/持久dedup/失败未扣/旧pending分类。旧pending保留账单和专表ID、不伪造已结算；未知成功记录、新契约漏快照、身份/状态冲突、旧字段关联reserved继续停止。健康专表调用不因清理要求中断。账务跨域仅只读；历史归档表、后台补扣worker与通用搬运层均未新增。

### 出字后兜底：中断或拒答 → 擦掉重写（2026-11-24）

首字兜底只管出字前；出字后由 `features/generation/stream-pass.ts` 读流并用我方规则当场判定（不等供应商事后元数据）：出字后连续 `stall_ms` 没有新的可见增量判中断（卡住的当下分不清断了还是慢，按中断处理），流内错误块（如 Surplus `stream_incomplete`）与 `content_filter` / `error` 结束原因收到就当场掐断、不等上游关流；其他非 `stop` 结束原因、无 `[DONE]` 断开等流结束时判，谁先到算谁；已见 `stop` 或 `[DONE]` 只是迟迟不关流的，到 `stall_ms` 按写完处理；正文照常输出，只在前 `check_chars` 字里找运营词池关键词，命中即判拒答并掐断。`stream-recovery.ts` 用首字兜底同一模型与供应商偏好、按原 messages 重写一次（思考参数与显示规则同首发，要显示的思考也算出字；2026-11-27 起，此前固定关思考、只认正文）：兜底第一次出字（思考或正文）前下发 SSE `reset`，客户端清空这条回复已显示的正文与思考，进程内交付缓存同步清空；兜底 `fallback_first_token_ms` 内没出字就放弃且不擦，兜底不再兜底。供应商拒绝或内容过滤且涉及未成年人时不重写，技术故障不做该判断。救回 → success 正常扣费；没救回 → 原中断语义免扣，落库为用户屏幕上留着的内容。配置为托管 `chat_recovery_config`（缺失/配坏 = 关闭）；交付那一路的结束方式记 `ops.llm_calls.stream_end`，兜底调用 role 为 `rewrite`。旧前端忽略 `reset`，done 后按落库内容恢复。设计见 `.trellis/tasks/11-24-chat-recovery/`。

### 首 token 兜底与业务体验数据（2026-10-23）

自研 send/regenerate 统一进入generation/execute，冻结原型号计费/权益和同一个charge ID。首发实际POST起默认最多4秒，兜底实际POST起最多2秒，用户提交到实际可见首字默认10秒总硬限；前置、切换、网络和显示另计，不能称4+2等于用户总时间。思考模式不豁免，开启后的可读思考文字可作为首字。总预算不足时缩短/跳过首发，阶段截止与总截止区分记录。同型号不重复POST但仍遵守首发等待。交付选择/账务CAS不变。

`experience.chat_generation_requests/attempts`拥有请求/尝试事实；新增nullable兜底时限、客户端实际等待结束耗时、服务端超时阶段，旧行不回填。`analytics.chat_first_token_facts/report`只读派生。前端`visible_dom_after_frame_v2`扫描可见非空白文字片段及滚动裁剪，修复v1只看首字符的漏判，v1/v2隔离。最终无字失败率包括提前模型超时、总截止、上游失败；后台/缺报/主动取消不算成功。客户端10秒无字提示重试并确认取消，已经完成的终态受保护，首字后不按该timer中断回复。后端以路由入口独立单调时钟保护，不能冒充客户端体验。

Admin 在“运营配置 → 兜底配置”集中编辑兜底型号、每型号等待与全局上限/目标，复用模型目录的同一草稿/发布/恢复通路。每轮冻结兜底型号，prepare RPC 从请求快照读取，分析事实与报表保留该型号；不新增配置key或secret。客户端只能经鉴权和精确身份校验 API 回报。应用与两份基础迁移已通过 #461 生产发布，Telegram 真机验收尚未完成。

Grafana 通过 `20261023_grafana_first_token_reader.sql` 正式迁移为既有登录角色授予 NOLOGIN reader 会员关系，只读新事实/报表及父表三列，正文与写权限不开放；先 TEST 后 production。独立业务看板默认最近24h、全部有请求型号，主图只使用客户端实际显示总首token秒数、兜底触发率、前台已知结果超时率，并同时展示样本与覆盖率。供应商/后端耗时保留在原始事实中供排障，不进入该业务看板。本期无 AI、自动调参或定时任务。详见 [首 token 运行说明](first-token-fallback.md)。

新轮首 token 可见确认与计费：`20261026_first_token_visible_billing.sql` 将客户端真实可见回报加入既有计费资格判断；服务端完成而客户端超时无字时不扣星尘、不消费免费次数。缺报 pending 后保守免收，既有 sync 依据 RPC 实际 pending 保留回捞；存量政策不改。超时采用灰色轻提示。详见 `docs/first-token-fallback.md`。

### Grafana 轻量经营投影（2026-10-26）

`20261026_grafana_light_core.sql` 在 analytics 增加近14天的日期/型号派生汇总，仅由owner cron维护；产品运行时与计费不依赖。一个30分钟任务只更新今天和昨天，每条SQL5s/lock1s/禁并行，报表读者仅可SELECT聚合。替代11个全历史物化刷新；旧对象/业务数据保留，冗余看板退出常驻查询。请求次数、每日独立用户、已记录成本下界、实扣星尘与completed实收分开，展示缺报/更新时间；真实首字仍来自独立客户端观测。细节与执行状态见docs/grafana/README.md和任务验收。

主动停止政策（2026-10-26）：取消DTO兼容新增reason=user_stop|first_token_timeout，缺省不决定计费；服务端请求策略位既有false、新轮true。显式手动停止持久化user_cancelled，CAS完成先赢仍按完成处理；已冻结快照时按原charge_id异步结算，免费权益先收口再解除会话占用，preheader没有generationId也使用原价。billing资格user_stopped要求服务端标记与匹配快照，系统截止优先waived；免费权益消费一次。新原因不得被上游stop或sync覆盖，历史cancelled保持免扣。新增取消CAS RPC与固定默认策略列，无额外通知、轮询、cron或表/索引；异常沿用有界恢复，钱包待结算不阻挡停止确认。

## 历史：可恢复交付协议 v3（2026-10-27）

本节取代旧版“当前未可见→自动取消/免单”的运行规则。后端4秒首发、2秒兜底、10秒总首字预算仍由正式配置决定；模型在预算内选中有效首字后立即放行，意图/身份持久化与传输并行，结算前必须确认。断连写入返回false，不冒充客户端已收到；断连不终止生成。

客户端v3记录真实接收/显示时间，收到后视口未显示不触发取消；hidden/page_left是观测中断，返回实际显示可更新记录且保留后台标记。前台超过预算未收到的事实锁存，不因后续可恢复而抹除。新策略拒绝旧页面的first_token_timeout取消指令；真实截止由生成服务控制，明确user_stop仍走原价一次结算。

回复恢复复用有权限的会话详情与原活动轮询。活动快照最多128轮、125秒，每轮正文256Ki字符/公开思考64Ki字符，按user/session/revision隔离；一次first_token_preview检查点最多2048字符，最终正文仍由chat_history持久化。跨实例/进程重启读取检查点和最终结果，不宣称进程内快照持久。公开思考不写入正文或后续prompt。

recoverable_delivery仅新Backend显式启用；旧请求/终结账单不回填、不追扣。离页/后台已完整保存且可取回的正常回复不免单；真实系统截止/前台无接收超时免费，主动停止原报价原权益一次。缺回报继续pending，预算+15秒仍缺报按保守免单处理，避免服务端完成先扣费而客户端随后报告失败。只有思考无完整正文不自动收费。内部billing gate复用visible返回值表示已满足该轮交付策略，并非声称用户当时正在看。

唯一新增迁移20261027_recoverable_chat_delivery.sql：experience拥有策略/首字检查点，billing资格函数读取事实；analytics只追加无正文的策略/时刻/失败锁存字段。无新cron、逐token数据库写、业务回填或公开权限。先TEST、后生产迁移、后Backend/Frontend。回退保留新增对象和终账，必要时forward-fix。

验证：本任务release-review记录自动化、真实PG、TEST流/浏览器和生产版本证据；测试通过不等于线上1%目标已达成。看板v3区分前台等待超时与系统无首字截断，显示分布只用浏览器业务侧实际时长，后台/缺报不填0。

聊天出字准备：上下文读取与新轮身份写入并行，prompt 保存与独立报价/权益准备并行；派发前保持必要持久化门禁。停止轮询仅投影两个状态字段，交付观测/供应商补录不占首字路径。相关迁移与验证见 `.trellis/tasks/10-27-chat-preparation-db-pressure/`。

## 客户端首字交付 v4（2026-10-28）

新客户端用 `client_committed_v4` 替换屏幕可见检测：提交动作 → 本轮正文或已开启的公开思考首次提交到 React 消息界面状态。它是业务侧交付口径，不是像素/阅读证明。滚动位置、气泡是否在视口、思考是否折叠均不参与；received 仅供分段排查，不能取消截止。提交时间达到当轮 deadline 即归超时，计时器延迟不能变成超时后的成功。

send/regenerate 携带可选 `first_token_measurement`；后端通过既有 begin RPC 的同一次 INSERT 写入现有 measurement_method，缺报请求仍属于 v4。每轮首次结果不可改写；离页/后台独立终态，生成仍可继续并在返回时恢复。迟到回复可展示但不改写已超时记录。旧 v1-v3 保留兼容，历史独立筛选。

统计复用现有 first_token_visible_ms 列承载按版本定义的时长，不增加表、cron、轮询或逐 token 写入。主指标为前台已知结果的无字时间截断率；成功分布只取截止前已交付样本，离页/缺报及覆盖率同时显示。后台和缺报不能当成功，不用服务端或供应商 latency 填补客户端数据。v4只改变观测口径；最新竞争策略见后文，总首字上限10秒与1%目标保留。

系统超时免费、免费预留释放；主动停止沿原报价/权益一次结算。计费继续用一次交付结果和服务端持久化终态保障正确性，不依赖滚动/阅读。已结算记录只补调用元数据，不重进计费；归档明细依永久去重返回显式 archived 终态，不重扣、不伪造账单；failed 进入已有有界退避。缺报沿用原预算+15秒保守收口，不增加新计费任务。

迁移为 `20261028_client_committed_first_token.sql`、`20261028_llm_archived_charge_result.sql`，均仅替换既有函数，保留 ACL 和历史数据。先 TEST 验证、合 dev，再生产迁移 → Backend → Frontend/看板。发布证据见任务 release-review；1%是否达成须由上线后的 v4 样本判断。

## 首发与兜底竞争交付（2026-10-28）

首发实际派发后达到型号阈值（默认4秒）启动兜底，首发继续；两路共用原10秒首字截止，任一路先出现有效正文或已开启公开思考即锁定唯一赢家，立即中止败方。`fallback_timeout_ms`字段保留兼容，默认2000仅作为前置过慢时提前启动兜底的预留时间，不再是兜底自身硬截止。同型号不并发重复请求，可等到总截止；首发明确失败只允许一次顺序兜底。历史阶段预算不回填，新旧策略按实际发布时刻分窗；客户端仍用v4，总耗时不相加两路并行等待。

只消费赢家的replay与原charge_id结算，原报价/权益、超时免扣、主动停止和离页恢复规则不变。败方立即取消，不为排查drain；只把已接收的正文/公开思考有界片段和race_lost原因并入原attempt一次异步终态写，不发给用户、不进上下文、不另计费。正常attempt最多派发/终态两次observe；删除旧首发额外元数据补读，无新cron/轮询。diagnostic保存不阻塞首字，赢家身份仍须持久化才能结算。

新迁移`20261028_first_token_race.sql`扩展现有attempt诊断列并解除禁止首发回赢的守卫，保留数据库单赢家CAS/PT409；Grafana仅获原指标列权限，不能读诊断正文。先本地与TEST验证、合dev，再生产迁移和应用/Admin/看板。回退应用保留诊断列与原账务，不扩权限，不改历史数据。

## pr-525 Preview 短剧 Bunny 分发（历史 TEST 验收）

PR #525 合入 dev 时的 TEST 适配：只有 Railway 环境名 pr-525、数据库 target=test 且 DRAMA_CDN_ENABLED=true 时，正常 /api/dramas/:id/play 返回 Bunny 地址；DRAMA_CDN_TOKEN_KEY 仅存 Backend。移除独立 /drama-cdn-experiment 页面与专用接口、用户/样本白名单。正常 Telegram 鉴权、剧/集归属和私有桶保持；该版本其他环境仍走 Supabase。pr-525 已完成配置切流与真实媒体功能预检：不同 TEST 对象的起始/中段 Range、源字节比对及热缓存鉴权负例通过；正常 API 向无实验白名单的测试身份返回 Bunny。Telegram 手机实际手感仍待验收，不宣称提速。操作与恢复见 ops/drama-bunny-preview/README.md。

Backend 复用 DramaSignedUrlCache 的有界缓存和 single-flight，先申请 TEST 对象级短期源签名，再按完整对象路径与 origin_token 生成 Bunny HMAC-SHA256 token。用户 URL 到期早于源签名至少60秒；缓存不得改写原到期时间。Bunny 规则只将 /preview-test/\* 映射到固定 TEST host 的 drama-videos 私有桶。无数据库迁移、媒体代理、转码或存储复制；启用配置错误返回不可播，不静默直连掩盖切流失败。

Bunny动态Origin实测：`Path.1-`在保留文件名时也保留原query，不可在其后再拼`?token=`。标准归档键`videos/<video_id>/original`应使用`%{Path.1-2}/%{Url.Filename}?token=%{Query.origin_token}`，避免CDN查询混入源JWT；新路径层级需重新核验。

## 六秒预算与有限补报（2026-10-29）

生产运营目录版本97已由用户发布：总首字上限6000ms、启用型号启动兜底阈值2000ms；停用型号保留原值。本次代码发布不覆盖该配置。Shared全局缺省改为6秒，新增型号仍默认4秒；正式配置与每轮冻结值优先。首发继续参与竞争，先出有效正文或已开启公开思考首字即锁定赢家并立即停止另一方。只有首字受截止约束，完整回复不受6秒限制。此前10秒样本保留原冻结预算，分析时分窗。

SSE start携带当轮冻结总预算。客户端若持有旧目录缓存，按原点击时间修正剩余等待，不从收到start重新计时，也不改写已产生的首份终态。离页/后台仍是独立结果，后台生成与返回恢复保持原行为。

首份结果沿用原回报API，浏览器按Telegram用户暂存未确认的标量回执，不保存正文、凭证或授权信息；最多20条、24小时过期。保留即时最多3次尝试，耗尽后最多再补1次；每次包括排队和body最多3秒。成功即删除；启动、联网、返回前台触发串行补发，每次最多4条、30秒冷却，无定时轮询或服务端扫描。进程被强杀且尚未产生终态仍可能缺报，不能补成成功。

早于SSE身份的非成功v4终态可用原request_id上报。既有RPC按现有client_request_id索引最多读取2条，校验用户与会话且唯一时才定位；歧义不猜，成功结果仍必须有消息编号与revision。首份终态后的重放不UPDATE。迁移20261029_first_token_receipt_recovery.sql仅替换既有函数；不增加表、索引、cron、逐token写入或历史回填，不改变超时免扣、主动停止及正常回复一次计费。

发布顺序：本地PG/测试→TEST迁移与应用验收→先合dev→生产迁移→Backend/Frontend/Admin→Grafana说明；配置只读核对版本97。回退应用保留兼容RPC，必要时前向修复，不删除账务。

### MiniApp 轻量开屏与启动分包（2026-10-30）

RootLayout随HTML交付独立框架绘制确认与原生ready脚本，Providers继续原业务初始化并补报真实早期时间戳；SDK负责未支持路径的兜底与通知去重。BrowserTracing首屏后安装，错误捕获和Metrics仍在启动期生效。本次第三点仅拆分非首屏模块与纯展示导航；`EntryShell`引用不挂query/store的`bottom-nav-shell.tsx`，归因网络逻辑在原background阶段动态加载，历史首字回执恢复在原afterFirstScreen门禁后动态导入，聊天直接同步导入回执实现。startParam及邀请pending在清理URL前捕获，支付/身份/Replay核心和当前页面请求不增加等待。保留生产现有移动端策略与底栏串行预热，不新增第二套预热或首帧状态。保留旧基线与第一二点后基线，第三点发布后分别直接比较，不相加。基线来源、版本差异与P95≤4秒验证边界见[开屏优化说明](miniapp-startup-performance.md)。

### 本地候选：最近十轮消息修订

角色聊天显示与入模统一读取 experience.session_chat_history，其会话级覆盖来自 experience.chat_message_overrides。PATCH /api/v1/conversations/:id/messages/:messageId 用服务端身份和 expected_version 校验，只允许最新逻辑轮号向前十轮的单条编辑/删除；开场白、流式生成中、过期版本拒绝。原 chat_history 继续作为生成与计费事实，分支在创建时复制覆盖快照，删除用无正文占位保留轮号。未执行远端迁移/发布，固定验收入口见 ui-tests README。

## 兜底供应商与调用前等待（2026-11-02，本地候选）

复用模型目录字段 `fallback_provider_routes: [{model_id, preferred_providers: [first, second]}]`，每个兜底型号独立绑定两个供应商。旧1017缺省Together/Crusoe；其他型号发布必须补齐。仅兜底attempt发送 `order + sort: latency + allow_fallbacks: true`，首发沿原策略，模型屏蔽规则保留。先完成 `20261102_fallback_provider_priority.sql` 的TEST验证，再发布兼容Backend与Admin；迁移只扩展既有配置写入校验，不新增运行时I/O。运营继续保存草稿后发布。

调用前将兜底路由配置提前，与其他配置同批；付费轮余额只读预检与上下文准备重叠，冻结报价和结果本轮复用。缺钱包按0余额拒绝，不为预检初始化钱包。鉴权、开轮、报价/prompt持久化仍在dispatch前；6秒、两路竞争、单次交付/计费不变。

现有OTLP/Grafana增加调用前五段墙钟和出站五段指标。只用内存时间戳、既有attempt终态日志及慢准备摘要，不新增监控表、SQL、扫描或任务。调用前各段仅覆盖完成门禁的请求；出站未到达的阶段保持缺失。分位数不能相加，发完请求至响应头也不能称为纯模型耗时。业务主图继续看点击到首token及总截止无字率。

### 角色推荐批次（2026-11-02，本地待发布）

公开角色目录继续共享缓存；鉴权POST `/api/characters/recommendation` 兼容个人顺序ID和批次时间，新客户端可选取前12张公开角色摘要，支持open/resume/refresh/undo；曝光POST同路径`/exposures`合并最多40张。private no-store、每用户短事务锁、request_id/CAS、当前/上一批恢复，前端按用户隔离query/storage与返回位置。24h只在新浏览判定，浏览中不定时重排；搜索/最新沿用原用途。

`features.lobby_recommendations`保存当前/上一批完整顺序与3批头部摘要；`lobby_exposures`保存每用户卡最近实际曝光及3批幂等环。均RLS开启、仅后端权限，跨schema FK到app_core根用户/角色，删除级联。曝光需50%连续1秒，遮挡/hidden/搜索/最新/恢复中不计，前端合并、失败不阻塞。

原lobby_ranking_scores增加qualified-v1与可信分/样本/时间。启动及每小时在专用连接的任务锁内核对成功记录。同一评分口径24小时内跳过历史聚合；评分与完成时间在同一事务提交，失败按下次检查重试。评分job只以资历过滤后达到样本门槛的新证据写可信记录，不回填旧分。当前成熟低分优先；缺近期样本保留过去可信分，超过90天只给探索机会。抽选底线40、头档70是初版值；可轮换头档不足可用其他可靠卡补位。相邻前12目标最多2张重复，质量/库存不足时有标记地放宽，不保证没有库存时硬兑现。金框仍由列表/详情/收藏共用的全局资格出口决定，不按个人前排位置产生。

运营复用`lobby_ranking_params.rotation`（默认直接全量、24h、重复2、探索2）。2026-11-03 起停用运营固定位/主推候选：后端不再读取 `lobby_pinned_characters`，推荐排序、金框与个人轮换均按无固定位逻辑运行（数据库配置行保留未删）。迁移先于Backend；直接全量生效，新质量证据未就绪时沿用可靠的旧排序。运营不展示启用/灰度开关，保留新表和证据，不DROP。实际生产状态以发布记录为准。固定SQL/算法/HTTP验收`pnpm test:lobby-ranking`，UI `@lobby-rotation`沿用本地环境，未连接真实业务数据。

### 创作者数据（2026-11-02，本地待发布）

Frontend `/creation/data` → `lib/api/creator-analytics.ts`（用户隔离React Query）→ Telegram鉴权 `/api/creator/analytics` → creator analytics repository。一个只读接口按 section 返回 overview / works / rewards / feedback / characters，严格shared schema及服务端分页。首页每类3条，列表默认4条，选卡8条；page_size上限20。北京时间自然日、as_of分页截止时间、同一角色与周期过滤贯穿总览和明细。当前获赞/收藏独立于期间；评论按期间读取。

权威源：app_core.character_creations确定本人归属；experience.chat_history按(session_id,turn_index)合并成功revision，先取最早成功时间再筛窗口，排除作者及branch_inherited_turns范围；分支引用与会话message_count不参与。按同卡玩家>=10轮和>=2自然日衡量深聊/回访，跨卡总人数按人去重。billing.character_creator_rewards将credited_amount按created_at计正、reversal_recovered_amount按reversed_at计负，不把毛奖励/抵扣当到账，不按当前visibility过滤。公开反馈沿用稳定匿名作者；不向浏览器返回玩家ID、私人对话或原始draft。

参数化SQL限本人范围，事务只读、单查询6秒/事务8秒、服务端503明确失败；封面URL在事务外复用签名resolver，失败降级占位。无新DB对象/物化统计/后台任务，不写账务。先Backend后Frontend，回退仅撤入口与只读接口。现有隔离creator验收新增真实Prisma SQL PREPARE/EXECUTE验证；普通backend tests不触远端DB。页面fixture仅在ui-tests中，不进入生产组件。

### 角色心愿墙（本地候选）

`/wishes` 与 `/wishes/:id` → 身份隔离的 `lib/api/character-wishes.ts` → Telegram认证 `/api/character-wishes` → `features` 三张功能表及限定 service_role 的读写 RPC。仅支持匿名公开，提交前告知全站可见；API与数据库拒绝private，公开输出不包含许愿者身份。支持使用显式布尔、唯一(wish,user)，人数包含许愿者本人。分页上限20；列表入口不提前读取心愿列表。

角色回应只接受本人已有公开有效版本，展示已发布快照。回应关系和现有 `notifications`（kind=`character_wish_response`）在一个事务内写入，business_key去重；公开卡变私密/下架时不再在墙上展示。没有修改角色发布/AI审核函数或奖励结算。发布请求可带独立 `wish_id`，关联失败仍返回已发布角色及 `wish_response.status=not_linked`，前端单独重试回应。来源保留在本地草稿流程元信息，不进入角色设定；封面生成往返保持同一草稿。

迁移先测试后生产，先于服务和页面部署。撤回隐藏心愿，不删除关联角色。回滚先隐藏入口和路由，保留业务表数据；恢复旧通知约束前需先处理新类型通知。验证复用隔离 PostgreSQL 脚本和 UI `@wishes`，不等同真实Telegram键盘或线上P95。

### 无缓冲快进观测扩展（本地候选）

复用现有DramaProgress提交→DramaTimingTracker→独立seek observer→Faro/Loki及鉴权诊断上传，不改变播放、鉴权、计费、存储或重试。drama_seek_resume_v1与startup/rebuffer独立，受控shared seek可选字段承载有界状态、阶段与原网络/帧诊断；Backend先兼容后发Frontend。≥3秒seek final/network明细走既有OTLP，仍无数据库写入。阶段/分母/能力和Grafana299–307号面板见docs/drama-playback-timing.md。

### 角色详情署名与公开作者空间

用户卡详情通过既有 character_creations 归属关系读取当前昵称。大厅卡片不显示署名，导入卡沿用卡片自己的作者字段。公开空间 /creators/[id] 按作者的公开别名分页获取当前可发现的用户作品，排除测试卡。空间仅使用已发布版本，私人访问和历史会话资格不扩大公开范围。公开别名与昵称无关，不能用于鉴权。旧作品无需重发或数据回填。

部署前应用 20261103_public_creator_space_index.sql 为按别名查找创建索引，再独立执行 20261103_chat_sessions_reply_like_lookup_index.sql 并验证覆盖索引有效，最后发布后端与前端。每页最多12张，点赞（卡片赞+回复赞）和收藏直接随该页返回；用于判断是否有下一页的第13张不查计数。列表简介最多120字。首次加载的私有作品封面批量读取和签名，后续复用签名缓存。回退应用可保留索引。隔离数据库验证复用 scripts/test-creator-characters-local.sh。

短剧推荐列表置顶环境清单中的 30 部剧。所有账号播放清单指定单集时使用 Cloudflare Stream，播放其他单集时使用 Supabase。配置、重试与验收见[短剧播放来源](drama-stream-ab.md)。

### VIP 混合奖励（2026-11-05）

`20261105_vip_mixed_rewards.sql` 先经测试环境再生产执行，随后发布应用，最后通过运营 CLI 发布混合签到与开卡赠礼配置。旧签到数字及旧订单继续兼容；开卡奖励使用订单两钱包快照，同事务入账且不增加实付收入。回退先恢复旧配置，保留混合发放支持处理在途订单。详见 `.trellis/tasks/11-05-vip-mixed-rewards/`。

### 聊天回复负反馈

回复点踩通过独立鉴权接口保存到 `experience.chat_reply_feedback`，空原因可提交，固定回复/编辑版本去重并保留当轮快照。只在面板打开时读取，不进入生成、计费或角色评分链路，无运营页面。迁移顺序、权限和批量分析口径见 [聊天回复反馈](chat-reply-feedback.md)。

### 幕间两段进入事实（本地实现，待发布）

`traffic.app_entry_facts` 持有幕间→秘境的验签进入事实与固定资格；Backend 是唯一写入方，通过事务关联 `app_core.users` 并读取 `experience.chat_history` 作为历史证据。目录/播放接口不写秘境进入时间；浏览、点击、社群与 Bot 私聊授权相互独立。见 [对象归属、兼容与回滚](mujian-integration.md)。

支付后台调度（2026-11-19 本地候选，待目标环境迁移/部署）：`claim_payment_reconcile_jobs` 保持原签名、SKIP LOCKED 和指数退避，在 DB 层夹紧创建后 8 小时窗口，并过滤 `unpaid_confirmations >= 3`。`record_payment_reconcile_unpaid(order_id,claimed_at)` 用订单/任务行锁、当前领取 CAS 和 `last_unpaid_claim_at` 防重；仅到期后的明确 unpaid 增加计数，资金事实不在任务表中。`ops.payment_events` 仅供一次有界历史回填和既有告警，产品请求不读取。自动停查不封锁验签回调或用户主动查单；已确认付款的在途结算继续完成。后台可恢复外呼失败仍记录 failed，仅日志显式 warn；严重故障保持 error。发布/回退见迁移 README。
