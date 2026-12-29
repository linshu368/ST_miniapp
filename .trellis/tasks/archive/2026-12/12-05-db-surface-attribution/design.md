# Design: 多端用户与模型调用成本来源端归属

## 1. 数据库落位声明（按 `docs/db/CONTRACT.md §3.2`）

本次不新增表，仅在现有合规表/视图/函数上扩展列，逐项核对落位坐标与规则：

| 对象                        | 坐标（Schema × 性质）           | 变更内容                                                            | 权威写入模块                                                                                                                                                   | 生命周期与保留期                            | 跨域引用与读权限                                                                                   |
| --------------------------- | ------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `app_core.users`            | `app_core` × `E`（实体）        | 新增 `origin_surface text NOT NULL DEFAULT 'telegram'` + 格式 CHECK | `app_core.ensure_user`、`app_core.issue_email_session`、`app_core.issue_guest_session`（经 `backend/src/lib/user.ts` 与 `backend/src/features/product-auth/`） | 账号永久生命期，仅注册时写一次（immutable） | 无新增跨域外键；现有 `service_role` 权限不变                                                       |
| `ops.llm_calls`             | `ops` × `O`（观测）             | 新增 `client_surface text NULL` + `NOT VALID` 格式 CHECK            | `backend/src/features/generation/{call-ledger,panel-call-ledger,relay-call-ledger}.ts`                                                                         | 180 天滚动保留（同表既有策略）              | 仅被 `analytics.llm_call_costs` 与 `analytics.refresh_chat_costs` 读取                             |
| `analytics.llm_call_costs`  | `analytics` × `D`（派生视图）   | `SELECT` 末尾追加 `l.client_surface`（直接透出 `NULL`）             | 只读视图（源：`ops.llm_calls`）                                                                                                                                | 实时视图                                    | `service_role`、`first_token_metrics_reader` 保持 `SELECT`                                         |
| `analytics.chat_turn_costs` | `analytics` × `D`（派生汇总表） | 新增 `client_surface text NULL`                                     | `analytics.refresh_chat_costs(timestamptz)`（`pg_cron` 定时刷新）                                                                                              | 180 天滚动保留（同表既有策略）              | `service_role`、`first_token_metrics_reader` 保持 `SELECT`；`refresh_chat_costs` 保持 `REVOKE ALL` |

**为什么符合 `docs/db/CONTRACT.md §3.1`（不违背“不往热表加附属列”）**：

- `app_core.users.origin_surface` 是账号创建时一次写入、永不更新的身份属性（与 `id`、`tg_id`、`created_at` 同属性质 `E`、同一写入模块、同一写入时机、同一生命周期），不会给热表带来任何额外 `UPDATE` 写放大。相反，`last_active_surface` 会带来高频写放大，明确**不加入** `users` 表。
- `ops.llm_calls.client_surface` 与 `lane`、`provider`、`role` 同属单次调用的不可变维度属性（性质 `O`），随现有 `INSERT` / `ON CONFLICT DO UPDATE` 顺带写入，无额外往返。
- 命名不使用 `metadata`/`extra`/`data`，不带供应商名，不使用 jsonb 存放需过滤/分组的维度。

## 2. 复用调研（规划门禁 1）

已检索现有模块与迁移范式：

