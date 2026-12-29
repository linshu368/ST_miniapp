# 对话链路细节

> 本文只写现状，是 [架构说明](../ARCHITECTURE.md) 的业务细节部分；改到这块时再读。历史做法查 git 历史。

## 取消与请求关联

取消契约为 `{ assistant_message_id: string, reason?: user_stop | first_token_timeout }` → `{ message: ChatMessage }`（统一 envelope），只允许本人会话内对应当前回复。取消CAS RPC先按服务端请求政策和截止事实设置 `streaming.llm_finish_reason=user_cancelled|timeout|cancelled`，正常完成只能在没有取消标记时抢占终态；取消确认后为 `stream_interrupted`，已有正文保留，计费回捞不得覆盖业务原因；新主动停止沿用原报价，旧取消/系统失败免扣。取消接口有限等待；暂未确认不释放 UI 占用，允许重试。活跃生成整体截止 110 秒，预留清理余量；详情查询与开轮前按 120 秒回收残留生成并释放对应额度预留；开轮 RPC 传入较长陈旧阈值，防止历史 guard 绕过额度释放；不会把旧请求成功结果覆盖到新 revision。

新客户端 send/regenerate 携带可选 `request_id` UUID，后端将其作为辅助属性保留在 `chat_history.history` 首条快照记录，`ChatMessage.request_id` 可选公开给客户端。它只关联本次取消，不是计费或生成幂等键；上游 prompt 不包含该属性。首字前发现 ID 必须同时匹配 request_id/turn_index/revision，防止多端并发误取消；旧客户端/旧记录兼容。

前端 8 秒提示与真正终止分开；SSE 读流有客户端期限，取消/详情请求有超时。最新失败或取消回复下提供“重新生成”，复用数据库的 user_input；请求身份隔离保证切会话、取消后旧 delta/done/finally 不影响新回复。

## Prompt 组装（`features/engine`）

v1 是旧 bot `SimplePromptEngine` 的忠实移植，最终形状：

```
[system: 角色卡 system_prompt] + 历史（含虚拟 turn 0 开场白） + [user: 平台规则 + 本轮输入]
```

- **上下文长度与会话长期记忆（20261110，取代 077 按轮数泄洪）**：窗口按"正文字数"（用户输入 + 回复正文，去掉富回复尾部与空白）计量。超过高水位 U 时从窗口起点按完整轮次移除，退到低水位 L 以下；最近保底轮数（≥ 11，大于用户可编辑的最近 10 轮）永不移除；保底之外可移除轮数不足时不截断并记 `floor_binding`。窗口决策在 Backend（`features/story-memory/window-plan.ts`），起点仍持久化在 `chat_sessions.context_window_start_turn`、只增不减，由 `advance_story_memory_window` CAS 前移并在同一事务里提高 `experience.story_memory_jobs.target_end`。进程内 worker（`features/story-memory/worker.ts`，10 秒一轮，SKIP LOCKED + 15 分钟租约）把目标范围分块交给压缩模型（默认取生产兜底模型参数 `deepseek/deepseek-v4.1-flash-1017` + Together/crusoe，可单独配置，经 `features/generation/story-memory-compress.ts`），代码校验后逐块写入 `experience.story_memories` 新版本（全部保留）；失败按 2·2^(n-1) 分钟退避，连续 5 次后 failed、下次截断复活，连续 3 次失败发 Sentry 告警。采用"先压缩、后截断"：超过 U 时先请求压缩到目标轮次、窗口不动，记忆覆盖后的下一轮窗口前移与新记忆同时生效（prompt 前缀每周期只变一次、无空窗）；记忆至少覆盖计划移出字数的一半才前移，只多覆盖一两轮时不先小移，前移时也不为等待期间新增的一两轮补压（留到下个周期），等待中超过 U + (U-L)/2 才强制前移。生成时最新版本去掉 (T编号)、加一句边界说明，作为紧跟角色卡的独立 system 消息（不并入角色卡、不伪造对话轮次）；压缩输入只含旧档案、新章节与只读近期对话，不含角色卡与开场白；读取在准备阶段并行发出，用到时最多再等 50ms。参数与压缩 prompt 是运营 managed config（`story_memory_config` / `story_memory_prompt`），总开关关闭时停止生成与注入、截断照常。回放：`pnpm --filter @miniapp/backend story-memory:replay -- --session <id>`；迁移验收：`bash scripts/test-story-memory-migration.sh`。设计见 `.trellis/tasks/11-10-session-memory/`。

