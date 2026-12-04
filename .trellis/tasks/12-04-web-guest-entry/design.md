# 设计：Web 游客先逛 + 邮箱验证码登录

## 复用调研

- **鉴权中间件** `middleware/product-auth.ts`：已有 `optionalProductAuth`（无凭据放行、有凭据必须有效，不把坏 Cookie 降级成游客）。游客可读接口直接换用它，不新增中间件。
- **角色访问** `app_core.can_use_character(uuid,uuid)` 已接受 NULL 用户（角色详情已是 optional）。
- **需要"看的人"的读 RPC**：`features.get_character_socials`、`list_character_wishes`、`read_character_wish` 在 `p_user_id IS NULL` 时报 22023。游客用固定的匿名观察者 ID `00000000-0000-0000-0000-000000000000`（`ANONYMOUS_VIEWER_ID`）：`users.id` 由 `gen_random_uuid()` 生成，永远不会是全零；这些 RPC 里用户只用于"我点过赞/我的心愿/我支持过"判断，匹配不到即"没有"，可见性仍只到公开内容。**只用于 GET 读路径**，写路径一律 `requireProductAuth`，不改任何 SQL。
- **小说** `features/novels/feed.ts`：用户状态是 TS 里的两条查询 + `resolvePaywall`（VIP/解锁）。游客显式分支：状态为空、付费书按"试读"给（不查 VIP/解锁），不走匿名 ID。
- **影像作品流** `image-plaza-feed.ts` / `video-plaza.ts tag-counts`：`userContext` 只为点赞状态取用户；游客走匿名 ID（`eq('user_id', …)` 匹配不到）。
- **登录**：沿用 Supabase Auth 生成/校验验证码与限频（`registerProductAuthLimits` 已覆盖 `/api/auth/email/*`：每邮箱每分钟 12 次、每 IP 容量上限），沿用 `issueEmailSession`、`readEmailIdentity`、`prepareRegistration`、`createEmailCodeCooldown`、`changeVerifiedPassword`。不新增验证码存储或邮件 SDK。
- **前端**：`useProductSession`、`ProductAuthGate`、`apiClient`、`finishAuthNavigation`（整页刷新隔离账号）、交互稿 `labs/web-guest-onboarding` 的登录抽屉样式。

## 后端

### 验证码登录（`features/product-auth/email-signin.ts`，`routes/product-auth.ts`）

- `POST /api/auth/email/code` 增加 `purpose: 'signin'`：
  - 邮箱已是确认过的产品账号且不在找回中 → `signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: Web 根 } })`（Supabase「Magic Link」模板，需含 `{{ .Token }}`）。
  - 新邮箱 / 未确认 → 沿用 `prepareRegistration`（服务端建未确认账号，随机密码）+ `resend({ type: 'signup' })`（「Confirm signup」模板）。
  - 找回中 / 保留邮箱 / 非产品账号 → 与其他情况一样返回"已受理"，不发信（不暴露邮箱状态）。冷却 60 秒沿用。
- `POST /api/auth/email/signin { email, token }`：已确认 → `verifyOtp({ type: 'email' })`；未确认 → `verifyOtp({ type: 'signup' })`。核对 subject、`product_realm = 'web'`、已确认后 `issueEmailSession` → `Set-Cookie`（30 天），返回 `ProductSession`。错误统一 401 `INVALID_CREDENTIALS`（"验证码不正确或已过期"）。
- `POST /api/auth/email/password { password }`（`requireProductAuth`，仅邮箱账号）：`changeVerifiedPassword`（先上围栏并撤销全部会话，再改密码，再收围栏）→ 用新凭据版本给本机重新签发会话并下发 Cookie。

### 游客可读

`optionalProductAuth` + 匿名分支：`GET /api/characters/social`、`/api/characters/:id/social`、`/api/characters/:id/comments`、`/api/novels/feed`、`/api/novels/:id`、`/api/novels/:id/chapters/:no`、`/api/image-plaza/feed`、`/api/image-plaza/config`、`/api/image-plaza/feed/tag-counts`、`/api/character-wishes`、`/api/character-wishes/:id`、`/api/image-plaza/works/:workId`、`/api/image-plaza/video-artifacts/:artifactId/playback`（游客只能播已分享到广场的视频；下载仍要登录）。写接口不变。

## 前端

- **会话状态**：`useProductAuth` 加 `status: 'unknown' | 'guest' | 'member'`；`ProductAuthGate` 在 Web 未登录时设为 guest 并渲染页面（不再跳 `/auth/login`）。Telegram 分支不变。
- **请求守卫**（`lib/api/guest-guard.ts`，在 `apiClient` 入口）：Web 游客时，
  - 游客可读清单（GET）照常发；
  - 后台写入清单（阅读进度、推荐曝光、使用时长、性能上报等）静默丢弃；
  - 其余 GET 不发，抛 `LOGIN_REQUIRED`（静默，不弹框）；
  - 其余写操作不发，打开登录抽屉并抛 `LOGIN_REQUIRED`。
  - 401 不再触发会话风暴：游客态的 401 不派发 `st_auth_expired`。
- **登录抽屉**（`components/auth/login-sheet.tsx` + `lib/auth/login-sheet-store.ts`）：全局挂在 Web 入口；邮箱 → 验证码 6 格 → 成功后 `finishAuthNavigation(当前路径)`；「用密码登录」切邮箱 + 密码（沿用 `/api/auth/email/login`）。`/auth/login`、`/auth/register` 直链渲染同一表单（整页版）。
- **游客版页面**：`/profile` 游客卡片；`/chats` 空状态；`/creation` 登录引导；私人子页（`/profile/*` 除 `/profile` 本身、`/creation/*`、`/create/studio/*`、`/create/work/*`、`/chat/*`）显示"登录后查看"。
- **入口拦截**：角色预览「开始聊天」、作者页/心愿页进入聊天 → 游客弹登录（第二步改为游客聊 3 句）。
- **设密码**：「我的」邮箱账号加「设置密码」行 → 抽屉表单（两次输入，10–128 位）。
- **退出登录**：留在 `/profile`（游客版）。

## 可靠性

- 发码：Supabase 外呼 5 秒超时；结果未知时保留冷却，不自动重发（沿用）。校验：一次性、不重试；失败统一 401。
- 设密码：沿用围栏 + 结果未知保持围栏（需客服核实）的既有恢复语义；成功后本机重签会话，失败时本机也已被撤销 → 前端提示重新登录。
- 游客守卫是前端体验层；安全边界仍在后端（写接口全部 `requireProductAuth`）。
- 匿名 ID 只出现在 GET 读路径，不写库。

## 发布顺序与回滚

1. 后端（含 `12-04-web-session-renewal` 后端）先发：新接口向后兼容，旧前端不调用。
2. 邮件模板：TEST 同步验证 → 生产（用户在控制台粘贴，或提供管理权限）。**模板未就位前不发前端**。
3. 前端 Web 发布（Vercel）。Telegram 小程序同一份前端，游客分支只在非 Telegram 宿主生效。
4. 回滚：回退前端即恢复登录墙；后端新接口无人调用即无影响；读接口改 optional 不影响已登录用户。
