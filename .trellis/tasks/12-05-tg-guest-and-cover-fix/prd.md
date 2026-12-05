# PRD: 修复 Telegram MiniApp 误降级游客导致客服「连接中」/不可用、封面过期 400 卡灰及分片加载失效

## 1. 问题与根因（2026-12-04 ~ 12-05 线上复盘）

通过 Sentry、Supabase 与 Railway 三方日志交叉定位，确认以下 3 个独立且叠加的前端问题：

1. **P0 — Telegram MiniApp 丢失 `initData` 后被误判为 Web 游客（`guest = true`）**：
   - 12-04 晚 PR #1405 上线 Web 游客模式后，`session.ts` 仅凭 `!isTelegramHost()`（即 `!getRawInitData()`）判定 `guest = true`，而 `providers.tsx` 在首次进入时主动剥离了 URL 中的 `#tgWebAppData`。
   - Android Telegram WebView 刷新或冷恢复子页（如 `/profile/support`、`/characters`）时，`getRawInitData()` 返回 `undefined` → `providers.tsx` 误设 `dataset.surface = 'web'` → `ProductAuthGate` 收到 `/api/auth/session 401` 后将真实 TG 用户设为 `guest = true` 并放行渲染。
   - 因 Next.js MiniApp 未挂载 `LoginSheetHost`（仅 Web Vite 入口挂载），所有被 `guardGuestRequest` 拦截的操作均静默失败无弹窗（表现为「全页点击无响应」），而 `/api/support/conversation` 被本地静默拦截不出网（表现为客服页永远「连接中」）。
2. **P0 — Web 游客访问 `/profile/support` 卡死「连接中」**：
   - Web 游客打开 `/profile/support` 时，`useSupportConversationQuery()` 每 5 秒轮询一次并被 `guardGuestRequest` 静默拒绝，`connected` 恒为 `false`，页面永远显示「连接中」且无登录引导。
3. **P1 — 大厅缓存 1h 过期签名封面 400 后永远变灰**：
   - 后端 `character-covers` signed URL 有效期为 1 小时（3600s），而 `characters.ts` 在 `localStorage` 缓存 24 小时；缓存命中过期签名图返回 Supabase Storage `HTTP 400` 后，`CharacterCoverImage` 的 `imageFailed` 状态在 `avatarUrl` 更新为新鲜签名后从未重置，导致封面永久灰色占位。
4. **P1 — 发版后 JS 分片加载失败（`asset_load_failed` / `ChunkLoadError`）无自愈**：
   - 频繁发布叠加跨境网络抖动导致 `_next/static/chunks/*.js` 加载失败时，仅上报 Sentry 未尝试自动刷新恢复，页面停在半渲染不可点击态。

## 2. 验收标准

1. **Telegram MiniApp 宿主隔离与会话恢复**：
   - 非 Web 构建（Telegram MiniApp）下，`getRawInitData()` 捕获到有效签名 `initData` 后同步保存至当前 tab 的 `sessionStorage`，WebView 刷新子页可自动恢复；Web 构建（`NEXT_PUBLIC_APP_SURFACE === 'web'`）绝不读写该 `sessionStorage` 键。
   - 非 Web 构建下，`useProductAuth.setSession(null)` 永不将 `guest` 设为 `true`；`providers.tsx` 不因 `initData` 暂时缺失把 `dataset.surface` 改成 `'web'`；`ProductAuthGate` 在非 Web 构建下鉴权为空时必须展示「Telegram 登录已失效，请重新打开小程序。」与重试按钮，绝不放行进入游客态。
2. **Web 端客服页游客态**：
   - Web 游客访问 `/profile/support` 时，停止 5 秒空转轮询；顶栏不再显示「连接中」（显示「未登录」），页面展示登录引导并可点击唤起登录弹层。
3. **封面图过期签名恢复**：
   - `CharacterCoverImage` 在 `avatarUrl` 变更时重置 `imageFailed` / `imageLoaded` 状态，新鲜签名到达后立即重新加载并正常显示封面。
   - `characters.ts` 读取超过 50 分钟的 `localStorage` 目录缓存时，自动清除含 `/object/sign/` 的过期签名 `avatar_url`（保留文字与卡片结构秒开，避免发必 400 请求）。
4. **JS 分片加载失败防循环单次自愈**：
   - `installAssetFailureReporter()` 捕获 `ChunkLoadError` 或同源 `/_next/static/chunks/` 脚本加载失败时，上报 Sentry 后在 60 秒窗口内最多自动 `window.location.reload()` 一次。
5. **质量门禁**：
   - `pnpm --filter @miniapp/frontend typecheck`、`pnpm --filter @miniapp/frontend test`、`pnpm --filter @miniapp/frontend lint`、`pnpm --filter @miniapp/frontend build`、`pnpm lint:complexity` 全部通过。
