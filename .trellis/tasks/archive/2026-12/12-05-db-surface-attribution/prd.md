# PRD: 多端用户与模型调用成本来源端归属（`users` + `llm_calls` + `chat_costs`）

## 1. 背景与目标

随着 Telegram MiniApp（`telegram`）、独立 Web 端（`web`，含邮箱登录、访客会话与 Web Telegram OIDC 登录）以及未来规划的 `android` / `ios` 原生端并行上线，现有数据库缺乏端维度归属字段：

1. `app_core.users` 无法直接区分账号最初注册自哪个端（目前仅能靠 `tg_id IS NULL` 粗略推测，无法区分 Web Telegram OIDC 注册 vs TG MiniApp 注册，也无法扩展 `android` / `ios`）。
2. `ops.llm_calls` 及其成本分析视图 `analytics.llm_call_costs`、聊天轮次成本汇总表 `analytics.chat_turn_costs` 均未记录每次模型调用来自哪个端，导致同一跨端账号（或全盘成本）无法按端核算 LLM 成本与对比单端 ROI。

本任务目标：

- 为 `app_core.users` 增加不可变的注册来源端列 `origin_surface`，记录账号首次创建时的端。
- 为 `ops.llm_calls` 增加逐次调用来源端列 `client_surface`，后端台账写入复用请求上下文（ALS）中的 `client_surface`。
- 为 `analytics.llm_call_costs` 视图末尾追加 `client_surface` 列（历史行直接透出 `NULL`，不做 `COALESCE` 伪装）。
- 为 `analytics.chat_turn_costs` 汇总表及 `analytics.refresh_chat_costs(timestamptz)` 刷新函数增加 `client_surface` 维度（按轮次聚合，历史行保留 `NULL`）。
- 列约束采用小写标识符格式检查而非硬编码枚举，确保未来新增 `android` / `ios` 等端时**无需改表 DDL**。

## 2. 已与用户确认的决策

1. **`analytics.llm_call_costs` 历史行处理**：视图直接透出 `l.client_surface`（历史未采集行返回 `NULL`），不做 `COALESCE(..., 'unknown')`，避免将历史未知数据与新链路无法识别的 `'unknown'` 混淆。
2. **聊天轮次成本汇总同步扩展**：`analytics.chat_turn_costs` 与 `analytics.refresh_chat_costs(timestamptz)` 一并增加 `client_surface` 维度，使按端统计每轮对话成本（含竞速、兜底、重写）开箱即用。
3. **跨端语义分离**：
   - `app_core.users.origin_surface` = 账号注册来源端（创建时写入一次，后续跨端登录不覆盖）。
   - `ops.llm_calls.client_surface` = 当次请求的实际来源端（允许同一用户今天在 `telegram`、明天在 `web` 产生各自归属的成本）。

## 3. 范围与边界

### 包含（In Scope）

- 数据库迁移（`packages/shared/migrations/`）：
  1. `app_core.users` 增加 `origin_surface text NOT NULL DEFAULT 'telegram'` + 格式校验约束 + 历史无 `tg_id` 账号回填 `'web'` + 更新建号 RPC（`app_core.ensure_user`、`app_core.issue_email_session`、`app_core.issue_guest_session`、`app_core.issue_telegram_session`）。
  2. `ops.llm_calls` 增加 `client_surface text NULL` + `NOT VALID` 格式校验约束 + `VALIDATE`；`analytics.llm_call_costs` 视图末尾追加 `l.client_surface`。
  3. `analytics.chat_turn_costs` 增加 `client_surface text NULL`；更新 `analytics.refresh_chat_costs(timestamptz)` 聚合写入 `client_surface`（优先取 `role = 'primary'` 的 `client_surface`，兜底取该轮任意非空值）。
- 数据库契约登记：同步更新 `docs/db/registry.yaml` 与 `packages/shared/migrations/README.md`，通过 `pnpm lint:db-contract`。
- 后端写入接入（`packages/backend/`）：
  - LLM 台账写入点（`call-ledger.ts`、`panel-call-ledger.ts`、`relay-call-ledger.ts`）从现有 ALS `currentContext()?.business?.client_surface` 读取并写入 `ops.llm_calls.client_surface`。
  - 建号调用点（`product-auth/repository.ts` 及对应 service / `user.ts`）将当前 `client_surface` 透传给建号 RPC，仅在新建账号时落库 `origin_surface`。
- 本地 PG17 迁移测试脚本（覆盖约束、幂等、权限、回填、视图与汇总函数）。

### 不包含（Out of Scope）

- 不新建跨端历史访问明细表（用户多端活跃留存由 `traffic.*` / 观测日志承担，不在 `app_core.users` 加 `last_surface` 类高频写列）。
- 不修改 Grafana / Superset 看板 JSON（看板查询可在迁移发布后直接引用新增列）。
- 不修改前端/管理端 UI、路由或 `ClientPolicy` 契约。
- 不修改历史已执行的 migration 文件。

## 4. 验收标准

1. **数据库结构与契约**：
   - `app_core.users.origin_surface` 为 `text NOT NULL DEFAULT 'telegram'`，带格式约束 `^[a-z][a-z0-9_]{1,31}$`；历史 `tg_id IS NULL` 用户回填为 `'web'`，`tg_id IS NOT NULL` 保持 `'telegram'`。
   - `ops.llm_calls.client_surface` 为 `text NULL`，带格式约束 `client_surface IS NULL OR client_surface ~ '^[a-z][a-z0-9_]{1,31}$'`。
   - `analytics.llm_call_costs` 末尾新增 `client_surface`，历史行返回 `NULL`，新行返回写入值；`first_token_metrics_reader` 与 `service_role` 保持 `SELECT` 权限。
   - `analytics.chat_turn_costs` 新增 `client_surface text NULL`，`analytics.refresh_chat_costs(timestamptz)` 正确聚合写入，且 `first_token_metrics_reader` 拥有列 `SELECT` 权限、无函数 `EXECUTE` 权限。
   - `docs/db/registry.yaml` 更新完整，`pnpm lint:db-contract` 无新增告警/报错。
2. **后端写入正确性**：
   - TG MiniApp、Web 邮箱、Web 访客、Web Telegram OIDC 首次建号分别写入对应 `origin_surface`；已存在账号跨端登录不覆盖 `origin_surface`。
   - 对话（`chat` / `free_zone`）、状态/记忆栏（`status_bar` / `memory_bar`）、中继商（`relay-call-ledger`）调用均将 ALS 中的 `client_surface` 写入 `ops.llm_calls.client_surface`（含 `ON CONFLICT DO UPDATE` 补齐预建 attempt 行）；无上下文或非合法值时优雅降级为 `NULL`，绝不阻断对话或抛错。
3. **验证与发布门禁**：
   - 本地 PG17 迁移测试通过（含前置检查、幂等重跑、权限断言、回滚演练）。
   - `pnpm -r typecheck`、受影响包既有单测及 `pnpm lint:complexity`、`pnpm lint:backend-logging`、`pnpm lint:db-contract` 全部通过。
   - 迁移按“先 TEST 验证 → 后生产执行（每次单文件、附回滚说明）”流程交付。
