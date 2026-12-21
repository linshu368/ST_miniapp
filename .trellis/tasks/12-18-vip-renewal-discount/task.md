# 任务分解

| ID  | 状态  | 任务                                 | 范围                                | 依赖  | 验证                                                    |
| --- | ----- | ------------------------------------ | ----------------------------------- | ----- | ------------------------------------------------------- |
| T1  | Done  | shared 契约                          | packages/shared/src/api             | -     | shared test、typecheck                                  |
| T2  | Done  | 迁移 + baseline + 测试脚本           | packages/shared/migrations, scripts | T1    | test-vip-renewal-discount-migration.sh、lint:migrations |
| T3  | Done  | 续费优惠计算 + 下单快照              | backend vip/payment                 | T1    | renewal-offer.test、RechargeUseCase.test                |
| T4  | Done  | 畅聊计算（续费开通礼、整段结束时间） | backend free-zone                   | T1    | access.test                                             |
| T5  | Done  | /api/vip/status + 弹窗               | backend routes/vip, growth          | T3    | 路由测试、typecheck                                     |
| T6  | Done  | 提醒 Cron 改文案与窗口               | backend vip-expiry-reminder         | T2,T3 | vip-expiry-reminder.test                                |
| T7  | Done  | 私信任务                             | backend growth/vip                  | T2,T3 | renewal-dm.test                                         |
| T8  | Done  | 运营配置登记                         | admin-client                        | T1    | admin-client/admin-cli typecheck+test                   |
| T9  | Done  | 前端：弹窗、细条、VIP 卡、VIP 页     | frontend                            | T1,T5 | typecheck、相关测试、build、截图                        |
| T10 | Done  | 手册与文档                           | player-assistant manual, docs       | -     | 人工通读                                                |
| T11 | Doing | 全量验证、TEST、生产发布             | -                                   | 全部  | 见 implement.md                                         |

## 执行记录

- 2026-12-18 规划完成，用户确认规则、三端、手册、价格 ¥52.88。
- 2026-12-18 T1–T8 完成：迁移脚本 PG17 两遍跑通；发现生产通知形态约束只认 expiring_soon/expires_today，迁移里一并扩 renewal_open。
- 2026-12-18 T9 完成：弹窗、发现页细条（吸顶头部外，× 当天不再显示）、我的页 VIP 卡续费行、VIP 页（月卡块抽到 components/vip/vip-monthly-plan-section.tsx）、消息详情按钮。ui-tests 加了 vip-renewal-day / vip-renewal-last48 两个预览场景，390/320px、昼夜截图核对过。
- 2026-12-18 T10 完成：手册 vip-benefits.md、free-zone-guide.md 措辞含糊（续费福利以页面为准，提前买几个月照样顺延）；vip-free-zone.md、ARCHITECTURE.md 已同步。
- 2026-12-21 T11：pnpm -r typecheck、前端 89 文件 913 测试、shared 431 测试、三端 build、四项 lint 通过；后端全量只有 lobby/ranking-stats.integration（本地 docker PG 基线与现有代码列不一致）5 条失败，本次未改动 lobby，属既有问题。
- 2026-12-21 rebase 到最新 dev（17 个提交，无文件重叠）；按新规则跑 `pnpm lint:raw-sql` 通过，并在 PG17（基线 + 本次迁移）上用真实 SQL 核过私信候选查询、占位 INSERT 幂等、结果 UPDATE（微秒到期时间能对上）、最近开通读取（订单快照 join）、续费订单缺天数被约束拒绝。