- **历史分支**：`POST /api/v1/conversations/:id/branch` 以完成回复为锚点，继承范围由 20261110 重写：取源会话中覆盖终点早于锚点的最新记忆版本，复制为分支 version 1（covered_end=0，去掉 T 标注），再继承其后到锚点的原文（最多 500 轮）并重新编号；没有记忆时从第 1 轮继承。`experience.chat_branch_turns` 固定引用实际 history ID，分支再分支同样展开为实际 ID；来源后续生成、重生成或软删除不改动已继承上下文。消息与上下文读取 `session_chat_history`，本分支新 revision 覆盖继承轮；计费、生成和分析继续读取原事实表，不把继承记录计作新生成。用户范围的事务 advisory lock、唯一请求键与单事务负责幂等/限速，来源会话仍验证所属用户。之后两个会话的窗口与记忆各自演进。继承媒体不复制，不带原请求关联 ID；新回复正常支持媒体。验收与边界见 `.trellis/tasks/10-29-conversation-branches/`。
- **不消费预设**：ST 酒馆格式的 `platform_presets` 已随 088 整体删除（数据留档在库外）。自建预设格式尚未设计。
- **不注入 `first_mes`**：开场白由编排层放进 history，引擎再注入会每轮重复一条。
- **不做酒馆语义适配**：宏、世界书、正则、卡内嵌资源一律不支持，表现质量由 system prompt 与组装逻辑承担。
- 角色卡只取 `system_prompt`；`description` / `personality` / `scenario` / `mes_example` / `post_history_instructions` 已在接缝里占位但 v1 不进 prompt。

平台规则来自 `app_core.runtime_config` 五个 key，5 分钟 TTL 缓存、按 `version` 判活，缺失或格式损坏时逐 key 降级到内置兜底并打 `degraded` 标记。主体、三个富回复槽位和字数档位均可在 Admin 运营配置里编辑发布：

| key                     | 内容                                                                                                                                                                                              |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `system_instructions`   | 平台规则模板，必须包含 `{{CHOICE_RULES}}` / `{{WORD_COUNT}}` / `{{USER_CUSTOM_INSTRUCTIONS}}`；正文模型只写剧情正文和选项（状态栏、记忆栏由独立模型记录）；富回复机器协议来自 shared 的唯一事实源 |
| `choice_rules`          | 选项槽位的 full / concise / off 文案；`on_first_two_turns` 是兼容字段名，不代表当前固定两轮计数                                                                                                   |
| `pref_word_count_tiers` | 字数档位表（076 起可增删档位；`pref_word_count` 未选时跟随平台 default_tier）                                                                                                                     |

三个槽位的开关是用户级偏好，模式选择是会话级事实并随 revision 持久化在 `experience.chat_history`。每个会话第 1～3 个逻辑轮使用 full；第 4 轮起仅当上一逻辑轮最新 revision 的 `rich_reply_metadata.rich_reply_result` 为 `exact` 时使用 concise，`recovered`、`failed` 或缺失时恢复 full。关闭槽位使用 off。重生成根据被替换 revision 的诊断重新选择模式，而不是消费用户级计数；旧 `*_full_rules_remaining` 字段仅保留作应用回滚兼容。

回复风格目录独立存储在 `runtime_config.reply_style_options`，不属于上述模型平台规则。Admin“平台规则 → 回复风格”管理名称、说明、运营自填标记/文本、顺序和启停，沿用草稿/发布/历史/回滚。generation-config API仅公开已发布启用项的id/name/description；私有marker/rules不下发给前端。生成时引擎随平台规则一起读取该目录（同一版本缓存）：用户开启且启用的风格，rules 替换主体模板里对应 marker；其余 marker 清空，不把占位符原样发给模型；开启了但 marker 不在模板里的，rules 追加在模板末尾。风格按生成时的用户偏好取值，重生成用当前开关。用户选择存为 `miniapp_user_settings.pref_reply_styles` JSONB，专用service_role invoker RPC按id原子合并，前端同样按id乐观确认/回滚。空目录隐藏用户界面区域，新项目默认关闭。

