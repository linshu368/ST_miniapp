# 数据库迁移

本目录是仓库里唯一的 schema 变更源（[ARCHITECTURE](../../../docs/ARCHITECTURE.md) 铁律 9、§7.4）。本文只写怎么写、怎么执行。

**每条迁移做什么、为什么、前置、执行顺序、回滚，只写在这份迁移自己的文件头，不往本文加条目。** 2026-12-11 之前的逐条记录已归档到 [`docs/archive/migrations-log.md`](../../../docs/archive/migrations-log.md)，不进默认搜索（`rg -u` 可查）。

## 文件命名规范

- 新文件命名为 `YYYYMMDD_<小写下划线描述>.sql`。三位数字编号的存量文件已冻结，CI `pnpm lint:migrations`（`scripts/check-migration-filenames.mjs`）会拦下新编号。
- 存量里有并行分支撞号的文件（021/030/031/032/053/065/086/088/092/093/095 与 105/108/109），同号含义可以不同。
- 依赖顺序以文件头的「前置」为准，不要按文件名推断。
- 只能在一个环境执行的文件，在名字里写明环境，例如 `_seed_test_` / `_seed_production_`。`scripts/apply-repo-migration.sh` 会拒绝跑错环境。

## 文件头

文件以 `--` 注释开头，写清下面几项。示例见 `20261211_remove_new_user_bonus_hooks.sql`。

- `Domain:`：动到的业务域。新表必须写；跨域直连的豁免见 ARCHITECTURE 铁律 8。
- 做什么、为什么：一两句，讲给以后读的人。
- 前置：依赖哪些迁移，或依赖现网的哪种形状。
- 执行：TEST → 生产，以及和应用发布的先后（先库后码，还是无关）。
- 回滚：怎么恢复。另写迁移，不改本文件。
- 验证：本地验证命令，例如 `bash scripts/test-xxx-migration.sh`。

## 写法

- 一个文件对应一个完整变更，整份放在一个事务里（`BEGIN; … COMMIT;`），并 `SET LOCAL lock_timeout = '5s'`；大表再设 `statement_timeout`。`CREATE INDEX CONCURRENTLY` 的文件不包 `BEGIN`。
- 能重复执行就做成幂等；做不到的，重跑时明确报错拒绝。
- 改现网函数前先核对现行原文（例如比对 `md5(pg_get_functiondef(...))`），形状不认识就拒绝执行，不要覆盖。函数原文以生产为准，用 Supabase MCP 只读取得。
- 执行过的文件不再修改：账本会按 checksum 拒绝。修正一律写新迁移。
- 表结构落位按 [`docs/db/CONTRACT.md`](../../../docs/db/CONTRACT.md)。建表、删表、搬表、加 jsonb 键，同一个 PR 更新 `docs/db/registry.yaml`。删列、删表、改名按「扩展 → 后端发布 → 收缩」三步走；碰钱的改动，前后各跑一次按日对账。
- 本地验证用隔离的 PG17（`scripts/test-*-migration.sh`），底座取生产表结构和函数原文，不连远程。
- 验证脚本（`scripts/test-*`、`tests/`、`fixtures/`）只服务执行前验证，不进 CI。迁移在生产执行满 7 天、且没有别的脚本依赖后删除，以后按 Git 历史取回（`git log --all -- <path>`）。要列出到期的脚本，先导出生产账本（`SELECT filename, applied_at::date FROM supabase_migrations.repo_migrations ORDER BY 1;`），再跑 `pnpm migrations:stale-tests --applied <导出文件>`。这条命令只列不删。

## 执行

**改远端库只有 GitHub Actions `Database Migration` 一条路**，只有它会查账本、写账本。迁移文件先合进 main，再从 main 触发：

```bash
# TEST
gh workflow run db-migrate.yml --ref main -f mode=apply -f environment=test \
  -f migration_file=packages/shared/migrations/<文件>.sql
# 生产（TEST 验证通过后）
gh workflow run db-migrate.yml --ref main -f mode=apply -f environment=production \
  -f migration_file=packages/shared/migrations/<文件>.sql -f confirm_production=RUN_PRODUCTION_MIGRATION
```

- 一次只跑一个文件。跑完核对结构、权限和关键读写，再跑下一个。
- `mode` 的取值：
  - `apply`：查账本 → 执行 → 记账，在同一次调用里完成。
    - 已执行且 checksum 一致，报 `MIGRATION_ALREADY_APPLIED`。
    - 文件被改过，报 `MIGRATION_CHECKSUM_DRIFT`。
    - `force_rerun` 只能在文件没改过时重跑 SQL，不覆盖首次记账。
    - 生产会拒绝 `104_rollback_voice_billing.sql`。
  - `inspect`：只读，把日期命名的迁移与账本对账。生产同样要填 `confirm_production`。
  - `abandon_claim`：只用于「SQL 已失败回滚、没有成功账本行、失败后原文件又被修订」的情况。前置迁移是 `20261013_repo_migration_claim_recovery.sql`。需要填 `claim_abandon_reason`，它只删除失败认领，不执行目标 SQL。
  - `repack`：用 pg_repack 在线重写白名单表，回收删列、删行留下的空间。
- 连接串放在仓库 Secrets：`TEST_DATABASE_URL` 和 `PROD_DATABASE_URL`，都用 Session pooler 5432 端口。workflow 会校验 project ref，test 只能连 `zoqelpfhurwehlvypryl`，生产只能连 `wbtsfzozlmurljvglhpn`。直连地址 `db.*.supabase.co` 只有 IPv6，runner 连不上。
- 应用启动不会自动跑 SQL。
- 下面这些方式都不记账，不能用：Supabase Studio SQL Editor、Management API 直接改结构、本地 `pnpm supabase:db:query --file …` 对着远程库执行。

## 账本

- `supabase_migrations.repo_migrations` 记录 `filename / checksum / applied_by / applied_at`。另有 `repo_migration_claims`（执行中的认领）和 `repo_migration_events`（含 force_rerun 历史）。
- 账本只覆盖 2026-09-10 之后的迁移，不回填更早的历史。
- 查某个环境执行过什么：用 `mode=inspect`，或执行 `SELECT * FROM supabase_migrations.repo_migrations ORDER BY applied_at DESC`。
- 账本协议的本地回归：`pnpm test:migration-ledger`（本机 Postgres，不连远程）。

## 本地 CLI 与 Prisma

本地 CLI 只用来查询和调试，不能用来发布。不要把 SQL 复制到 `supabase/migrations` 变成第二套来源。

```bash
pnpm supabase:status      # 另有 supabase:start / supabase:stop
pnpm supabase:link:test   # 或 supabase:link:prod
cd packages/backend && npx prisma generate   # schema.prisma 只覆盖 app_core / features / billing
```
