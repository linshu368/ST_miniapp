# 代码基线与证据边界

规划基线 7929107d44be，origin/dev 与此前当前分支位于同一提交。两份源稿来自 c06971003ba5。Git 差异未显示 frontend/backend/shared 代码或 Trellis spec 变化，仍以当前文件导航为准。

- packages/frontend/next.config.mjs 第 39–65 行使用 standalone、st_landing rewrite 与 workspace transpile。src/app/api/lobby-characters/route.ts 的动态代理只转发有限参数，只有公开 latest 完整列表走共享缓存。src/app/providers.tsx 处理 TG 内启动，改动不能提前挤占关键阶段。
- packages/frontend/src/lib/api/client.ts 现用 Telegram header。src/lib/api/conversation-stream.ts 第 187 行附近独立 fetch，SSE POST 位于 packages/backend/src/routes/conversation-generation.ts 的 /api/v1/conversations/:id/messages 与 /regenerate。统一 transport 两条都要覆盖。另查 creator-characters、first-token-reports、媒体及公开缓存。
- packages/backend/src/middleware/auth.ts 第 26 和 106 行保留 HMAC/initData 与 request.user。packages/backend/src/lib/user.ts 第 45 和 156 行以 cache/single-flight + traffic.enter_user 解析 UUID 并处理归因。packages/backend/prisma/schema.prisma 第 17–29 行的 tg_id 必填唯一。
- app_core.users、experience.chat_sessions 与 billing.wallet_ledger 各有权威归属。历史 20261117 迁移曾使用 miniapp_traffic，当前代码使用 traffic。环境对象名、结构与 grants 以目标环境的 migration 账本及只读 catalog 为依据。实施者直接打开 [数据库契约 §2、§3.2、§7](../../../../docs/db/CONTRACT.md) 和 [对象登记](../../../../docs/db/registry.yaml) 核对完整内容。
- packages/backend/src/lib/cors.ts 在进入 handler 前校验 Origin。Admin session 在 packages/backend/src/features/admin-access/session.ts 使用 Supabase Auth 与管理表，Admin CLI 通过生成链接并在后端兑换。共用 Auth 时，产品邮箱及端授权隔离须通过真实路由的正反例验证。
- 根 Node 版本要求与 Dockerfile 基础镜像仍可能有差异。实际云端域名、Supabase 项目、SMTP、BotFather、APK 签名、Android 开发者验证和 P95 本次无远端实测。P0 按 TEST/production 分别核查，不以本地脚本或远端项目名称推断部署实况。
