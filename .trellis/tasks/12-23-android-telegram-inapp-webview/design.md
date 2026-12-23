# Technical Design：Android App 应用内 WebView Telegram OIDC 登录插件

## 1. 复用调研

| 现有资产                                        | 路径                                                                                              | 决策与理由                                                                                                                                                                                                                        |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Android 应用内支付 WebView 插件与共享导航辅助类 | `packages/android/.../AndroidPaymentPlugin.java`、`PaymentNavigationHelper.java`                  | **参考设计、独立新建**：复用相同的深色全屏 Dialog + 顶栏 + 进度条 + 错误兜底页 + Edge-to-Edge Insets 架构，但不与支付耦合（支付拉起 App 后 200ms 销毁弹层，Telegram 登录拉起 `tg://` 后必须保持弹层存活以持续轮询 `/auth/login`） |
| Android 原生插件注册入口                        | `packages/android/android/app/src/main/java/com/mijing/app/MainActivity.java`                     | **扩展**：在 `super.onCreate()` 前追加 `registerPlugin(AndroidTelegramAuthPlugin.class)`                                                                                                                                          |
| Android 清单与 Deep Link / Package Visibility   | `packages/android/android/app/src/main/AndroidManifest.xml`                                       | **扩展**：复用已有 `mijing://auth-return` intent-filter；在 `<queries>` 追加 `tg` scheme 与常见 Telegram 客户端包名                                                                                                               |
| 前端原生桥接层                                  | `packages/frontend/src/lib/native/capacitor-bridge.ts`                                            | **扩展**：复用 `getCapacitorPlugins()` 与 `openAndroidExternalUrl()`，新增 `hasAndroidInAppTelegramAuth()` / `openAndroidInAppTelegramAuth()` / `closeAndroidInAppTelegramAuth()`                                                 |
| 前端 Telegram 登录弹窗与交接换票状态机          | `packages/frontend/src/components/auth/telegram-login-option.tsx`、`lib/auth/telegram-handoff.ts` | **扩展**：复用既有 VPN 3 步提示弹窗、`useAndroidTelegramHandoff`、`exchangePendingTelegramHandoff` 单飞换票与 `ANDROID_AUTH_RETURN_EVENT`                                                                                         |
| 后端 Telegram OIDC 交接协议                     | `packages/backend/src/features/product-auth/oidc.ts`、`routes/product-telegram-auth.ts`           | **微调扩展**：复用全部 4 阶段路由与 `app_core.auth_login_states`（零迁移），仅将 App 侧 handoff Cookie 拆分为 `__Host-st_oidc_handoff` 并向后兼容旧 `__Host-st_oidc`                                                              |

## 2. 架构与状态机设计

### 2.1 完整交互流（已基于线上 `oauth.telegram.org/auth` 与 `/auth/auth` 真实源码验证）

