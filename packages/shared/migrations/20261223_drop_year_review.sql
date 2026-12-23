-- Domain: features + admin
-- 年终回顾下线：删除 20261223_year_review.sql 建的个人数字表、配置 key，以及测试时留下的「浮现过」标记。
--
-- 为什么：功能在发布前撤回。生产从未开启过，表是空的；测试环境只有十几行测试数据，可由对话重算。
-- 前置：20261223_year_review.sql 已执行；读写这张表的后端代码已从该环境撤下。
-- 执行：TEST → 生产。
-- 素材桶 year-review 不在这里删：Storage 禁止用 SQL 删文件，执行后用 Storage API 清空并删桶。
-- 保护：配置 key 若有草稿或发布记录，外键会拒绝删除，整份回滚。
-- 重跑：对象已不存在即跳过。
-- 回滚：另写迁移重新建表和登记 key（参照 20261223_year_review.sql）；素材重新上传。
-- 验证：执行后表、配置 key、标记均查不到。

BEGIN;
SET LOCAL lock_timeout = '5s';

DROP TABLE IF EXISTS features.year_review_snapshots;

DELETE FROM features.user_marks WHERE mark_key = 'year_review_2026.shown';

DELETE FROM admin.managed_config_keys WHERE config_key = 'year_review_config';

COMMIT;
