# Task Breakdown

## Tasks

| ID  | Status | Task                                       | Files / Scope                                  | Depends On | Verification                                           |
| --- | ------ | ------------------------------------------ | ---------------------------------------------- | ---------- | ------------------------------------------------------ |
| T1  | Done   | 新增余额查询 `fetchOpenRouterBalance`      | features/generation/openrouter-credits.ts      | -          | 单测：非 2xx/非法 JSON/缺字段返回 null                 |
| T2  | Done   | 新增余额告警任务（评估构造 + 定时 + 发布） | features/generation/balance-alert-job.ts       | T1         | 单测：阈值边界、失败跳过、发布失败不抛                 |
| T3  | Done   | 挂载启动与优雅关闭                         | features/generation/background-jobs.ts、app.ts | T2         | typecheck；启动日志                                    |
| T4  | Done   | 回归测试文件                               | features/generation/balance-alert-job.test.ts  | T2         | 测试通过                                               |
| T5  | Done   | 全量验证                                   | -                                              | T1–T4      | typecheck、测试、lint:backend-logging、lint:complexity |

## Execution Log

- 2026-12-01 创建任务，规划完成
- 2026-12-01 实现完成：typecheck、generation 全部 33 个测试文件 486 条、lint:backend-logging、lint:complexity、eslint 通过
- 待上线后核对：railway logs 检索 llm.balance_alert.checked；飞书群首张卡片
