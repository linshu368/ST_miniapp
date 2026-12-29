# 技术设计：TG 简介挂链接 v2

## 1. 复用调研

- **数据库**：复用 `billing.bio_link_rewards`（M，已有 `(user_id, reward_date)` 幂等键和 `reward_ledger_id`）、`billing.grant_bonus_credits`（唯一通用星尘入账入口、`entry_type = bio_link_reward`）、`analytics.bio_link_daily`。新增 `features.bio_link_states`（S，遵循 `docs/db/CONTRACT.md`：最新挂链状态和巡检日期属于 S 性质，不混入 M 表 `billing.bio_link_rewards`）。
- **后端**：复用 `features/bio-link/{config,match,telegram-bio,repository,service,prompt}.ts`、`routes/bio-link.ts`、以及 `features/growth/bot-silence-recall-job.ts` 的进程内定时任务模式（`runObservedJob` + `unref()`）。
- **前端**：复用 `lib/api/bio-link.ts`、`lib/bio-link/sheet-store.ts`、`components/bio-link/{bio-link-row,bio-link-sheet,bio-link-host}.tsx`、`components/growth/growth-prompt-card.tsx`、`components/payment/insufficient-credits-dialog.tsx`。
- **运营台**：复用 `packages/admin-client` 的 `BioLinkConfigSchema` 注册表（CLI 自动支持），扩展 `BioLinkConfigEditor.tsx`。

## 2. 数据库落位与契约（`20261211_bio_link_vault.sql`）

- **`billing.bio_link_rewards`（M，扩展列）**：
  - 新增 `claimed_at timestamptz`；历史已发行的行（`reward_ledger_id IS NOT NULL`）回填 `claimed_at = granted_at`。
  - 语义：`reward_ledger_id IS NULL` 表示池中待领，`reward_ledger_id IS NOT NULL` 表示已领入钱包。
- **`features.bio_link_states`（S，新表）**：
  - 坐标：`features` × `S`，权威写入：`backend/src/features/bio-link`，生命周期：随用户 `ON DELETE CASCADE` 永久保留；不跨外域直接被外部系统读。
  - 列：`user_id uuid PK REFERENCES app_core.users(id) ON DELETE CASCADE`、`status text CHECK IN ('linked','removed','unreadable')`、`last_checked_date date NOT NULL`、`last_checked_at timestamptz NOT NULL DEFAULT now()`、`last_linked_at timestamptz`、`updated_at timestamptz NOT NULL DEFAULT now()`。
  - 索引：`bio_link_states_scan_idx ON features.bio_link_states (last_checked_date, user_id) WHERE status = 'linked'`。
  - RLS 开启，只授 `service_role` SELECT/INSERT/UPDATE。历史从 `billing.bio_link_rewards` 幂等回填为 `linked`。
- **RPC**：
  - 保留 `billing.grant_bio_link_reward(uuid, date, integer)`（补写 `claimed_at = now()`），确保先迁移后发布后端的窗口内旧后端零报错。
  - 新增 `billing.accrue_bio_link_reward(p_user_id uuid, p_reward_date date, p_daily_credits integer, p_cap_credits integer)`：用户级事务锁 → 已存在当日行返回 `already_accrued` → 当日已有 `claimed_at` 返回 `claimed_today` → 按 `LEAST(daily, GREATEST(0, cap - pending))` 入池，<=0 返回 `capped`，否则写待领行返回 `accrued`。
  - 新增 `billing.claim_bio_link_rewards(p_user_id uuid)`：用户级事务锁 → `FOR UPDATE` 锁全部 `reward_ledger_id IS NULL` 行 → 汇总调一次 `billing.grant_bonus_credits(..., 'bio_link_reward', 'bio_link_claim', ...)` → 批量回填 `reward_ledger_id` 与 `claimed_at = now()`。
  - 新增 `features.try_acquire_bio_link_scan_lock`? 改用单 RPC `features.list_bio_link_scan_candidates(p_today date, p_cap_credits integer, p_limit integer)`（只读返回需巡检的 `user_id, tg_id`），加上 PG 会话/事务锁避免多副本重复扫（或用 `pg_try_advisory_xact_lock` + 分批更新，甚至更简单：单实例短间隔扫描 + `last_checked_date` 幂等写 + 在 Node 侧 `pg` 连接拿 `pg_try_advisory_lock`！检查项目已有 `pool` 用法即可复用）。
- **`admin.validate_bio_link_config`**：允许可选 `cap_days`（整数 1～30），兼容现网未带 `cap_days` 的 v2 配置。
- **`analytics.bio_link_daily`**：保留原有 7 列，末尾追加 `claimed_users`、`claimed_credits`（按 `claimed_at` 北京日期聚合）。

## 3. 可靠性与并发设计

- **超时**：所有 Supabase/DB 调用 5s 超时，Telegram `getChat` 5s 超时。
- **幂等与并发**：`accrue` 与 `claim` 共用同一用户级 advisory lock `billing.bio_link_rewards:<user_id>`，杜绝双击领取或巡检与领取竞态导致多发/漏发。
- **防刷与限流**：
  - 用户侧 check/claim 复用 10 分钟状态缓存（`force=true` 3 秒防连点）；
  - 后台巡检只扫 `status = 'linked'` 且 `last_checked_date < today` 且 `pending < cap` 且今日未领空的用户，单轮上限 100 人、每次 `getChat` 间隔 100ms，遇到 `http_429` 立即中止本轮并打 warn。
- **演进与回滚**：扩展型迁移（旧函数与旧配置形状均兼容）→ 部署后端（`cap_days` 缺省按 3）→ 部署前端/运营台 → 用户确认 diff 后发布 `bio_link_config` v3（30 / 3 / 900）。回滚时先退前端与后端、恢复配置，已发放星尘不回收。
