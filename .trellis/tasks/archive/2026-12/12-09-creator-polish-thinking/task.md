# 任务分解

1. [x] shared `creator-tools.ts`：事件新增 `thinking`；导出查询参数名 `CREATOR_POLISH_THINKING_QUERY`。
2. [x] backend `stream-pass.ts`：新增可选 `reasoningCountsAsOutput`（缺省 true，畅聊不变）；入参类型提成 `StreamPassInput`，函数回到 120 行以内。
3. [x] backend `creator-polish-race.ts`：读首发/兜底思考但不算出字；正文开始前转发；attempts 记 `firstThinkingMs`、`thinkingChars`。
4. [x] backend `creator-polish.ts` + 路由：`?thinking=1` 时发 `thinking` 事件，日志加 `showThinking`。
5. [x] frontend API：带 `?thinking=1`、解析 `thinking`，reset 时清空思考。
6. [x] frontend 会话与弹窗：`thinking` 不进本地草稿；弹窗加载中立刻显示 thinking 条，复用 `ChatThinking`（空文本只显示标题行）。
7. [x] 测试：backend 润色（覆盖 stream-pass 新开关）、frontend API；typecheck、lint:complexity、lint:backend-logging、eslint、prettier。
