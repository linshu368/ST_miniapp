---
module_id: database.infrastructure.schema-security
title: Schema、RLS 与迁移执行基建
scope: database
category: infrastructure
status: active
owners: [database]
last_verified_task: .trellis/tasks/11-18-media-plaza-feed-ranking-masonry/
last_verified_at: 2026-11-18
---

# Schema、RLS 与迁移执行基建

## 职责与边界

定义九域归属、跨域边界、RLS/grant、日期命名、账本治理和 `psql` 单文件迁移纪律。生产迁移必须测试优先、人工执行并记录 shape、权限、容量与回滚。

## 当前状态

chat_history_display_metadata 开启 RLS，撤销 PUBLIC/anon/authenticated/service 默认权限后仅给 service SELECT/INSERT/UPDATE，以保持原 admission SECURITY INVOKER。投影视图为 security_invoker，分页函数仅 service 可执行且核验 owner；有限回填函数仅运维角色，失效 trigger 函数固定 search_path 并撤销外部执行。旧 history RLS/ACL 的生产差异仍须独立核验，本次不默认为已修复。

高级图片应用退场后，`20260928_remove_advanced_image_config.sql` 作为待人工执行的 forward migration，删除四个 `image_advanced_*` runtime/Admin 配置并以 managed-key、validator 和 CHECK 三层阻止回写；普通图片 `feature_free_trial_limits.basic_image`、历史图片 attempt 与结算对象不变。

## 入口与调用者

## 涉及文件

| 路径                                                                   | 职责                               |
| ---------------------------------------------------------------------- | ---------------------------------- |
| `packages/shared/migrations/`                                          | migration 唯一来源                 |
| `docs/ARCHITECTURE.md`                                                 | 现行域归属说明                     |
| `.github/workflows/db-migrate.yml`                                     | 手工执行入口                       |
| `packages/shared/migrations/20260928_remove_advanced_image_config.sql` | 高级图片配置退场 forward migration |

## 关键实现链路

## 数据、契约与外部依赖

## 关键节点与约束

## 验证方式

## 已知缺口与待核验项

主表清退需四类证据与独立授权，三文件按 catch-up→view→DROP，事务/5s lock/60s statement/RESTRICT；视图保留 owner/ACL/invoker，原 reader 仅补 OpenRouter 所需列权限。未知旧 JSON、未保全事实或历史结算阻断；新专表调用不为历史清退被中断。无表重写/空间回收承诺，删列后旧 Backend 不可直接回退。

## 关联模块

`backend.infrastructure.runtime-data-security`、`shared.business.conversation-contracts`,`shared.infrastructure.database-environment`。

## 图片创作广场 V2

`20261027_media_plaza_schema_move.sql` 执行后，图片广场 8 张运行时表与 3 个 RPC 统一归 `media_plaza`；计费与运行时配置仍分别归 `billing`、`app_core`。表保留 RLS，schema/table/function 撤销浏览器角色权限并只授权 service_role/postgres。迁移不保留旧 schema 兼容入口，必须暂停图片广场流量、执行 M1、暴露已创建的新 schema 并立即部署匹配 Backend；不得提前暴露不存在的 schema。

`20261013_image_plaza_seed_catalog.sql` 初始创建的导入 RPC 会由 M1 移至 `media_plaza.import_image_plaza_seed_work`；其 SECURITY DEFINER、固定 `search_path`、最小权限、来源 ID advisory transaction lock 与漂移检测语义不变。`20261013_image_plaza_seed_large_assets.sql` 的 artifact CHECK 与私有 bucket 50 MiB seed 容量不变。

## 可运营回复风格

20261023_reply_style_options.sql（迁移交付，执行状态见任务验收）新增app_core用户偏好JSONB及校验helper/service_role-only原子更新RPC，seed空正式UI目录。扩展admin managed-key/validator和两表实际CHECK，保留前置名单/验证状态/ACL；无历史重写。事务lock5s/statement60s，repeat不覆盖运营值。测试/生产独立门禁，先迁移再消费者。

## 轻量经营统计

`20261026_grafana_light_core.sql` 新增 analytics.core_daily 日/型号派生汇总，运行时不依赖。owner-only refresh_core_daily 一次仅处理近14天内的一天，先按 created_at 范围过滤后关联计费/供应商标量，保留实际成本覆盖率、去重每日用户和实际支付/星尘口径。只有一个30分钟 cron 更新今天/昨天，caller statement5s/lock1s/禁并行、事务 advisory lock，失败保留旧快照；读者仅 SELECT 聚合，不能刷新或接触正文。退出11个旧全历史 cron，保留其旧数据对象。生产新 cron 在实测与引导填充前关闭，执行状态见任务10-26-grafana-light-core。

## 前几屏优质轮换

20261102_lobby_quality_rotation.sql新增features用户批次/曝光摘要，RLS+后端CRUD，用户/角色FK到app_core并级联删除；评分表增加qualified-v1与可信证据三列，不回填旧分。增量validator保留owner/有效ACL/grant option及罕见CHECK OID/convalidated，首次安装包装避免重放抹去后续校验。先迁移后Backend与合格评分刷新；应用发布后全量生效，兼容旧配置字段，不修改已执行迁移。故障回退保留数据。

## 大厅评分成功记录

`features.lobby_ranking_refresh_state` 界定同一算法与参数的最近一次成功计算，仅评分任务读写。单行、无用户数据，RLS开启，客户端无权限。由 `20261104_lobby_ranking_refresh_state.sql` 新增；旧程序可忽略。

## 影像广场

新排名表RLS开启，PUBLIC/anon/authenticated无表访问及RPC执行权限；内部函数固定search_path并仅授service_role。共享读/排他重建事务advisory lock，容量100000、锁/语句有界；旧游标跨revision拒绝。真实多连接与远端容量仍须单独核验。

实现和验证边界见 `docs/media-plaza-feed-ranking.md` 与 `.trellis/tasks/11-18-media-plaza-feed-ranking-masonry/verification.md`。

## video prompt5000 (local candidate)

Message prompt5000 candidate accepts only known validated CHECK shape, has5s lock/30s statement limits, atomic replacement/validation, replay no-op and same-name catalog postflight. RLS/ACL/FKs unchanged; retain widened CHECK on consumer rollback. Not remotely executed.

See `docs/video-plaza-stream.md` and `.trellis/tasks/11-18-video-prompt-5000/verification.md` for release and evidence boundaries.
