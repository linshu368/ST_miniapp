# 执行计划

| #   | 任务                                                                                                                         | 验证                                                                |
| --- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| T1  | migration `20261205_web_guest_chat.sql` + 本地 PG 演练脚本（游客签发/名额/读取/新邮箱认领/老账号搬迁/重复认领/旧四参数调用） | `scripts/test-web-guest-chat-migration.sh`                          |
| T2  | shared 契约：`ProductSession.method` 加 guest、`guestChat`、常量（5 轮/10 次/每日 600）、错误码                              | shared 测试 + `pnpm -r typecheck`                                   |
| T3  | 后端认证：游客会话读取、`POST /api/auth/guest`、`requireProductAuth` 按路由 `guestChat` 放行、登录时传游客摘要               | 单测：游客打非白名单 403、可选认证当匿名、名额满 429、已有会话幂等  |
| T4  | 后端聊天：路由声明 `guestChat`、发送/重新生成额度、强制关思考、游客固定免费模型（不可用不落付费）                            | 单测：第 6 轮 403、第 11 次生成 403、模型不可用 503、非游客路径不变 |
| T5  | 前端：会话状态、请求守卫白名单、登录抽屉两种状态、开始对话入口、聊天页拦截与登录后自动发出、隐藏思考                         | 前端单测 + UI 验收                                                  |
| T6  | 本地验收：`web-auth.spec.ts` 加游客聊天整条流程（含满 5 轮、注册后自动发出）                                                 | `npx playwright test --config=playwright.web.config.ts`             |
| T7  | 文档：`docs/web-h5-release.md`、`docs/db/registry.yaml`、README 顶部一行                                                     | —                                                                   |
| T8  | 发布：dev PR → TEST 迁移 → 生产迁移 → 发布分支合 main → 线上核对 → 同步回 dev                                                | 线上用游客实际聊一轮并核对免费、不进实验                            |

## 失败路径与人工场景

- 名额满、模型不可用、发送中断、登录时游客会话已过期（按普通登录处理，不报错）、同一游客在两个标签页同时登录（只认领一次）。
- 已登录 Web 用户、Telegram 小程序聊天回归。

## 命令

- `pnpm -r typecheck`、`pnpm lint:complexity`、`pnpm lint:backend-logging`、`pnpm lint:db-contract`
- 后端：`DATABASE_URL=postgresql://postgres:postgres@localhost:5432/postgres SUPABASE_URL=https://zoqelpfhurwehlvypryl.supabase.co SUPABASE_SERVICE_ROLE_KEY=ci-placeholder-service-role-key npx vitest run`
- 前端：`npx vitest run`；Web 打包需 `NEXT_PUBLIC_API_URL`
- UI：`packages/ui-tests` 下 `npx playwright test --config=playwright.web.config.ts`
