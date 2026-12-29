# TEST 产品认证前置结构

2026-11-29（记录时刻 08:48:23 UTC），只读直连 catalog 证据；不是 Supabase MCP 的 `TEST-DB` 标签，不代表 production。目标 ref 为 `zoqelpfhurwehlvypryl`。读取本地 `DATABASE_ENV=test` 及明确 TEST 变量后再次校验 ref/连接目标，使用 Prisma 单连接事务 `SET TRANSACTION READ ONLY` 和 5s statement timeout。未执行 DDL/DML、未读取业务行、未输出连接串或凭据。

已核对 `information_schema.columns`、`pg_proc`、`pg_trigger`、`pg_constraint`、`pg_views`、`pg_depend` 的认证前置子集：

- `app_core.users` 存在 UUID 主键，`tg_id text NOT NULL UNIQUE`，id/created_at/updated_at 有默认值，资料列可空。没有本轮四张产品认证表，也没有 issue/read 产品会话函数。
- `auth.users` 的 id、email、email_confirmed_at、raw_app_meta_data，以及 `admin.admin_users.user_id uuid` 符合候选 RPC 的依赖。
- `billing.user_wallets` 以 user_id 为 PK/FK，main_credits/bonus_credits 默认 0，非负 CHECK，其他必填列有默认值。邮箱分支只插入 user_id 的前提成立。
- `app_core.ensure_user(text)` 返回 `TABLE(user_id uuid, created boolean)`；SECURITY DEFINER、pg_catalog search_path，postgres/service_role 执行。先查、并发冲突后回读的 TG 根映射与候选调用兼容。
- users 只有所见的钱包 AFTER INSERT 触发器 `trg_miniapp_new_user_wallet_bonus`，调用 `billing.grant_wallet_on_user_insert()`；该函数当前直接 PERFORM `grant_new_user_signup_bonus(NEW.id)`。候选增加 null tg_id 零钱包分支，原 TG 分支继续调用同一权威，不能重建 signup bonus 的完整财务主体。
- `grant_new_user_signup_bonus(uuid)` 当前返回 `billing.user_wallets`，保留钱包锁、幂等 ledger 检查和既有 bonus grant；本次未调用或修改它。
- `cs_feed.user_identities` 按 users.id 输出 user_id/tg_id/显示名，未过滤空 tg_id；`user_profiles` 按 UUID LEFT JOIN 归因/钱包/VIP/聊天统计，无邮箱或 Auth subject 输出。users 的直接 view 依赖还包括 `traffic.traffic_daily_stats`，迁移后需复核其 null TG 统计语义。

未核对 production、全量函数/动态 SQL/cron、迁移后新对象 owner/ACL/RLS、实际邮件或账务；未执行迁移，不能作为 W0/W1 完整签收。发布前仍须通过现有 Database Migration workflow 逐文件执行及迁移后检查。源码含钱的触发器必须在执行前再次比对当前定义，未知变化停止，不覆盖新上游行为。
