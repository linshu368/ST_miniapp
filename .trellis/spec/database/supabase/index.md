# 数据库与迁移：坑与边界

落位规则看 `docs/db/CONTRACT.md`，找表看精简版 `docs/db/registry-digest.md`，单张表的完整登记用 `node scripts/db-registry.mjs show <表名>` 查，迁移写法和执行方法看 `packages/shared/migrations/README.md`。

## 执行

- 远端只走 `db-migrate.yml`。结果未知时先核对账本和实际结构，不要直接 `force_rerun`。
- test 的数据量小，锁、耗时和执行计划的结论不能推到生产。
- `CONCURRENTLY` 不能放在事务里。大表加非空列、加约束要先处理旧数据，避免长时间锁表。
- 并发问题要用多个连接在真实 PostgreSQL 上验，PGlite 只有一个连接，证明不了。
- 隔离测试脚本在对应迁移执行满 7 天后可以删，用 `pnpm migrations:stale-tests` 查。

## 函数与权限

- 函数改名会保留 OID，`CHECK` 约束和触发器可能还绑着旧函数。改之前在目标库查 `pg_depend`，不只搜代码。
- 重建钱包函数或配置校验函数时，先从目标库取现行定义，核对全部调用方。拿仓库里的旧版本覆盖，会丢掉后来加进白名单的类型。
- 改一个值的形态，要查完用到它的函数、约束和唯一索引，再用生产的函数原文把整条链路跑一遍。部分唯一索引最容易漏。
- `SECURITY DEFINER` 函数固定 `search_path`，撤销 PUBLIC 的执行权再显式授权。
- 外键检查用的 `SELECT … FOR KEY SHARE` 除了 SELECT，还需要至少一列的 UPDATE 权限。用超级用户测不出来。
- 托管 Supabase 的定时任务只能用 `cron.schedule` / `alter_job` / `unschedule`，不能直接改 `cron.job`。
- 用文本替换给线上函数打补丁时留意 CRLF，换行不一致会匹配不上。

## 边界

- `public` 里是旧 bot 体系的残留，不往里加东西，也不引用。
- 删表删列前要三样证据：代码无引用、数据库内部无引用、生产没有读写。
- Storage 文件用 Storage API 搬，不直接写 `storage.objects`；目录里有记录不代表文件存在。离线搬运见 `ops/image-plaza-seed-migration.md`。
- 登录邮件的 SMTP 和模板是 Supabase 项目配置，不是迁移，工具在 `ops/auth-email`。
