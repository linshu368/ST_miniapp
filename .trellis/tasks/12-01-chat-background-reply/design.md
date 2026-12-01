# 技术设计

## 1. 复用调研

| 检索对象                                                                                                                                  | 结论                                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `use-conversation-turn` 卸载清理（"离开页面时停掉读流，后端不会因此终止"）                                                                | 复用前提：离开对话页后后端照常生成并落库，不改。文件 978 行（复杂度基线内），**不往里加代码**                                                                      |
| `useConversationTurn` 返回的 `streaming`（requestId / turnIndex / revision / assistantMessageId）、`generating`、`serverBusy`、`messages` | 复用：在 `use-chat-page` 层取这些值，算出"这一轮是谁"，不改 turn hook                                                                                              |
| `findPendingTurnMessage` 的匹配规则（assistantMessageId，否则 request_id + turn_index + revision）                                        | 照抄规则到 `lib/background-reply/settle.ts`（10 行纯函数）。原函数在 978 行的 hook 文件里，引用它会把整个 hook 模块拉进后台胶囊的分包                              |
| `conversationDetailQueryOptions` / `fetchConversationDetail`（limit=6，生成中 1.5 秒轮询）                                                | 复用同一个 query key 共享缓存：回到对话页时直接是最新数据。后台用自己的 queryFn，`read_purpose='background'`（共享枚举加一个值，后端未知值本来记 unknown，不报错） |
| `use-chat-session` 的 `returnTo`（`chatEntryPath(characterId,{sessionId,source})`）                                                       | 复用为"点胶囊回到哪"                                                                                                                                               |
| 增长弹窗：`GET /api/growth/prompts` 的 `total_rounds`、`prompt-visit` 的 `useRoundsThisVisit` / `claimPromptSlot` / `isPromptSlotTaken`   | 复用：轮数 = 服务端累计 + 本次打开新完成；同一次打开与增长弹窗共用一个弹窗位                                                                                       |
| `features.user_marks` + `UserMarksRepository.touch`（通用 `touch_user_mark`，mark_key 按正则放行）                                        | 复用：新标记 `reply_tour.shown`，**不需要 migration**。`record_growth_prompt_event` 只认 community / vip，不扩它                                                   |
| `isBottomNavHidden`（`bottom-nav-shell`）、`--app-nav-space`                                                                              | 复用：判断胶囊放底栏上方还是不显示                                                                                                                                 |
| `providers.tsx` 里 `GrowthPromptHost` 的 dynamic 挂载方式                                                                                 | 照抄：后台胶囊宿主在入口后台阶段之后再加载，不占首屏                                                                                                               |
| `useNovelReaderStore` / `ReaderBottomBar`                                                                                                 | 扩展：菜单展开时设 CSS 变量把胶囊抬高                                                                                                                              |

## 2. 数据落位

- 不新建表、不改表结构、不新建函数。
- "已教过"：`features.user_marks` 一行，`mark_key='reply_tour.shown'`，写入方是后端 `routes/growth-prompts.ts`（经 `UserMarksRepository.touch`），随用户删除级联。在 `USER_MARK_KEYS` 登记。
- 后台回复的跟踪状态只在前端内存（zustand），不落盘：刷新 App 后胶囊消失，回复仍在对话里。

## 3. 契约

`packages/shared/src/api/growth-prompts.ts`：

```ts
export interface ReplyTourPrompt { at_rounds: number; wait_ms: number }   // 10 / 6000
GetGrowthPromptsData.reply_tour?: ReplyTourPrompt | null   // 旧后端不返回；null = 教过了
export const REPLY_TOUR_EVENTS = ['shown','accepted','declined','skipped','aborted','completed'] as const
export const REPLY_TOUR_STEPS = ['propose','pill','novels','book','read','handoff','green'] as const
RecordReplyTourEventRequestSchema = { event, step? }  (strict)
// POST /api/growth/reply-tour/events → { recorded: boolean }
```

`packages/shared/src/api/conversations.ts`：`ConversationReadPurposeSchema` 加 `'background'`（只用于诊断日志）。

## 4. 后端

- `features/growth/prompt-rules.ts`：`REPLY_TOUR = { atRounds: 10, waitMs: 6000 }`。
- `GET /api/growth/prompts`：
  - 与现有读取并行多读一个标记。
  - 没有标记时返回 `reply_tour: { at_rounds: 10, wait_ms: 6000 }`，否则返回 `null`。
  - 日志 `growth.prompts.read` 加 `reply_tour_prompt`。
