# ST_miniapp

角色扮演聊天产品「秘境」：Telegram Mini App、Web（`stmini.new.tg`）与 Android 应用壳（`packages/android`，Capacitor 7 + 自托管 OTA）三个用户端，加运营后台与运营命令行。pnpm workspace 多包仓库；客服平台在独立仓库 `linshu368/ST_cs_platform`。

架构、铁律和各业务细节见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)；开发规则见 [AGENTS.md](AGENTS.md)。

## 0. 运行环境

| 依赖         | 要求                                            |
| ------------ | ----------------------------------------------- |
| Node.js      | `>=22`（`.nvmrc` 与 Dockerfile 一致）           |
| pnpm         | `>=9`，仓库锁定 `pnpm@9.15.9`                   |
| Supabase CLI | 本地 Supabase、链接测试项目时需要               |
| Docker       | 可选，用于迁移验证脚本（一次性 PG17）和镜像验证 |

## 1. 开发配置

### 1.1 初始配置

1. 第一次 `pnpm install` 会装 husky：`git commit` 跑 Prettier；`git push` 改了 frontend 时做一次不阻断的 lint 提醒。
2. 跑一次 `pnpm --filter @miniapp/backend exec prisma generate`（CI 也会跑），否则 backend 找不到 `@prisma/client` 生成物。
3. 不要在本地对共享测试库执行 Prisma migrate 或手跑 `packages/shared/migrations/*.sql`；迁移由 GitHub Actions `Database Migration` 手动触发（见 [迁移说明](packages/shared/migrations/README.md)）。
4. 复制 backend 的 `.env.example` 按 Railway 配置填本地 env，本地浏览器调试需 `DEV_AUTH_BYPASS=1`。
5. frontend 的 `.env.local` 里 `NEXT_PUBLIC_API_URL` 指向本地 Backend。

### 1.2 分支

1. feature 分支从最新 `origin/dev` 新建，PR 合入 `dev`（squash）。
2. `main` 是生产快照，合入即自动部署生产；发布分支从最新 `main` 拉、只带本次改动，发布后把 `main` 同步回 `dev`。
3. `dev` 不得落后于 `main`；拉 feature 前先 `git fetch` 并确认本地 dev 已快进。

## 2. Workspace

| 目录                      | 包名 / 形态                              | 主要职责                                                                   | 默认端口 |
| ------------------------- | ---------------------------------------- | -------------------------------------------------------------------------- | -------- |
| `packages/frontend`       | `@miniapp/frontend` / Next.js 14 + Vite  | Mini App、Web 与 Android 静态包用户界面                                    | 3000     |
| `packages/android`        | `@miniapp/android` / Capacitor 7         | Android 应用壳与自托管 OTA 打包配置，见 [说明](packages/android/README.md) | -        |
| `packages/backend`        | `@miniapp/backend` / Fastify 5           | API、鉴权、生成与计费、支付、Telegram、客服代理                            | 3001     |
| `packages/admin`          | `@miniapp/admin` / Vite React            | 运营后台网页                                                               | 3003     |
| `packages/admin-client`   | `@miniapp/admin-client` / TS 源码包      | 运营后台网页与 CLI 共用：配置注册表与校验、菜单分组、Admin RPC/HTTP 调用   | -        |
| `packages/admin-cli`      | `@miniapp/admin-cli` / Node CLI          | 生产运营平台命令行 `pnpm admin`，见 [说明](packages/admin-cli/README.md)   | -        |
| `packages/shared`         | `@miniapp/shared` / TS 源码包            | API 契约与 Zod schema、文本后处理纯工具、SQL migrations                    | -        |
| `packages/reply-renderer` | `@miniapp/reply-renderer` / React 源码包 | Frontend/Admin 共用的安全回复渲染                                          | -        |
| `packages/ui-tests`       | Playwright                               | 本地页面验收（虚构数据），见 [说明](packages/ui-tests/README.md)           | 3120+    |

