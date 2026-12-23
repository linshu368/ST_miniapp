# 任务分解

| ID  | 内容                       | 范围                                                                       | 依赖     | 状态        | 验证                                                                  |
| --- | -------------------------- | -------------------------------------------------------------------------- | -------- | ----------- | --------------------------------------------------------------------- |
| T1  | 快照表、素材桶、配置 key   | `migrations/20261223_year_review.sql`、`docs/db/registry.yaml`             | —        | TEST 已执行 | 列、RLS、匿名不可读、桶公开                                           |
| T2  | 契约与配置 schema          | `shared/src/api/year-review.ts`、`admin-client` 配置登记                   | T1       | 完成        | typecheck                                                             |
| T3  | 读取、逐人计算、事件接口   | `backend/src/features/year-review/`、`routes/year-review.ts`、entry-digest | T1 T2    | 完成        | raw-sql、backend-logging；TEST 库真实写入一行并与只读 SQL 复算一致    |
| T4  | 播放器、宿主、「我的」入口 | `frontend/src/lib/year-review/`、`components/year-review/`、两套挂载       | T2       | 完成        | `pnpm test:ui --grep @year-review`；真素材在 Chrome / WebKit 走完全程 |
| T5  | 素材上传                   | 公开桶 `year-review`                                                       | T1       | TEST 进行中 | 逐个读回比对字节数                                                    |
| T6  | TEST 真机                  | iOS / Android / 网页                                                       | T3 T4 T5 | 待办        | 声音、返回键、切后台、第二次打开不再浮现                              |
| T7  | 生产                       | 迁移 → 部署 → 上传 → 发布配置                                              | T6       | 待办        | 12-29 后抽查数字，12-30 20:00 看入场页与摘要 P95                      |

失败路径：摘要读取超时 / 下载中断 / 本机缓存被清 / 对话全删 / 只聊过一位 / 没有记忆 / 配置关闭。