- `POST /api/growth/reply-tour/events`（新，`@frontend-ready: true`）：
  - `shown` 时 `touch` 标记（count+1）；其他事件只记日志。
  - 日志 `growth.reply_tour.event`，字段 `action / tour_step / recorded / duration_ms`。
  - 失败时 warn `growth.reply_tour.event_failed { err }` 并返回 503。
- `safe-log`：白名单补 `reply_tour_prompt`（布尔）、`tour_step`（文本）。

## 5. 前端

### 5.1 状态（`stores/background-reply-store.ts`）

```ts
entries: { sessionId, returnHref, target: { requestId?, turnIndex, revision, assistantMessageId } | null,
           leftAt, readyAt: number | null }[]   // 最多 3 条，超出丢最旧
tour: { step, sessionId, returnHref } | null
```

### 5.2 对话页（`hooks/use-background-reply-handoff.ts`，在 `use-chat-page` 调用）

- 进入或切换会话：清掉这个会话的跟踪（用户自己回来了）。
- 卸载时（离开对话页）按 ref 里的最新值判断：
  - 本地还在生成：用 `streaming` 记下目标。
  - 不是本地发起、但服务端还有 streaming 的 assistant：记 `target=null`（规则见 5.4）。
  - 引导要求离开、但回复刚好已经出完：直接记为已出结果，让引导照常走。
  - 按返回那一刻还在写、新页面加载完之前就写完了（预览实测会发生）：`useChatBack` 先 `noteLeaving(sessionId)`，
    handoff 订阅到后记下那一刻的目标；卸载时不再生成就用这个快照交给胶囊，胶囊一查就变绿。
- 引导停在返回键时用户自己按返回出去：视为选了出去逛逛，从圈出胶囊那步接着教。
- 引导触发 `useReplyTourTrigger`：
  - `generating` 变真时开 `wait_ms` 计时。
  - 到点仍在生成，且同时满足以下条件，才开始引导：
    - `reply_tour` 不为 null；
    - 累计轮数 + 本次打开新完成的轮数 ≥ `at_rounds`；
    - 弹窗位没被占；
    - 页面可见，没有打开的对话框；
    - 输入框里没有正在写的字。
  - 开始引导时抢占弹窗位，记 `shown`，并把缓存里的 `reply_tour` 置为 null，本次打开不再触发。
  - 输入框获得焦点但为空：先收起键盘。

### 5.3 宿主（`components/background-reply/*`，dynamic 挂载在 providers）

- `ReplyPill`：
  - 位置由纯函数 `pillPlacement(pathname)` 决定：
    - `/chat/*` 与 `isBottomNavHidden` 的页面不显示；
    - 小说阅读页贴底，加 `var(--reply-pill-lift)`；
    - 其余页面在 `--app-nav-space` 上方 26px（避开中间高出的圆钮）。
  - z-index 低于对话框和底部面板：面板打开时遮罩自然盖住胶囊（"让开"），不写额外逻辑。
  - 引导的绿点那一步临时抬到遮罩之上。
  - 点击：去最早出结果的那条；都没出结果就去最近离开的那条，`router.push(returnHref)` 并清掉。
- `ReplyWatcher`（每条未出结果的跟踪一个）：
  - `useQuery` 共享详情缓存。
  - 页面可见时每 2 秒查一次，`retry: 1`；切到后台不查，回到前台立即查一次。
  - `isReplySettled` 为真就标记出结果。
  - 从离开起超过 150 秒仍未出结果，也标记出结果。后端 110 秒终止活跃生成、120 秒回收残留，150 秒是兜底。
  - 返回 404（会话已删除）就清掉。
- `ReplyTour`：引导状态机，见 5.5。

### 5.4 "有结果"的判定（`lib/background-reply/settle.ts`，纯函数，带单测）

- 有目标：找到匹配的 assistant 消息，且 `status !== 'streaming'`。
- 没有目标：消息里没有 streaming 的 assistant。
- 完成、中断、失败一视同仁，只回答"出结果了没有"。

### 5.5 引导状态机

