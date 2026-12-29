# 任务分解（Task）

- [x] 1. 完成 Trellis 规划文档与 `task.json` 门禁声明并执行 `task.py start`
- [x] 2. 在 `packages/shared/src/api/wallet.ts` 为 `WalletSpendingRecord` 兼容扩展 `direction?: 'debit' | 'credit'`
- [x] 3. 在 `packages/backend/src/infrastructure/repositories/wallet-spending.ts`、`wallet-mapping.ts`、`MiniappWalletRepository.ts` 接入奖励赠送明细查询与合并
- [x] 4. 更新 `packages/backend/src/infrastructure/repositories/MiniappWalletRepository.test.ts` 覆盖成功、过滤与失败路径
- [x] 5. 更新前端星尘明细页、个人中心入口文案、网页标题与签到缓存失效
- [x] 6. 运行 shared/backend 单测、全仓 typecheck、frontend lint、complexity 与 backend-logging 检查
