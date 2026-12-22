# Technical Design：Android App Telegram OIDC 登录交接与回跳修复

## 1. 复用调研

| 现有资产                              | 路径                                                                                                                                                    | 决策与理由                                                                                                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Telegram OIDC 事务与 AES-256-GCM 密封 | `packages/backend/src/features/product-auth/oidc.ts`                                                                                                    | **直接扩展**：复用 `seal`/`unseal`、`oidcConfig`、`safeReturnPath`、`oidcCookie`、`verifiedTelegramId` 与 `authRpc`                                             |
| OIDC 短时事务表与 RPC                 | `app_core.auth_login_states`、`create_auth_login_state`、`claim_auth_login_state`、`issue_telegram_session`、`prune_product_auth`                       | **直接复用（零迁移）**：同属 `app_core`、性质 `S`、Owner `backend/src/features/product-auth`、5 分钟过期、1 天保留清理                                          |
| 产品认证限流与 Origin 校验            | `packages/backend/src/features/product-auth/limits.ts`                                                                                                  | **直接复用**：所有 `POST /api/auth/*` 自动校验 `WEB_AUTH_ORIGINS`、`Cache-Control: private, no-store` 与 IP 限流                                                |
| Android 端策略配置                    | `packages/backend/src/features/client-policy/config/android.ts`、`plugins/env-capabilities.ts`                                                          | **直接复用**：仅调整 `android.ts` 中 `auth.telegram` 为 `enabled`，仍由 `envCapabilitiesPlugin` 按 `oidcConfig()` 门控                                          |
| 前端 Capacitor 浏览器与生命周期桥     | `packages/frontend/src/lib/native/capacitor-bridge.ts`、`packages/frontend/src/lib/native/android-shell.ts`                                             | **直接复用**：复用 `openAndroidExternalUrl`（`@capacitor/browser`）、`closeCapacitorBrowser`、`appStateChange`、`browserFinished`、`appUrlOpen`、`getLaunchUrl` |
| 前端认证表单与会话确认                | `packages/frontend/src/components/auth/telegram-login-option.tsx`、`packages/frontend/src/lib/api/auth.ts`、`packages/frontend/src/lib/auth/session.ts` | **扩展**：保留 Web 跳转路径，仅在 `isAndroidNativeHost()` 走 handoff；复用 `confirmCookieSession` 与 `finishAuthNavigation`                                     |
| Android 支付回跳页 HTML 风格          | `packages/backend/src/routes/payment-return-page.ts`                                                                                                    | **参考对齐**：独立新建精简 `oidc-handoff-page.ts`，不耦合支付模块                                                                                               |

## 2. 架构与协议设计（零迁移安全交接）

### 2.1 四阶段状态流

```
[App WebView (android.themijing.com -> api.themijing.com)]
  1. POST /api/auth/telegram/start { returnTo, mode: 'handoff' }
     - 生成 handoffId (43B base64url) + handoffSecret (43B base64url)
     - App WebView 种下 HttpOnly Cookie: __Host-st_oidc = handoffSecret (on api.themijing.com)
     - 构造 AES-256-GCM bridgeToken = seal({ v:1, hid, hbd: sha256_b64url(handoffSecret), rp, org, exp })
     - 返回 { authorizationUrl: "<callbackOrigin>/api/auth/telegram/bridge?t=<bridgeToken>", handoffId }
     - App 持久化 { handoffId, returnTo, startedAt } 至 localStorage（5 分钟 TTL，非密钥）
     - App 调用 openAndroidExternalUrl(authorizationUrl) 拉起 @capacitor/browser

[Chrome Custom Tabs / 系统浏览器 (<callbackOrigin> 与 WEB_TELEGRAM_CALLBACK_URL 同源)]
  2. GET <callbackOrigin>/api/auth/telegram/bridge?t=<bridgeToken>
     - 解密校验 bridgeToken（未过期、origin 在白名单）
     - 生成 OIDC state / browserBinding / nonce / verifier
     - 写入 app_core.auth_login_states：
       · state_digest = sha256(state)
       · binding_digest = sha256(browserBinding)
       · nonce_digest = sha256(nonce)
       · verifier_ciphertext = seal("H1:" + verifier + ":" + handoffId + ":" + hbd_b64url)  // 长度 219，满足 [30, 256]
       · return_path = rp, web_origin = org
     - 浏览器侧种下 __Host-st_oidc = browserBinding 与 __Host-st_oidc_mode = handoff (Path=/api/auth/telegram/callback)
     - 303 重定向至 https://oauth.telegram.org/auth?...&redirect_uri=<WEB_TELEGRAM_CALLBACK_URL>

  3. GET <WEB_TELEGRAM_CALLBACK_URL>?code=...&state=...
     - 同源携带浏览器侧 __Host-st_oidc = browserBinding
     - claim_auth_login_state 原子消费 OIDC 事务 -> /token 换 id_token -> verifiedTelegramId()
     - 解封 verifier_ciphertext 识别 "H1:" 前缀（handoff 分支）：
       · 写入完成态行到 app_core.auth_login_states：
         - state_digest = sha256("handoff:" + handoffId)
         - binding_digest = hex(hbd)  (= sha256_hex(handoffSecret))
         - nonce_digest = sha256("handoff-done:" + handoffId)
         - verifier_ciphertext = seal("T1:" + String(telegramId))  // 长度 47-66，满足 [30, 256]
         - return_path = transaction.return_path, web_origin = transaction.web_origin
       · 清除浏览器侧 __Host-st_oidc 与 __Host-st_oidc_mode（绝不在浏览器写 __Host-st_session）
       · 返回 200 深色 HTML 完成页：自动尝试 mijing://auth-return?status=ok（不带 Play Store fallback，兼容老 APK），并提供「返回秘境 APP」按钮与关闭/切回指引

[App WebView 恢复前台 / Deep Link / 进程重启恢复 / 手动点击继续]
  4. POST https://api.themijing.com/api/auth/telegram/exchange { handoffId }
     - 携带 App WebView 的 __Host-st_oidc = handoffSecret
     - claim_auth_login_state(sha256("handoff:" + handoffId), sha256(handoffSecret))
       · 未命中：返回 200 { status: 'pending' }（保留 __Host-st_oidc，等待用户确认或回调落库）
       · 命中（单次原子消费）：解封 "T1:<telegramId>" -> issue_telegram_session(..., currentOriginSurface('web'))
       · 下发 Set-Cookie: __Host-st_session (on api.themijing.com) + 清除 __Host-st_oidc
       · 返回 200 { status: 'completed', session, returnTo }
     - 前端调用 confirmCookieSession() 确认 Cookie 落盘，清理 localStorage 待换票状态，执行 finishAuthNavigation(returnTo)
```

