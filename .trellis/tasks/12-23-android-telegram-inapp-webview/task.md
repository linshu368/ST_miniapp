# Task Breakdown：Android App 应用内 WebView Telegram OIDC 登录插件

- [x] **T1 后端同进程 Cookie 隔离**：在 `oidc.ts` 与 `product-telegram-auth.ts` 拆分 `__Host-st_oidc_handoff` 并向后兼容旧 `__Host-st_oidc`，补齐 `product-telegram-handoff.test.ts` 同域隔离与兼容单测。
- [x] **T2 Android 原生授权导航与 WebView 插件**：新增 `TelegramAuthNavigationHelper.java` 与 `AndroidTelegramAuthPlugin.java`，在 `MainActivity.java` 注册并在 `AndroidManifest.xml` `<queries>` 补充 Telegram 可见性，新增 `TelegramAuthNavigationHelperTest.java`。
- [x] **T3 前端桥接与登录交互集成**：扩展 `capacitor-bridge.ts`、`telegram-login-option.tsx` 与 `android-shell.ts`，优先走应用内 WebView、处理 `completed / use_email / fallback_browser / error / closed`，保留 VPN 提示弹窗并支持外部浏览器一键兜底，补充前端单测。
- [x] **T4 AI 玩法助手说明同步（按用户确认执行）**：同步更新 `05-faq-and-support/index.md` Q17 与 `manifest.json`。
- [x] **T5 质量门禁与验证**：运行后端/前端/Android typecheck、单测、`pnpm lint:backend-logging`、`pnpm lint:complexity` 及 Trellis 规划门禁脚本。
