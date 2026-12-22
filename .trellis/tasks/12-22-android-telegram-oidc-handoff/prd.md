# PRD：Android App Telegram OIDC 登录交接与回跳修复

## 1. 背景与问题

线上用户反馈：在秘境 Android App 中点击「使用 Telegram 登录」并按 3 步提示操作后，始终是在系统浏览器里打开了账号，切换回 Android App 仍然是游客态。

根因确认：

1. 前端 `useAuthCapabilities()` 硬编码读取 `useClientPolicy('web')`，忽略 `currentClientSurface()`，导致 Android 端渲染了原本面向 Web 的直接跳转入口。
2. `TelegramLoginOption` 直接 `window.location.assign('https://oauth.telegram.org/auth?...')`，而 Android 壳 `capacitor.config.ts` 的 `allowNavigation` 不包含 `oauth.telegram.org`，Capacitor 将导航踢出到系统浏览器。
3. `POST /api/auth/telegram/start` 在 App WebView 内为 `api.themijing.com` 种下 `__Host-st_oidc`，系统浏览器无该 Cookie 且回调域名可能为 `api.stmini.new.tg`，导致 `/api/auth/telegram/callback` 校验失败（`INVALID_OIDC_STATE`）并 `303` 重定向到 `origins[0]`（`https://stmini.new.tg/auth/login`）。
4. Android 虚拟 Origin `https://android.themijing.com` 无公网 DNS，外部浏览器无法访问回调重定向目标，且老 APK 未注册登录 Deep Link，导致会话永远无法回写到 App WebView。

## 2. 目标与范围

1. **三端策略对齐（`per_surface_diff`）**：
   - 修复前端 `useAuthCapabilities()` 按 `currentClientSurface()` 读取端策略。
   - 后端 `androidSurfacePolicy` 开放 `'auth.telegram': { state: 'enabled' }`（受 `envCapabilitiesPlugin` 按 `oidcConfig()` 就绪度 fail-closed 门控）。
   - Telegram 端维持原生 `initData` 自动登录；Web 端维持既有 OIDC 重定向登录不受影响。
2. **Android App 零迁移、OTA 可立即生效的 Telegram 登录交接闭环**：
   - 不依赖新数据库迁移、不要求存量用户重装 APK（经后端发布 + 前端 OTA 即可在老 APK 生效）。
   - App WebView 发起 handoff 登录并持有 HttpOnly `__Host-st_oidc` 绑定 Cookie，通过现有 `@capacitor/browser` 打开回调同源的桥接入口，浏览器内完成 `oauth.telegram.org` 授权与回调。
   - 回调成功后在后端落一次性短时完成态（复用既有 `app_core.auth_login_states`），向浏览器展示清晰深色完成页（提示返回/关闭浏览器回到秘境 APP，并尝试触发 `mijing://auth-return`）。
   - 用户关闭浏览器或切回秘境 APP（含 App 后台被杀后冷启恢复）时，App 自动调用换票接口，在 `api.themijing.com` 写入 `__Host-st_session` 并刷新进入登录态；同时提供「我已完成授权，继续登录」手动触发按钮防极端机型事件丢失。
3. **Android 原生壳增强（面向后续新 APK）**：
   - 在 `packages/android/android/app/src/main/AndroidManifest.xml` 注册 `mijing://auth-return` Deep Link，前端 `android-shell.ts` 同步处理该回跳并关闭 Custom Tabs。
4. **AI 玩法助手手册同步**：
   - 更新 `packages/backend/src/features/player-assistant/manual/05-faq-and-support/index.md` Q17 与 `manifest.json` 的 `updated_at`。

## 3. 约束与非目标

- **零数据库迁移**：复用既有 `app_core.auth_login_states` 表与 `create_auth_login_state` / `claim_auth_login_state` / `issue_telegram_session` RPC，不新增表或列。
- **不破坏 Web 与 Telegram Mini App**：Web 现有 `POST /api/auth/telegram/start`（不传 `mode`）与 `GET /api/auth/telegram/callback` 行为 100% 兼容；不改动 `WEB_TELEGRAM_CALLBACK_URL` 配置要求。
- **安全约束**：绑定密钥 `handoffSecret` 永不进入 URL、浏览器或 JS 内存，仅驻留 App WebView 对 `api.themijing.com` 的 HttpOnly Cookie；完成态单次原子消费、5 分钟过期。
- **非目标**：本次不改动邮箱登录、游客认领规则（Telegram 登录仍不认领游客），不引入第三方 OAuth SDK，不强制立即发布新 APK。

## 4. 验收标准

1. **端策略正确**：`useAuthCapabilities()` 在 Android 端请求 `surface=android`、Web 端请求 `surface=web`；当 OIDC 未配置时 Android 仍自动 fail-closed 隐藏，配置齐全时展示入口。
2. **Android 登录全链路打通**：
   - `POST /api/auth/telegram/start { mode: 'handoff' }` 返回回调同源 `/api/auth/telegram/bridge?t=...` 与 `handoffId`，并在 App 侧设置 `__Host-st_oidc`。
   - 浏览器访问 `/api/auth/telegram/bridge?t=...` 在回调同源种下浏览器侧 `__Host-st_oidc` 与模式标记后 `303` 跳转 `https://oauth.telegram.org/auth?...`。
   - 回调成功时，handoff 模式写入单次完成态、清除浏览器 OIDC Cookie、返回 Android 完成提示 HTML 页（不写浏览器 `__Host-st_session`，不跳转 `android.themijing.com` 或 `stmini.new.tg`）。
   - 回调失败时，handoff 模式返回 Android 失败提示 HTML 页（不跳转 `stmini.new.tg`）。
   - App 切回前台或点击继续登录调用 `POST /api/auth/telegram/exchange`，未完成返回 `pending`（保留 Cookie），完成后原子消费并下发 `api.themijing.com` 的 `__Host-st_session` Cookie，App 进入真实 Telegram 账号而非游客态。
3. **异常与边界**：重放 `handoffId`、缺少/伪造绑定 Cookie、过期 ticket、App 后台被杀后 5 分钟内重开均按预期处理且不泄漏敏感信息。
4. **验证通过**：受影响包（`shared`、`backend`、`frontend`、`android`）typecheck、相关单测、`lint:backend-logging`、`lint:complexity` 全部通过。
