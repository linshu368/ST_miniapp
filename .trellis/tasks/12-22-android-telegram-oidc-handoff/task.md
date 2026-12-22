# Tasks：Android App Telegram OIDC 登录交接与回跳修复

- [x] 扩展 `@miniapp/shared` Telegram 登录契约（`mode`、`handoffId`、`TelegramHandoffExchange*`）
- [x] 开启 `androidSurfacePolicy` 的 `auth.telegram` 并保持 `envCapabilitiesPlugin` fail-closed
- [x] 实现后端 OIDC handoff 交接逻辑（`start` / `bridge` / `callback` / `exchange`）与 Android 提示页及观测日志
- [x] 修复前端 `useAuthCapabilities()` 按 `currentClientSurface()` 读取端策略
- [x] 实现前端 `telegram-handoff.ts`、`TelegramLoginOption` Android 交接等待态及 `android-shell.ts` 回跳/切回/冷启换票
- [x] 在 `packages/android` `AndroidManifest.xml` 注册 `mijing://auth-return` Deep Link
- [x] 同步更新 AI 玩法助手 `05-faq-and-support/index.md` Q17 与 `manifest.json`
- [x] 补充/更新后端与前端回归测试并运行受影响包 typecheck、单测、日志与复杂度检查
