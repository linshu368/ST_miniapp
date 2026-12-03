# Web/H5 一期实施计划

本任务按工作包依赖推进。各包接受在隔离 TEST 的分波验证，Web 对外版本必须覆盖完整功能台账。以下新构建、接口及策略都是计划产物。进入实施按项目流程获得本版审核，不从其他已删除或旧任务推断授权。

## W0 仓库基线与可行性（4–6 人日）

- 对齐当前发行目标 dev 与工作分支差异，盘点实际发行的页面、动作、启用配置和许可。扫描 request.user、getOrCreateDbUser、tg_id、p_tg_id、TelegramUser、triggers、cs_feed、analytics 与直接 SQL。按公用 UUID、TG 身份、TG 宿主和内部凭据分类，列出所有 API/RPC、数据与部署 consumer。
- 记录各环境只读 catalog 与版本控制来源，核实 nullable tg_id、归因、TG 专属赠送、订单关联和既有钱包触发器。在授权的 TEST 对两个 Telegram 用户、邮箱/保留 Admin、稳定同站 Cookie、公开代理、SSE 分块和 TTZF Web 回跳做受控试验。只记录有限摘要、环境/构建、匿名证据编号和验收结论。
- 判断支付返回 preset 在实际各渠道是否可用，Web Auth 项目共享时是否互不影响，未知则为对应模块阻断。产物包括 consumer 台账、初始 P95、TTZF 环境表、邮件和 Bot 配置证明。域名、商户、模板等未证实入口保持默认关闭。

## W1 双认证、权限和兼容迁移（10–15 人日）

- 2026-11-29 Resend：保护用户 1.ts 不入 Git，仅解析 key/测试发件人而不执行邮件示例；用只读 API 确认 key 权限，受限 key 不视为无效。新增专用于 TEST 的 Auth SMTP/模板同步工具、固定 13 类中文文案与共用邮件外壳、私密 env 示例及操作说明。预览不联网，plan 不写，apply 只改本次字段并验证目标/漂移/回读；管理访问缺失时不得宣称远端接入完成。新增 Node 回归是配置/凭据/环境写风险的必要测试，覆盖密钥不输出、不执行输入、目标隔离、模板完整性和失败不重试；预览验证 320/390/桌面布局及产品 OTP/其他确认链接分支，人工真邮件仅在明确授权后执行。同步 README/架构/数据库配置规范；不调整原本地 SMTP 或 Admin 触发，不自动提交/push。

  模板布局复用现有 ui-tests 的 Playwright 安装，在同一 Node 回归文件中对离线虚构 HTML 做 320/390/960px 宽度、标题、占位符与截图检查；禁止外网请求，不建立临时 mock Backend，不操作用户浏览器会话。

- 2026-11-29 发信限流专项：读取目标 pr-1273 发信日志，仅投影时间、upstream_status、结果和耗时；使用合成无效 token 的不跟随跳转请求验证 Auth redirect policy，不发送邮件、不使用用户链接。扩展已有 email.test.ts 覆盖 signup/recovery 的 429 与已知限流码、稳定错误文案、一次调用、不重试、不回退地址，保留非限流 503 回归；运行 product-auth 测试、Backend typecheck、日志/复杂度和规划门禁。远端 SMTP/Rate Limits 不可读时明确保留未知，不自动增加额度；下一封邮件需人工触发验收。

- 2026-11-29 邮件回跳专项：检查产品注册/重发/找回、Admin/CLI、OIDC/支付与本地 Supabase 配置；修复产品邮件调用未传回跳地址。扩展已有 email.test.ts，覆盖注册/重发/找回均携带可信根地址、配置缺失/非 HTTPS/白名单不匹配时不创建主体且不发信、provider 失败不降级/不重试。运行 product-auth 回归、Backend typecheck、日志/复杂度检查、全仓 typecheck 和适用构建。远端 TEST Site URL/精确 redirect allowlist 与新的真实邮件需分开验证；无管理能力时明确记录未变更，不把本地 config.toml 当远端配置。复用现有本地 UI 注册/恢复流程，无新脚本。