| 已有能力 / 参考实现                  | 路径                                                                                                                                                                                                                                                                        | 决策（复用 / 扩展 / 不复用理由）                                                                                                                                                                     |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 请求端识别与 ALS 业务上下文          | `packages/backend/src/platform/observability/http.ts`、`business-context.ts`                                                                                                                                                                                                | **直接复用**：`12-02-multi-surface-observability` 已在 `onRequest` 阶段解析 `X-Client-Surface` 并存入 ALS `currentContext()?.business?.client_surface`，无需在每个 service/controller 层层透传参数。 |
| 端枚举单一真源                       | `packages/shared/src/api/client-policy.ts`（`CLIENT_SURFACES`、`OBSERVABLE_SURFACES`）                                                                                                                                                                                      | **直接复用**：后端写入前做低基数校验，保持与日志/Sentry/Faro 完全一致的端名称（`telegram` / `web` / `android` / `ios` / `unknown`）。                                                                |
| `analytics.llm_call_costs` 扩展范式  | `packages/shared/migrations/20261202_llm_call_costs_provider_name.sql`                                                                                                                                                                                                      | **复用结构范式**：`CREATE OR REPLACE VIEW` 只能在 `SELECT` 列表**末尾**追加列，不能改动已有列顺序或类型，并在迁移末尾断言列存在与 `first_token_metrics_reader` 权限。                                |
| `analytics.chat_turn_costs` 扩展范式 | `packages/shared/migrations/20261127_chat_cost_platform.sql`                                                                                                                                                                                                                | **复用结构范式**：双事务拆分（事务 1 加列 + 原地替换 `refresh_chat_costs` + 权限锁定；事务 2 触发回填 + postflight 断言），避免加列与回填长锁冲突。                                                  |
| 建号 RPC 与调用方                    | `20261117_db_reorg_p3a_user_attributions.sql`（`ensure_user`）、`20261129_product_telegram_auth.sql`（`issue_telegram_session`）、`20261205_web_guest_chat.sql`（`issue_guest_session`、`issue_email_session`）、`packages/backend/src/features/product-auth/repository.ts` | **最小扩展**：保持旧签名兼容或提供默认值，仅在新建行时写入 `origin_surface`。                                                                                                                        |
| LLM 台账写入点                       | `packages/backend/src/features/generation/{call-ledger,panel-call-ledger,relay-call-ledger}.ts`                                                                                                                                                                             | **最小扩展**：三个写入点统一调用同一个小 helper（如 `currentClientSurface()`）读取 ALS 中的合法端值并写入 `client_surface`。                                                                         |

## 3. 详细技术设计

### 3.1 列格式约束与免 DDL 扩展策略

- 不使用 `CHECK (col IN ('telegram', 'web'))` 硬编码白名单，改用格式约束：
  - `app_core.users.origin_surface`: `CHECK (origin_surface ~ '^[a-z][a-z0-9_]{1,31}$')`
  - `ops.llm_calls.client_surface`: `CHECK (client_surface IS NULL OR client_surface ~ '^[a-z][a-z0-9_]{1,31}$')`
  - `analytics.chat_turn_costs.client_surface`: `CHECK (client_surface IS NULL OR client_surface ~ '^[a-z][a-z0-9_]{1,31}$')`
- 未来接入 `android` / `ios` 等新端时，只需在 `CLIENT_SURFACES` 注册，数据库零 DDL 即可落库与聚合。

### 3.2 Migration 1：`app_core.users.origin_surface` 与建号 RPC