### 2.2 为什么不用 WebView 内 `allowNavigation`？

1. `capacitor.config.ts` 打包在 APK 原生资产内，OTA 无法更新，存量用户必须重装 APK。
2. 若生产 `WEB_TELEGRAM_CALLBACK_URL` 在 `api.stmini.new.tg`，`__Host-` Cookie 为 host-only，即使在 WebView 内跑完回调，Cookie 也不会发给 `api.themijing.com`。
3. 外部浏览器/Custom Tabs 遵循 RFC 8252 原生 OAuth 最佳实践，用户往往已有浏览器 Telegram 登录态且 `tg://` 唤起更稳定。

## 3. 可靠性、安全与边界评估

- **超时**：上游 `/token` 与 JWKS 维持既有 5s `AbortSignal.timeout(5_000)`；RPC 维持既有 5s 超时；前端 `exchange` 复用 `apiClient` 超时且 `transportRetry: false`。
- **有限重试**：前端恢复前台触发 `exchange` 若返回 `pending`（例如用户切回早于回调落库 1 秒），在页面处于前台期间最多做 3 次短间隔（1.2s / 2s / 3s）补查，之后停在清晰手动按钮，不无限轮询。
- **幂等与并发**：
  - `claim_auth_login_state` 使用 `UPDATE ... WHERE claimed_at IS NULL AND expires_at > now() RETURNING ...` 保证严格单次消费。
  - 前端 `exchangePendingTelegramHandoff()` 使用进程内 single-flight，避免 `appStateChange` + `browserFinished` + `focus` 并发触发时第二次误报失败。
  - 若同一 `handoffId` 被浏览器重复回调写入，主键冲突由数据库拒绝并安全降级。
- **降级与进程被杀恢复**：
  - `handoffId` 与 `returnTo` 存 `localStorage`（5 分钟 TTL，非密钥），`__Host-st_oidc` 由 `MainActivity.onPause()` 刷盘；即使切去 Telegram 时系统杀死 App 进程，重开 App 时 `AndroidShellHost` 会自动完成换票登录。
  - 老 APK 不识别 `mijing://auth-return` 时，完成页只调用 `mijing://auth-return?status=ok`（不用 `intent://...package=com.mijing.app` 避免跳去不存在的 Google Play 页），页面保持友好指引，用户点左上角 `×` 或切回 App 即刻自动登录。
- **错误隔离**：callback 捕获异常时，若请求携带 `__Host-st_oidc_mode=handoff`（或已认领的事务来源为 `android.themijing.com`），返回 Android 错误 HTML 页而非 `303` 跳到 `stmini.new.tg`。
- **脱敏**：所有密钥/令牌（`handoffSecret`、`bridgeToken`、`code`、`id_token`、Cookie）严禁进入日志。
- **限流**：`POST /api/auth/telegram/exchange` 自动纳入 `registerProductAuthLimits` 的 `POST` Origin 白名单校验与 IP 限流；`GET /api/auth/telegram/bridge` 校验 AES-256-GCM 签名与 5 分钟时效，防伪造请求写库。

## 4. 最小充分方案与拒绝的过度设计

- 拒绝新增数据库表/迁移或 Redis 依赖（已有 `app_core.auth_login_states` 具备完全一致的 TTL、单次消费与定时清理）。
- 拒绝引入原生 OAuth SDK（`@capacitor/browser` 与 `@capacitor/app` 已内置于现有 APK）。
- 拒绝更改 Web 端登录流程或要求运营改配 `WEB_TELEGRAM_CALLBACK_URL`。

## 5. 演进、发布顺序与恢复

- **发布顺序**：
  1. 先发布 Backend（兼容旧前端与现有 Web，新增 `/bridge`、`/exchange`、`start` 可选 `mode` 及开启 `android` 策略 `auth.telegram`）。
  2. 再发布 Frontend（Vercel Web + `main` 自动触发 Android OTA 发布，存量 Android 用户下次冷启即刻生效）。
  3. 后续按常规节奏发布 Android 新 APK（带上 `AndroidManifest.xml` 的 `mijing://auth-return`，将「点关闭/切回」升级为自动拉回）。
- **回滚 / 止血**：
  - 如遇异常，可一键将 `android.ts` 中 `auth.telegram` 切回 `hidden` 并部署后端（前端已修复按 `currentClientSurface()` 读取，30s 缓存收敛后 Android 自动隐藏入口），不影响邮箱登录与 Web 端。