- W0 的合格证据提交后依序落 shared DTO/schema → 只增对象与 ACL → empty tgid consumer 验证 → 兼容扩展 → Web 邮箱和 Telegram OIDC。定义 PostgreSQL 并发、守卫、索引和 TTL 清理，签收空密码、Otp、state、租期与 stale result。
- 将选定的通用业务 handler 迁到可信 UUID，保留 TG/Bot/Admin 原入口。分项验证两账号同 Telegram ID、邮箱独立、隔离 Win/Chrome/Safari Cookie、找回栅栏、账号切换、不混用 session、角色/资料/媒体与支付归属。后台回调和账务不因 session 模式改变。
- 以 Web Telegram、原 Mini App 和 Web 邮箱做成对验收。验证两个入口对同一 Telegram 账号读写同一 UUID，邮箱与任一 Telegram 账号的私有资源相互拒绝。检查后端不会采用请求参数里的 Telegram ID 来解析身份。复用 [账号和内容验收](research/account-boundary.md) 的 I1–I5 并保存双向和并发证据。
- RLS 与 grants 低权限正负例，双连接并发建号、已存在身份、新旧形状、部分失败、向前恢复。按一文件一执行验证迁移。涉及钱包变更做同日期前后对账。签收后提供 W2–W4 可复用的 auth DTO fixture。

## W2 Web 装配、核心体验和平台策略（7–11 人日）

- 先审核调整 Next-only 规范和相关部署文档，保持 TG 既有启动。用共享角色大厅→对话纵切确认两套入口编译。接 Web 路由、响应式、平台策略、统一 transport、私有 cache scope、账户表单和安全回跳。
- 迁移前从相同 fixture 记录现有 Telegram 页面、关键状态、导航和窄屏布局。先给大厅和聊天加 Web 容器层自适应，再扩到剧场、创作、个人中心和充值。复用主题 token、已有五项导航及页面内容顺序。按 [自适应设计](research/responsive-ui.md) 验证手机宽度、横屏、PC、浏览器键盘与焦点，并记录必要的浏览器平台差异。
- 保持 TG 可单独发布。验证匿名和私有窗口、不稳定网络、手机键盘、草稿与私有缓存、跨标签退出、部分加载和 SSE。新站静态路径与缓存按资源类别独立，向 W3 和 W4 提供共用界面与浏览器适配。

## W3 现有支付模式 Web 接入（5–8 人日）

- W0 核验商户能力和返回 URL，W1 身份/业务 UUID 稳定，W2 前端浏览器导航适配可用后接 Web 成链。套餐/渠道/VIP 按现有配置，测试 TEST Web 两种账号实际都结算到原权威钱包；无充值优惠/新的财务规则。
- 复用 usecase、gateway、订单权限、查询、结算和阈值，增加 Web 返回路由及 surface 开关。确认同时请求、同单重复通知、跨账户链接、返回丢失、查单超时、过期晚付和退款沿现行行为。收集对账及真实设备证据，任何异常停新增 Web 单而保留恢复能力。详见 [支付细案](research/payment.md)。

## W4 全功能接入与分域签收（11–20 人日）

- 对 [功能台账](research/feature-matrix.md) 的 C1–C7 准入、API handlers、路由、前端组件/Hook、浏览器能力和异常场景分组迁移。先只读与权限，再对话、剧场、生成/媒体、增长与客服。每组以实际生效产品能力证明覆盖，涉及同一共享 DTO 的发布先 producer 再 consumer。
- 公共内容与私有资源区分缓存；图片/视频/语音/支付都以现有服务端任务与一次结算为准。TG-only 操作用实证确认入群、Bot 通知、邀请及客服上下文。通用功能测试邮箱与 Web TG 两种账号及旧 TG。补现有 UI fixtures 的 Web 登录、跨账号、充值和浏览器交互，真实收银台、真实外呼、键盘与媒体另外验证。
- 验证 Web 邮箱、Web Telegram、Mini App 读取到同一公开角色、短剧和公开发布作品。确认上架和撤回同步生效，所有读入口按现行内容权限执行。对同一内容的个人进度、收藏、购买资格及签名链接分别按账号校验。

## W5 集成、真实部署和灰度（6–11 人日）

