# Implementation Plan: 修复 TG MiniApp 误降级游客、封面过期 400 卡灰及分片加载失效

## 1. 修改步骤

1. **`packages/frontend/src/lib/auth/session.ts`**：新增 `isWebGuestSurface()`，收紧 `guest` 仅在 Web 端生效。
2. **`packages/frontend/src/lib/telegram/auth.ts`**：在非 Web 端捕获 `initData` 时写入 `sessionStorage`，内存与 URL hash 丢失后同 tab 自动恢复；更新/扩展 `auth.test.ts` 与 `session.test.ts`。
3. **`packages/frontend/src/app/providers.tsx` & `packages/frontend/src/components/auth/product-auth-gate.tsx`**：
   - `providers.tsx` 固定 Next.js MiniApp 端不因 `initData` 缺失改写 `dataset.surface = 'web'`。
   - `ProductAuthGate` 在非 Web 端空会话时显示「Telegram 登录已失效，请重新打开小程序。」而不放行游客态。
4. **`packages/frontend/src/lib/api/support.ts` & `packages/frontend/src/app/(main)/profile/support/page.tsx`**：
   - `useSupportConversationQuery({ enabled })` 支持禁用轮询。
   - Web 游客态展示「未登录」与登录引导按钮。
5. **`packages/frontend/src/components/characters/character-cover-image.tsx` & `packages/frontend/src/lib/api/characters.ts`**：
   - `CharacterCoverImage` 在 `avatarUrl` 变更时重置 `imageFailed` / `imageLoaded` / `imageSettled`。
   - `readPersistedCatalogue` 超过 50 分钟自动清空含 `/object/sign/` 的过期 `avatar_url`。
6. **`packages/frontend/src/lib/perf/asset-failures.ts`**：
   - 对同源 `/_next/static/chunks/` 脚本失败或 `ChunkLoadError` 增加 60 秒单次防循环自动 reload。

## 2. 验证清单（含失败路径）

```bash
pnpm --filter @miniapp/frontend typecheck
pnpm --filter @miniapp/frontend test -- src/lib/telegram/auth.test.ts src/lib/auth/session.test.ts src/lib/api/characters-cache.test.ts src/lib/api/guest-guard.test.ts
pnpm --filter @miniapp/frontend test
pnpm --filter @miniapp/frontend lint
pnpm --filter @miniapp/frontend build
pnpm lint:complexity
```

失败路径验证：

- Web 端即使 `sessionStorage` 存在 `st_tg_raw_init_data` 也绝不读取。
- TG 端无 `initData` 且无 `sessionStorage` 时 `isGuest()` 为 `false`、`ProductAuthGate` 不放行。
- `sessionStorage` 抛异常（隐私模式）时 `getRawInitData` 与 `asset-failures` 均静默降级不崩溃。
- `asset-failures` 60 秒内第二次触发 chunk 错误不重复 reload。
