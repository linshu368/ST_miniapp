# 环境变量

> 变量以代码读取点为准；部署平台上的实际值不写进仓库。

不要提交真实 `.env`。浏览器端 `NEXT_PUBLIC_*` 与 `VITE_*` 会进入 bundle，不能存放 secret。完整变量以各包 `.env.example`、源码读取点和部署平台为准。

### Backend 主要变量组

| 类别          | 变量                                                                                                                | 说明                                                                                                            |
| ------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Runtime/CORS  | `NODE_ENV`, `PORT`, `FRONTEND_URL`, `ADMIN_PLATFORM_URL`, `FRONTEND_ALLOWED_ORIGINS`                                | 服务环境、端口和精确允许来源；额外来源逗号分隔，不接受路径或通配符                                              |
| 数据库选择    | `DATABASE_ENV`, `TEST_*`, `PROD_*`, `DATABASE_URL`, `DIRECT_URL`, `SUPABASE_*`                                      | 测试/生产项目、连接与 service role；`ALLOW_PROD_DATABASE` 仅紧急人工操作                                        |
| Telegram      | `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `BOT_INTERNAL_SECRET`, `TELEGRAM_COMMUNITY_BOT_TOKEN`              | Bot、webhook 和内部调用鉴权                                                                                     |
| CS 服务       | `CS_SERVICE_URL`, `CS_SERVICE_SECRET`                                                                               | 独立客服服务（ST_cs_platform）地址和共享密钥；Bot 转发与 `/api/support/*` 代理使用，`CS_SERVICE_ENABLED` 已废弃 |
| LLM           | `LLM_UPSTREAM_URL`, `LLM_API_KEY`, `OPENAI_API_KEY`, `LLM_DEFAULT_MODEL`                                            | 生成上游与默认模型                                                                                              |
| Voice         | `DEEPSEEK_*`, `MINIMAX_*`                                                                                           | 语音文案与 TTS；关键 key 缺失时语音不可用                                                                       |
| Payment       | `PAYMENT_ENABLED`, `PAYMENT_RETURN_URL`, `PAYMENT_NOTIFY_URL`, `TTZF_APP_ID`, `TTZF_APP_KEY`, `TTZF_BASE_URL`       | TTZF 易支付；应用 ID/密钥也需配置到对账 Worker 与过期 Cron。关新建单不停止已配置订单的通知/查单恢复。           |
| Admin CLI     | `ADMIN_CLI_ALLOWED_EMAILS`                                                                                          | 运营平台 CLI 免密登录白名单（逗号分隔邮箱）；为空时 CLI 登录接口关闭                                            |
| Telemetry     | `SENTRY_*`, `LOG_LEVEL`, `LOG_PRETTY`                                                                               | Sentry 和日志                                                                                                   |
| Feature/asset | `DEFAULT_USER_AVATAR_URL`, `CHARACTER_STORAGE_BUCKET`, `CHAT_HISTORY_SYNC_ENABLED`, `LOBBY_RANKING_REFRESH_ENABLED` | 资源和运行开关                                                                                                  |

Venice 使用 `VENICE_API_BASE_URL` / `VENICE_API_KEY`，Surplus Intelligence 使用 `SURPLUS_API_BASE_URL` / `SURPLUS_API_KEY`；供应商凭据只配置在 Backend，不得放入前端环境变量。

Surplus Intelligence 的官方默认 API 为 `https://api.surplusintelligence.ai/v1`，现有内部 provider 标识 `surplus` 保持兼容。聊天调用明细写入 `experience.surplusintelligence_chat_history`，保存实际非正文参数及按来源过滤的响应元数据；会话正文和账务结果仍归 `chat_history`。

开发 bypass（如 `MOCK_AUTH`、`DEV_AUTH_BYPASS`）禁止在 production 启用。

视频创作使用 `VIDEO_PLAZA_WORKER_ENABLED`、`VIDEO_PLAZA_*`，使用 `DRAMA_STREAM_HOST/KEY_ID/PRIVATE_KEY`（短剧时期的变量名，沿用未改）与同账户管理凭证。新交付不依赖FFmpeg，FFmpeg仅供离线素材工具。Stream迁移、配置及恢复见[操作说明](video-plaza-stream.md)。

### Frontend

主要包括 `NEXT_PUBLIC_API_URL`、`NEXT_PUBLIC_DEFAULT_USER_AVATAR_URL`、`NEXT_PUBLIC_SENTRY_DSN`、`NEXT_PUBLIC_SENTRY_ENVIRONMENT`。新增变量应补安全的 example 模板。

### Admin

`packages/admin/.env.example` 定义：

- `VITE_ADMIN_TEST_SUPABASE_URL` / `VITE_ADMIN_TEST_SUPABASE_ANON_KEY` / `VITE_ADMIN_TEST_API_URL`
- `VITE_ADMIN_PROD_SUPABASE_URL` / `VITE_ADMIN_PROD_SUPABASE_ANON_KEY` / `VITE_ADMIN_PROD_API_URL`

anon key 是浏览器公开配置，但仍应按环境隔离；service-role 绝不能放入 Admin。

Admin Vercel Preview 在构建期固定 API 映射：普通 branch Preview 与 `dev -> main` 发布 PR 必须配置 HTTPS 的 `VITE_ADMIN_TEST_API_URL`；目标分支为 `dev` 的功能 PR 固定使用 `https://stminiapp-pr-<PR号>.up.railway.app`，该后端只在 PR 打上 `preview` 标签后才会创建（见 `railway-pr-env.yml`）。构建会拒绝缺失或非 HTTPS 的稳定 TEST 映射；PR Railway workflow 同时验证后端健康和 Admin 代理的 Vercel CORS 预检。

### 其他后端变量

| 变量                                                          | 用途                                                          |
| ------------------------------------------------------------- | ------------------------------------------------------------- |
| `ONEXM_*` / Packy 等中转平台变量                              | 中转平台调用与管理凭证，见 [中转平台接入](relay-providers.md) |
| `PAYMENT_PROBE_ENABLED` / `PAYMENT_PROBE_CHANNEL`             | 支付探测 Cron 开关与渠道（默认关、支付宝）                    |
| `IMAGE_PLAZA_WORKER_ENABLED`                                  | 图片广场生成 worker 开关                                      |
| `ENGINEERING_TELEMETRY_ENABLED` / `ENGINEERING_OTLP_ENDPOINT` | 工程遥测（OTLP）                                              |

`DATABASE_ENV` 选择 `TEST_*` / `PROD_*` 变量组并注入标准名；非生产进程连生产库需 `ALLOW_PROD_DATABASE`，只用于紧急人工操作。`ops/env/*.example` 比实际清单窄，以代码读取点（`packages/backend/src/platform/config.ts` 等）为准。