```
[App 主 WebView (https://android.themijing.com)]
  1. 用户点击「使用 Telegram 登录」 -> 弹出 VPN 3 步提示弹窗（已有）
  2. 用户点击「前往登录」
     -> POST https://api.themijing.com/api/auth/telegram/start { returnTo, mode: 'handoff' }
     -> 后端下发 Set-Cookie: __Host-st_oidc_handoff=<handoffSecret> (Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=300)
     -> 返回 { authorizationUrl: "https://<callbackOrigin>/api/auth/telegram/bridge?t=<ticket>", handoffId }
  3. 前端将 { handoffId, returnTo } 持久化到 localStorage，切至等待态，调用 openAndroidInAppTelegramAuth(bridgeUrl)
     - 若老 APK 无 AndroidTelegramAuth 插件：自动降级 openAndroidExternalUrl(bridgeUrl)（现有外部浏览器流程）
     - 若新 APK 有插件：弹出 AndroidTelegramAuthPlugin 全屏深色 Dialog WebView

[App 应用内授权 Dialog WebView]
  4. 加载 https://<callbackOrigin>/api/auth/telegram/bridge?t=<ticket>
     - 若主文档发生瞬时网络错误（ERR_NETWORK_CHANGED / ERROR_IO / ERROR_CONNECT / ERROR_HOST_LOOKUP / ERROR_TIMEOUT）：
       静默延迟重试最多 2 次（900ms -> 1800ms）；成功则清零计数，失败或 15s 超时则显示深色中文兜底页
     - /bridge 种下 __Host-st_oidc=<browserBinding> 与 __Host-st_oidc_mode=handoff，303 重定向至 https://oauth.telegram.org/auth?...
  5. 用户点击「Continue with Telegram」 -> 跳 /auth/auth?...&quick_auth=new（页面启动 700ms 轮询 /auth/login）
     -> 用户点击「Open Telegram」 -> JS 导航 tg://resolve?domain=oauth&startapp=...
     -> TelegramAuthNavigationHelper 拦截 tg:// 并以 ACTION_VIEW + FLAG_ACTIVITY_NEW_TASK 拉起 Telegram 客户端
     -> 【关键】不关闭 Dialog WebView！弹层保持存活等待用户确认返回
     -> 若本机未装 Telegram 或唤起失败：在 WebView 底部展示非阻塞深色提示条（「未检测到 Telegram 客户端，可改用手机号登录或返回邮箱登录」）+ 一键「改用邮箱登录」按钮（返回 { status: 'use_email' }），不报错页、不阻断手机号/二维码登录
  6. 用户在 Telegram 确认后切回秘境 App
     -> Dialog WebView 立即处于前台，/auth/auth 轮询收到 confirmed -> 跳 /auth/push -> 302 跳 /api/auth/telegram/callback?code=...&state=...
     -> 后端校验 __Host-st_oidc + state + PKCE，写入完成态行（handoff:<handoffId>），清除浏览器侧 __Host-st_oidc 与 __Host-st_oidc_mode，返回含 mijing://auth-return?status=ok 的完成页
  7. Dialog WebView 拦截 mijing://auth-return?status=ok|error（或 onCloseWindow / 顶栏关闭 / 改用邮箱登录）
     -> CookieManager.getInstance().flush()
     -> 关闭 Dialog，向 JS 返回 { status: 'completed' | 'error' | 'closed' | 'use_email' | 'fallback_browser', launchedTelegram?: boolean }

[App 主 WebView 收口]
  8. - completed：立即调用 exchangePendingTelegramHandoff() 认领会话写入 __Host-st_session 并跳转 returnTo
     - use_email：立即 cancelHandoff() 清理本地挂起态并关闭弹窗，直接返回原登录页（邮箱登录表单）
     - fallback_browser：无缝调用 openAndroidExternalUrl(active.bridgeUrl) 切到外部浏览器，复用同一 handoffId
     - error：保留等待弹窗并显示明确错误提示，支持「重新打开」「用外部浏览器打开」「改用邮箱登录」
     - closed：若 launchedTelegram === false（用户未拉起过 Telegram 即主动关闭 WebView），直接 cancelHandoff() 返回登录页使用邮箱登录；若 launchedTelegram === true，留在等待弹窗并触发一次静默补查，同时提供「改用邮箱登录」一键退出
```

### 2.2 为什么必须拆分 `TelegramAuthNavigationHelper` 与 `AndroidTelegramAuthPlugin`

- 单文件行数控制：拆分后 `TelegramAuthNavigationHelper.java`（约 210 行，纯逻辑可 JVM 单元测试）与 `AndroidTelegramAuthPlugin.java`（约 390 行），均严控在 500 行以内，单函数 ≤ 80 行。
- 纯 Java 导航规则可测试：域名白名单、scheme 分类、`intent://` 包名白名单校验、`ERR_NETWORK_CHANGED` 可重试错误识别、`mijing://auth-return` 解析全部放在 `TelegramAuthNavigationHelper`，可直接通过 JUnit 覆盖成功与攻击/失败路径。

### 2.3 安全边界（Navigation & Cookie Policy）

1. **HTTPS 导航白名单**：
   - 允许在授权 WebView 内加载的 HTTPS Host 仅限：`initialBridgeHost`（调用 `openAuth` 时校验合法的初始 bridge URL host，如 `api.stmini.new.tg` / `api.themijing.com`）、`oauth.telegram.org`、`telegram.org`、以 `.telegram.org` 结尾的子域、`t.me`（仅非 app-launch 回退时）。
   - 其他任意外部 HTTPS 域名一律拦截，禁止在授权 WebView 中加载任意第三方页面；明确拒绝 `http://`、`file://`、`content://`、`javascript:`、`data:`。
2. **Telegram 外部唤起白名单**：
   - 仅允许 `tg://` scheme、显式 `https://t.me/oauth...`（优先尝试交给已安装的 Telegram 客户端，未安装则降级交回 WebView 加载）以及白名单包名（`org.telegram.messenger`、`org.telegram.messenger.web`、`org.telegram.plus`、`org.thunderdog.challegram`、`tw.nekomimi.nekogram`）的 `intent://`（强制清除 `component` 与 `selector`，附加 `CATEGORY_BROWSABLE`）。
   - `settings.setAllowFileAccess(false)`、`setAllowContentAccess(false)`、`setMixedContentMode(MIXED_CONTENT_NEVER_ALLOW)`、`setSupportMultipleWindows(false)`。
