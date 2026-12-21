# 设计：作者回复要求与偏好

照 11-19 状态栏 v2（`20261119_status_bar_v2.sql`）的先例：卡内容一列 + 玩家覆盖列 + 原地补创作者函数。

## 1. 数据落位（CONTRACT §3.2）

| 对象                                                                                 | 坐标                                                                                                 | 写入者 / 时机                                                                                                  | 生命周期  | 读者                                                                         |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- | --------- | ---------------------------------------------------------------------------- |
| `app_core.characters.reply_guide text NULL`（≤1200）                                 | app_core × E（卡内容，同 status_bar_detail）                                                         | `mutate_creator_character`（私密发布）/ `review_creator_character`（审核通过），取 `draft_runtime.reply_guide` | 随卡      | `read_character_runtime`、`bind_creator_character_version`（进版本 runtime） |
| `app_core.user_character_preferences.reply_guide_off boolean NOT NULL DEFAULT false` | app_core × S（玩家对卡的选择，同表同性质同写入模块 UserPersonaRepository，和 persona_disabled 同类） | 工具箱开关                                                                                                     | 随用户×卡 | `get_character_prompt_settings`、my-settings GET                             |
| `character_versions.runtime.reply_guide`（jsonb 键）                                 | 既有不可变版本 runtime                                                                               | 绑定版本时                                                                                                     | 随版本    | `read_session_character_runtime`                                             |

玩家不能改作者文本（用户 12-21 定），只存开关：`reply_guide_off` = 这张卡不用。

## 2. 函数改动（migration `20261221_card_reply_guide.sql`）

- 照 status_bar_v2 的做法读现行定义、只替换恰好一处，对不上就拒绝；已含 `reply_guide` 的跳过（可重跑）。生产现行锚点已用只读 `pg_get_functiondef` 核对（各 1 处）：
  - mutate：`status_bar_detail=r.draft_runtime->'status_bar',` 后加 `reply_guide=r.draft_runtime->>'reply_guide',`
  - review：`status_bar_detail=runtime->'status_bar',` 后加 `reply_guide=runtime->>'reply_guide',`
  - read_character_runtime / bind_creator_character_version：`'status_bar',c.status_bar_detail)` → 加 `,'reply_guide',c.reply_guide`
- 作者本人：两个函数都 `||cr.draft_runtime`，草稿里的 reply_guide 自动覆盖；试聊快照由后端 `creatorRuntime(draft)` 传入，同样带上。
- `get_character_prompt_settings`：返回列变化不能 CREATE OR REPLACE，事务内 DROP + CREATE，多返回 `reply_guide_off boolean`；权限照旧只给 service_role。老后端 `select *` 多两列无影响。

## 3. 后端

- `creatorRuntime(draft)`：`reply_guide: draft.replyGuide?.trim() || null`。
- 生成：`CharacterCardRow.reply_guide`、`EngineCharacter.reply_guide`；`EngineUserSettings.replyGuideOff`（试聊不带玩家设定 → 恒为开）。
- 纯函数 `resolveCardReplyGuide(card, off)` → `{ text, state: none|on|off }`：卡上空 → none；off → off；否则 on。
- `renderPlatformInstructions` 多一个参数，`{{USER_CUSTOM_INSTRUCTIONS}}` 与 `{{CARD_REPLY_GUIDE}}` **一次正则同时替换**，两段自由文本互不展开；空渲染「暂无」；闭合标签 `</card_reply_guide>` 中和。
- my-settings：GET 多返回 `reply_guide: { author, off } | null`（作者没写为 null；author 经 `read_character_runtime(...)->>'reply_guide'` 取，作者本人看到草稿，卡不可用时为 null）；PUT 接受 `reply_guide_off?: boolean`，只写传入的列。

## 4. 前端

- 建卡页：`character-editor-reply-guide.tsx`（新文件），草稿 `replyGuide` 进本地草稿清洗。
- 工具箱：`chat-reply-guide-module.tsx`（新文件），复用 `ModuleCard`，新增色调 `guide`（token `--guide` 白天/夜间两值）；作者没写返回 null。开关乐观更新，走同一个 my-settings PUT，失败回滚并提示。

## 5. 主体模板

代码上线后经 admin CLI 发 v30：优先级行插入「本卡回复要求」，在第三层（共同底线与剧情模式）之后新增「第四层：本卡回复要求」，原回复风格/默认规范顺延为第五/六层。占位 `{{CARD_REPLY_GUIDE}}` 放 `<card_reply_guide>` 标签里。没有占位的旧模板不注入（代码先发安全）。

## 6. 拒绝的方案

- 单独新接口/新表：与补充设定同一张用户×卡偏好表、同一个 my-settings 接口即可。
- 玩家在作者没写时自己写：用户否决（要素太多）。
- 玩家改写作者文本（交互稿丙）：用户 12-21 否决，不满意直接关掉。
- 把作者要求塞进角色卡 system 首条：达不到「每轮左右」的目的。

## 7. 可靠性

- 生成链路不新增查询：卡 runtime 与 prompt settings 原本就各读一次，只多返回列。
- my-settings GET 多一次只取一列的函数调用，与原两次读取并行；失败按原 GET 失败处理（作者不可用 P0404 → null）。
- PUT 幂等（upsert 只写传入列）；并发写同一用户×卡以最后一次为准，和补充设定一致。
- 回滚：回退前后端即可；模板回滚到 v29。列与函数保留无害。
