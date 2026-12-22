# 续章 · 技术设计

需求见 `prd.md`。本文写怎么落：数据放哪、接手怎么跑、钱怎么发、哪些现有逻辑要改。

## 0. 结论速览

1. **续章就是 `app_core.characters` 里的一行**，另有旁表 `app_core.character_continuations` 标出它是续章、基于哪张底卡、谁分享的。
   这样下面这些都按卡 id 直接复用：
   - 收藏、点赞、评论、举报；
   - 玩家对每张卡的设定；
   - 聊天页路由 `/chat/:characterId`、对话列表分组、会话绑定卡版本。
2. **发布时复制冻结一份快照**（`experience.continuation_snapshots` / `continuation_snapshot_turns`）：
   - 内容：长期记忆、记忆压缩点之后的原文（至少 6 轮，最多 500 轮）、状态栏、记忆栏；
   - 分享者的名字在快照里换成 `{{user}}`。
   - 现有的生成和显示都会把 `{{user}}` 实时换成当前玩家的名字，接手者看到的就是自己的名字，不用另做替换。
3. **接手 = 给接手者建一个隐藏的「种子会话」，再从种子开一个普通分支**：
   - 种子会话把快照写成接手者自己的轮次；
   - 可见会话从种子开分支，走现有 `fork_chat_session`。
   - 于是长期记忆、状态栏、记忆栏继承，记忆压缩、重写、再开分支，全部沿用现有逻辑，一行不改。
   - 种子会话不进对话列表，也不进任何统计。
4. **隐藏的轮次**：可见会话继承来的某一轮，如果源头在种子里、且在「公开最后 N 轮」之前，就不显示、不能改、不能从它开分支。
   - 无论再开几层分支，都能追到原始那一行，所以一直保持隐藏。
5. **15%**：
   - 计费快照里加 `share_reward`；
   - 扣费函数 `charge_llm_usage` 在发 40% 的位置旁边调用 `grant_continuation_share_reward`，退款 `refund_llm_usage_charge` 旁边冲回；
   - 进分成池的方式和心愿悬赏一样，给 `grant_bonus_credits` 加一个入账类型。
6. **设定挂在续章上**：接手时把「分享者带的值，没带的用接手者在底卡上的值」写成接手者在续章上的设定行。之后读和改都走现有逻辑，不改生成链路。
   - 带来的人设存成「只属于这张卡」的人设（`user_personas.scoped_character_id`）：不显示在人设库、不占上限；「存进人设库」就是把这个标记清掉。

## 1. 复用调研