3. **同进程 Cookie 隔离**：
   - `OIDC_HANDOFF_COOKIE = '__Host-st_oidc_handoff'` 专用于 App 主 WebView 侧 `start(mode: 'handoff')` 与 `exchange`。
   - `OIDC_COOKIE = '__Host-st_oidc'` 与 `OIDC_MODE_COOKIE = '__Host-st_oidc_mode'` 专用于 `/bridge` 与 `/callback`。
   - 即使未来 `WEB_TELEGRAM_CALLBACK_URL` 迁至 `api.themijing.com`，与 App 侧同源同进程共享 `CookieManager` 也不会互相覆写。
   - `/exchange` 读取 `readProductCookie(request, OIDC_HANDOFF_COOKIE) ?? readProductCookie(request, OIDC_COOKIE)`，并在签发会话时同时清理 `__Host-st_oidc_handoff` 与遗留 `__Host-st_oidc`，确保滚动发布期间 100% 兼容。

## 3. 可靠性与故障模型评估

| 维度             | 方案                                                                                                                                                                                                                                           |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **超时**         | WebView 主文档加载单轮 15s 超时（`onPageStarted` 重置，`onPageFinished` 取消）；用户切去 Telegram App 等待期间若 WebView 已完成 `/auth/auth` 加载（progress=100），计时器已取消不会误触发超时页。后端 `/token` / JWKS / RPC 维持既有 5s 超时。 |
| **有限重试**     | 仅主文档 `onReceivedError` 且属于瞬时网络错误（`ERR_NETWORK_CHANGED` / `ERROR_IO` / `ERROR_CONNECT` / `ERROR_HOST_LOOKUP` / `ERROR_TIMEOUT`）时，自动退避重试最多 2 次（`900ms`、`1800ms`），超过后停在错误兜底页不无限重试。                  |
| **幂等与并发**   | 重复调用 `openAuth` 先安全 settle 旧 call（`status: 'replaced'`）并销毁旧 Dialog；前端复用 `exchangePendingTelegramHandoff` single-flight，与 `appStateChange` / `focus` / 插件返回值并发触发不冲突。                                          |
| **降级与逃生门** | 1）老 APK 无插件自动降级 `@capacitor/browser`；2）WebView 顶栏与错误页均提供「外部浏览器」按钮，一键返回 `fallback_browser` 交回 `@capacitor/browser` 复用同一 `handoffId`；3）`window.close()`（`onCloseWindow`）安全收口关闭。               |
| **进程被杀恢复** | `handoffId` 仍持久化在 `localStorage`（5 分钟 TTL），`CookieManager.flush()` 在关闭/暂停时落盘；后台进程被杀重启后仍由 `android-shell.ts` 自动完成换票。                                                                                       |
| **限流与容量**   | 复用既有 `registerProductAuthLimits`；应用内自动重试最多 2 次且仅走 `/bridge` 无状态验签，不会放大后端压力。                                                                                                                                   |
| **可观测性**     | 复用后端既有 `auth.oidc.bridge` / `auth.oidc.callback` / `auth.oidc.exchange` 与 HTTP 终态日志（详见 `task.json.meta.logging_integration`）；不向日志或 Sentry 写入任何 Cookie/token/ticket。                                                  |

## 4. 最小充分方案与拒绝的过度设计

- **拒绝合并进 `AndroidPaymentPlugin`**：支付与认证的生命周期相反（支付唤起支付宝后立刻关弹层，Telegram 唤起后必须常驻轮询），且安全域名白名单与 Scheme 白名单完全不同，独立插件职责更清晰、安全边界更严。
- **拒绝引入第三方原生 OAuth/CustomTabs 库**：Android 原生 `WebView` + `Dialog` 零外部依赖、APK 体积增量几乎为 0。
- **拒绝改写 OIDC 后端协议或新增表/迁移**：仅做 1 个向后兼容的 Cookie 命名拆分，最小改动消除同域覆盖隐患。

## 5. 演进、发布顺序与恢复

1. **发布顺序**：
   - 第 1 步：发布 Backend（新增 `__Host-st_oidc_handoff` 并向后兼容旧 `__Host-st_oidc`，零破坏）。
   - 第 2 步：合并 Frontend 至 `main`（自动触发 Web 部署与 Android OTA：老 APK 无新插件自动保持外部浏览器行为，新文案仅在检测到插件时生效）。
   - 第 3 步：触发 `android-apk-build.yml` 发布新版 APK（包含 `AndroidTelegramAuthPlugin`、`MainActivity` 注册与 `AndroidManifest.xml` `<queries>`），通过 `android_client_update_config.shell` 灰度/全量引导更新。
2. **回滚 / 止血**：
   - 若应用内 WebView 在特定机型出现未预期的 Telegram 策略变更，用户可随时点右上角「外部浏览器」自救；工程侧也可通过仅改前端 OTA 将 `openAndroidInAppTelegramAuth` 临时切回外部浏览器，**无需等待用户重装 APK**。