剧情模式目录存储在 `runtime_config.drive_mode_options`（shared `DriveModesConfigSchema`：1–8 档，每档 id/名称/说明/规则/启停/排序，另有默认档）。主体模板用 `{{DRIVE_RULES}}` 标出注入位置，引擎按用户 `miniapp_user_settings.pref_drive_mode` 取档（未选、停用、未知 id 回落默认档），模型每次只看到一档；目录缺失或损坏时注入 shared `FALLBACK_DRIVE_RULES`（等同上线前的防抢话）。模式已配置而模板缺占位符时记 `engine.drive_slot_missing` 并置 degraded。替换顺序：回复风格 marker → `{{DRIVE_RULES}}` → 固定占位符 → 用户手写偏好。generation-config API 只公开启用档位的 id/名称/说明；PATCH 只接受启用档位。每轮实际档位写入 `experience.chat_history.rich_reply_metadata.drive_mode`。

叙述人称目录存储在 `runtime_config.narrative_person_config`（shared `NarrativePersonConfigSchema`：1–4 项，每项 id/按钮名/规则/末尾提醒/启停/排序，**没有默认项**）。用户在回复偏好里可选第一或第三人称，也可都不选；选择存 `app_core.user_preferences.pref_narrative_person`。主体模板用 `{{PERSON_RULES}}`、`{{PERSON_REMINDER}}` 标出位置；没选、所选已停用或目录缺失/损坏时两处都替换为空（与上线前一致）。选了而模板缺 `{{PERSON_RULES}}` 时规则追加到平台规则末尾并记 `engine.person_slot_missing`；目录损坏记 `engine.narrative_person_degraded`。替换顺序：回复风格 marker → `{{DRIVE_RULES}}` → 人称两处 → 固定占位符 → 用户手写偏好。每轮人称只记在 `conversation.instruction_slots.resolved.narrativePerson` 日志里。

用户自己加的回复风格存 `app_core.user_reply_styles`（每人最多 5 个在用，`app_core.create_user_reply_style` 按人加锁判上限，超限 SQLSTATE `P0409` → 409；删除只打 `deleted_at`，不再显示、不喂模型、不占名额）。接口 `POST/PATCH/DELETE /api/v1/custom-reply-styles` 需登录；列表随 generation-config 的 `config.custom_reply_styles` 下发。每轮准备阶段与偏好并行读取；开着的标签只把**具体要求原文**拼进 `{{USER_CUSTOM_INSTRUCTIONS}}`（文风偏好在前，按创建先后换行追加），标签名不喂；全部为空时仍是「暂无」。与预设风格的区别：预设风格的说明只给用户看，喂给模型的是运营配置的 marker/rules。每轮开着几个记在 `conversation.instruction_slots.resolved.customReplyStyles`。

故事里的 `{{user}}`（生成、长期记忆压缩、会话详情/列表/新建/分支的占位替换、前端 markdown 兜底）统一按 **`user_preferences.pref_story_name`（回复偏好里的「名字」，全局） > TG first_name > TG username > 「你」** 解析（`resolveStoryName` / `getStoryName`）。「我的」页公开昵称 `users.display_name` 同时是作者署名，不再进入故事。迁移 `20261202_narrative_person.sql` 把昵称与 TG 名不同的用户的昵称回填为故事名字，保持其称呼不变。

## 高级卡的对话（`features/advanced-chat`）

高级卡不走上面的组装。`generate.ts` 按 `card_format` 选提示词来源：简洁卡 `simple-prompt.ts`，高级卡 `advanced-chat/prompt-source.ts`（拼装器在 `packages/shared/src/advanced-card/`）。准入、扣费、首字兜底、断流恢复和收口是同一套。

- 只发作者写的内容、玩家给这段对话的设定、历史原话和会话长期记忆；不加平台规则、人设、状态栏，也不做选项格式检查和回复改写。
- 会话长期记忆与简洁卡是同一套，有三处不同：窗口按整条回复计字（HTML 也算）；固定保底 11 轮；整理前先套作者的文本规则、只留看得见的字，称呼玩家为「玩家」。玩家没有相关设置。
- 作者自己聊用当前草稿，其他玩家用发布时的版本；第一条消息时绑定，之后不变。
- 继续剧情：玩家的话存空串（只有高级卡允许）。续写：写成同一轮的新版本，开始时先把原文存进去，中断或失败都不会丢。
- 模型参数按「这段对话 → 玩家全局 → 作者」取第一个调过的，都没调就不传；换到兜底模型时不带。
- 作者写的正则限时执行（单条 50ms、每轮合计 200ms），超时只跳过那一条；页面上放在 Web Worker 里跑，同样会中断。
- 页面在 `components/advanced-chat`，作者的 CSS 和网页脚本的隔离方式见 [前端规则](../../.trellis/spec/frontend/app/frontend-rules.md)。
- 拼装规则最初对照春水实测，比对脚本 `pnpm check:chunshui-parity` 只提醒，不阻断合并。