| 检索对象                                                                    | 结论                                                                                                                                                                                             |
| :-------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app_core.characters` / `character_listings` / `character_versions`         | **复用**。续章作为卡行插入；listing 由插卡触发器建成未上架，大厅、运营列表自然看不到；续章建自己的不可变版本（运行内容抄自分享者会话绑定的版本）。                                               |
| `character_creations`（创作卡草稿、审核）                                   | **不复用**。续章没有草稿、不走审核；如果挂在这张表上，`getCharacterCreator` 会把分享者当成作者，40% 就发错人。                                                                                   |
| `can_use_character` / `can_discover_character`                              | **扩展**。加续章分支：可发现 = 续章公开 + 分享者在 + 底卡可发现；可用 = 可发现，或本人是分享者，或有使用授权（接手时发授权，撤回后照常聊）。非续章的判定保持不变（迁移测试逐行比对）。           |
| `character_access_grants`                                                   | **复用**。接手时给接手者发授权，接手人数也按授权表去重计数。                                                                                                                                     |
| `fork_chat_session` + `chat_branch_turns` + `session_chat_history`          | **复用**。可见会话就是种子会话的普通同人分支。不能直接跨用户引用分享者的原轮次，原因有两个：一是视图限定 `h.user_id = s.user_id`；二是分享者注销账号时，被别人引用的轮次会卡住删除（延迟外键）。 |
| `story_memories`、`get_chat_status` / `get_chat_memory` 的分支继承          | **复用**。种子里写记忆 v1（覆盖到第 0 轮）、写一条状态快照和一条记忆栏快照，锚在种子轮次上，分支按现有规则继承。                                                                                 |
| `{{user}}` 替换（`prompt-engine.ts`、`user-placeholder.ts`、前端 markdown） | **复用**。快照存 `{{user}}`，组 prompt 和显示时替换。                                                                                                                                            |
| `creator_test` 的汇总排除写法                                               | **照抄**。种子会话用同样的 `NOT EXISTS` 排除。                                                                                                                                                   |
| `grant_character_creator_reward` / `character_creator_rewards` / 分成池     | **照抄成新函数和新表**。债务余额复用 `character_creator_reward_balances`：这张表按用户记「奖励被冲回后欠的」，含义相同。                                                                         |
| 心愿悬赏让 `wish_bounty_award` 计入分成池的补丁写法                         | **照抄**，给 `grant_bonus_credits` 加 `continuation_share_reward`。                                                                                                                              |
| `features.user_marks`（有 `count` 列）                                      | **复用**。「15%」角标点击次数登记 `continuation_share.badge_tap`。                                                                                                                               |
| `character_cover_assets`（`creator-cover:<id>`）                            | **复用**。续章封面的上传和生成走创作封面同一套。                                                                                                                                                 |
| 创作页、作者空间、收藏、大厅搜索、卡详情的接口                              | **扩展**。返回项加 `kind: 'card' \| 'continuation'` 和续章字段，不新开平行接口。                                                                                                                 |
| `user_personas` 上限函数 `save_user_persona`                                | **扩展**。上限 50，只数人设库里的；加只属于某张卡的人设。                                                                                                                                        |
| `user_preferences.pref_custom_instructions`                                 | **保留为生效文本**：生成链路不改。多套放新表，切换或编辑时同事务把生效那套写回这一列。                                                                                                           |
| 客户端策略 `useFeature`                                                     | **复用**。新增 `chat.continuation_share`，出问题一键关入口。                                                                                                                                     |

## 2. 数据落位（CONTRACT §3.2）

| 对象                                        | 坐标                     | 权威写入                                                                                        | 生命周期                 | 跨域引用                                                                                                                            |
| :------------------------------------------ | :----------------------- | :---------------------------------------------------------------------------------------------- | :----------------------- | :---------------------------------------------------------------------------------------------------------------------------------- |
| `app_core.character_continuations`          | app_core × E             | `rpc:app_core.publish_continuation` / `set_continuation_status` / `update_continuation_profile` | 永久；撤回、下架只改状态 | `character_id` PK→characters；`base_character_id`→characters；`sharer_user_id`→users ON DELETE SET NULL；`source_session_id` 软引用 |
| `experience.continuation_snapshots`         | experience × E（不可变） | `rpc:app_core.publish_continuation`                                                             | 分享者注销时级联删除     | `character_id`→characters                                                                                                           |
| `experience.continuation_snapshot_turns`    | experience × E（不可变） | 同上                                                                                            | 随快照删除               | —                                                                                                                                   |
| `experience.continuation_seed_sessions`     | experience × S           | `rpc:experience.fork_continuation`                                                              | 随会话级联               | `session_id`→chat_sessions                                                                                                          |
| `billing.continuation_share_rewards`        | billing × M              | `rpc:billing.grant/reverse_continuation_share_reward`                                           | 永久                     | `character_id`→characters（续章卡）；`charge_key` 软引用 usage_charges                                                              |
| `app_core.user_prose_presets`               | app_core × E             | `rpc:app_core.save/activate/delete_prose_preset`                                                | 用户删即删               | —                                                                                                                                   |
| `user_personas.scoped_character_id`（新列） | 同表 E                   | `save_user_persona` 系列                                                                        | 同行                     | 软引用 characters                                                                                                                   |

`character_continuations` 主要列：

- `status`：`public` / `withdrawn` / `taken_down`；
- `exposed_turns`：1、4 或 6；
- `story_turns`：分享时的总轮数；
- `recommended_model_id`（可空）；
- `settings_snapshot`：jsonb，只存分享者带上的项，名字已替换；
- `share_request_id`：幂等键，`(sharer_user_id, share_request_id)` 唯一；
- 时间列。

标题、简介、封面放在 characters 行的 `name` / `description` / `avatar_url`。

这些都要同步更新：

- `registry.yaml`：新增 6 个对象，`user_personas`、`user_character_preferences` 的说明一并改；
- `user_marks` 的 key 清单；
- `wallet_ledger` 的入账类型清单。

## 3. 关键流程

### 3.1 发布：`app_core.publish_continuation(...)`

后端先解析分享者的名字列表，按「故事名 > TG 名 > TG 用户名」去重，再筛掉三种：少于 2 个字的、等于底卡角色名的、含引号或反斜杠的。然后整单交给一个函数，一个事务内完成：

1. 校验，不满足就拒绝：
   - 会话属于本人、没删、不是试聊；
   - 底卡可发现（D2）；
   - 总轮数 ≥ 40；
   - 如果是接手来的，自己的轮数 ≥ 100；
   - 公开轮数是 1、4 或 6；
   - 封面是本人的封面素材；
   - 最后一轮已经回完，没回完返回 `CONTINUATION_LAST_TURN_INCOMPLETE`；
   - 同一幂等键重放时直接返回已有结果。
2. 「总轮数」用新的只读函数 `experience.session_story_turns(session_id)` 算：
   - 沿分支链累加偏移，和 `get_chat_status` 的血缘递归同一套写法；
   - 一直追到种子会话时，再加上该续章的 `story_turns − 种子轮数`；
   - 同时返回「接手后自己聊的轮数」。
3. 插入 characters 行：名字是标题，描述是简介，头像是封面，`creator` 写分享者昵称。listing 由触发器建成未上架。
4. 建续章自己的版本，`audience='published'`、`source_revision=1`：
   - 会话绑过版本（创作卡）：照抄那个版本的 `runtime`；
   - 没绑（官方卡）：按 `bind_creator_character_version` 同口径，从 characters 读运行内容，带上状态栏模板和回复要求。
   - 作者本人分享自己卡的会话时，会话绑的可能是没过审的草稿版本：改抄**已审核发布的那个版本**，不把草稿带出去。
   - 续章的运行内容不带开场白，接手者直接从公开的那几轮接上。
5. 写快照：
   - 长期记忆：取最新一版（覆盖到最新一轮之前的），去掉 (T编号)；
   - 原文：压缩点之后的轮次，**至少取最后 6 轮**（保证公开的那几轮都在），最多 500 轮；内容用改过之后的（叠加 `chat_message_overrides`）；
   - `get_chat_status` 的状态正文；
   - `get_chat_memory` 的记忆栏。
   - 所有正文、jsonb 文本、设定原文都按名字列表做字面替换，长名字先换。
6. 写 `character_continuations`。

### 3.2 接手：`experience.fork_continuation(p_user_id, p_character_id, p_request_id)`

一个事务完成：

1. 加锁：按用户的 advisory lock，和开分支用同一个命名空间、同一个限流（每分钟 10 次）。
2. 校验：续章可发现；本人是分享者的话，续章没被下架就行。
3. 建种子会话（接手者、续章、绑续章版本），写入 `continuation_seed_sessions`，`hidden_through_turn` = 种子轮数 − 公开轮数。
4. 把快照轮次插成种子的 `chat_history`：
   - `status='success'`、`revision=1`；
   - 没有计费和调用记录；
   - 绑版本的触发器因为已经绑过会直接跳过。
5. 种子里写长期记忆 v1（覆盖到第 0 轮），以及一条状态快照、一条记忆栏快照。锚点按总轮数换算到种子轮次；落在原文范围之前的，锚在第 1 轮。
6. 调用 `fork_chat_session`，从种子最后一轮开出可见会话，再把标题改成续章标题。
7. 发授权（已有就跳过）。
8. 接手者在这张续章上还没有设定行（D5 第二次接手时保留原来的）的话，写一行：
   - 补充设定、状态栏、记忆栏要求、作者回复要求开关：分享者带了就用分享者的，否则用接手者自己在底卡上的；
   - 人设：分享者带了，就给接手者建一个只属于这张续章的人设（同一张续章复用同一个）；没带就用接手者在底卡上的选择。
9. 返回可见会话。前端跳到 `/chat/:续章id?session=…`。

开销：一次接手 = 1 个种子 + ≤500 行 history（通常是压缩点之后的几十轮）+ 1 个分支，都在一个 5 秒语句超时内。

### 3.3 隐藏的轮次

- 判定：会话的卡是续章时，继承来的某一行 `h`，如果它的原行属于某个种子会话、且原行轮次 ≤ 该种子的 `hidden_through_turn`，就是隐藏轮。
- 改动点都在 `ConversationHistoryRepository`（chat_history 唯一读写入口）：
  - 显示列表：跳过隐藏轮；
  - `rich_reply_metadata` 里的隐藏轮原文同样遮掉；
  - 改写或删除消息、从某条消息开分支：遇到隐藏轮返回 409 `TURN_HIDDEN`；
  - 入模读取不变，AI 看得到全部前情。
- 普通卡会话不走这段判定，没有额外开销。

### 3.4 汇总里排除种子会话

和 `creator_test` 一样加 `NOT EXISTS (… continuation_seed_sessions …)`，要改的地方：

- 数据库函数：`list_chat_session_groups`、`chat_folder_summary`；
- 后端：`ChatSessionRepository` 的列表和「复用空会话」查询，`ranking-stats`、`quality-stats-v2`（2 处）、`deep-experience-stats`、`free-zone/repository`（及首 5 轮实验的计数）。

实现时用 `rg "creator_test"` 逐处核对，漏一处就是统计偏差。

客服平台如果直读会话，会看到种子会话。它属于接手者的数据，可以接受；在 PR 里说明。

**续章上的聊天不算进底卡的热度**（用户 12-22 定）：大厅排名、质量统计都按会话所在的卡统计，续章的数据留在续章自己名下，不合并到底卡。底卡作者的 40% 收入和创作数据里的收益照算，因为奖励规则里记的是底卡 id。

### 3.5 15% 奖励

- 后端改 `getCharacterCreator`：卡是续章时，在同一次 Prisma 查询里带出续章行，返回底卡作者和分享者。由此：
  - `creator_reward` 写底卡的 id 和作者；
  - 底卡作者自用 6 折照常（D8）；
  - 付款人不是分享者、且分享者还在时，加 `continuation_share_reward`：`{continuation_character_id, sharer_user_id, rate: 0.15, wallet: 'bonus', policy_version: 1}`。
  - `readShareRewardSnapshot` 严格校验，格式不对就抛错（同 40%）。`sync-charge-recovery.ts` 也要带上这个键。
- 数据库：`billing.grant_continuation_share_reward(p_charge)` 照抄 40% 的逻辑：
  - 剔除来自分成池的部分；
  - 按扣费去重；
  - 抵消债务；
  - 通过 `grant_bonus_credits` 入账，入账类型 `continuation_share_reward`，计入分成池；
  - 写 `continuation_share_rewards`，`reward_rate` 固定 0.15。
- 冲回：`reverse_continuation_share_reward`，照抄 40% 的冲回。
- 挂点：按锚点打补丁，在 `charge_llm_usage` 的 `PERFORM billing.grant_character_creator_reward(v_charge);` 之后、`refund_llm_usage_charge` 的冲回之后各加一行，替换后核对 md5。
- 只分一层是自然成立的：奖励只看会话所在的那张续章是谁分享的。语音、图片不经过这两个函数，所以不算，口径和 40% 一致。

### 3.6 「TA 还这样玩」和文风偏好多套

- 点一项：`POST /api/continuations/:id/adopt { key }`，后端从续章的 `settings_snapshot` 取值，写进全局设置：
  - 回复风格：只写内置标签；
  - 长度、剧情模式、人称：直接写；
  - 文风偏好：新建一套并切过去。
- 返回修改前的值。前端在本次页面里留着这个值，「再点换回」用现有设置接口写回。离开页面后这张卡只用来「用上」，要改回去在「自定义」里改。
- 多套：新表 `user_prose_presets`，每人最多 10 套、同时只用一套（部分唯一索引），名字 ≤ 20 字。
  - 迁移时把现有非空的文风偏好回填成一套「我的」，并设为生效。
  - 现有保存文风偏好的接口改走 `save_prose_preset`：同事务更新生效那套和 `pref_custom_instructions`。
- 分享者的文风偏好 + 开着的自建标签原文，在发布时合并成一段。最长可能 2000 + 5×300 字，实际上限定为 **2500**（`user_prose_presets` 的 CHECK），超出的部分在发布时截断。生成链路只是读这一列，不受影响。

### 3.7 人设

- `user_personas.scoped_character_id`：为空表示在人设库里，有值表示只属于那张卡。
  - 人设库列表、上限只数为空的那些；
  - `(user_id, scoped_character_id)` 唯一；
  - 上限 10 → 50。
- 「存进人设库」= 检查上限后把 `scoped_character_id` 清空，设定行里的 `persona_id` 不用动。
- 生成链路照常读 `persona_id`，不改。

### 3.8 可见性与生命周期

| 情形                 | 新接手 | 已接手的继续聊           | 列表、搜索、详情         |
| :------------------- | :----- | :----------------------- | :----------------------- |
| 公开                 | 可以   | 可以                     | 显示                     |
| 撤回                 | 不行   | 可以（有授权）           | 隐藏；分享者自己能看到   |
| 运营下架             | 不行   | **不行**（与卡下架一致） | 隐藏                     |
| 底卡私密、下架、删除 | 不行   | 可以（D9）               | 隐藏；底卡恢复后重新显示 |
| 分享者注销           | 不行   | 可以                     | 隐藏；快照随账号删除     |

运营下架：admin-cli `admin continuation takedown|restore <id>` → `GET/POST /api/admin/continuations/:id[/status]` → `app_core.set_continuation_status`。`coverage.ts` 只登记运营网页的页面，这里没有新增页面，不用登记。恢复默认回到公开；分享者下架前自己撤回过的，用 `--withdrawn` 恢复，不替 TA 重新公开。

### 3.9 展示与接口（契约先进 `packages/shared/src/api/*`）

| 位置           | 接口                                                                                                                                                                | 说明                                                                                        |
| :------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------ |
| 聊天页         | `GET /api/v1/conversations/:id` 和 `POST /api/v1/conversations` 加 `continuation_share: { story_turns, own_turns, can_share, reason, remaining_turns, show_badge }` | 不多发请求；新建会话也带，否则图标要等第一轮发完才出现                                      |
| 分享抽屉       | `GET /api/v1/conversations/:id/continuation-preview`、`POST …/continuations`                                                                                        | 预览给分享者自己的设定原文和名字（`sharer_names`，预览里标虚线）；发布带幂等键，错误码见 §4 |
| 角标           | `POST /api/continuations/badge-tap`，计数在 `user_marks` 的 `continuation_share.badge_tap`                                                                          | 3 次后不显示                                                                                |
| 底卡详情那一排 | `GET /api/characters/:id/continuations?sort=hot\|new&limit=`                                                                                                        | 详情先出，这一排后加载；hot = 授权人数，不返回人数                                          |
| 续章详情       | `GET /api/characters/:id` 对续章返回 `continuation_detail` 块（分享者本人带 `is_owner`，不出举报）                                                                  | 底卡、分享者、总轮数、公开轮次、记忆、状态、设定列表、推荐模型                              |
| 接手           | `POST /api/v1/conversations`（卡是续章时）                                                                                                                          | 不单开接口，和角色卡「开始对话」同一条路；游客 403 `ACCOUNT_REQUIRED`                       |
| 采用玩法       | `POST /api/continuations/:id/adopt`                                                                                                                                 | —                                                                                           |
| 作者空间       | `GET /api/creators/:id/continuations`                                                                                                                               | 单独一栏、单独分页，不改原来的作品列表                                                      |
| 搜索           | `GET /api/continuations?q=`                                                                                                                                         | 角色卡本来就在前端本地匹配，续章走服务端，前端拼在后面并筛选                                |
| 收藏           | `GET /api/favorites` 含续章                                                                                                                                         | —                                                                                           |
| 我的创作       | `GET /api/creator/continuations`，带收益、接手人数（只给本人）                                                                                                      | 管理：`PATCH /api/creator/continuations/:id`、`POST …/withdraw`、`…/republish`              |
| 创作数据       | 收益加上 `continuation_share_rewards`                                                                                                                               | —                                                                                           |
| 消费明细       | 入账类型 `continuation_share_reward` 显示「续章奖励」                                                                                                               | 客服平台按类型显示的话需补名字                                                              |
| 文风偏好       | `GET/POST/PATCH/DELETE /api/v1/prose-presets`、`POST …/activate`                                                                                                    | 每套 ≤2500 字                                                                               |
| 链接           | Telegram `startapp=ct_<id>`；网页和安卓 `/characters?continuation=<id>`                                                                                             | 都在大厅打开详情                                                                            |
| 人设           | `POST /api/personas/:id/promote`                                                                                                                                    | —                                                                                           |

前端：

- 聊天页 `chat-top-bar.tsx`：加分享图标和角标；新增分享抽屉。
- 卡详情 `character-detail-sheet.tsx`：加「玩家的续章」一排；续章用同一个抽屉，换介绍内容和底部按钮（D4）。
- 聊天页：加「TA 还这样玩」卡。
- 工具箱人设卡：加只属于本卡的人设和「存进人设库」。
- 自定义抽屉：文风偏好多套。
- 创作页：`created-characters.tsx` 加筛选、续章格子、管理菜单；`creation-hub` 创作权益加一条。
- `creators/[id]`、收藏、搜索结果：加续章标记。
- 对话列表按卡分组，续章自动单列（D3），不用改。
- 续章聊天页顶部标题和封面读卡行，不读版本里的展示信息，保证分享者改了标题能跟上。
- 分享抽屉、提示从顶栏里弹出时用 portal 挂到 body：顶栏有背景模糊，里面的 fixed 只相对顶栏定位。
- 续章详情不放大封面和标签，打开就是「基于 xx · 第 N 轮」和前情；大图点头像看。

## 4. 可靠性

- **事务和幂等**：发布、接手各是一个数据库函数一个事务，各带幂等键，重放返回同一结果。奖励按扣费 id 去重，冲回按扣费 id 只做一次。
- **超时**：
  - 发布、接手函数 `statement_timeout 5s`、`lock_timeout 3s`；
  - 后端调用 `AbortSignal.timeout(8s)`，不自动重试，前端带同一个幂等键手动重试；
  - 读接口沿用现有 5s。
- **并发**：
  - 接手：同用户 advisory lock；
  - 发布：同会话加行锁；
  - 改续章状态：锁续章行；
  - 奖励发放：在扣费事务里锁余额行，和 40% 一样。
- **错误码**（业务拒绝都是 4xx，数据库异常是 503，路由层不吞 5xx）：
  - `CONTINUATION_TURNS_NOT_ENOUGH`（带还差几轮）
  - `CONTINUATION_OWN_TURNS_NOT_ENOUGH`
  - `CONTINUATION_CARD_NOT_PUBLIC`
  - `CONTINUATION_TEST_SESSION`
  - `CONTINUATION_COVER_REQUIRED`
  - `CONTINUATION_UNAVAILABLE`
  - `TURN_HIDDEN`
  - `RATE_LIMITED`
  - `PERSONA_LIMIT`
  - `PROSE_PRESET_LIMIT`
- **容量**：
  - 一份快照 ≤ 500 轮 + 记忆 20000 字；
  - 一次接手复制同样规模；
  - 生产现有最长会话的压缩点之后通常不超过 100 轮，实际远小于上限（实现时用只读 SQL 抽样核实）。
- **生成链路的开销**：
  - 每轮多的只是 `getCharacterCreator` 同一个查询里多带一个关系，以及 `can_use_character` 多一个按主键的左连接；
  - 设定在接手时已经写好，`get_character_prompt_settings` 不改。
  - 发布前后要核对首字 P95 不变。
- **降级**：
  - `chat.continuation_share` 关掉后，分享入口、卡详情那一排、搜索和收藏里的续章都隐藏；
  - 已接手的会话照常聊，奖励照常发。

## 5. 最小充分（拒绝的方案）

- **续章单独建实体表，不进 characters**：收藏、点赞、评论、举报、按卡设定、路由、对话分组都得改成多态。工作量大，而且和「同等身份」的要求相反。
- **接手者直接引用分享者的原轮次**（跨用户分支）：要改热视图 `session_chat_history` 的连接条件；分享者注销会被引用卡住；名字也没法替换。
- **快照放新表，视图加第三段读它**：状态栏、记忆栏快照的锚点外键指向 chat_history，读不到新表的轮次，要连带改两个读取函数和锚点逻辑。
- **把复制的轮次直接写进可见会话**：统计只能按会话排除，做不到按行排除，会把复制的轮次算成接手者的活跃。
- **在 chat_sessions 上加列标记种子**：旁表就够了，读者都是 `NOT EXISTS` 写法；不往会话表追加列。
- **生成链路按「续章 → 分享者 → 接手者底卡」逐级回落读设定**：每轮多读、多分支。接手时一次写好，更简单。
- **文风偏好换成生成链路直接读多套表**：要改生成链路和缓存。保留 `pref_custom_instructions` 作为生效文本，零改动。

## 6. 演进与恢复

迁移拆成 3 个文件，一次执行一个，都只加不删：

1. `2026122x_continuations_app_core.sql`：
   - 新表 `character_continuations`；
   - `user_personas.scoped_character_id`，上限改 50；
   - 新表 `user_prose_presets`，回填，放宽长度约束；
   - `can_use_character` / `can_discover_character` 加续章分支；
   - 新函数 `publish_continuation`、`set_continuation_status`，以及文风偏好、人设系列函数。
2. `2026122x_continuations_experience.sql`：
   - 快照两张表、种子旁表；
   - `fork_continuation`、`session_story_turns`；
   - `list_chat_session_groups`、`chat_folder_summary` 排除种子（按锚点打补丁）。
3. `2026122x_continuations_billing.sql`：
   - 奖励表、发放和冲回函数；
   - `grant_bonus_credits` 入账类型；
   - `charge_llm_usage`、`refund_llm_usage_charge` 两处补丁。

要点：

- 每个文件都有前置守卫和锚点核对，形状不对就整份回滚。
- 旧后端不受影响：没有续章行时，新分支不会触发；`can_use` 对现有卡的结果逐行比对一致。

发布顺序：

1. TEST 依次执行 3 个迁移；
2. Railway development 实测真实链路：发布 → 接手 → 生成扣费 → 15% 到账 → 退款冲回 → 对账；
3. 前端预览验收；
4. 生产迁移；
5. 后端；
6. 前端。

停止条件：

- 奖励对账不平；
- 有隐藏轮被显示出来；
- 首字 P95 明显上升；
- 统计里混进种子会话。

出现任何一条，就关 `chat.continuation_share`，然后 forward-fix。已发的奖励不回收，按对账结果人工处理。

回滚：

- 前端先关入口；后端回退到旧版本后，续章会话打不开（旧后端不认续章）。
- 所以**以 forward-fix 为主**，不 DROP 已有快照和奖励事实。

## 7. 日志

- 事件 `continuation.operation`：
  - `action`：publish / fork / adopt / withdraw / republish / edit / takedown / promote_persona / prose_preset；
  - 其他字段：`status`、`duration_ms`、`continuation_id`、`base_character_id`、`exposed_turns`、`story_turns`、`public_error_code`。
- 业务拒绝记 info；故障记 error `{ err }`。
- 不记正文、名字、设定原文。
- 奖励在数据库内完成，靠对账核对，不加 pino。
- 不新增告警。

## 8. 性能 P95

接口基线：生产最近 7 天，`st_http_server_duration_seconds`，所有平台合在一起，因为指标没有平台标签。

| 接口                                                |    基线 |                目标 |
| :-------------------------------------------------- | ------: | ------------------: |
| `GET /api/characters/:id`                           |  239 ms |            ≤ 300 ms |
| `GET /api/characters`（含搜索）                     |  444 ms |            ≤ 500 ms |
| `GET /api/creators/:id/characters`                  |  199 ms |            ≤ 300 ms |
| `GET /api/favorites`                                |  234 ms |            ≤ 300 ms |
| `GET /api/creator/characters`                       |  320 ms |            ≤ 400 ms |
| `GET /api/v1/conversations/:id`                     |  177 ms |            ≤ 250 ms |
| `POST /api/v1/conversations/:id/branch`（接手对照） |  241 ms |      接手 ≤ 1500 ms |
| 发布（新）                                          |       — |           ≤ 2000 ms |
| `GET /api/creator/analytics`                        | 2393 ms | 不变差（≤ 2500 ms） |

- 页面加载 P95 分 Android、iOS：本会话连不上 Sentry，基线记 null，发布前补采 `page.ready.duration`（按路由 × 平台）。
- 首字 P95 发布前后同口径对比。

## 9. 验证

- 隔离 PG17 迁移测试：
  - 发布的各项拒绝条件、名字替换（含短名、等于角色名的名字）、幂等；
  - 接手：种子写入、继承、隐藏判定、多层分支后仍隐藏、限流；
  - 奖励：口径、去重、退款冲回、自己接自己、只一层、分成池剔除、对账恒等；
  - `can_use` 对现有卡结果不变；种子不进分组和文件夹。
- 后端：
  - 路由的错误码映射、日志字段；
  - `share_reward` 快照的严格校验；
  - 隐藏轮的读、改、开分支。
- 前端：受影响包的 typecheck / build、`lint:complexity`。
- 建议在 `packages/ui-tests` 加 `@continuation` 场景：分享抽屉、卡详情那一排、续章详情、接手后聊天、TA 还这样玩、文风偏好切换、我的创作管理。复用现有聊天和卡详情的固定场景。
- TEST 真实链路：用 Railway development 完整跑一遍 §6 的第 2 步，然后删掉测试数据。

## 10. 实现时要逐个核对的点

- 读卡内容的地方：状态栏模板、作者回复要求、开场白、角色名。对续章会话都要走会话绑定的版本，不能读 characters 行。
- 状态面板、记忆栏的文本显示要经过 `{{user}}` 替换（前端 markdown 已经做了，状态面板如果不走 markdown 要补）。
- `rg "creator_test"` 列出的所有汇总读者都要加上排除种子。
- `wallet_ledger` 入账类型的约束或清单、消费明细文案、创作数据收益口径，三处一起改。
