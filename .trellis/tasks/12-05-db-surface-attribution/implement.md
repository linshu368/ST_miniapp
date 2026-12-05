# Implementation Plan: 多端用户与模型调用成本来源端归属

> 执行前提：规划文档评审通过并执行 `python ./.trellis/scripts/task.py start 12-05-db-surface-attribution` 后再开始修改代码与迁移文件。

## 1. 实施顺序

### Step 1：核对线上与最新迁移基线（只读）

1. 确认 `app_core.ensure_user`、`app_core.issue_telegram_session`、`app_core.issue_email_session`、`app_core.issue_guest_session` 在 `packages/shared/migrations/` 中的最新定义与生产实况（通过 Supabase MCP 只读结构查询确认，不读业务行）。
2. 确认 `analytics.llm_call_costs` 与 `analytics.refresh_chat_costs` 在 TEST / 生产库均已落到 `20261202_llm_call_costs_provider_name.sql` 与 `20261127_chat_cost_platform.sql` 基线。

### Step 2：编写 3 份数据库迁移与本地 PG17 迁移测试

1. `packages/shared/migrations/20261205_users_origin_surface.sql`
   - 加列 `origin_surface text NOT NULL DEFAULT 'telegram'` + 格式 CHECK（`NOT VALID` → `VALIDATE`）+ `tg_id IS NULL` 回填 `'web'` + 更新建号 RPC（保留向后兼容默认值、锁定 `service_role` 权限）+ postflight 断言 + 文件头回滚说明。
2. `packages/shared/migrations/20261205_llm_calls_client_surface.sql`
   - `ops.llm_calls` 加列 `client_surface text NULL` + 格式 CHECK（`NOT VALID` → `VALIDATE`）+ `analytics.llm_call_costs` 视图末尾追加 `l.client_surface`（直接透出 `NULL`）+ postflight 断言 + 文件头回滚说明。
3. `packages/shared/migrations/20261205_chat_turn_costs_client_surface.sql`
   - 双事务：`analytics.chat_turn_costs` 加列 `client_surface text NULL` + 格式 CHECK + 更新 `analytics.refresh_chat_costs(timestamptz)` 聚合写入 `client_surface` + 事务 2 轻量刷新与 postflight 断言 + 文件头回滚说明。
4. 同步更新文档与契约登记：
   - `docs/db/registry.yaml`（更新 `app_core.users`、`ops.llm_calls`、`analytics.llm_call_costs`、`analytics.chat_turn_costs` 描述/列登记）。
   - `packages/shared/migrations/README.md`（登记 3 份新迁移的顺序、前置依赖、验证命令与回滚说明）。
5. 扩展/新增本地 PG17 迁移测试（复用现有 `scripts/test-chat-cost-rollups-migration.sh` 与 `packages/shared/migrations/tests/` 模式）。

### Step 3：后端写入接入

1. 在 `packages/backend/src/features/generation/` 增加轻量 helper（或复用 `business-context.ts`），安全读取 `currentContext()?.business?.client_surface` 并校验格式，非法或缺失返回 `null`。
2. 更新三个 LLM 台账写入点：
   - `packages/backend/src/features/generation/call-ledger.ts`（`insertLlmCall` 及异步调用处确保在 ALS 作用域内捕获 `clientSurface`）
   - `packages/backend/src/features/generation/panel-call-ledger.ts`（`insertPanelLlmCall`）
   - `packages/backend/src/features/generation/relay-call-ledger.ts`（`writeRelayCall`）
3. 更新建号 RPC 调用点：
   - `packages/backend/src/features/product-auth/repository.ts`（`issueEmailSession`、`issueGuestSession`、`issueTelegramSession` 透传 `p_origin_surface`）
   - 检查 `packages/backend/src/lib/user.ts` 等调用方，确保 TG MiniApp 默认 `'telegram'`，且已存在用户跨端登录不改写 `origin_surface`。

### Step 4：多维度验证（含失败路径与 Consumer 校验）

#### 4.1 自动化检查命令

```bash
# 1. 数据库契约检查
pnpm lint:db-contract

# 2. 跨包类型检查（验证 shared / backend / frontend / admin 消费者无回归）
pnpm -r typecheck

# 3. 复杂度与日志规范检查
pnpm lint:complexity
pnpm lint:backend-logging

# 4. 后端既有相关测试
pnpm --filter @miniapp/backend test -- call-ledger panel-call-ledger relay-call-ledger product-auth

# 5. 本地 PG17 迁移测试（顺序守卫、幂等重跑、权限断言、回填与汇总）
bash scripts/test-chat-cost-rollups-migration.sh
```

#### 4.2 必须覆盖的失败路径与边界场景

1. **非法/缺失 `client_surface` 降级**：无 ALS 上下文（后台任务/单测）或异常值（如大写、含空格、超长）时，写入 `NULL` 且不触发 Postgres CHECK 报错，不阻断对话与计费。
2. **预建 attempt 行 `ON CONFLICT` 合并**：Surplus/OpenRouter 先建 `ops.llm_calls` 行（`client_surface IS NULL`），随后 `insertLlmCall` / `writeRelayCall` 通过 `ON CONFLICT (id) DO UPDATE` 补齐 `client_surface`，且不覆盖已有非空值。
3. **跨端老账号不可变性**：原 `telegram` 注册用户通过 Web Telegram OIDC 登录，或原 `web` 邮箱用户后续绑定/跨端登录时，`app_core.users.origin_surface` 保持不变。
4. **历史数据透出 `NULL`**：`analytics.llm_call_costs` 与 `analytics.chat_turn_costs` 对历史 `client_surface IS NULL` 行直接返回 `NULL`，不错误归入 `'unknown'` 或 `'telegram'`。
5. **权限边界**：`first_token_metrics_reader` 可读 `analytics.llm_call_costs.client_surface` 与 `analytics.chat_turn_costs.client_surface`，不可执行 `analytics.refresh_chat_costs`；`anon` / `authenticated` 不可执行建号 RPC。
6. **多路竞速聚合**：一轮聊天中 `primary` 为 `web`、另一路 `fallback` 缺失或同为 `web` 时，`chat_turn_costs.client_surface` 准确记录为 `'web'`。

#### 4.3 人工/环境验收场景

1. **TEST 库逐文件执行**：按顺序逐个执行 3 份迁移并记录执行前后表结构、约束、视图列与权限核对结果。
2. **端到端验证（TEST 环境）**：
   - Web 访客 / 邮箱注册新账号 → 核对 `app_core.users.origin_surface = 'web'`。
   - Web 端发起一次对话 + 触发状态栏更新 → 核对 `ops.llm_calls.client_surface = 'web'`、`analytics.llm_call_costs.client_surface = 'web'`，刷新后 `analytics.chat_turn_costs.client_surface = 'web'`。
   - TG 端发起一次对话 → 核对 `client_surface = 'telegram'`。
3. **生产发布（需用户明确确认后执行）**：先逐文件执行生产库迁移 → 再发布后端 → 抽检新数据分布与错误日志。
