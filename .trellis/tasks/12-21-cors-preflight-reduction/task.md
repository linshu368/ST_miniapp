# 任务分解：CORS 预检占比 36.4% 压缩治理（TG 冷启换 Cookie + `simpleCorsGet` 扩面）

- [x] 核查全站高流量 GET 路由与 `cors.ts` / `client.ts` / `product-auth.ts`，形成审计结论 [cors-audit.md](./cors-audit.md)
- [x] 核实三端生产域名 eTLD+1 关系，将 `st-miniapp-frontend` Vercel Production `NEXT_PUBLIC_API_URL` 切换至 `https://api.themijing.com` 并完成 Redeploy（`dpl_5mgXYPnK9JYQXWyuNkDmoBaZSPWZ`）及线上 JS chunk 验收
- [x] 扩展 `@miniapp/shared` `ProductSession` 契约（`telegramUserId?: string`）
- [x] 后端实现 `POST /api/auth/telegram/miniapp-session`（直连 PG 签发/复用 30 天 `__Host-st_session` Cookie、预热缓存、`limits.ts` Mini App Origin 校验、`GET /api/auth/session` 返回 `telegramUserId`、`http-business.ts` Origin 表面推断）
- [x] 前端实现 `telegram-cookie-session.ts`（同站判定 + 账号一致防串号 + 禁用锁）、`auth.ts` 冷启双路径（回访 0 预检 / 首访换票 / 滚动发布 404 回退）、`client.ts` `simpleCorsGet` 扩面与 401 透明自愈（并拆分 `request-policy.ts` 控制复杂度）
- [x] 补齐前后端单元测试并运行全仓 typecheck、legacy guard、日志合规、复杂度校验
- [ ] 发布后观测 24–48h Grafana：`unmatched` 占比（目标 `36.4% → ≤15%`）、iOS `/chats` `conversation_groups` `headers` P95（`2,738ms`）及 `auth.telegram_miniapp.session` 签发/复用比
