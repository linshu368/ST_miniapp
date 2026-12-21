# CORS 预检占比 36.4% 审计与架构结论（2026-12-21）

## 1. 源码核查结论

| 路由 / 流量（48h）                             | 后端鉴权要求                                       | 前端调用方式                                                                           | 能否通过 `auth: 'public'` 免预检 |
| ---------------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------- | -------------------------------- |
| `GET /api/characters`（1,508）                 | 无（纯公开）                                       | TG 端已走同源 `/api/lobby-characters`；Web/Android 已 `credentials: 'omit'` 无自定义头 | **已无预检**                     |
| `GET /api/characters/social`（9,528）          | `optionalProductAuth`（返回个人点赞态 `viewer`）   | `apiClient` 带 `X-Init-Data`                                                           | ❌ 去掉鉴权会丢失点赞状态        |
| `GET /api/characters/latest-badge`（981）      | `requireProductAuth`                               | `apiClient` 带 `X-Init-Data`                                                           | ❌ 强鉴权                        |
| `GET /api/v1/text-postprocess/versions`（551） | `requireProductAuth`                               | `apiClient` 带 `X-Init-Data`                                                           | ❌ 强鉴权                        |
| `GET /api/novels/feed`（575）                  | `optionalProductAuth`（按用户日加权排序+继续阅读） | `apiClient` 带 `X-Init-Data`                                                           | ❌ 去掉鉴权会退化为游客排序      |
| `GET /api/image-plaza/config`（134）           | `optionalProductAuth`                              | `apiClient` 带 `X-Init-Data`                                                           | ❌ 去掉可能丢失登录态字段        |
| `client-policy`                                | 纯公开                                             | 已标 `auth: 'public'`                                                                  | **已无预检**                     |

- 另核查 `packages/frontend/src/lib/sentry/initialize.ts`：`withoutDefaultTracing` 已移除默认 `BrowserTracing`，`sentry-trace`/`baggage` 不是主要预检来源。
- 核查 `packages/backend/src/lib/cors.ts:90`：服务端已设 `maxAge: 7200`；但浏览器预检缓存按 **`(Origin, 完整 URL 含 query, Method, Request Headers)`** 精确分键，且 **iOS WebKit 上限仅 `600s`（10 分钟）**。

## 2. 结论与最终落地路径（2026-12-21 更新）

1. **纯前端 `auth: 'public'` 已基本触顶**（安全边界内无可大幅削减的剩余高流量 GET；全站 48h `unmatched` `75,658` 次中 `2xx = 75,447` 次几乎全是带 `X-Init-Data` 的 Telegram 跨站 `OPTIONS`）。
2. **线上域名实测与切换**：
   - 核实生产 `https://app.themijing.com` 原调用 `https://stminiapp-production.up.railway.app`（跨站），而 `https://api.themijing.com` 已绑定生产 Railway 且 CORS 与 `/health` 行为完全一致。
   - 已将 `st-miniapp-frontend` 的 Vercel Production `NEXT_PUBLIC_API_URL` 切换至 `https://api.themijing.com` 并完成 Redeploy（`dpl_5mgXYPnK9JYQXWyuNkDmoBaZSPWZ`），线上 `app.themijing.com` JS chunk 已全部指向 `https://api.themijing.com`，与前端同属 `themijing.com`（同 eTLD+1）。
3. **最终采用「方案 A：TG 冷启 `initData` 换 Cookie + `simpleCorsGet` 扩面」**（优于全站反代方案 B：零反代跳数、零 Vercel 流量配额消耗、不影响 SSE）：
   - 后端新增 `POST /api/auth/telegram/miniapp-session`（复用既有 `app_core.issue_telegram_session` 直连 PG 签发/复用 30 天 `__Host-st_session` Cookie 并预热 10s 缓存）；`GET /api/auth/session` 返回 `telegramUserId` 供切号校验；`http-business.ts` 按 `Origin` 补齐 Simple GET 的 `client_surface` 推断。
   - 前端新增 `telegram-cookie-session.ts`，在同站 HTTPS 环境下将全部无自定义头 Cookie GET（TG / Web / Android）降级为 CORS Simple Request，并内置账号防串号、滚动发布 404 回退与 WebView 拒收 Cookie 的 401 透明自愈。
   - 所有非 GET 写操作与对话 SSE 仍沿用 `X-Init-Data` + `credentials: 'omit'`，零 `WEB_AUTH_ORIGINS` 误拒或支付链路回归风险。
