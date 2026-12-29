# 任务分解

1. [x] shared：`CreatorPolishEventSchema` 加 `reset`。
2. [x] backend：新增 `creator-polish-race.ts`；`creator-polish.ts` 接两路与拒答配置；路由日志加字段。
3. [x] frontend：`streamCreatorPolish` 处理 `reset`（清空 text 并回调）。
4. [x] 测试：更新 `creator-polish.test.ts`，覆盖正常、首字超时兜底、首发 HTTP 报错兜底、拒答兜底、出字后断流重写、兜底也失败。
5. [x] 验证：`pnpm --filter @miniapp/shared test`、backend/frontend typecheck、`pnpm --filter backend vitest run creator-polish`、`pnpm lint:complexity`、`pnpm run lint:backend-logging`。
