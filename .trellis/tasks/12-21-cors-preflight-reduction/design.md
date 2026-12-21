# 技术设计：TG 冷启 `initData` 换 Cookie + `simpleCorsGet` 免预检（CORS 36.4% 压缩）

> 已完成前置条件：`st-miniapp-frontend` 生产环境变量 `NEXT_PUBLIC_API_URL` 已切换至 `https://api.themijing.com` 并重新部署（`dpl_5mgXYPnK9JYQXWyuNkDmoBaZSPWZ`），线上 `https://app.themijing.com` 与 `https://api.themijing.com` 现已同属 `themijing.com`（同 eTLD+1）。

## 1. 复用调研（规划门禁 1）

| 现有能力                                             | 位置                                                                   | 决策                    | 理由                                                                                                                                                     |
| ---------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app_core.issue_telegram_session` DB RPC             | `packages/shared/migrations/20261207_users_origin_surface.sql:124-152` | **直接复用（直连 PG）** | 已支持 30 天上限、`p_origin_surface='telegram'` 及每账号最多 10 个活跃会话自动回收，无需任何数据库迁移。                                                 |
| `readProductSession`（10s 内存缓存 + single-flight） | `packages/backend/src/features/product-auth/repository.ts:149-170`     | **直接复用并预热缓存**  | 直连 Postgres 且带 single-flight，单页并发 4–6 路 Cookie GET 只打 1 次库（签发时预热缓存可省首次读）。                                                   |
| `requireProductAuth` / `sessionCookie`               | `packages/backend/src/middleware/product-auth.ts`、`settings.ts:32`    | **直接复用**            | 已是 `__Host-st_session; Path=/; HttpOnly; Secure; SameSite=Lax`，同 eTLD+1 跨子域 GET 原生携带。                                                        |
| `simpleCorsGet` 判定                                 | `packages/frontend/src/lib/api/client.ts:282-290`                      | **扩展复用**            | 原先仅覆盖 `auth==='public'` 与 `/api/auth/session`；扩至全部无自定义头 Cookie GET 后，三端 GET 均降级为 CORS Simple Request（零 `OPTIONS` 预检）。      |
| `resolveRequestClientSurface`                        | `packages/backend/src/platform/observability/http-business.ts:6-13`    | **小幅扩展**            | Simple GET 去掉 `X-Client-Surface` 后，按浏览器自带 `Origin`（如 `app.themijing.com`→`telegram`、`android.themijing.com`→`android`）精准归类可观测维度。 |

## 2. 架构与数据流

### 2.1 契约扩展（向后兼容）

- `packages/shared/src/api/auth.ts`：`ProductSession` 新增可选字段 `telegramUserId?: string`（Telegram 会话对应 TG 数字 ID 字符串）。
- `GET /api/auth/session` 在 `method === 'telegram'` 时返回 `telegramUserId: String(request.user.id)`，供 Mini App 核对当前 Cookie 是否与当前 `initData` 属同一账号。

### 2.2 后端签发接口：`POST /api/auth/telegram/miniapp-session`

- 注册在 `packages/backend/src/routes/product-telegram-auth.ts`（`bodyLimit: 256`，`preHandler: [requireTelegramAuth]`）。
- **为什么用 `requireTelegramAuth` 而非 `requireProductAuth`**：
  - 强验 `X-Init-Data` HMAC 签名与 24h 时效；
  - 即使 WebView 携带旧/失效/他号 `__Host-st_session` Cookie（因 `credentials: 'include'`），也不会触发 `400 Mixed credentials`，而是校验新 `initData` 后直接覆盖签发新 Cookie。
- **复用已有效同号 Cookie**：若请求已携带有效 Cookie 且 `method === 'telegram' && existing.id === request.user.id`，直接复用（可触发既有 `renewSessionOnUse`），不额外占用 10 会话配额，记录 `stage: 'reused'`。
- **新签发**：调 `getOrCreateDbUser(request.user)` 保障 `app_core.users` 与 `miniapp_entered_at`，再经直连 PG `callDbFunction('app_core.issue_telegram_session', ...)` 签发 30 天 Cookie、写入 `Set-Cookie` 并预热 10s `sessionCache`，记录 `stage: 'issued'`。
- **Origin 守卫（`limits.ts`）**：`/api/auth/telegram/miniapp-session` 允许 `FRONTEND_URL`、`FRONTEND_ALLOWED_ORIGINS` 及 `WEB_AUTH_ORIGINS` 中的精确 Origin（并叠加全局 `registerCors` 白名单与 1,200/min IP 限流）。
- **所有非 GET 写接口 & SSE 保持不动**：Telegram Mini App 的 `POST`/`PATCH`/`PUT`/`DELETE` 与对话 SSE 继续带 `X-Init-Data` + `credentials: 'omit'`，零 `assertProductOrigin(WEB_AUTH_ORIGINS)` 403 风险，支付/建单链路 100% 不变。

### 2.3 前端状态机与自愈降级（`packages/frontend/src/lib/auth/telegram-cookie-session.ts`）

1. **同站准入判定 `isSameSiteApiOrigin(pageOrigin, apiUrl)`**：
   - 必须同为 `https:`，且排除多租户公共后缀（`vercel.app`、`railway.app`、`up.railway.app`、`pages.dev` 等）；
   - `app.themijing.com` ↔ `api.themijing.com` 返回 `true`；`st-miniapp-frontend.vercel.app` ↔ `api.themijing.com` 或 `localhost` 返回 `false`（自动沿用 `X-Init-Data`）。
2. **账号一致性防串号**：
   - 仅当 `localStorage['st_tg_cookie_uid'] === String(parseTelegramUser(rawInitData).id)` 或本次页面已完成 `miniapp-session` 交换时，`canUseTelegramCookieGet` 才为 `true`。
   - 一旦用户切换 Telegram 账号，`tgUserId` 立即不匹配，`canUseTelegramCookieGet` 同步变为 `false`，并发预热不会带旧号 Cookie，`useProductSession` 自动调 `POST /api/auth/telegram/miniapp-session` 覆盖 Cookie。
3. **冷启双路径（`packages/frontend/src/lib/api/auth.ts`）**：
   - **回访路径（`canUseTelegramCookieGet === true`）**：直接 `GET /api/auth/session`（Cookie Simple GET，**冷启 0 预检**）→ 核验 `session.method === 'telegram' && session.telegramUserId === tgUserId`；若 `401` 或 `telegramUserId` 不匹配/缺失，无缝进入换票路径。
   - **首访 / 过期 / 切号路径**：调 `POST /api/auth/telegram/miniapp-session`（带 `X-Init-Data` + `credentials: 'include'`）→ 成功即标记 `ready`；若返回 `404`/`405`/`403`（滚动发布期间旧后端尚未上线该路由），立即 `disableTelegramCookieMode()` 并回退标准 `GET /api/auth/session`（`forceInitData: true`）。
4. **Cookie 被拒/失效透明自愈（`packages/frontend/src/lib/api/client.ts`）**：
   - 任何以 TG Cookie 模式发出的 `GET` 若收到 `401`（如 iOS WKWebView 隐私模式拒收或清掉 Cookie），立刻调用 `disableTelegramCookieMode()`，**不触发 `st_auth_expired`**，单次透明回退带 `X-Init-Data` + `credentials: 'omit'` 重发该请求，后续请求全部切回 `X-Init-Data`。
5. **扩大 `simpleCorsGet`**：
   - `method === 'GET' && !initData && !options?.headers` 一律省略 `X-Request-Id` 与 `X-Client-Surface`（后端响应头继续返回 `X-Request-Id` / `X-Trace-Id`），Web / Android / 同站 TG 全部 GET 均享零 `OPTIONS` 预检。

## 3. 可靠性、安全与回滚（规划门禁 2、3、4）

- **不新建表、不改迁移**：完全复用现有 `app_core.auth_sessions` 与 `app_core.issue_telegram_session`。
- **防循环 / 防雪崩**：`forceInitData: true` 保证单次请求最多回退 1 次；`disableTelegramCookieMode()` 在当前文档生命周期内锁定回退态；直连 PG `5s` 超时且不重试。
- **发布顺序与零停机**：支持前后端任意顺序发布（先后端最好；若先前端，遇到 404 自动静默降级 `X-Init-Data`）。
- **回滚**：前端回退或后端保留旧 `X-Init-Data` 路径即可无损回滚，已签发 Cookie 可自然过期。
