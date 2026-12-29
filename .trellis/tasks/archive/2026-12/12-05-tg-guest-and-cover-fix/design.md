# Design: 修复 TG MiniApp 误降级游客、封面过期 400 卡灰及分片加载失效

## 1. 复用调研（门禁 1）

| 现有模块                  | 路径                                                                                             | 决策                                                                                                                |
| ------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| Telegram `initData` 捕获  | `packages/frontend/src/lib/telegram/auth.ts`                                                     | 最小扩展：仅在非 Web 端增加 `sessionStorage` 同 tab 兜底，保留 Web 端隔离注释与既有行为。                           |
| 产品会话与 `isGuest` 状态 | `packages/frontend/src/lib/auth/session.ts`                                                      | 最小扩展：新增 `isWebGuestSurface()`（检查 `NEXT_PUBLIC_APP_SURFACE === 'web'`），收紧 `guest` 计算条件。           |
| 根认证守卫                | `packages/frontend/src/components/auth/product-auth-gate.tsx`                                    | 最小扩展：非 Web 端（Telegram MiniApp）空会话时展示「Telegram 登录已失效，请重新打开小程序。」而非放行游客态。      |
| Next.js 根 Provider       | `packages/frontend/src/app/providers.tsx`                                                        | 修复：Next.js 端不把缺失 `initData` 的页面错标成 `dataset.surface = 'web'`。                                        |
| 客服页与 Query Hook       | `packages/frontend/src/lib/api/support.ts`、`app/(main)/profile/support/page.tsx`                | 最小扩展：`useSupportConversationQuery` 支持 `enabled`，Web 游客停轮询并复用 `requireAccount('feature')` 弹登录。   |
| 大厅封面组件与缓存        | `packages/frontend/src/components/characters/character-cover-image.tsx`、`lib/api/characters.ts` | 最小修复：随 `avatarUrl` 重置失败状态；读超 50 分钟缓存时剥离 `/object/sign/` 过期 URL。                            |
| 资源失败上报器            | `packages/frontend/src/lib/perf/asset-failures.ts`                                               | 最小扩展：同源 `/_next/static/chunks/` 脚本失败或 `ChunkLoadError` 时带 60s `sessionStorage` 节流自动 reload 一次。 |

## 2. 可靠性与边界设计（门禁 2 & 3）

- **安全边界（不破坏 Web 端隔离）**：Web 端由 `vite.web.config.ts` 注入 `NEXT_PUBLIC_APP_SURFACE = 'web'`。`telegram/auth.ts` 严格检查 `process.env.NEXT_PUBLIC_APP_SURFACE !== 'web'` 后才读写 `sessionStorage`，确保普通浏览器绝不复用过期的 Telegram 存储；服务端仍为唯一鉴权权威（`X-Init-Data` 验签）。
- **防刷新死循环**：`asset-failures.ts` 自动 reload 前写入 `sessionStorage.setItem('st_chunk_reload_at', String(Date.now()))`；若 60 秒内已自动刷新过一次，则仅上报 Sentry 不再刷新，避免弱网/断网时无限闪屏。若 `sessionStorage` 不可用（隐私模式抛异常），直接放弃自动刷新（fail-safe）。
- **无额外依赖、零契约改动**：不改动 `@miniapp/shared`、后端 API 或数据库结构，严格控制在 `packages/frontend` 内 8 个已有文件的小幅修复。
- **兼容性与回滚**：纯前端修复，发布后发现异常可直接 Vercel 一键回滚上一版本，无数据迁移风险。

## 3. 多端策略说明（门禁 8）

- **`telegram` 端（`app.themijing.com`）**：不允许 Web 游客态；`initData` 通过同 tab `sessionStorage` 跨重载恢复，真失效时明确提示「Telegram 登录已失效，请重新打开小程序。」。
- **`web` 端（`stmini.new.tg`）**：继续支持游客先逛/游客聊 5 轮；游客进入 `/profile/support` 时显示「未登录」与「登录 / 注册」按钮（复用既有 `requireAccount('feature')`），不再卡在「连接中」。
- **两端共有**：封面过期签名自动恢复、`ChunkLoadError` 单次防循环自愈。
