# 角色卡试聊 · 技术设计

基线：`origin/dev` cba17654（2026-12-10），生产 main 0edbbd03。需求见 `prd.md`。

## 0. 一句话方案

试聊会话 = `experience.chat_sessions` 里带 `creator_test=true` 的普通会话，**整条生成链路（开轮、出字、兜底、结算、状态栏）原样复用**；只在 4 处换来源：卡内容读试聊快照、模型只给畅聊且不看时段/次数、「自定义」用请求里带的试聊那一份、不带人设和补充设定。所有「跨会话汇总」的读者排除试聊会话。

## 1. 复用调研（检索过的组件与取舍）

| 现有能力                                                                                        | 位置                                                                                                                                                                                                     | 结论                                                                                                              |
| ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 会话绑定不可改的卡版本                                                                          | `experience.chat_sessions.character_version_id`、`app_core.character_versions`、`read_session_character_version` / `read_session_character_runtime`、触发器 `bind_creator_character_version`（20261030） | **扩展**：试聊会话改读快照旁表，不绑版本。不复用版本表：版本不可变、FK RESTRICT，「接着聊」要原地换内容           |
| 创作卡服务端草稿 `draft` / `draft_runtime` + `mutate_creator_character('save')`                 | `features/creator/repository.ts`、20261124 迁移                                                                                                                                                          | **不复用**：save 会把待审重置为 not_submitted、revision+1，编辑页之后发布会撞版本冲突；违背「线上与审核不受影响」 |
| 卡运行内容构建 `creatorRuntime(draft)`                                                          | `features/creator/repository.ts:44`                                                                                                                                                                      | **复用**：试聊快照与发布同一套构建（预设拼接、状态栏校验）                                                        |
| 草稿契约 `CharacterDraftSchema`                                                                 | `@miniapp/shared`                                                                                                                                                                                        | **复用**做请求校验                                                                                                |
| 游客固定免费模型 `resolveGuestModel` → `settleFreeZoneSelection` + `buildFreeZoneResolvedModel` | `features/generation/resolve-model.ts`                                                                                                                                                                   | **仿照**新增 `resolveCreatorTestModel`：按「刚注册」判开放、用量恒为空、不可用直接拒绝，绝不落到付费              |
| 畅聊用量 `loadFreeZoneTurnUsage`                                                                | `features/free-zone/repository.ts`                                                                                                                                                                       | **扩展**：排除试聊会话                                                                                            |
| 每轮准备 `prepareTurnInputs`                                                                    | `features/conversations/turn-preparation.ts`                                                                                                                                                             | **扩展**：试聊时偏好覆盖、补充设定/人设置空、模型改走试聊解析                                                     |
| 长期记忆窗口 `applyStoryMemoryWindow` / `readStoryMemoryForTurn`                                | `features/story-memory/*`                                                                                                                                                                                | 试聊关掉（配置 enabled=false、不读不推进）                                                                        |
| 状态栏 `resolveEffectiveStatusBar`、`refreshConversationStatus`                                 | `features/status-bar/template.ts`、`service.ts`                                                                                                                                                          | **扩展**：试聊忽略玩家改过的状态栏；立即更新不查余额不扣费                                                        |
| 消息改/删 `change_chat_message` + PATCH `/messages/:id`                                         | 20261102 迁移、`conversation-interactions.ts`                                                                                                                                                            | **复用**：「删除这一轮」= 删用户消息 + 删回复两次调用                                                             |
| 结算后累计轮数 / 邀请轮数奖励                                                                   | `features/generation/settle.ts` `increment_user_total_round`、`check_invite_chat_rounds_reward`                                                                                                          | **扩展**：试聊跳过                                                                                                |
| 聊天页 `useChatPage` / `ChatPageContent` / `useChatSession` / `useConversationTurn`             | `packages/frontend/src/hooks`、`components/chat`                                                                                                                                                         | **扩展**：加 `creatorTest` 模式，不另写一套聊天页                                                                 |
| 「自定义」抽屉 `useReplyPreferenceState`                                                        | `components/chat/use-chat-reply-preferences.ts`                                                                                                                                                          | **扩展**：数据源可替换为试聊那一份（同形状 query/patch）                                                          |
| 引擎面板 `ChatModelSwitcher` + `ChatFreeZoneSection`                                            | `components/chat`                                                                                                                                                                                        | 试聊另写一个只列畅聊的小面板，复用 `FreeZoneModelRow` 样式；不改正常面板                                          |
| 编辑页本地草稿 `character-editor-draft.ts`                                                      | `components/creation`                                                                                                                                                                                    | **复用**读取当前编辑内容                                                                                          |

拒绝的方案：