应用包之间不互相 import，跨应用走 HTTP；依赖方向见 [架构说明 §3](docs/ARCHITECTURE.md#3-包清单)。

技术栈：Next.js 14 / React 18 / React Query / Zustand / Tailwind（前端）；Fastify 5 / Prisma / supabase-js / Pino / Sentry（后端）；Vite / AntD / Refine（运营后台）；Zod 与 Vitest 全仓通用。

## 3. 常用命令

```bash
corepack enable
pnpm install --frozen-lockfile

pnpm dev                                  # frontend + backend
pnpm dev:frontend | dev:backend | dev:admin
pnpm --filter @miniapp/frontend dev:web   # Web 版

pnpm typecheck
pnpm lint && pnpm lint:imports && pnpm lint:legacy && pnpm lint:complexity
pnpm --filter @miniapp/<包名> test
pnpm --filter @miniapp/frontend build     # Web 版用 build:web
pnpm --filter @miniapp/admin build

pnpm preview:ui                           # 本地页面验收，入口 http://127.0.0.1:3121
pnpm test:ui --grep @chat                 # 按分组跑（@profile / @creator / @image …）
```

数据库迁移的隔离验证脚本在 `scripts/test-*.sh`，用法见各脚本头部。

## 4. 环境变量

不要提交真实 `.env`；浏览器端 `NEXT_PUBLIC_*` / `VITE_*` 会进 bundle，不能放 secret；开发旁路（`MOCK_AUTH`、`DEV_AUTH_BYPASS`）禁止在生产启用。变量清单见 [docs/environment.md](docs/environment.md)。

## 5. 数据库

- `packages/shared/migrations/` 是唯一 schema 变更源，远端执行只走 GitHub Actions `Database Migration`（先 TEST 后生产），见 [迁移说明](packages/shared/migrations/README.md)。
- 新表、新列、jsonb 键、配置 key 落在哪，先读 [`docs/db/CONTRACT.md`](docs/db/CONTRACT.md)，再从 [精简版](docs/db/registry-digest.md) 找相关的表；完整登记在 [`registry.yaml`](docs/db/registry.yaml)。
- test 与 production 不保证同构，结构结论要标明环境。本地 Supabase（`pnpm supabase:start` / `supabase:link:test`）不会自动重放 shared migrations。

## 6. 部署

`main` 自动部署生产：Vercel（Mini App 前端、Web 前端、运营后台三个项目）与 Railway（后端 `stminiapp` 及支付、提醒等任务）。`dev` 部署 Railway development（连 test 库）。部署单元与流量路径见 [架构说明 §8](docs/ARCHITECTURE.md#8-部署)，Railway 运维见 [ops/railway/README.md](ops/railway/README.md)。

## 7. 文档入口

| 文档                                                                            | 内容                                                                   |
| ------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)                                    | 架构铁律、对话主链路、数据归属、鉴权、部署                             |
| [docs/architecture/](docs/architecture/)                                        | 各业务的设计背景与坑（对话、计费、VIP 与畅聊、影像、创作与增长、支付） |
| [docs/db/CONTRACT.md](docs/db/CONTRACT.md)                                      | 数据库落位规则                                                         |
| [packages/shared/migrations/README.md](packages/shared/migrations/README.md)    | 迁移写法与执行                                                         |
| [docs/architecture/web.md](docs/architecture/web.md)                            | Web 版登录、游客与部署                                                 |
| [docs/first-token-fallback.md](docs/first-token-fallback.md)                    | 首字兜底与数据口径                                                     |
| [docs/grafana/README.md](docs/grafana/README.md)                                | Grafana 看板                                                           |
| [docs/experiments/README.md](docs/experiments/README.md)                        | A/B 实验：状态、上新、收口、台账                                       |
| [docs/archive/drama.md](docs/archive/drama.md)                                  | 短剧下线归档与恢复                                                     |
| [.trellis/workflow.md](.trellis/workflow.md) / [.trellis/spec/](.trellis/spec/) | 大任务怎么记录设计、各包踩过的坑                                       |