- 文件：`packages/shared/migrations/20261205_users_origin_surface.sql`（具体日期按实施日对齐）
- 步骤：
  1. `ALTER TABLE app_core.users ADD COLUMN IF NOT EXISTS origin_surface TEXT NOT NULL DEFAULT 'telegram';`（PG17 常量默认值仅改元数据，无表重写）。
  2. 添加 `CONSTRAINT users_origin_surface_format_check CHECK (origin_surface ~ '^[a-z][a-z0-9_]{1,31}$') NOT VALID`，随后 `VALIDATE CONSTRAINT`。
  3. 回填历史非 TG 账号：`UPDATE app_core.users SET origin_surface = 'web' WHERE tg_id IS NULL AND origin_surface = 'telegram';`（当前无 `tg_id` 账号均为 Web 邮箱/访客账号，量级小、可幂等重跑）。
  4. 建号 RPC 更新（注意避免 Postgres 函数重载冲突）：
     - `app_core.ensure_user(p_tg_id text, p_origin_surface text DEFAULT 'telegram')`：先确认现有单参调用（`miniapp_traffic.enter_user`、`record_app_entry` 等）无需改动；为了避免同时存在 `(text)` 和 `(text, text)` 两个重载导致单参调用歧义，采用 `DROP FUNCTION IF EXISTS app_core.ensure_user(text)` 后在同一事务创建 `app_core.ensure_user(p_tg_id text, p_origin_surface text DEFAULT 'telegram')` 并恢复 `REVOKE/GRANT`（仅 `service_role`）。写入时 `INSERT INTO app_core.users (tg_id, origin_surface) VALUES (p_tg_id, COALESCE(NULLIF(trim(p_origin_surface), ''), 'telegram')) ON CONFLICT (tg_id) DO NOTHING`——老用户冲突时不覆盖 `origin_surface`。
     - `app_core.issue_telegram_session(...)`、`app_core.issue_email_session(...)`、`app_core.issue_guest_session(...)`：确认最新线上函数签名（以 `20261205_web_guest_chat.sql` 与 `20261129_product_telegram_auth.sql` 为准），在末尾增加可选参数 `p_origin_surface text DEFAULT 'web'`（同事务替换旧签名并恢复 `REVOKE/GRANT`），仅在 `INSERT INTO app_core.users` 时写入 `origin_surface`（默认 `'web'`，未来原生端传 `'android'` / `'ios'`）。
  5. Postflight 断言：列存在、约束有效、`tg_id IS NULL` 无 `'telegram'` 残留、所有更新的 RPC 权限仅限 `service_role`（`anon`/`authenticated`/`PUBLIC` 无 `EXECUTE`）。

### 3.3 Migration 2：`ops.llm_calls.client_surface` 与 `analytics.llm_call_costs`

- 文件：`packages/shared/migrations/20261205_llm_calls_client_surface.sql`
- 步骤：
  1. 前置守卫：校验 `ops.llm_calls` 与 `analytics.llm_call_costs`（且包含 `provider_name` 列，即位于 `20261202_llm_call_costs_provider_name.sql` 之后）存在。
  2. `ALTER TABLE ops.llm_calls ADD COLUMN IF NOT EXISTS client_surface TEXT;`（无默认值，纯元数据操作，瞬间完成）。
  3. 添加 `CONSTRAINT llm_calls_client_surface_format_check CHECK (client_surface IS NULL OR client_surface ~ '^[a-z][a-z0-9_]{1,31}$') NOT VALID`，独立语句 `VALIDATE CONSTRAINT`（PG `SHARE UPDATE EXCLUSIVE` 锁，不阻塞读写）。
  4. `CREATE OR REPLACE VIEW analytics.llm_call_costs AS ...`：在现有最新视图定义（`20261202_llm_call_costs_provider_name.sql`）的 `SELECT` 列表**最后**追加 `l.client_surface`（直接透出 `NULL`，不加 `COALESCE`）。
  5. Postflight 断言：列与约束有效、`analytics.llm_call_costs.client_surface` 存在且 `first_token_metrics_reader` 与 `service_role` 均有 `SELECT` 权限。

### 3.4 Migration 3：`analytics.chat_turn_costs` 与 `analytics.refresh_chat_costs`

- 文件：`packages/shared/migrations/20261205_chat_turn_costs_client_surface.sql`
- 复用 `20261127_chat_cost_platform.sql` 的双事务范式：
  - **事务 1（低锁快速提交）**：
    1. 前置守卫：校验 `analytics.chat_turn_costs` 含 `platform` 列且 `ops.llm_calls` 含 `client_surface` 列。
    2. `ALTER TABLE analytics.chat_turn_costs ADD COLUMN IF NOT EXISTS client_surface TEXT;` + `NOT VALID` 格式约束 + `VALIDATE`。
    3. `CREATE OR REPLACE FUNCTION analytics.refresh_chat_costs(p_since timestamptz)`：
       - 在 `pg_temp.chat_cost_calls` 中多取 `l.client_surface`。
       - 在 `INSERT INTO analytics.chat_turn_costs` 中聚合写入：
         `COALESCE(min(client_surface) FILTER (WHERE role = 'primary'), min(client_surface)) AS client_surface`
       - 在 `ON CONFLICT (chat_history_id) DO UPDATE SET` 中补充 `client_surface = EXCLUDED.client_surface`。
       - 保持 `REVOKE ALL FROM PUBLIC, anon, authenticated, service_role, first_token_metrics_reader`。
  - **事务 2（回填 + 断言）**：
    - 历史行 `ops.llm_calls.client_surface` 本身就是 `NULL`，因此无需全量重刷 30 天（仅对最近 24h 轻刷验证函数可运行且幂等，若 advisory lock 被 cron 占用则明确报错重试）。
    - Postflight 断言：函数定义包含 `client_surface = EXCLUDED.client_surface`、`first_token_metrics_reader` 有列 `SELECT` 且无函数 `EXECUTE`。