- 新建一套试聊专用消息表 / 生成接口：计费、结算、兜底、恢复、观测都要重做，工作量和风险最大。
- 每轮在请求体里带整张卡：状态栏更新、重写、分叉都要带，且每轮多传几十 KB。
- 试聊偏好存服务端新表：多一张表、两个接口，换来的只是跨设备同步；本地存一份 + 每轮带上即可（丢了就回落平时的，无害）。

## 2. 数据库（一个迁移 `20261210_creator_test_chat.sql`）

落位（CONTRACT §3.2）：

| 对象                                                                                                                                                       | 坐标                                                   | 权威写入                               | 生命周期                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | -------------------------------------- | -------------------------------- |
| `experience.chat_sessions.creator_test boolean NOT NULL DEFAULT false`                                                                                     | experience × E（会话本身的不可变属性，建会话时写一次） | `experience.open_creator_test_session` | 同会话                           |
| `experience.creator_test_sessions`（session_id PK→chat_sessions ON DELETE CASCADE，`runtime_snapshot jsonb`，`presentation_snapshot jsonb`，`updated_at`） | experience × S（只关心最新值，「接着聊」原地覆盖）     | 同上                                   | 同会话；会话软删后保留到会话硬删 |
| `experience.open_creator_test_session(p_user_id,p_character_id,p_runtime,p_presentation,p_restart)`                                                        | experience 函数                                        | backend `features/creator-test`        | —                                |

- 列加在 `chat_sessions`：值要被过滤（列表/统计排除），按 CONTRACT 必须是真列；与会话同写入模块、同时机、同生命周期。`DEFAULT false` 常量默认值在 PG11+ 只改元数据，不重写表。
- 部分唯一索引 `chat_sessions(user_id, character_id) WHERE creator_test AND deleted_at IS NULL`：每人每卡最多一段活着的试聊，并发「从头再聊」由它兜底。
- `open_creator_test_session`：`pg_advisory_xact_lock(user, character)`；校验 `character_creations` 属于该用户、未删除；`p_restart` 或没有活着的试聊时软删旧试聊（`deleted_at=now()`）并新建会话 + 快照，否则原地更新快照。快照 = `characters` 基础字段 `||` 后端传入的 `creatorRuntime(draft)`（与 `bind_creator_character_version` 同一合并口径）；展示快照 = 名称/简介/标签/开场白 + 封面（`creator-cover:<cover_asset_id>`）。
- `read_session_character_version`：会话是试聊时返回快照（仍校验 user_id、未删除、`can_use_character`）。
- `bind_creator_character_version`：试聊会话直接返回，不绑版本。
- `list_chat_session_groups`、`chat_folder_summary`：排除试聊会话。
- `fork_chat_session`：试聊会话拒绝分叉（防止分叉出一段读不到快照的普通会话）。
- `analytics.experiment_user_outcomes` / `experiment_free_zone_quality` **不改**：前者留存口径是「回来用了 App」，作者试聊也算；后者是畅聊技术质量，试聊是真实调用。
- RLS：新表开 RLS、无策略，只给 service_role。回滚：先发不读新列的后端，再 `DROP` 函数/表/列（迁移附回滚 SQL）。

> 实施时以目标环境 `pg_get_functiondef` 原文为底改函数（不按迁移文件记忆改），并按 `feedback_db_chain_verification` 扫生产全部引用 `chat_sessions`/`chat_history` 的函数、约束、唯一索引。

## 3. 后端

### 3.1 契约（`packages/shared/src/api`）

- `ChatSession.creator_test: boolean`。
- `CREATOR_TEST_MAX_ROUNDS = 8`。
- `POST /api/v1/creator/characters/:id/test-session`：请求 `{ draft: CharacterDraft, restart: boolean }`，返回 `{ session: ChatSession }`。
- `SendMessageRequest` / `RegenerateRequest` 加可选 `creator_test: { model_id: string | null; preferences: CreatorTestPreferences }`；`CreatorTestPreferences` = `PatchGenerationConfigRequest` 的可编辑字段 + `custom_reply_style_ids: string[]`（开着的自定义风格）。
- 新错误码：`creator_test_round_limit`（409）、`creator_test_unavailable`（503，畅聊整体不可用）、`creator_test_not_ready`（400，开场白/背景为空或卡未保存）。

### 3.2 新建/续用试聊（`features/creator-test/`，新目录 ≤3 个文件）

路由校验登录、UUID、`CharacterDraftSchema`、开场白与背景（或背景文档）非空；`creatorRuntime(draft)` 构建快照后调 RPC。幂等：同内容重复调用只是覆盖同一快照；并发两个 restart 由唯一索引 + advisory lock 串行。

### 3.3 发消息 / 重写（`routes/conversation-generation.ts` → `runConversationTurn`）

