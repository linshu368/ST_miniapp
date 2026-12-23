# PRD：Android App 应用内 WebView Telegram OIDC 登录插件

## 1. 背景与问题

线上 Android 独立 App 当前通过 `@capacitor/browser`（Chrome Custom Tabs / 系统默认浏览器）打开 `https://api.stmini.new.tg/api/auth/telegram/bridge?t=...` 完成 Telegram OIDC 授权。真实用户反馈存在以下痛点：

1. **网络切换/分应用 VPN 导致浏览器报错或白屏**：用户在看到 VPN 提示后临时开启 VPN、切换节点或因国产机双卡/省电导致网络变化时，Chrome Custom Tabs 直接报 `ERR_NETWORK_CHANGED` 或停在空白页，且缺少自动重试与中文引导；若用户分应用 VPN 漏勾系统浏览器，外部浏览器更是无法连通 `oauth.telegram.org`。
2. **体验割裂与回跳依赖外部浏览器**：老 APK 或部分国产浏览器对 Custom Tabs / `mijing://auth-return` 回跳兼容性不一，用户需要手动关闭浏览器或从后台切回秘境 App。
3. **同进程 Cookie 演进隐患**：当前 App 侧 handoff 绑定 Cookie 与浏览器侧 OIDC 事务 Cookie 同名（`__Host-st_oidc`），依赖 `api.themijing.com` 与 `api.stmini.new.tg` 域名不同隔离；迁入应用内 WebView（共享同进程 `CookieManager`）后，若未来将 `WEB_TELEGRAM_CALLBACK_URL` 迁至 `api.themijing.com`，同名 Cookie 会互相覆盖。

## 2. 需求与范围

1. **Android 原生应用内授权 WebView 插件（需发新 APK）**：
   - 新增独立 Capacitor 插件 `AndroidTelegramAuthPlugin` 及共享导航辅助类 `TelegramAuthNavigationHelper`，在 `MainActivity` 注册，不耦合现有 `AndroidPaymentPlugin`。
   - 全屏深色 Dialog 内承载 `WebView` 加载 `/api/auth/telegram/bridge?t=...` 及 `oauth.telegram.org` 授权流程，配顶部导航栏（左侧「关闭」、中间「Telegram 登录」、右侧常驻「外部浏览器」切换按钮）与顶部加载进度条。
   - **拉起 Telegram 客户端时保持 WebView 弹层存活**：拦截 `tg://`、`https://t.me/oauth...` 及白名单 `intent://` 唤起手机内 Telegram 客户端，**不得关闭当前 WebView 弹层**，确保 `oauth.telegram.org/auth/auth` 的 `/auth/login` 轮询在用户确认并切回秘境 App 后继续完成跳转 `/auth/push` → `/api/auth/telegram/callback`。
   - **拦截完成回跳自动闭环**：拦截 `mijing://auth-return?status=ok|error` 后自动关闭 WebView 弹层并返回结构化状态给前端，触发既有单飞换票（`POST /api/auth/telegram/exchange`）完成登录。
   - **瞬时网络波动自动重试 + 友好中文兜底页**：仅针对主文档加载错误（忽略子资源错误），对 `ERR_NETWORK_CHANGED` 等可恢复连接错误静默退避自动重试最多 2 次；重试耗尽或 15s 超时后展示深色中文兜底页，提供「重新加载」「用外部浏览器打开」「改用邮箱登录」。
   - **拉起 Telegram 失败或用户放弃时可随时返回邮箱登录**：
     - 顶栏左侧「关闭」与系统返回键可随时关闭 WebView；若用户尚未拉起过 Telegram（或主动点击「改用邮箱登录」），前端自动收起等待弹窗并清理挂起态，直接回到原登录页使用邮箱登录，无需二次取消。
     - 当拦截 `tg://` / `t.me/oauth` / Telegram `intent://` 唤起失败（如手机未安装 Telegram 客户端）时，在 WebView 底部展示清晰的中文提示条（「未检测到 Telegram 客户端，可改用手机号登录或返回邮箱登录」）与一键「改用邮箱登录」按钮，同时保留原页面手机号/二维码登录能力。
   - **Manifest 包可见性**：在 `AndroidManifest.xml` `<queries>` 补充 `tg` scheme 与常见 Telegram 客户端包名，避免 Android 11+ 包可见性拦截。