## AI 回复后处理与展示

后处理不改变模型输入、生成计费或原始回复正文。模型输出协议以 `packages/shared/src/rich-reply-protocol.ts` 为唯一版本化事实源：固定 choices/status/memory 与中文引号对白先由 shared 解析为可信结构化 slot；原始回复不回写，已识别的畸形模块安全降级，边界不明确时保留原文；运营规则只处理其余文本。Admin 编辑的是版本化 source；Backend 发布时在可终止 Worker 中编译，并把 source 与 compiled artifact 原子写入 `app_core.text_postprocess_versions`。Frontend 与 Admin 的最终展示都复用 `@miniapp/reply-renderer`，renderer 只消费已校验 artifact 和原文，不接触发布 API、数据库或 source compiler。

规则 source 固定 schema/policy version，支持有界正则匹配、可信 capture/slot、受控 HTML AST 和作用域 CSS。HTML 模板不使用正向标签/展示属性枚举，普通语义结构默认可用；脚本、文档级/表单/媒体标签、事件属性、内联样式、外部资源和任意 URL 仍被明确拒绝。单条规则与整条消息都有属性、节点、输出、诊断和执行时限；Worker 超时/不可用、artifact 非法或版本缺失时，消费者展示完整原始 Markdown，不读时编译、不伪造 artifact、不回退到最新版本。

新发送和重生成由 `experience.start_chat_history_*_with_current_postprocess` 在开轮事务内读取正式指针并绑定不可变版本；SSE `start` 与历史 DTO 都携带可选 `postprocess_version`。Frontend 按消息实际版本批量读取快照，流式期间保持安全 Markdown，终态后才挂载 renderer。可信 choice 只允许最新完整 assistant 回复通过正常 `runTurn` 发送纯文本，并以同步锁防双击。

Admin `/api/admin/text-postprocess*` 提供状态/历史、草稿保存/丢弃、发布、回滚和 request lookup。保存不改变正式指针；发布/回滚使用 CAS 与 `request_id`，未知结果先查询权威 outcome。回滚基于目标 source 重新编译并创建新版本，绝不改写旧快照。

可选 `source.rich_reply` 随草稿/发布快照保存，编译成 `artifact.rich_reply_protocol = {version:3, enabled:true, recovery:...}`；无该字段继续编译 v2，既有 v1/v2 解析语义不变。配置包含三模块 EOF 策略、正常/降级标题副标题、协议标签别名与括号对、协议外层代码围栏兼容。v3 允许一个或多个完整有效选项点击，坏项残余仅显示文字；只归一化明确协议标记，slot 坐标始终映射回原文。仅当围栏内容全部为已识别协议模块时去掉围栏，并通过受信 `isolate_block` 恢复段落分隔；一般 Markdown block-context 安全校验不放宽。Backend 诊断使用该回复绑定 artifact 的同份配置，恢复结果不视为 exact。

## 最近十轮消息修订

角色聊天显示与入模统一读取 experience.session_chat_history，其会话级覆盖来自 experience.chat_message_overrides。PATCH /api/v1/conversations/:id/messages/:messageId 用服务端身份和 expected_version 校验，只允许最新逻辑轮号向前十轮的单条编辑/删除；开场白、流式生成中、过期版本拒绝。原 chat_history 继续作为生成与计费事实，分支在创建时复制覆盖快照，删除用无正文占位保留轮号。

## 续章：发布、接手与隐藏轮

玩家把聊满 40 轮的会话发布成一张卡，别人从这里接着玩（迁移 `20261222_continuations_{app_core,experience,billing}.sql`，按这个顺序执行）。