- 会话读出来带 `creator_test`。非试聊会话带 `creator_test` 参数 → 400；试聊会话不带 → 用平时偏好 + 默认畅聊（老客户端兜底）。
- send 前数本段可见轮数（`session_chat_history` 里 `NOT user_deleted`），≥8 → `creator_test_round_limit`；数和开轮不在一个事务里，极端并发下最多多出 1 轮，可接受（UI 已串行，且只影响作者自己）。重写不检查。
- `prepareTurnInputs`：`userConfig` = 平时偏好上叠试聊偏好（校验规则同 PATCH：长度档位、剧情模式、人称必须是启用值，非法值丢弃回落平时）；`characterSettings` = 空；模型走 `resolveCreatorTestModel`；长期记忆配置 enabled=false。
- `settle`：试聊不加累计轮数、不查邀请轮数奖励。

### 3.4 畅聊与计费

`resolveCreatorTestModel(userId, characterId, requestedModelId, snapshot)`：请求的模型是在架畅聊就用它，否则默认畅聊；按「刚注册」判开放、用量恒为空；栏目关闭或无在架模型 → `creator_test_unavailable`，绝不选付费模型（计费 0，`billingContext.freeZone`）。`loadFreeZoneTurnUsage` 加 `JOIN chat_sessions … AND NOT creator_test`。

### 3.5 状态栏

`resolveEffectiveStatusBar` 加 `ignorePlayerOverride`；`service.ts` 读会话时拿到 `creator_test`，试聊时忽略玩家模板、立即更新跳过余额检查与结算（限频照旧）。记忆栏照常。

### 3.6 汇总读者排除试聊（逐个核对后改）

`ChatSessionRepository.listSessions`（及搜索）、`lobby/ranking-stats.ts`、`lobby/deep-experience-stats.ts`、`free-zone/premium-first5-experiment.ts` 计数、上面 §2 的 SQL 函数/视图。保留：成功率/首字/成本等技术看板（真实调用）、创作数据（已排除作者本人）。

## 4. 前端

- **编辑页**：头部加「编辑｜试聊」（已保存且开场白+背景非空才可点；新卡置灰，点了提示「先保存到我的空间」）。点试聊先把本地草稿落盘，再进 `/chat/[id]/test`。
- **试聊页** `/chat/[characterId]/test`（与语音页同在 `app/chat` 下，全屏无底栏）：复用 `ChatPageContent`，`useChatPage(characterId, { creatorTest: true })`。
  - 进入：读本地草稿（无则读服务端草稿）→ `POST test-session {restart:false}` → 用返回的会话；URL 带 `?session=`。
  - 顶栏：返回（回编辑页）、「编辑｜试聊」、清空；角色名 + 「试聊」 + 小问号；引擎胶囊（只列畅聊）；`x/8 轮`。
  - 隐藏：会话抽屉、语音、点赞点踩、分叉、收藏、纯净模式、工具箱按钮、增长弹窗、游客限制。
  - 「自定义」：标「仅试聊」，数据源换成本地那一份（`localStorage`，按用户），可「恢复成平时的」；试聊里不出现「＋ 自己加」。
  - 模型：只列在架畅聊，选择存本地；发送/重写时随请求带上。
  - 状态面板：标「试聊免费」。
  - 改了设定：比较当前草稿与上次同步的草稿，出现「改了「X」 · 从头再聊 / 接着聊」；直接发送等同「接着聊」（先同步快照再发）。
  - 满 8 轮：输入框换成「这段试聊满 8 轮了 · 清空重来」。
  - 删除一轮 / 清空：先在界面上生效并给 4 秒「撤销」，到时（或离开页面、再次发送）才真正提交；撤销 = 不提交。
- 不改正常聊天页与正常引擎面板的任何行为。

## 5. 可靠性

| 维度   | 设计                                                                      |
| ------ | ------------------------------------------------------------------------- |
| 超时   | 新 RPC 走现有 5s 超时；生成链路沿用现有首字/总截止                        |
| 重试   | 不新增重试；test-session 请求幂等（同内容覆盖），前端失败给「重试」       |
| 并发   | advisory lock + 部分唯一索引保证每人每卡一段；轮数上限非事务，最多多 1 轮 |
| 事务   | 新建试聊（软删旧 + 建新 + 写快照）在一个函数事务里                        |
| 降级   | 畅聊不可用时明确报错，不回落付费；本地偏好丢失回落平时偏好                |
| 补偿   | 无扣费，无需补偿；延迟提交失败时恢复界面并提示                            |
| 限流   | 复用创作接口现有限流；轮数上限本身限制单段长度                            |
| 容量   | 每人每卡 1 行快照（~10–30 KB）；软删会话随现有清理策略                    |
| 可观测 | 见 task.json logging_integration                                          |

## 6. 演进与恢复

发布顺序：迁移（TEST → 生产，先确认生效）→ 后端 → 前端。迁移只加不删，老后端不读新列也不受影响。停止条件：正常聊天成功率/列表异常 → 前端先隐藏入口（不需要回滚迁移）；严重时回滚后端，迁移保留。