2. **登录前 VPN 提示弹窗（复用并微调文案）**：
   - 保留现有点击「使用 Telegram 登录」后弹出的 3 步 VPN 提示弹窗（`TelegramLoginHintContent`）；当检测到新 APK 已注册应用内 WebView 插件时，第 2 步引导文案优化为贴合应用内授权流程的表述，老 APK 保持原外部浏览器表述；等待授权弹窗同步保留「重新打开」与「用外部浏览器打开」兜底。
3. **前端平滑兼容与降级（OTA 可独立生效）**：
   - 在 `packages/frontend/src/lib/native/capacitor-bridge.ts` 提供 `openAndroidInAppTelegramAuth(url)` 与 `closeAndroidInAppTelegramAuth()`；存在 `AndroidTelegramAuth.openAuth` 时优先走应用内 WebView，老 APK 无该插件或用户在弹层内主动切换「外部浏览器」时，无缝降级到既有 `openAndroidExternalUrl`（`@capacitor/browser`），复用同一 `handoffId`。
4. **后端同进程 Cookie 隔离（零迁移、向前向后兼容）**：
   - 将 App 侧 handoff 绑定 Cookie 独立为 `__Host-st_oidc_handoff`；`POST /api/auth/telegram/exchange` 读取时优先读 `__Host-st_oidc_handoff`，兼容回退读取旧 `__Host-st_oidc`；`/bridge` 与 `/callback` 继续使用 `__Host-st_oidc` + `__Host-st_oidc_mode`。
5. **不做的范围**：
   - 不改动 Telegram Mini App 端与 Web 网页端的 Telegram 登录方式。
   - 不新增数据库表、迁移或外部 SDK 依赖。
   - 不移除外部浏览器（`@capacitor/browser`）兜底链路。

## 3. 约束条件

- 严格遵守 `AGENTS.md`：运行时代码单文件 ≤ 500 行、单函数 ≤ 120 行；不引入 `any`；不跨越包边界直接 import；不暴露敏感 Cookie / token / ticket 到日志或错误文案。
- 严格遵守 OAuth / WebView 安全边界：仅允许白名单 HTTPS 域名进入授权 WebView，拒绝 `http://`、`file://`、`javascript:` 与任意未授权外站或越权 `intent://`；不伪造或跳过 OIDC PKCE / state / nonce / Cookie 校验。
- 新旧客户端与滚动发布双向兼容：老 APK + 新后端、新 APK + 老后端、老 APK + 新 OTA 均能正常完成 Telegram 登录。

## 4. 验收标准

1. **新 APK 应用内 WebView 主路径**：在 Android App 登录页点击「使用 Telegram 登录」→ 展示 VPN 提示弹窗 → 点击「前往登录」→ 在 App 内部全屏深色 WebView 打开 Telegram 授权页（不跳出系统浏览器）→ 点击「Continue with Telegram」→「Open Telegram」拉起本机 Telegram 确认 → 切回秘境 App 后 WebView 仍在并自动完成回调、关闭弹层、换票登录进入目标页。
2. **瞬时断网自愈与兜底**：模拟首次加载主文档报 `ERR_NETWORK_CHANGED` / 超时，WebView 自动静默重试最多 2 次；仍失败时展示中文兜底页，支持「重新加载」与「用外部浏览器打开」（切换后仍用同一 `handoffId` 完成换票）。
3. **未安装 Telegram 客户端兜底**：WebView 拦截 `tg://` 找不到可处理应用时，弹出友好中文 Toast 引导改用手机号或二维码登录，页面停留在授权页不报 `ERR_UNKNOWN_URL_SCHEME`。
4. **安全导航边界**：WebView 拦截非白名单域名、非 HTTPS 协议与越权 `intent://`；主 WebView 与授权 WebView 共享进程时，即使 `bridge` 与 `start` 同域，Cookie 也不互相覆盖。
5. **向后兼容**：无 `AndroidTelegramAuth` 插件的老 APK 自动降级至 `@capacitor/browser` 外部浏览器流程；Web 端与 Telegram Mini App 端登录行为零回归。
6. **质量与自动化验证**：通过 `TelegramAuthNavigationHelperTest`（Java 单测）、后端 handoff 单测（含新旧 Cookie 隔离与兼容断言）、前端 `capacitor-bridge` 与 `telegram-login-option` 单测、以及受影响包的 typecheck / lint / 复杂度预算检查。