### 3.5 后端写入路径（`packages/backend`）

1. **统一读取 helper**（放置在 `packages/backend/src/features/generation/` 内部或直接复用 `observability/business-context.ts`）：
   - `resolveLedgerClientSurface(): string | null`：从 `currentContext()?.business?.client_surface` 读取；若为空或不符合 `^[a-z][a-z0-9_]{1,31}$`，返回 `null`（绝不抛错）。
2. **LLM 台账三个写入点**：
   - `call-ledger.ts` (`insertLlmCall`)：`INSERT` 增加 `client_surface`，`ON CONFLICT (id) DO UPDATE` 增加 `client_surface = COALESCE(l.client_surface, EXCLUDED.client_surface)`（兼容由 Surplus/OpenRouter attempt RPC 预建的行）。
   - `panel-call-ledger.ts` (`insertPanelLlmCall`)：`INSERT` 增加 `client_surface`。
   - `relay-call-ledger.ts` (`writeRelayCall`)：`INSERT` 增加 `client_surface`，`ON CONFLICT (id) DO UPDATE` 增加 `client_surface = COALESCE(l.client_surface, EXCLUDED.client_surface)`。
   - 注意异步上下文传递：验证 `recordLlmCall` / `recordPanelLlmCall` / `writeRelayCall` 调用时机是否在 HTTP 请求 ALS 作用域内；若存在脱离请求作用域的异步回调（如流结束回调），在进入异步边界前先同步捕获 `const clientSurface = resolveLedgerClientSurface()` 再传给写入函数。
3. **建号 RPC 透传**：
   - `packages/backend/src/features/product-auth/repository.ts`：`issueEmailSession`、`issueGuestSession`、`issueTelegramSession` 传 `p_origin_surface`（从当前 ALS `client_surface` 读取，缺失或 `'unknown'` 时按入口回退为 `'web'`）。
   - TG MiniApp 入口（`ensureUser` / `enter_user`）默认 `'telegram'`，无需改动调用方即可正确落库。

## 4. 可靠性设计（规划门禁 2）

| 维度        | 评估与设计                                                                                                                                                                                                                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 超时        | 保持既有写入超时（如 `panel-call-ledger.ts` 的 `WRITE_TIMEOUT_MS = 5_000`）；迁移脚本设置 `lock_timeout = '5s'`、`statement_timeout = '60s'`（回填事务 `120s`）。                                                                                                                                |
| 重试与降级  | LLM 台账写入均为 best-effort，写入失败只记 `warn` 日志/观测事件，绝不阻断对话流或计费；`client_surface` 读取失败或格式非法时降级写 `NULL`。                                                                                                                                                      |
| 幂等与并发  | 三个迁移脚本均使用 `IF NOT EXISTS` / `CREATE OR REPLACE` / 幂等 `UPDATE`；`ops.llm_calls` 的 `ON CONFLICT (id) DO UPDATE` 使用 `COALESCE(l.client_surface, EXCLUDED.client_surface)` 防止后到事件覆盖已有值；`app_core.users` 的 `ON CONFLICT (tg_id) DO NOTHING` 保证 `origin_surface` 不可变。 |
| 事务与锁    | `ADD COLUMN` 均为 PG17 元数据级操作；CHECK 约束采用 `NOT VALID` + `VALIDATE` 避免长时间 `ACCESS EXCLUSIVE` 锁；`chat_turn_costs` 拆分双事务，避免加列与回填争锁。                                                                                                                                |
| 容量与索引  | 暂不为 `ops.llm_calls.client_surface` 或 `analytics.chat_turn_costs.client_surface` 建单独索引（低基数字段，看板查询均带时间范围索引 `dispatched_at` / `turn_at`）；待线上实际查询计划有需要再评估复合索引。                                                                                     |
| 限流 / 补偿 | 不涉及新增外部请求，不适用限流；历史未采集行按确认决策保留 `NULL`，不虚构补偿值。                                                                                                                                                                                                                |
| 可观测性    | 复用现有 `llm.call_record_failed`、`panel_llm_call.record_failed` 及 `http.request` 终态日志（已带 `client_surface`、`auth_method`），排查写入异常可直接按 `request_id`/`trace_id` 关联。                                                                                                        |

