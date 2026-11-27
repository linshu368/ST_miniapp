# P1 服务端详细设计

## 前置与契约

依赖 [P0](../11-26-web-android-p0-evidence/implement.md) 的 E1/E2/E3/E4 结果。此处对 [源稿](../11-26-web-android-rollout/research/01-Web-H5设计稿.md) 的原独立 Auth 建议作出用户决定变更，TEST 与生产各自共用现有 Supabase 项目。管理员隔离通过前邮箱策略保持关闭。

- packages/shared/src/api/auth-session.ts 定义 session、邮箱、Telegram start/callback/exchange 的 Zod 与公开错误。SessionSummary 为 user_id、account_realm、method、display_name、expires_at。登录验证、回跳和 session 均 private/no-store。输入限制长度与 delivery 组合，日志不采请求 body。
- POST /api/auth/email/{register,resend,recovery/start} 对已存在、保留或正常请求统一 202；verify 与 recovery/confirm 成功 204；login 成功 200。校验失败 400，未验证/无效凭据 401，限制 429，依赖授权存储异常 503。Signin 之前的通用失败不泄漏邮箱归属。密码按提供方字节和长度校验并保留原输入，OTP 严守测试确认的模板格式。
- TG start 输入 web/return_to 或 android/app_challenge，交付方式互斥。callback 以服务器存储的 state、PKCE、有效期及 Web 流程 Cookie 做单次 claim，固定 issuer、audience、算法、有效期与 JWKS；只读取签名 profile.id，P0 对照通过时才使用。OIDC nonce 按实测能力送验。Android exchange 读 proof 后事务内签发并标记交付，FLOW_PENDING、FLOW_USED、FLOW_EXPIRED、FLOW_PROOF_INVALID 映射保持稳定。回跳到已注册相对路由/固定 App Link。
- GET /api/auth/session 与 POST /api/auth/logout 使用产品会话。Web Secure HttpOnly SameSite=Lax 的 \_\_Host Cookie 加精确 Origin 校验，Android 通过绑定 transport 的 Bearer。互斥 X-Init-Data、Cookie、Authorization。产品 token 为随机不透明值，存 digest，候选绝对 TTL 14 天，只读索引查询、吊销即时生效、不加刷新协议，产品 token 不进 Supabase Data API 或 Admin。外呼默认单次 3 秒、流程最多 8 秒，按 P0 数据调整。失败写入未知时阻止自动重放。

## 共用 Supabase Auth 的防护设计

1. 产品注册先用仅 Backend 可调用的权限边界查保留邮箱和 Auth 归属。保留范围覆盖现有 admin.admin_users 映射主体、ADMIN_CLI_ALLOWED_EMAILS 和已批准的管理员开通入口。邮箱规范化与 Auth 实际识别对齐，服务端取布尔/受控主体，不建立运营邮箱导出或可枚举接口；依赖不可用时停止产品写入。
2. 拟用服务侧 Auth Admin 创建未确认用户并写不可由用户编辑的产品来源标记，再复用 GoTrue OTP 的验证、重发与恢复。P0 在实际 Auth 配置证明该调用顺序可运转后才固定路径。已有 Auth 用户仅在可信产品标记/来源证明一致、且非 Admin 时走产品流程，重复 signup、metadata 或普通 provider JWT 不会自动把其他账号升级为产品账号。禁止从 client user_metadata 授权，产品侧不向前端发 GoTrue token。
3. 验证邮件保留当前 Admin 行为。若 P0 需要调整项目级模板，由登记的产品 redirect target 分支渲染 OTP，其余路径走现有模板。其区分仅供邮件展现，安全守卫仍在 Backend。产品发信单独限速与限并发，并测共享 SMTP 和 provider 配额的隔离余量。如不能安全选择模板、发送或注册路径，保留产品邮箱登录关闭，返回明确差异供复审。
4. 恢复 start 在发送前确认产品来源及非保留用户，confirm 在消费前再次检查，更新只针对验证后的相同 Auth subject，按受控回调复核。Admin 守卫沿用 Auth JWT 及 admin.admin_users 双控制，不复用产品 Auth adapter。P0 证明产品 Auth 主体不会被现有 Admin 授权流程纳入；若需要改管理开通流程，先把必要范围和影响交给用户评审。
5. 产品恢复锁按已验证 subject 上锁，领先撤销全部产品会话，再更新密码，成功完成后释放。过期占用不能盖过未知的外呼，保留栅栏并按上游终态取证后恢复。发行阶段拒绝恢复中或在恢复完成前开始验证的登录。首次登陆前允许仅有恢复状态的 provider subject。