- **一张续章 = 一行 `app_core.characters` + 同主键旁表 `character_continuations`**。标题、简介、封面在卡行；底卡、分享者、公开轮数、总轮数、推荐模型、带上的设定在旁表。续章不进大厅目录、排名和 AI 审核，热度不并进底卡。
- **发布** `app_core.publish_continuation`：一个事务内校验（本人会话、非试聊、底卡可发现、满 40 轮；接手来的会话要自己再聊 100 轮；最后一轮已回完；封面是本人素材）、建卡和已发布版本、写不可变快照。快照含长期记忆、状态栏、记忆栏，以及记忆压缩点之后的原文（至少 6 轮、最多 500 轮）。分享者的名字在数据库里统一换成 `{{user}}`。`(分享者, request_id)` 幂等。
- **接手没有单独接口**：在续章上新建会话（`POST /api/v1/conversations`）就是接手，`createSession` 走 `experience.fork_continuation`。它给接手者建一个隐藏种子会话（`continuation_seed_sessions`），再从种子最后一轮开普通分支，所以记忆、状态、入模都沿用分支机制。续章没有开场白，新建返回的消息就是公开的那几轮。
- **隐藏轮**：`hidden_through_turn` 及以前的轮次只入模，不返回给接手者；改写、删除、从隐藏轮开分支返回 409。`rich_reply_metadata` 里的原文同样遮掉。
- **种子会话不算数**：对话列表、分组、大厅排名、质量统计、深度体验、免费体验计数都用 `NOT EXISTS (continuation_seed_sessions)` 排除。新增按会话统计的查询时，和 `creator_test` 一起排除。
- **分享条件** `continuation_share`（总轮数、自己的轮数、还差几轮、角标）随会话详情首页和新建会话的返回一起给，不多发请求；读失败只是不显示入口。
- **状态**：撤回 = 不能新接手，已接手照常聊；运营下架 = 已接手的也不能聊（`pnpm admin continuation takedown`）；底卡不公开 = 续章隐藏，恢复后重新出现。
- 游客能看详情，接手返回 403 `ACCOUNT_REQUIRED`。

**文风偏好多套**：`app_core.user_prose_presets` 每人最多 10 套、一套生效。生效原文同事务写回 `user_preferences.pref_custom_instructions`，生成链路只读那一列。原来的文风输入框改的就是生效那套。

## 回复点赞与点踩

**回复点赞**：`experience.chat_message_likes(session_id,message_id)` 保存会话主人对固定实际回复版本的点赞，分支不复制，重生成以新history ID独立反馈。`set_chat_message_like` 按归属/完成态验证并与开轮共用会话锁；显式布尔目标可幂等重试，写入不触发聊天统计或计费。角色社交查询通过 `experience.get_character_reply_like_counts` 批量读取角色回复总赞，加上原角色卡直接赞，返回大厅统一累计数量。`session_chat_history` 只末尾追加 `liked`，消息列表选择，模型上下文不选择；不额外为每条消息查询。受限RPC拥有写权，service只可读取新表，浏览器无直接数据库权限。

回复点踩通过独立鉴权接口保存到 `experience.chat_reply_feedback`，空原因可提交，固定回复/编辑版本去重并保留当轮快照。只在面板打开时读取，不进入生成、计费或角色评分链路，无运营页面。迁移顺序、权限和批量分析口径见 [聊天回复反馈](../chat-reply-feedback.md)。

## 首字、兜底与出字后重写

首字前有两道保护，出字后还有一道：

- **首发与兜底竞争**：每轮冻结模型目录里的兜底型号和预算。首发实际派发后达到型号阈值（运营配置，生产目前 2 秒）就启动兜底，首发不停；两路共用一个首字总截止（生产目前 6 秒），谁先出有效正文（或已开启的公开思考）谁赢，败方立即中止，只把已收到的片段作为诊断并入原 attempt，不发给用户、不另计费。首发明确失败只允许一次顺序兜底；同型号不并发重复请求。兜底的供应商偏好来自模型目录 `fallback_provider_routes`（每个兜底型号绑两个供应商，兜底 attempt 带 `order + sort: latency + allow_fallbacks: true`）；没绑时按「模型供应商路由」里该型号自己的规则发，与它作首发时一致。
- **客户端交付口径 `client_committed_v4`**：从提交动作到本轮正文（或已开启的公开思考）首次提交进 React 消息状态，不看滚动或是否在视口。send/regenerate 携带可选 `first_token_measurement`，首份终态不可改写；浏览器把未确认的回执暂存（最多 20 条、24 小时），启动、联网、回到前台时补报。
- **计费**：只消费赢家结果并按原 charge_id 结算一次；系统截止/前台无字超时免扣、免费次数释放；明确的用户主动停止按原报价和权益结算一次；缺报保持 pending，预算 + 15 秒仍缺报按保守免单收口。

