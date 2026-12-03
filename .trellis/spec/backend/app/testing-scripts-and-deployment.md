# Backend 测试、脚本、构建与部署

## 测试分层

- 纯函数：billing、engine、context window、SSE encoder、ranking、recharge rules、voice 文本/草稿；覆盖边界和确定性。
- 编排/route：mock repository/upstream，断言鉴权、status、envelope、日志安全；SSE 覆盖 start/delta/done/error、首字节前失败、abort。
- Repository/integration：显式 opt-in、隔离数据并确认 test DB；普通单测不得意外访问远端。
- 回归：使用现有 Vitest、真库 integration（显式 opt-in）和可重复人工场景；阶段 `mvp:regression`、`invite:uat` 已删除，不得继续作为现行入口。

默认不自动创建测试文件。用户明确要求、审核后的验收标准确认需要，或 bug/关键写风险已确认必须回归锁定时才创建；关键写的必要性评估覆盖重复调用、并发、超时、上游 4xx/429/5xx、DB 部分失败和 job 重跑。无论是否新建测试，现有相关测试必须运行；不能自动化时记录人工步骤和剩余风险。

## 命令与脚本

```bash
pnpm --filter @miniapp/backend dev
pnpm --filter @miniapp/backend typecheck
pnpm --filter @miniapp/backend logging:validate
pnpm --filter @miniapp/backend test
```

`payment:expire-orders`、`payment:reconcile-orders`、`payment:diagnose-query`、`payment:callback-report` 具有环境影响；运行前确认环境、幂等性和 dry-run/只读性质。

## 部署与验收

- 自定义Web域名须同时验证精确CORS、产品Origin和同站API。Railway的CNAME/TXT解析正确不等于证书已部署；以domain-status verified/VALID及实际TLS域名校验为证据，证书就绪后才切前端构建变量。DNSHe独立申请的证书不会自动用于Railway。发布后核对线上JS地址、匿名session401、capabilities、预检及未授权Origin403；这些不替代真实账号Cookie验收，见 `docs/web-h5-release.md` 的同站API部署记录。

- 新增服务端部署变量必须同步受影响 Railway 环境、IaC preserve 和环境示例，再复核变量名及部署健康；不能只改本地 env。运维管理凭据不属于业务运行时变量，Supabase Management token 不复制到 API 服务。Resend 当前经 Supabase SMTP 发送，Railway 保存的 RESEND_API_KEY/FROM_EMAIL/SENDER_NAME 是运维镜像；修改后还要同步 Auth 配置，不因变量存在就宣称 SMTP 或实际收件成功。

- 发信失败先核对目标环境 upstream_status；Supabase 429/已知发信限流码必须保留现有 RATE_LIMITED 与固定中文提示，不能统一伪装 503 或透传 provider message。区分发送冷却、项目额度和 SMTP 服务限制，不根据单次 429 假定恢复时间，不自动重试或放宽配额；日志仅记录已有阶段/状态/分类，排障不重复发邮件。默认服务的官方限额不等于项目实测配置，需单独查看对应 Auth Rate Limits/SMTP。

- 产品邮件必须显式传入由可信 Web Origin 得到的根回跳地址：signup/resend 使用 options.emailRedirectTo，recovery 使用 redirectTo；不得依赖全局 Site URL 或直接信任请求来源。目标 Origin 必须在产品白名单中，配置错误在创建主体/发信前拒绝。部署前核对对应 TEST/生产 Auth 的 Site URL 和精确 Redirect URLs，并保留 Admin 原地址；无效 provider allowlist 可能使显式地址仍回退默认 Site URL，mock 单测不能证明远端配置。不要为修复托管地址而覆盖本地 Supabase 的开发 site_url，不使用用户贴出的验证链接做探测。

- Web 邮箱真实验收必须关闭目标环境的开发免登录，并用不带 Cookie、Authorization 或 X-Init-Data 的请求验证 `/api/auth/session` 返回 401，再分别核对 capabilities/client-policy 的邮箱能力。只检查 email=true 和服务在线会漏掉开发身份绕过；本地 fixture 的匿名测试不能证明远端环境已禁用绕过。不得通过修改或删除开发用户 UUID 修复配置问题。2026-11-29 `pr-1273` 已按此流程关闭绕过，详见 `docs/web-h5-release.md`。

- 2026-11-29 Web 候选对齐 `.nvmrc` 和 Docker 基础镜像到 Node 22；本地无 Docker，TEST 须验证镜像构建、Prisma、`/health` 和旧 TG 对照后再发布。Web 配置的 IaC preserve 清单与示例已同步，声明不代表远端已应用。

- 主服务部署 Railway；参考 `ops/docker/Dockerfile.backend`、`ops/railway/README.md`、`.railway/railway.ts`。监听 `PORT`，健康检查 `/health`。
- 日志规则随 `src/platform/observability/alert-rules.json` 发布，不再读取旧规则环境变量；发布前迁入需要保留的旧自定义规则并运行 logging:validate。文件路径独立于 cwd，关闭不读、开启错误文件阻断启动；总开关/通知 secret 仍为部署配置，不进入规则文件。
- start 先 `prisma generate`，再 `tsx --import ./src/instrumentation.ts src/server.ts`；当前没有传统 `dist` build。
- 支付过期/对账可能为独立 Railway 服务/任务。部署不执行 DB migration，禁止把迁移塞进启动命令。
- route/feature：typecheck + 现有相关 tests + 契约和 `@frontend-ready`；contract：shared test + 所有 consumers typecheck；生成：SSE/扣费失败路径与必要人工回归；支付：状态机/重复回调/原子入账/恢复；DB：test-first、RLS/锁/回滚；deploy：fail-fast、health、日志脱敏。
- 文本后处理发布顺序为相关 migrations → Backend → Frontend/Admin；新 Backend 不兼容缺少 current-postprocess RPC 的数据库。发布前核对 migration 账本/shape/grants，发布后验证 Admin 状态读取、一次受控发布、新发送与重生成版本绑定、Frontend 终态渲染；Production 需独立批准。
- 最终执行 `git diff --check`，不提交 `.env`、报告或测试业务数据；不自动 push。
