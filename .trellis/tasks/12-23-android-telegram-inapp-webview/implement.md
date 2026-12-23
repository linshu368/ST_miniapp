# Implementation Plan：Android App 应用内 WebView Telegram OIDC 登录插件

## 1. 改动清单

1. **后端 Cookie 隔离与向后兼容**
   - `packages/backend/src/features/product-auth/oidc.ts`：新增 `OIDC_HANDOFF_COOKIE = '__Host-st_oidc_handoff'` 与 `oidcHandoffCookie(value, clear)`。
   - `packages/backend/src/routes/product-telegram-auth.ts`：
     - `POST /api/auth/telegram/start`（`mode === 'handoff'`）下发 `oidcHandoffCookie(result.binding)`；
     - `POST /api/auth/telegram/exchange` 优先读取 `OIDC_HANDOFF_COOKIE`，兼容回退读取 `OIDC_COOKIE`；完成时同时清理 `OIDC_HANDOFF_COOKIE` 与 `OIDC_COOKIE`。
   - `packages/backend/src/routes/product-telegram-handoff.test.ts`：更新并新增同域同进程 Cookie 隔离断言及旧 `__Host-st_oidc` 兼容断言。

2. **Android 原生应用内 WebView 插件**
   - `packages/android/android/app/src/main/java/com/mijing/app/TelegramAuthNavigationHelper.java`：纯导航策略与安全辅助（HTTPS 域名白名单、`tg://` / `t.me/oauth` / 白名单 `intent://` 唤起 Telegram、`mijing://auth-return` 解析、`ERR_NETWORK_CHANGED` 可重试错误识别）。
   - `packages/android/android/app/src/main/java/com/mijing/app/AndroidTelegramAuthPlugin.java`：全屏深色 Dialog WebView（顶栏含「关闭」/「Telegram 登录」/「外部浏览器」、进度条、主文档 2 次自动退避重试、15s 超时与深色中文兜底页、`onCloseWindow`、返回键回退、拉起 Telegram 保持弹层存活、`mijing://auth-return` 自动关闭并 flush Cookie）。
   - `packages/android/android/app/src/main/java/com/mijing/app/MainActivity.java`：注册 `AndroidTelegramAuthPlugin.class`。
   - `packages/android/android/app/src/main/AndroidManifest.xml`：`<queries>` 补充 `tg` scheme 与常见 Telegram 客户端包名。
   - `packages/android/android/app/src/test/java/com/mijing/app/TelegramAuthNavigationHelperTest.java`：覆盖合法域名、越权域名/协议、Telegram Scheme / `intent://` 拦截、回跳 URI 解析、可重试网络错误判定等失败与边界路径。

3. **前端原生桥接与登录交互**
   - `packages/frontend/src/lib/native/capacitor-bridge.ts`：新增 `CapacitorAndroidTelegramAuthPlugin`、`hasAndroidInAppTelegramAuth()`、`openAndroidInAppTelegramAuth(url)`、`closeAndroidInAppTelegramAuth()`。
   - `packages/frontend/src/components/auth/telegram-login-option.tsx`：
     - 保留点击「使用 Telegram 登录」后的 VPN 提示弹窗，按是否具备应用内 WebView 插件微调第 2 步文案；
     - Android 发起 handoff 时优先走 `openAndroidInAppTelegramAuth`，正确处理 `completed`（立刻触发换票）、`fallback_browser`（无缝切外部浏览器）、`error`（展示可重试错误）、`closed`（安全回等待态并静默补查）；
     - 等待态提供「重新打开授权页」与「用外部浏览器打开」兜底操作。
   - `packages/frontend/src/lib/native/android-shell.ts`：收到 `mijing://auth-return` Deep Link 时同时安全调用 `closeAndroidInAppTelegramAuth()` 与 `closeCapacitorBrowser()`。
   - `packages/frontend/src/lib/native/capacitor-bridge.test.ts`（或既有相关前端测试）：覆盖插件可用/不可用降级、`fallback_browser`、非法 URL 拒绝等路径。

4. **玩家手册同步（依用户 Gate 9 确认结果决定是否执行）**
   - 若用户确认需要同步：更新 `packages/backend/src/features/player-assistant/manual/05-faq-and-support/index.md` Q17 与 `manifest.json` `updated_at`。

## 2. 失败路径与消费者验证矩阵

- **失败路径**：
  - `openAuth` 传入非 `https://` 或非 `/api/auth/telegram/bridge` URL → 拒绝 `INVALID_URL`。
  - 主文档加载报 `ERR_NETWORK_CHANGED` → 自动静默退避重试 2 次；仍失败展示中文兜底页，支持重试或切外部浏览器。
  - 子资源加载失败（非 `isForMainFrame()`）→ 不中断授权页，不误弹错误遮罩。
  - 手机未装 Telegram 客户端点击 `tg://` → 拦截并 Toast 提示，不进 `ERR_UNKNOWN_URL_SCHEME`。
  - 恶意/非白名单外链或越权 `intent://` → 直接拦截不跳转。
  - 同域名场景下同时存在 `__Host-st_oidc_handoff` 与 `__Host-st_oidc` → 互不覆盖；仅带旧 `__Host-st_oidc` 仍可换票成功。
  - 老 APK 无 `AndroidTelegramAuth` 插件 → 前端自动降级 `openAndroidExternalUrl`。
- **可执行验证命令**：
  ```bash
  pnpm --filter @miniapp/backend test src/routes/product-telegram-handoff.test.ts
  pnpm --filter @miniapp/backend typecheck
  pnpm lint:backend-logging
  pnpm --filter @miniapp/frontend typecheck
  pnpm --filter @miniapp/frontend test src/lib/auth/telegram-handoff.test.ts
  pnpm --filter @miniapp/android typecheck
  pnpm lint:complexity
  ```
- **人工 / 真机验收场景（发布新 APK 后必验）**：
  1. 小米/主流安卓真机安装新 APK：开 VPN → 登录页点「使用 Telegram 登录」→ 核对 VPN 提示弹窗 → 点「前往登录」→ 验证应用内全屏 WebView 正常加载 `oauth.telegram.org` → 拉起 Telegram 确认 → 切回秘境自动关闭弹层并登录成功。
  2. 刚切 VPN 触发瞬时断网场景：验证自动重试恢复，以及无 VPN 时 15s 超时/报错后展示中文兜底页、点「用外部浏览器打开」可切换 Chrome 继续完成登录。
  3. 老 APK + 新 OTA 回归：验证老 APK 仍平滑走外部浏览器无报错。
