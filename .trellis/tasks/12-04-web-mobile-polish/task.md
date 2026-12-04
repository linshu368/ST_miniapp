# 执行清单

- [x] `profile-services-section.tsx`：去掉 `telegramRequiredNotice` 段落（入口隐藏逻辑不动）。
- [x] `use-effective-policy.ts`：`TELEGRAM_ONLY_REASON` 改为只说明「邀请有礼目前只在 Telegram 里开放」，不再教人退出改用 Telegram 登录（邀请页直链占位用到）。
- [x] `use-chat-session.ts`、`create/work/[workId]/page.tsx`：401 文案按 `isTelegramHost()` 分支，Web 说「重新登录」。
- [x] `packages/frontend/public/`：favicon.svg、apple-touch-icon.png（180）、og-image.png（1200×630）。
- [x] `web/index.html`：icon、apple-touch-icon、theme-color、description、og:\*、apple-mobile-web-app-title。
- [x] `lib/appearance/theme.ts`：`paintAppearance` 同步 `meta[name=theme-color]`（页面没有该标签时不做事，Telegram 不受影响）。
- [x] `src/web/document-title.ts` + `web/main.tsx`：按路径设置「<页面名> · 秘境」。
- [x] 验证：`pnpm --filter @miniapp/frontend typecheck`、`test`、`build:web`、`build`；`pnpm test:ui` 的 web 配置 `@web-auth`；本地 Web 预览截图核对「我的」页与标题。