## 5. 最小充分方案与拒绝的过度设计（规划门禁 3）

- **控制改动面**：不新增表、不新增 shared API 契约、不新增 Prisma schema 抽象层、不改前端代码，仅 3 个聚焦迁移 + `registry.yaml` + 4 个后端文件的小幅改动。
- **拒绝的过度设计**：
  1. 拒绝在 `app_core.users` 增加 `last_active_surface` / `surfaces jsonb`：会导致每次请求高频更新热表 `users`，违背 `CONTRACT.md §3.1`。
  2. 拒绝为 `client_surface` 建独立字典表或 Postgres `ENUM` 类型：增加外键开销与未来新增 `android`/`ios` 时的 DDL 变更成本；正则格式 CHECK 足够防护脏数据。
  3. 拒绝通过 `chat_history` 或 `users` 事后 JOIN 反推 `llm_call_costs.client_surface`：跨端用户在不同端发起对话时反推不准确，且状态/记忆栏调用没有 `chat_history_id`。

## 6. 演进、发布顺序与恢复（规划门禁 4）

### 发布顺序（严格先库后码）

1. **阶段 1（TEST 库验证）**：按顺序逐个在 TEST 库执行 3 份迁移（`users_origin_surface` → `llm_calls_client_surface` → `chat_turn_costs_client_surface`），验证前置守卫、postflight 与后端集成。
2. **阶段 2（生产库迁移）**：征得确认后，按同一顺序逐文件在生产库执行。由于新列均有默认值或允许 `NULL`，且 RPC 新增参数均带 `DEFAULT`，**老版本后端代码在迁移后完全兼容、零停机**。
3. **阶段 3（后端代码发布）**：部署新版后端代码，开始向 `origin_surface` 与 `client_surface` 写入真实端值。
4. **阶段 4（线上复核）**：抽检新注册用户 `origin_surface` 与新产生 `ops.llm_calls` / `analytics.llm_call_costs` / `analytics.chat_turn_costs` 的 `client_surface` 分布，确认无异常报错。

### 停止条件与回滚 / Forward-Fix

- **停止条件**：任一迁移遇到 `lock_timeout` 或 postflight 断言失败即中止；新版后端上线后若出现 `llm.call_record_failed` / `panel_llm_call.record_failed` 飙升或建号 RPC 报错，立即回滚后端镜像。
- **后端回滚**：直接回退至上一版本镜像即可（数据库新列允许 `NULL` / 有 `DEFAULT`，RPC 参数有 `DEFAULT`，老代码完全兼容）。
- **数据库回滚**（仅在后端未依赖新列时执行，每份迁移头部均附完整回滚 SQL）：
  - Migration 3：恢复旧版 `analytics.refresh_chat_costs` 后 `ALTER TABLE analytics.chat_turn_costs DROP COLUMN client_surface;`
  - Migration 2：恢复 `20261202_llm_call_costs_provider_name.sql` 视图定义后 `ALTER TABLE ops.llm_calls DROP COLUMN client_surface;`
  - Migration 1：恢复旧版建号 RPC 后 `ALTER TABLE app_core.users DROP COLUMN origin_surface;`