| 步骤              | 锚点                                                            | 动作                                                      | 下一步                                                     |
| ----------------- | --------------------------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------- |
| propose           | `[data-reply-tour=back]`                                        | 圆圈悬停，气泡带「继续等 / 出去逛逛」                     | 继续等 → 结束（declined）；出去逛逛 → 按下返回（accepted） |
| pill              | `[data-reply-pill]`（≤3 秒）                                    | 金边圈出胶囊，气泡停 1.8 秒                               | novels（找不到胶囊也继续）                                 |
| novels            | `[data-reply-tour=tab-novels]`（≤3 秒）                         | 按下底栏「小说」；没有底栏时直接 `router.push('/novels')` | book                                                       |
| book              | 第一个可见的 `[data-reply-tour=novel]`（≤8 秒，必要时滚到可见） | 按下 → 等 `[data-reply-tour=novel-read]`（≤6 秒）         | read                                                       |
| read              | `[data-reply-tour=novel-read]`                                  | 按下 → 等路径变成阅读页                                   | handoff                                                    |
| handoff           | —                                                               | 已出结果 → green；否则气泡「先看着」+「好的」             | 好的 → waiting（不挡操作）                                 |
| waiting / handoff | —                                                               | 出结果时                                                  | green                                                      |
| green             | `[data-reply-pill]`                                             | 压暗，只留胶囊，气泡指向它                                | 点胶囊 → completed；跳过 → skipped                         |

- 每次"按下"：圆圈移到元素中心 → 停 0.8 秒 → 按压动画 → `element.click()`，走元素真实的点击逻辑。
- 自动步骤期间，全屏透明层挡住其他点击，气泡上的「跳过」可点。
- 失败与异常：
  - 等不到元素：记 `aborted(step)`，结束引导，胶囊照常可用。
  - 路径变成预期之外（例如按了 Telegram 返回键）：同样记 `aborted(step)` 并结束。
- 所有元素查询都限定在可见、宽高大于 0 的节点。

### 5.6 锚点

- `chat-top-bar` 返回键加 `data-reply-tour="back"`。
- 底栏「小说」加 `data-reply-tour="tab-novels"`。
- `NovelRow` 打开按钮加 `data-reply-tour="novel"`。
- 详情阅读按钮加 `data-reply-tour="novel-read"`。
- 阅读器底部菜单 `ReaderBottomBar` 自己在展开时把高度写进 `--reply-pill-lift`，收起或卸载时清掉（阅读器首帧还没有底栏，放在 novel-reader 里量不到）。
- 有底栏页面胶囊在 `--app-nav-space` 上方 26px：底栏中间的「秘境」圆钮高出底栏一截。

### 5.7 样式

- 胶囊黑色（两种主题一致，像 iOS 灵动岛）。
- 竖条用莫兰迪色 `#a8977f #9c8283 #877f96 #7c8c91 #8d977f`，三组关键帧，周期 2.0–2.5 秒，错开相位。
- 绿点 `#5fd37f`，淡箭头。
- `prefers-reduced-motion` 时竖条静止。
- 关键帧写在 `globals.css`。

## 6. 可靠性

| 项          | 设计                                                                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| 超时        | 详情 10 秒（apiClient 对 GET 最多 1 次传输重试）；引导事件 5 秒、不重试（丢了最多导致下次再教一次）；元素等待 3–8 秒上限                   |
| 重试 / 限流 | 轮询 2 秒一次，只在页面可见、还没出结果时查；最多同时跟踪 3 个会话；出结果、清掉或超过 150 秒就停                                          |
| 幂等 / 并发 | 标记 `touch` 只是计数，两台设备同时触发最多教两次，可接受；同一会话重复离开是 upsert                                                       |
| 一致性      | 判定以服务端落库终态为准，不以本地断流为准（与对话页同一规则）                                                                             |
| 降级        | 旧后端没有 `reply_tour` → 不教，胶囊照常；成长接口失败 → 不教；轮询失败 → 继续按间隔重试，150 秒兜底变绿                                   |
| 容量        | 每个离开的会话约 30 次以内的轻量 GET（limit=6）；DAU≈50                                                                                    |
| 观测        | 后端：`growth.prompts.read.reply_tour_prompt`、`growth.reply_tour.event`（漏斗）；详情诊断 `history_page_kind='background'` 统计后台轮询量 |

拒绝的过度设计：

- 把流式连接搬到全局保持；
- 服务端推送完成通知；
- 跟踪状态落盘；
- 托管配置化阈值（先用后端常量，后端返回给前端，改阈值只需发后端）；
- 头像、按成功或失败区分样式；
- 在别的对话页里显示胶囊（输入框位置冲突）。

## 7. 发布与回滚

1. 无 migration。前后端同一 PR 发布。
2. 旧前端遇到新后端：不认识 `reply_tour` 字段，忽略。新前端遇到旧后端：没有该字段，不教。
3. 停止条件：引导卡住或误点、胶囊挡住关键按钮 → 回滚前端（或后端把 `reply_tour` 固定返回 null，立即停教）。
4. 回滚：revert PR。`reply_tour.shown` 标记行无害，保留。
