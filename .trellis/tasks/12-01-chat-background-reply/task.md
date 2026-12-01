# 任务分解与验证

## 实现

1. **shared**：
   - `growth-prompts.ts` 加 `ReplyTourPrompt`、`reply_tour`、事件与步骤枚举、请求 schema。
   - `conversations.ts` 的读取目的加 `background`。
2. **后端**：
   - `prompt-rules.ts` 加 `REPLY_TOUR`；`UserMarksRepository` 登记 `reply_tour.shown`。
   - `routes/growth-prompts.ts`：GET 返回 `reply_tour`，新增 `POST /api/growth/reply-tour/events`。
   - `safe-log` 白名单补字段。
   - 路由测试覆盖：教过 / 没教过、`shown` 写标记、其他事件不写、参数错误 400、存储失败 503。
3. **前端状态与判定**：
   - `stores/background-reply-store.ts`。
   - `lib/background-reply/settle.ts`、`placement.ts`（纯函数 + 单测）。
4. **对话页**：
   - `hooks/use-background-reply-handoff.ts`：进入清掉、离开记下、引导触发。
   - 在 `use-chat-page` 接入；`chat-top-bar` 返回键加锚点。
5. **宿主**：`components/background-reply/` 下的宿主、胶囊、轮询、引导，在 `providers.tsx` dynamic 挂载。
6. **锚点与让位**：
   - 底栏「小说」、`NovelRow`、详情阅读按钮加锚点。
   - 阅读器底部菜单展开时写 `--reply-pill-lift`。
7. **样式**：`globals.css` 加竖条关键帧与 reduced-motion。
8. **ui-tests**：扩展 `@novels` / `@chat` 现有场景：
   - 发送后离开 → 列表页出现胶囊 → 出结果变绿 → 点回原会话；
   - 引导全流程（预览场景里累计轮数 ≥10、回复延迟 > 6 秒）；
   - 「继续等」。

## 验证命令

```bash
pnpm --filter @miniapp/shared test && pnpm -r typecheck
pnpm --filter @miniapp/backend test -- growth
pnpm --filter @miniapp/frontend test -- background-reply
pnpm lint && pnpm lint:backend-logging && pnpm lint:complexity
pnpm --filter @miniapp/frontend build
pnpm test:ui --grep "@chat|@novels"
```

## 失败路径（必须覆盖）

- 离开时本地还没被服务端接收（极少）：目标在库里一直找不到 → 150 秒兜底变绿，回去看到真实状态。
- 轮询失败或断网：继续按间隔重试；回到前台立即查一次；150 秒兜底。
- 会话被删（404）：清掉胶囊。
- 旧后端没有 `reply_tour`：不教；胶囊照常。
- 成长接口失败：不教。
- 引导途中等不到元素（列表加载慢、没有底栏）：`aborted` 后结束；没有底栏时直接去小说页。
- 引导途中按 Telegram 返回键、路径意外变化：结束引导。
- 「出去逛逛」时回复刚好已经出完：照常走，到阅读页直接进绿点那步。
- 同一次打开已弹过增长弹窗：不教。
- 输入框里有正在写的字：本次不教。

## 人工场景（TEST 环境，真机）

1. 满 10 轮的测试号：发一句，等 6 秒出现引导 → 出去逛逛 → 全流程 → 绿点回到原会话。
2. 再发一句等 6 秒：不再出现引导。
3. 发送后自己按返回去小说阅读：
   - 胶囊贴底；
   - 点中间呼出菜单，胶囊抬到菜单上方；
   - 出结果变绿，点回。
4. 打开小说详情面板时，胶囊被遮罩盖住，不挡「开始阅读」。
5. 会员页、充值页不显示胶囊。
6. 不足 10 轮的新号：等多久都不出现引导。