首字兜底只管出字前；出字后由 `features/generation/stream-pass.ts` 读流并用我方规则当场判定（不等供应商事后元数据）：出字后连续 `stall_ms` 没有新的可见增量判中断（卡住的当下分不清断了还是慢，按中断处理），流内错误块（如 Surplus `stream_incomplete`）与 `content_filter` / `error` 结束原因收到就当场掐断、不等上游关流；其他非 `stop` 结束原因、无 `[DONE]` 断开等流结束时判，谁先到算谁；已见 `stop` 或 `[DONE]` 只是迟迟不关流的，到 `stall_ms` 按写完处理；正文照常输出，只在前 `check_chars` 字里找运营词池关键词，命中即判拒答并掐断。`stream-recovery.ts` 用首字兜底同一模型与供应商偏好、按原 messages 重写一次（思考参数与显示规则同首发，要显示的思考也算出字；2026-11-27 起，此前固定关思考、只认正文）：兜底第一次出字（思考或正文）前下发 SSE `reset`，客户端清空这条回复已显示的正文与思考，进程内交付缓存同步清空；兜底 `fallback_first_token_ms` 内没出字就放弃且不擦，兜底不再兜底。拒答与内容过滤（含供应商 `content_filter`）一律重写，不做未成年人判断——否则首发会把拒答原话或写了一半的半成品直接交给用户（2026-12-29 定）；兜底接管后仍然拒答或被过滤，就按中断收尾。救回 → success 正常扣费；没救回 → 原中断语义免扣，落库为用户屏幕上留着的内容。配置为托管 `chat_recovery_config`（缺失/配坏 = 关闭）；交付那一路的结束方式记 `ops.llm_calls.stream_end`，兜底调用 role 为 `rewrite`。旧前端忽略 `reset`，done 后按落库内容恢复。设计见 `.trellis/tasks/11-24-chat-recovery/`。

数据口径、看板和历史分窗见 [首 token 兜底说明](../first-token-fallback.md)。

## 开轮 RPC（`experience` 域）

原子开轮 RPC（`experience` 域）以 `chat_sessions FOR UPDATE` 为串行点：

| RPC                                                        | 作用                                                                      |
| ---------------------------------------------------------- | ------------------------------------------------------------------------- |
| `start_chat_history_turn`                                  | 锁 session、清理陈旧 streaming、分配 `max(turn_index)+1`、插入 revision 0 |
| `start_chat_history_regeneration`                          | 锁 session、校验是最后一轮、复用 `user_input`、插入 `max(revision)+1`     |
| `guard_chat_session_idle`                                  | 有 120 秒内的 `streaming` 行则抛 `55006`（→ 409）；陈旧行先收口再放行     |
| `advance_story_memory_window` 等四个记忆 RPC               | 窗口 CAS 前移 + 建任务、领取、CAS 提交版本、收尾退避（20261110）          |
| `start_chat_history_turn_with_current_postprocess`         | 同事务读取正式指针/快照并委托显式版本开轮 wrapper，成功返回非空版本       |
| `start_chat_history_regeneration_with_current_postprocess` | 同上，适用于最后一轮重生成                                                |

## 准备阶段直连数据库

**对话准备阶段热路径直连**（2026-12-04，任务 `12-04-chat-prep-direct-db`）：`*.supabase.co` 的 REST 经过 Cloudflare，Railway 新加坡到 Cloudflare 链路劣化时每次往返多约 0.3s；Prisma 连的 Supavisor 不经过 Cloudflare。因此运行时配置读取（`runtime-config.ts`）和准备阶段的只读读取（偏好、昵称、角色设定 RPC、残留回复检查、VIP 会员、用户标记、钱包、角色卡作者）改走 Prisma：有完整 model 的用 model，其余用 `lib/db.ts` 的 `queryRestShapedRows`（`to_jsonb` 包装，行形状与 PostgREST 一致）。第二批（2026-12-07，任务 `12-07-chat-prep-direct-db-2`）把会话读取、开轮/重新生成 RPC（带会话行锁）、上下文窗口读取、角色卡 RPC、`begin_chat_generation_observation` 也改为直连，函数调用走 `lib/db.ts` 的 `callDbFunction`（返回与 `.rpc()` 同形的 `{ data, error }`，SQLSTATE 原样带回，业务错误码映射不变）。其余写入（取消、收尾、Surplus 预登记等）仍走 supabase-js。