实施时核对 [创建 Auth 用户](https://supabase.com/docs/reference/javascript/auth-admin-createuser)、[OTP 验证](https://supabase.com/docs/reference/javascript/auth-verifyotp) 和 [共享邮件模板](https://supabase.com/docs/guides/auth/auth-email-templates)。P0 要实际验证管理端创建未确认账号是否可接原生重发和验证流程。P1 的数据层评审前逐节阅读 [完整数据库契约](../../../docs/db/CONTRACT.md) 与 [对象登记](../../../docs/db/registry.yaml)。

## 数据落位和兼容

- app_core.users（E）根 UUID 唯一权威。扩展 tg_id 可空，保留 TG 唯一约束、正数校验、现有 ensure_user 及原 TG 归因。根行与邮箱身份同事务创建。没有空字符串、代造 tgid 或两端复制账户。
- app_core.email_identities（E），auth_subject 唯一、user_id 唯一 FK；来源来自同项目 auth.users。由 Backend/features/auth 下 ensure_email_user 写，读取者为产品身份 resolver。账号生命周期一致。产品标记在 Supabase 受保护的 app_metadata 下，仅用于身份来源检查，不代替业务映射。P0 核验 auth schema 引用、Auth 用户删除与故障恢复，DDL 签收后固定 FK 或服务端已验证逻辑引用。
- app_core.auth_sessions（S）保存 token_digest、用户 UUID、method、transport、TTL、撤销时间；按 digest 校验、按 UUID 发行限额和吊销。每主体候选最多十个，事务淘汰旧会话。过期/撤销最迟七天清除，使用既有调度、每次有界。无 JWT、邮件或密码存储。
- app_core.telegram_login_states（S）一次性 flow，保存摘要、channel、PKCE 加密短期值、到期和最小交付 UUID。pending 5 分钟，Android ready 最长 2 分钟，终态最长 24 小时清理。app_core.email_credential_states（S）按 subject 维护恢复栅栏，随 Auth 主体裁剪。
- 新对象及函数按数据库契约登记、COMMENT、RLS、权限和回滚说明，控制定义者权限与固定 search_path。repo migration 只在 packages/shared/migrations，先扩展对象、验证 nullable consumer 再开放建号。旧 TG 归因与奖励沿原路径，邮箱不得得到 TG 专属奖励，空值对触发器和账务收支验证。既有查账仍按权威 user UUID。
- Principal 按 request 缓存一次，原 HMAC 路由维持旧 auth 与 identityCache。可选认证遇到坏凭据拒绝，匿名读取限公开。按 consumer 分类改 通用 UUID、TG 身份、TG 宿主、内部 webhook，逐个替换 getOrCreateDbUser(request.user) 调用。支付回调、Bot、客服内部、Admin 路由留在既有安全边界。

## 可观测性

复用 HTTP Pino/ALS 终态，加 email.provider、oidc.callback、session.issue/revoke 的业务结果。只加固定 provider/method/阶段、状态、耗时、关联 ID 等白名单。监控冲突、异常撤销、Auth quota 和 CORS。Auth 外呼/DB 错误走安全投影，日志与 APM URL 脱敏要验证。