- 先 TEST 全功能验证，再按项目流程审批生产迁移和发布环境。生产先逐文件扩展数据库并验证结构/权限/容量，再发兼容 Backend、Web 候选、开受控账号及渠道；先保证 TG 对照，然后正式 Web 放量。没有批准或通过证据的开关保持关闭。保留 TEST/生产独立的 Supabase、商户/回调、Bot 与网站配置。
- 停止条件包括任何错绑/越权/泄漏、错误入账、重复计费、Admin 登录影响、既有 TG 退化、SSE 缓冲与大面积收银台回跳错误。停影响范围的新操作，回退兼容后端/前端/策略；保持受信支付通知结算、保留合法数据、选择前向修复与复验。
- 性能来源为既有 Pino、Faro、Sentry、Grafana 实际版本按 surface/OS 聚合。新 Web 同口径数据目前不可见，基线 null。上线前取旧 TG 双端七天、TEST 针对各域测可用、P95 和失败；上线后首 24 小时检查故障、七天每关键组至少 200 个有效样本才判断。Android/iOS H5 独立分组；现有 TG WebView 控制组。登录≤2.5s，核心/充值≤3.5s，普通 session/policy≤500ms；身份外呼后台≤2s，SSE 新增 transport/auth≤150ms。全流时长、首 chunk、首字、用户支付/授权等待各自记录，既有 TG 回归小于 5% 且 4 秒卡住率不增。
- 使用现有告警机制按策略、Auth、Web 支付和生成终态排障；实际 release、trace 与账号类型分阶段检查。线上事实记录支付到账、Admin 对照及退出/换账号，完成已有功能覆盖证据才验收。

## 验证命令与工期

2026-11-29 实施风险评估：身份、恢复并发、Admin 隔离、Cookie/Origin 和邮箱建号触发账务属于必须锁定的安全/计费风险。沿本版 W1/W4 的授权增加 product-auth Vitest 回归与隔离 PostgreSQL 17 的 migration harness，覆盖混合凭据、真实 401/503、Admin/未验证主体拒绝、恢复栅栏、旧会话吊销、单一账号映射、会话上限和邮箱无 TG 注册赠送。扩展 packages/ui-tests 现有 fixture/分组验证 Web 登录跳转、表单失败及切号；不创建一次性浏览器服务。隔离库与 TEST/生产证据分别记录。

- pnpm --filter @miniapp/shared test、pnpm --filter @miniapp/backend test、pnpm --filter @miniapp/frontend test、pnpm --filter @miniapp/frontend lint、pnpm --filter @miniapp/frontend build、pnpm -r typecheck、pnpm lint:imports、pnpm lint:complexity、pnpm lint:backend-logging、pnpm lint:db-contract、pnpm lint:migrations。新增 build:web 在实现后加入 CI 和发布检查。按仓库要求更新 Frontend/Backend/spec/README/架构。
- 使用 packages/ui-tests 固定场景运行 pnpm test:ui --grep '@roleplay|@chat|@profile|@recharge|@image'，以当前注册的分组与 fixture 为准。要补的高风险回归是跨登录/资源权限、建号/恢复并发、支付通知重复与请求查单冲突。由各工作包审核回归测试文件必要性，再落测试。模拟路径不能作为供应商实测或生产 P95。
- 自适应验收扩展现有 @navigation、@layout、@theme、@chat-look、@drama、@recharge 等相关分组与桌面项目。对照相同数据、主题和状态保留差异证据。模拟键盘以外再验真实 Android Chrome、iOS Safari 及桌面键鼠浏览器。
- 一期估算共 43–71 人日，取决于 Web 兼容测试及平台专属能力映射。该范围覆盖 Web 全功能和旧 TG 对照，真实 SaaS、域名或商户审批等待另计。

## 2026-11-29 三入口执行与验证

1. shared新增code请求/受理与注册确认DTO→Backend兼容端点、真实发信结果与60秒冷却→OTP后凭据栅栏及密码更新。
2. 扩展既有email.test覆盖未验证重发、确认主体拒绝、Admin边界、错码/重放、并发冷却、未知改密保留栅栏；此安全风险需要回归测试。
3. RHF+shared Zod实现三入口，register/forgot三行与逐秒倒计时；旧URL兼容。扩展既有fixture和web-auth错码/发送失败/60秒与成功终态，纳入可重复本地验收。
4. 两类产品邮件指向register/forgot，保留Admin链接分支；先离线13模板及布局回归，再TEST管理diff/apply/readback，不主动发送真实邮件。
5. shared test、product-auth/Backend及Frontend既有测试、全仓typecheck、lint、Web和MiniApp build、imports/complexity/logging/planning gate，test:ui:web三宽度。记录Resend限制与跨站Cookie未签收，按先前要求仅保留本地代码，不提交/推送。

自定义域名执行：先恢复目标Vercel/Resend及DNSHe访问，读取当前绑定/DNS/验证，再逐条新增并回读；仅Verified与HTTPS就绪后切换候选配置。浏览器/API无访问时只读plan和记录阻塞，不盲写、不移除旧站。不包含生产或Git推送。验收覆盖匿名入口、精确Origin/CORS、Cookie登录、注册/恢复验证码和旧Admin回跳。
