# Implementation Plan：Android App Telegram OIDC 登录交接与回跳修复

## 1. 执行顺序

1. **Shared 契约**（`packages/shared/src/api/auth.ts`）：
   - 扩展 `TelegramLoginStartSchema`（可选 `mode: 'redirect' | 'handoff'`）与 `TelegramLoginStartData`（可选 `handoffId`）。
   - 新增 `TelegramHandoffExchangeSchema`、`TelegramHandoffExchangeRequest`、`TelegramHandoffExchangeData`。
2. **Backend 逻辑与路由**：
   - `packages/backend/src/features/client-policy/config/android.ts`：开启 `'auth.telegram': { state: 'enabled' }`。
   - 新增 `packages/backend/src/features/product-auth/oidc-handoff-page.ts`：渲染 Android 浏览器完成页 / 失败页（暗色样式、严格 CSP、`mijing://auth-return` 唤起与切回提示）。
   - 扩展 `packages/backend/src/features/product-auth/oidc.ts`：实现 `startTelegramHandoff`、`startTelegramBridgeFromTicket`、`completeTelegramLogin` 双分支（redirect vs handoff）与 `exchangeTelegramHandoff`，复用 `app_core.auth_login_states` 与 `issue_telegram_session`。
   - 扩展 `packages/backend/src/routes/product-telegram-auth.ts`：支持 `POST /api/auth/telegram/start` 的 `mode: 'handoff'`，新增 `GET /api/auth/telegram/bridge` 与 `POST /api/auth/telegram/exchange`，补齐 `auth.oidc.bridge` / `auth.oidc.callback` / `auth.oidc.exchange` 观测事件与 handoff 失败 HTML 兜底。
3. **Frontend 交接与端策略修复**：
   - `packages/frontend/src/lib/api/auth.ts`：修复 `useAuthCapabilities()` 使用 `currentClientSurface()`；扩展 `useTelegramLogin()` 并新增 `exchangeTelegramHandoff` 请求方法。
   - 新增 `packages/frontend/src/lib/auth/telegram-handoff.ts`：管理 pending handoff 持久化（5 分钟 TTL）、single-flight 换票 + Cookie 确认 + 导航，以及 `mijing://auth-return` 解析。
   - `packages/frontend/src/components/auth/telegram-login-option.tsx`：Web 保持不变；Android 原生壳使用 `mode: 'handoff'` + `openAndroidExternalUrl` + 切回自动换票与「我已完成授权，继续登录」兜底交互。
   - `packages/frontend/src/lib/native/android-shell.ts`：监听 `mijing://auth-return`、`appStateChange`、`browserFinished` 与冷启挂起 handoff，关闭浏览器并触发换票。
4. **Android 原生壳 Deep Link**：
   - `packages/android/android/app/src/main/AndroidManifest.xml`：新增 `mijing://auth-return` `<intent-filter>`。
5. **AI 玩法助手手册同步**：
   - 更新 `packages/backend/src/features/player-assistant/manual/05-faq-and-support/index.md` Q17 与 `manifest.json` `updated_at`。
6. **回归测试与验证**：
   - 更新 `packages/backend/src/routes/android-client-endpoints.test.ts`（验证 Android 策略随 `oidcConfig()` 开关）。
   - 扩展 `packages/backend/src/routes/product-telegram-miniapp.test.ts`（覆盖 handoff start → bridge → callback 成功/失败 → exchange pending/completed/replay/无 Cookie 等全路径）。
   - 补充前端单测覆盖 `telegram-handoff.ts` 与 `parseAndroidAuthReturnUrl`。

## 2. 验证清单（覆盖失败路径与消费者）

- 契约与全仓类型：
  - `pnpm --filter @miniapp/shared test`
  - `pnpm --filter @miniapp/shared typecheck`
  - `pnpm --filter @miniapp/backend typecheck`
  - `pnpm --filter @miniapp/frontend typecheck`
  - `pnpm --filter @miniapp/android typecheck`
- 后端单测（含失败路径：无效/过期 bridge ticket、handoff callback 异常不跳 Web、exchange 无 Cookie 401、pending 保留 Cookie、重放拒绝、Web 原 redirect 路径回归）：
  - `pnpm --filter @miniapp/backend test -- src/routes/product-telegram-miniapp.test.ts src/routes/android-client-endpoints.test.ts src/features/product-auth/auth.test.ts src/features/product-auth/oidc-token.test.ts`
- 前端单测与构建：
  - `pnpm --filter @miniapp/frontend test`
- 静态门禁：
  - `pnpm lint:backend-logging`
  - `pnpm lint:complexity`
  - `pnpm lint:imports`
- 人工验收场景（发布后真机验证）：
  1. 老版 Android APK（无 `mijing://auth-return`，仅靠 OTA）：点「使用 Telegram 登录」→ 打开浏览器确认 Telegram 授权 → 看到「授权成功」页 → 点关闭或切回秘境 APP → 自动完成登录并展示 Telegram 账号（非游客）。
  2. 授权中切换去 Telegram 触发后台进程被杀 → 重新打开秘境 APP → 自动恢复换票并登录成功。
  3. 取消授权/超时 → 浏览器停在错误提示页（不跳 `stmini.new.tg`），切回 App 可重新发起。
  4. Web 端（`stmini.new.tg`）使用 Telegram 登录仍走原同标签页重定向，回归正常。
