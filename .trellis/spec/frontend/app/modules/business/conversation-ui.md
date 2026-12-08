---
module_id: frontend.business.conversation-ui
title: 用户会话、语音与图片界面
scope: frontend
category: business
status: active
owners: [frontend]
last_verified_task: .trellis/tasks/11-25-chat-entry-route-wait/
last_verified_at: 2026-11-25
---

# 用户会话、语音与图片界面

## 职责与边界

负责会话列表、流式聊天、重生成、模型/回复偏好（长度、回复模块、自定义要求）、语音和影像广场交互展示。不拥有后端生成或支付结算。HEAD 989cad2c 中旧角色聊天附图入口已退场，下文旧版出图操作说明只代表历史，当前影像创作走image-plaza。

## 当前状态

2026-12-08 本地候选：聊天页左边缘「对话进度条」。一轮一个刻度，最多 13 个，当前轮居中。滑动时出现，按住拖可预览单轮，松手跳转，往中间划开取消；拖出两头加速翻，翻到已加载最前面时可从「更早」加载上一页。每轮开头有一个 0 高度锚点 `data-chat-turn`，只在内容尺寸变化后的下一次使用时测量，滚动时只读 scrollTop。「回到最新」改成无字圆钮：回复从进行中变为结束（完成、失败、中断）且用户不在底部时，伸成角色头像胶囊；出字过程中不算新回复。实现见 `components/chat/chat-scroll-rail*.ts(x)`。

2026-11-25 本地候选（详情与恢复拆分）：聊天首屏限制为最新 3 轮，向旧消息滚到顶部或在顶部滑动触发旧页，也可点击。分页使用原游标、合并和前插锚点。后台恢复期间，已持久化的历史照常显示，流式状态由原轮询刷新。 未发布，详情见 `docs/chat-history-first-entry.md`。

2026-11-25 本地候选：入口page只接线use-chat-page与chat-page-content，loading独立显示状态；列表路由预热、角色账号/会话60秒缓存和当前会话就绪后两帧的次要请求门禁已实现。私有历史/创建/权限/同步恢复/发送语义保持。 未发布，未进行本地UI测试，真实Android/iOS P95须上线后验证。契约见前端API、数据流与状态管理规范的当前聊天入口章节。

2026-11-11 本地候选：ChatGuide 在 entry enrich 阶段动态加载，兼容缺少 Array.findLast 的旧 WebView；根错误边界以原地址 reload 恢复。原始签名 initData 在清理启动参数前从 SDK/内存/Telegram host/URL 捕获，不持久化、不重建身份，后端仍逐请求验证；身份失效提示从 Telegram 重开，不自动重发消息或清除已有会话。历史完整性、滚动与草稿沿用既有 consumer，`@chat-history` 验证连续 200 轮与旧 WebView。详见 `docs/chat-history-read-performance.md`，真实 Android/iOS 性能仍待正式验收。

本地候选（尚未发布，2026-11-06）：新注册用户在第一次角色对话前看到轻量输入提示，可一键展开真实回复偏好抽屉，已展开时不关闭，不更改任何偏好；成功回复后才展示可主动展开的编辑/分支介绍。编辑只打开既有铅笔入口，分支只打开既有更多菜单，教程不直接提交修改或创建会话；说明采用短句，仅点明改话控制后续、最近10轮、已有后续不重写、分支保留原对话。输入、编辑、生成时收起自动提示。所有用户可在工具箱的“玩法小贴士”重看说明。引导不进入消息历史，原滚动行为抽到 use-chat-message-scroll，按原语义保留。

本地候选（尚未发布）：最近十轮（一问一答为一轮）的用户消息和角色正文可就地编辑、单条删除。消息底部的44px更多按钮收纳分支及删除；角色回复的编辑以独立铅笔按钮与重生成/点赞置于右侧；用户消息的编辑仍在更多菜单。删除原位出现“确认吗？/取消/确认”，不增加第二层弹窗。编辑时收起普通输入框但保留草稿，取消/失败不丢内容，视口缩小后保存仍可点。角色附加富文本不进入编辑框。旧轮次仅保留分支，开场白无修改。

完整角色回复的操作行分成两组：左侧为字数、图片、语音和更多工具，右侧为重新生成与点赞，点赞位于最右。两组保留留白；左组在窄屏可换行，右组固定靠右，保持重新生成 44px、点赞 48px 触区。未选低对比、选中主题色填充，没有常驻文字、公共人数、确认弹层或成功通知。立即点亮/取消并复用轻触觉反馈；只锁当前按钮，保存失败恢复原状态并在回复下轻提示。详情读取一并返回 liked，不增加逐消息 GET；确认后按 session_id + message_id 更新详情与历史分页，停止旧的详情请求后再更新缓存，避免迟到读取覆盖反馈。点赞属于当前会话内的固定回复版本，分支默认未赞、新重生成版本不继承旧赞。

每个不同回复的有效点赞均累加到所属角色的大厅卡片总点赞，取消对应减回；直接在角色卡上点赞仍独立保留。回复按钮本身不展示总人数。保存回复反馈后仅重新读取对应角色的 social 并填回既有缓存，不重载角色列表；先停止可能覆盖它的旧单角色/批量计数读取。次要计数刷新失败不回滚已保存的回复点赞，相关计数缓存标为过期供返回大厅时重读。

已完成且有正文的角色回复下通过44px更多按钮展开“分支到新聊天”，并说明从这一轮另开聊天、原对话保留。语音、换回复及出图操作只显示同规格小图标，语音采用灰色细线小喇叭与两道声波；保留无障碍名称、悬停说明、加载状态和可聚焦触区。点击后建立独立会话、自动进入并出现在原有对话记录中；原会话及其输入草稿保留。不增加返回原对话按钮或来源横幅。分支创建禁止自动重试，传输结果不确定时同一来源消息的手动重试复用 request_id；请求中锁定重复点击，用户已切换或离开时慢响应不得自动带回。

历史文本按服务端 A/B 轮次规则继承，前端不拼接或持久化副本。继承消息仍可继续分支，最后一条仍可重生成；它们不提供语音/图片生成操作，付费媒体留在原会话，新产生的回复恢复正常媒体操作。加载更早消息保持阅读位置，分页结果按会话和请求身份隔离，不得串入新分支。

`/chats` 是底栏一级入口「对话」（2026-11-12），也是有对话记录用户的冷启动落地页（2026-11-13）；首要任务是接着聊，列表第一行即最近对话。对话列表保留跨角色历史、置顶、重命名和删除确认，单条管理收进各行「⋯」（新增「移到分组」）。

**对话页整理（2026-11-13，任务 `11-13-chat-folders`）**：杂而不乱——列表永远是主体；对话少于 6 个且没有分组时不出现任何工具，页面与原来一致。工具只有一排「搜索 + 按角色 + 管理」和一排分组标签（全部 · 各分组 · 未分组 · ＋新建，只有当前项用香槟金）；选中分组时下方一行「名称 · 数量 ⋯」，改名/删除收进「⋯」。

- 分组：用户自建、服务端保存、一段对话最多一个分组；删分组不删对话。新建后停在空分组，空状态给「挑选对话放进来」（进入带目标的管理模式，底部只有「放进「X」」）。
- 按角色：默认开启，关闭记在本机（localStorage）；同角色多段收成叠卡，点卡片直接接着聊该角色最新一段，「N 段」展开每段（完整标题 + 时间 · 轮数）。置顶角色在前（任一段置顶即整组置顶），其余按最新一段时间。整组「⋯」只有「置顶这个角色」「整组移到分组」，改名/删除留在单段。归拢行不标分组小标签（段落可能分散）。归拢接口 404/503 时退回平铺。
- 返回原处：从对话页点开一段再返回，恢复分组、搜索、展开的角色，刚点开的那一行停到可视区并闪金边（共享 `components/ui/return-flash.tsx`，剧场同用）。
- 搜索：按对话名、不限分组，停 300ms 再查；搜索与管理模式一律平铺。
- 管理：独立模式，顶部「已选 N 个 · 全选 · 完成」与快速筛选（只聊了一两句 / 30 天没聊，结果自动全选），底部操作条覆盖底栏（移到分组 / 置顶 / 删除，删除二次确认）。
- 翻页：每页 20，底部哨兵提前 600px 加载；快捷筛选一页 100。标签栏数量随列表首页（`summary=1`）同一请求返回，分组增改删先就地改缓存再刷新。

角色详情按角色查历史，明确区分继续已有会话、显式新对话与首次开始；读取失败显示重试，不默认创建。`chatEntryPath` 仅携带 `from=discover|conversations`，旧链接和非法来源回退发现；会话创建、切换及 returnTo 保留来源，聊天顶部、Telegram BackButton 和 Splash 退出共同回来源栏目。语音和充值继续复用含会话身份的 returnTo；失效会话清理旧创建结果后沿既有重建路径恢复。

文字回复等待 8 秒保留提示；本地或服务端 streaming 均展示“取消本次回复”，终态确认后在最新未成功回复下显示“重新生成”，复用原输入。客户端读流/取消/刷新均有限等待；旧请求身份隔离、消息去重防止切会话或取消后旧状态覆盖新回复。Telegram/移动设备验收仍未执行。

自研聊天 UI、SSE、工具箱、语音和图片交互代码已落地。图片只保留普通“看看TA”入口，支持免费描述、普通图片免费次数/付费预览、确认/自定义、生成中、失败、余额不足、ready 卡和 Dialog 预览；高级图按钮与 VIP 锁定交互已删除。历史 PostHog 图片事件上报已在2026-11-04移除，不能用于当前使用量分析。

## 语音播放失败诊断（2026-11-20，本地候选，未发布）

聊天语音条复用原按钮与布局，仅失败时显示一行 `role=status` 提醒。`chat-voice-bar.tsx` 负责展示，`voice-playback.ts` 负责每个音频源的播放生命周期；源 URL 改变时以 key 重挂载，卸载先失效旧 Promise/事件，再暂停媒体，防止旧音频污染新状态。

`createVoicePlayback(player, { playing, failure })` 返回 `toggle(rate)`、`stop()`、`dispose()`；手势内直接播放，一次只允许一个播放器。播放拒绝、媒体网络/解码/格式失败与前台连续 15 秒无进度可失败；后台不消耗等待预算，回前台重置预算。主动暂停、切换和正常结束不算失败；重试仅重播已有音频，不触发生成或计费。

Sentry 复用 `sendSentryLog` 记录 `voice.playback.started/progress/cancelled/failed`，只在首次实际进度记录 progress，每次尝试失败一次。`voice.playback.failed` 警告按有限 reason 分组，同原因每分钟最多一条 issue 事件；失败日志保留每次尝试。reason 为 `not_allowed/aborted/network/decode/not_supported/timeout/other`，安全上下文为 stage、结果、媒体错误码、ready/network 状态、位置/时长、耗时、静音/音量/倍速、可见性和已有网络/平台维度。禁止音频 URL、正文、原异常 message、音频/消息/会话 ID；用户/release/设备关联沿用已有 SDK 上下文，浏览器失败不冒充 Railway 生成结果。

回归锁定拒绝/同步异常、预加载失败、媒体错误与 Promise 去重、迟到回调、有限等待、后台恢复、暂停/切换/卸载、正常播完、日志限频及脱敏。错误做法是吞掉 play rejection，或自动重新生成；正确做法是简短提醒、受控诊断和显式重播。相关测试及实际发布/真机边界见 `.trellis/tasks/11-20-voice-playback-diagnostics/verification.md`。系统静音、蓝牙路由和“有进度但听不见”仍需真机确认，不能据 native progress 宣称用户听到了声音。

## 入口与调用者

用户从 `/characters` 发现、详情，以及 `/chats` 对话页（平铺行、按角色叠卡与展开段落）进入 `/chat/[characterId]`。有对话记录的用户冷启动直接落在 `/chats`。

## 涉及文件

| 路径                                                                 | 职责                                            |
| -------------------------------------------------------------------- | ----------------------------------------------- |
| `packages/frontend/src/app/chat/[characterId]/page.tsx`              | 会话页、图片 footer 接线、`chat_image` 充值来源 |
| `packages/frontend/src/app/(main)/chats/page.tsx`                    | 对话页壳                                        |
| `packages/frontend/src/components/conversations/`                    | 对话页列表、分组、按角色、管理与启动骨架        |
| `packages/frontend/src/lib/api/conversation-folders.ts`              | 对话页分页/归拢/分组/批量 hooks                 |
| `packages/frontend/src/lib/landing-route.ts`                         | 冷启动落地页 cookie                             |
| `packages/frontend/src/components/roleplay/`                         | 固定模块栏目                                    |
| `packages/frontend/src/lib/chat-entry.ts`                            | 会话入口与语音路径构造                          |
| `packages/frontend/src/lib/roleplay-navigation.ts`                   | 有限来源、最后栏目和位置恢复                    |
| `packages/frontend/src/components/chat/`                             | 聊天组件                                        |
| `packages/frontend/src/components/image-plaza/`                      | 当前影像广场、工作室与结果展示                  |
| `packages/frontend/src/lib/api/conversation-stream.ts`               | SSE client                                      |
| `packages/frontend/src/hooks/use-chat-session.ts`                    | 会话生命周期                                    |
| `packages/frontend/src/hooks/use-conversation-turn.ts`               | 发送/重生成编排                                 |
| `packages/frontend/src/hooks/use-conversation-branch.ts`             | 分支创建、重试幂等与离页保护                    |
| `packages/frontend/src/components/chat/chat-message-like-button.tsx` | 单回复点赞、乐观反馈与按钮请求锁                |
| `packages/frontend/src/lib/recharge-redirect.ts`                     | 充值跳转收口                                    |
| `packages/frontend/src/lib/api/image-plaza.ts`                       | 当前影像创作查询与 mutation                     |

## 关键实现链路

页面接线 → session/turn hooks → SSE 与气泡收敛；图片 query 在存在非终态 attempt 时按 1.8 秒轮询，message footer 按图片在上、语音在下注入，成功后刷新图片与钱包。图片 402 跳充值传入 `triggerSource: 'chat_image'`，复用付费墙/充值回流链路。

## 数据、契约与外部依赖

消费 shared conversations/voice/images 契约和 Backend HTTP/SSE。实际保存图片使用 URL 调 Telegram 下载；历史图片 PostHog helper 已移除。

## 关键节点与约束

服务端状态走 React Query；组件不直接 fetch；图片组件只持有局部面板状态，不接收内部英文 prompt，不把中文 prompt、图片 URL、Storage path、provider request id 或完整错误 body 写入日志或上报。

## 验证方式

`pnpm --filter @miniapp/frontend typecheck && pnpm --filter @miniapp/frontend test && pnpm --filter @miniapp/frontend lint && pnpm --filter @miniapp/frontend build`。

复用本地验收 `pnpm test:ui --grep @chat-branch`：200 轮中较早锚点、继承分页、单独续聊、原草稿保留、幂等重试及移动端布局。该验收使用虚构数据，不调用真实供应商或扣费；真实数据库与供应商联调以任务验收记录为准。

点赞复用 `pnpm test:ui --grep @chat-like`，覆盖 48px 点击边缘、保存/取消/刷新、失败回滚、历史轮次、分支与重生成隔离及 320/390px 布局。窄屏操作行可换行，保留媒体 44px、点赞 48px 和“分支到新聊天”完整触区。

## 已知缺口与待核验项

角色模块本轮仅做本地界面与交互预览，`/tmp` 示例服务不进入产品提交，也不能作为真实 Backend、计费、Telegram WebView 或生产数据验收证据。新增导航的真实环境联调与原有移动端验收仍需单独执行。

图片 runtime 开关默认关闭；图 1~9、Telegram 长按保存、safe area/软键盘、真实后端联调仍待 test 环境人工验收。

## 关联模块

`frontend.infrastructure.client-ui-foundation`、`backend.business.conversation-generation`、`shared.business.conversation-contracts`。

## 影像广场（图片创作广场 V2，2026-10-12）

影像广场使用 `/create`、`/create/studio/[conversationId]` 与 `/create/work/[workId]` 独立路由；服务端数据统一由 `src/lib/api/image-plaza.ts` 的 React Query hooks 获取，不与聊天图片生成状态混用。当前代码支持图片/视频混排、媒体与多标签筛选、同一会话内切换创作；标签横滑区与右侧固定「全部风格」分离，底部 Sheet 按运营分组和 chip/grid 布局展示，默认全部展示并可逐项取消。图片/视频共用标签目录，切换媒体只改变作品与计数。列表视频只加载 poster，Stream/HLS playback 在详情和工作室按活动状态加载。远程迁移与视频目录未发布时，配置返回空视频模型并隐藏入口。

提示词手工输入与快照复用统一受 Shared 的 2000 字上限约束；“用同款”恢复初始作品快照，并保留种子作品 `auto_optimize=false`，避免再次改写原始提示词。真实移动端与 test 数据链路仍需人工验收。

## 变更记录

- 2026-10-28：任务 `10-16-creation-plaza-video-planning` 将标签筛选改为固定入口、分组底部面板和图片/视频统一目录。

- 2026-10-23：任务 `10-23-roleplay-module-navigation` 将历史会话移入角色模块「对话」，收藏归入发现，统一有限来源及顶部/Telegram/Splash 返回；影像广场保持独立生成链路。

- 2026-10-13：任务 `10-10-image-plaza-v2` 补充 2000 字提示词上限和种子作品“用同款”快照恢复规则。

- 2026-09-18：任务 `图片生成 PostHog 接入规划`（`.trellis/tasks/archive/2026-09/09-17-image-generation-posthog-plan/`）写入图片生成 UI PostHog 安全事件 helper 与 chat_image 付费墙来源；commit：`7ab4a18ac4924d9a23d35dfc6f4f75be0401c9fe`。
- 2026-10-20：任务 `Remove confirmed repository noise`（`.trellis/tasks/archive/2026-10/10-20-remove-confirmed-repository-noise/`）移除许愿池残余说明并清理无法恢复的乱码变更记录；commit：`63eee1e847f678f4b2c434f872425a40fc7f891a`。

## 轻量连续性改进（2026-10-23）

聊天与影像使用用户/模块/会话隔离的纯内存草稿，最多64条、2小时过期；不持久化或上报正文，不自动发送。空草稿优先于服务端快照；旧提交按身份、文本与编辑版本条件清空，A→B→A也不被误清。普通失败恢复仍绑定原会话；明确失效重建时只沿该恢复路径交接文本。

中文输入法确认候选不触发聊天发送；影像描述Enter换行，Ctrl/Cmd+Enter生成。对话列表上翻不强拉回最新，提供轻量返回最新/有新回复提示；角色内历史展示单行消息摘要，查询失败与成功空记录分开，有缓存时保留记录。

影像广场「我的生成」与工作室共用历史Sheet，只在打开时读取既有查询；浏览往返仅保存筛选、锚点及滚动标量，不存作品DTO/游标。历史再生成明确使用当前设置且保留composer草稿；失败刷新只查状态，不重新提交付费任务。画幅采用中文和形状示意，删除无实际选项的风格占位；保存沿既有Telegram下载能力，普通浏览器准确提示打开原图保存。真实报价、余额、幂等及后端契约不变。

## Scenario: 移动端思考进度与折叠（2026-10-23）

### 1. Scope / Trigger

输入区提供思考开关，等待过程可见且不抢角色正文重心。

### 2. Signatures

`ChatComposer.thinkingEnabled/onThinkingEnabledChange`、`StreamTurnOptions.thinkingEnabled/onReasoning`、`useConversationTurn.thinkingByMessage`、`ChatThinking`。

### 3. Contracts

默认on，用户级设备存储只存bool，生成中锁定当次值。独立reasoning事件不进入ChatMessage.content/cache；仅当前页面按session/id/revision保留最近12条、每条64Ki字符；切会话清空，离页/刷新不持久化。消息标题为`thinking`；输入区使用Atom原子轨道图标+“深度思考”胶囊，无问号/说明弹窗，aria-pressed和开关操作名称保留。真实思考到达展开，正文开始/终态自动收起一次，手动重新展开后不被正文delta抢状态。纯转义文字/低对比度/160px内部滚动，Sentry遮罩，无思考则“正在准备回复”。

### 4. Validation & Error Matrix

未知/非法思考帧跳过且不记录payload；思考先于首正文flush、终态前flush。实际思考重置idle/8秒停滞提示，但不延长150秒绝对流期限。普通与深度思考模式在6秒无公开文本时都只上报SLA超时，不显示失败、不自动取消。旧请求/取消确认后的思考不得写当前消息；存储失败降级本页默认。关闭请求与重生成一致。

### 5. Good / Base / Bad Cases

Good：淡色展开思考→正文自动收起→用户展开查看。Base：没有公开思考就直接正文。Bad：每片正文都强制收起，或思考增长时把翻历史的用户拉回底部。

### 6. Tests Required

现有SSE/hook测试加序列与迟到/取消/开关快照；chat-thinking纯逻辑验证bool存储、隔离/容量、单次自动折叠。320/375/390px、虚拟键盘压缩高度、重生成/取消本地演示检查；不冒称真实手机或模型验收。

### 7. Wrong vs Correct

Wrong：思考与正文合并后传给ReplyRenderer/语音/图片。Correct：`thinkingByMessage`单独展示，原正文渲染与操作不变。

首字统一口径：开启深度思考时，真实思考文本首字与正文首字等效；静默思考跨过快速SLA只结束首字观测，不自动取消生成。关闭只算正文，6秒同样只结束观测、不自动取消。等待提示、thinking标题、密文占位不计；只有思考无有效正文仍不得扣费。

## 2026-10-23 可运营回复风格

回复偏好按generation-config公开目录动态呈现“回复风格”：纯文本名称/说明、独立多开、默认off、逐项pending与失败提示；无目录隐藏整段。React Query偏好map逐id更新/确认/回滚，无私有marker/rules、静态预设或生成接线。

## 主动停止原价与权益结算（2026-10-26）

取消请求显式区分user_stop与first_token_timeout。新业务标记user_cancelled在已冻结报价的生成中按原型号原价格/VIP/免费权益一次结算；免费轮消费免费次数，前端不增加扣费通知。系统超时、上游失败、历史cancelled和未报价取消保持免扣；新请求服务端策略位默认生效，取消CAS RPC按截止与已见观测裁决，不以调用方省略原因选价。免费权益先收口再解锁，钱包按原charge_id后台结算，缺generationId也不重发上游；回捞保留新业务原因及同账单幂等。契约/后端/数据库/前端联动，具体执行证据见本任务release-review。

## 历史：可恢复交付协议 v3（2026-10-27）

本节取代旧版“当前未可见→自动取消/免单”的运行规则。后端4秒首发、2秒兜底、10秒总首字预算仍由正式配置决定；模型在预算内选中有效首字后立即放行，意图/身份持久化与传输并行，结算前必须确认。断连写入返回false，不冒充客户端已收到；断连不终止生成。

客户端v3记录真实接收/显示时间，收到后视口未显示不触发取消；hidden/page_left是观测中断，返回实际显示可更新记录且保留后台标记。前台超过预算未收到的事实锁存，不因后续可恢复而抹除。新策略拒绝旧页面的first_token_timeout取消指令；真实截止由生成服务控制，明确user_stop仍走原价一次结算。

回复恢复复用有权限的会话详情与原活动轮询。活动快照最多128轮、125秒，每轮正文256Ki字符/公开思考64Ki字符，按user/session/revision隔离；一次first_token_preview检查点最多2048字符，最终正文仍由chat_history持久化。跨实例/进程重启读取检查点和最终结果，不宣称进程内快照持久。公开思考不写入正文或后续prompt。

recoverable_delivery仅新Backend显式启用；旧请求/终结账单不回填、不追扣。离页/后台已完整保存且可取回的正常回复不免单；真实系统截止/前台无接收超时免费，主动停止原报价原权益一次。缺回报继续pending，预算+15秒仍缺报按保守免单处理，避免服务端完成先扣费而客户端随后报告失败。只有思考无完整正文不自动收费。内部billing gate复用visible返回值表示已满足该轮交付策略，并非声称用户当时正在看。

唯一新增迁移20261027_recoverable_chat_delivery.sql：experience拥有策略/首字检查点，billing资格函数读取事实；analytics只追加无正文的策略/时刻/失败锁存字段。无新cron、逐token数据库写、业务回填或公开权限。先TEST、后生产迁移、后Backend/Frontend。回退保留新增对象和终账，必要时forward-fix。

验证：本任务release-review记录自动化、真实PG、TEST流/浏览器和生产版本证据；测试通过不等于线上1%目标已达成。看板v3区分前台等待超时与系统无首字截断，显示分布只用浏览器业务侧实际时长，后台/缺报不填0。

## 客户端首字交付 v4（2026-10-28）

新客户端用 `client_committed_v4` 替换屏幕可见检测：提交动作 → 本轮正文或已开启的公开思考首次提交到 React 消息界面状态。它是业务侧交付口径，不是像素/阅读证明。滚动位置、气泡是否在视口、思考是否折叠均不参与；received 仅供分段排查，不能取消截止。提交时间达到当轮 deadline 即归超时，计时器延迟不能变成超时后的成功。

send/regenerate 携带可选 `first_token_measurement`；后端通过既有 begin RPC 的同一次 INSERT 写入现有 measurement_method，缺报请求仍属于 v4。每轮首次结果不可改写；离页/后台独立终态，生成仍可继续并在返回时恢复。迟到回复可展示但不改写已超时记录。旧 v1-v3 保留兼容，历史独立筛选。

统计复用现有 first_token_visible_ms 列承载按版本定义的时长，不增加表、cron、轮询或逐 token 写入。主指标为前台已知结果的无字时间截断率；成功分布只取截止前已交付样本，离页/缺报及覆盖率同时显示。后台和缺报不能当成功，不用服务端或供应商 latency 填补客户端数据。4秒首发、2秒兜底、10秒总预算和1%目标不因换口径调整。

系统超时免费、免费预留释放；主动停止沿原报价/权益一次结算。计费继续用一次交付结果和服务端持久化终态保障正确性，不依赖滚动/阅读。已结算记录只补调用元数据，不重进计费；归档明细依永久去重返回显式 archived 终态，不重扣、不伪造账单；failed 进入已有有界退避。缺报沿用原预算+15秒保守收口，不增加新计费任务。

迁移为 `20261028_client_committed_first_token.sql`、`20261028_llm_archived_charge_result.sql`，均仅替换既有函数，保留 ACL 和历史数据。先 TEST 验证、合 dev，再生产迁移 → Backend → Frontend/看板。发布证据见任务 release-review；1%是否达成须由上线后的 v4 样本判断。

## 同角色多会话抽屉（2026-11-02，本地候选）

ChatSessionDrawer将空/角色同名/明确默认分支名以created_at显示区分，保留自定义名称，用CSS限制展示行数，不回写title或修改共享七字helper。当前标记、已有preview/最近时间和branch.source_turn_index帮助辨认；每行44px更多入口展开重命名、置顶、删除，复用既有query/mutation及删除确认。SessionRenameField可传展示placeholder且输入法组合Enter不提前保存。无新增接口/数据库/生成调用。chat-sessions场景复用chat.spec验证390/320宽度及原分支流程。

## 首字等待提示与连接保温（2026-11-02）

客户端首字计时到点只显示软提示“网络有点慢，正在接收回复”，不提供重试；服务端错误或持久化失败终态才提示重试，成功后提示消失。计时结果只进遥测，不影响计费。

聊天页用 `useApiConnectionWarmth` 保持到 API 源站的连接：页面可见且 5 分钟内有操作时请求 `/health`，经 `warmApiConnection` 节流到最多每 25 秒一次。它不走 `apiClient`，不带自定义头，失败静默。

Wrong：用客户端时钟宣布失败，或把保温做成无上限轮询。Correct：服务端拥有失败判定，保温随用户活动有界运行。

新手创作计数（2026-11-06，本地候选）：conversation-stream在成功新发送done后为请求开始时账号写入本地引导记录，最多10个session/request标记，同请求重复done不重复；重生成、停止、失败均不计。计数仅控制产品提示，不涉及账务/服务端total_round，未入组与过期账号不写；聊天中不展示创作邀请。

## Cold-start optimization (2026-11-16, local candidate)

Root `/` is internally rewritten to the existing static chats/characters route using mutually exclusive landing-cookie rules. Providers resolves the initial shell from the actual layout tree; after capturing Telegram launch context and sanitizing sensitive URL parameters, it canonicalizes the already-loaded path with Next-integrated native History, then mounts business readers. HTML early-ready handles the root alias without an extra document request. Private API data and identity are never cached by this routing rule.

Visible conversation list/groups first pages explicitly use critical request priority; subsequent pages remain normal, with existing signals, deadlines and retry limits. The groups timing dimension is conversation_groups, distinct from historical conversation_detail. Finite telemetry schema lives in grafana-schema.ts; the native HTML ready transport is independently serialized to keep the startup function within its complexity limit.

Existing startup/launch/API tests and local @startup/@navigation/@chats flows verify mechanisms; production Android/iOS P95 remains a post-release requirement. Implementation/research and rollback: `.trellis/tasks/11-16-miniapp-cold-start-optimization/`.

## Content-path optimization (2026-11-16, local candidate)

Chats reads public character summaries through passive Query observers and existing validated persisted catalogue/head snapshots. It does not dispatch a cold full catalogue. Missing details wait for entry enrichment/navigation quiet and use normal priority, with 60-second row freshness in the existing viewer/session-scoped memory key. Version-bound sessions never use current public summaries as their authoritative character. Existing storage keys/24h TTL remain; invalid/expired/future snapshots are removed, denied storage uses memory. No private list/message/balance/permission/payment persistence was added.

Groups read deadlines and stable dependency timeout codes use existing 503/folders_unavailable; programming/permission errors retain failure semantics. Optional summary is capped at 250ms for groups and flat, with SDK cancellation and a bounded consumer race; no duplicate full list read. Groups transport retry is disabled so the agreed fallback is not delayed by another RPC. Cancellation does not prove PostgreSQL has stopped.

Automatic recommendation entry uses a 1500ms shared deadline; manual refresh/undo and manual fallback open remain 5000ms. Existing hedge, batch ownership, viewer guards and retry UUIDs remain. Request transport/manual mutation and conversation row data hooks are separated without new framework or dependencies.

User explicitly excludes launching local UI verification. Unit/contract/type/build/static checks and remaining production gates are recorded in `.trellis/tasks/11-16-miniapp-content-path-optimization/verification.md`; real Telegram interactions/P95 and conditional prewarming/CDN changes remain post-release work.

## 2026-11-18 影像广场本地候选

广场页面拆为筛选、状态与列表职责；所有屏宽固定两列，依据宽高比向短列稳定追加，双列底部共用加载闸门。详情使用实际封面解码与帧呈现计时，播放器保留Stream/HLS、一次换签、后台释放及旧源回调隔离。

实现和验证边界见 `docs/media-plaza-feed-ranking.md` 与 `.trellis/tasks/11-18-media-plaza-feed-ranking-masonry/verification.md`。

## 2026-11-18 video prompt5000 (local candidate)

StudioPromptInput shares video5000/image2000 limits; video submission rejects over-limit drafts or retries before quoting without truncating historical prompts. Keyboard/IME handling stays in the extracted input.

See `docs/video-plaza-stream.md` and `.trellis/tasks/11-18-video-prompt-5000/verification.md` for release and evidence boundaries.

## Video spending and R2V quote (2026-11-18 local candidate)

Required-reference video models quote as r2v before selecting an image, fixing MiniMax H3 Max R2V missing price. Generation prefers an explicit reference and otherwise prepares the current retry/source-work/latest conversation cover through existing authenticated upload before submission. Empty/broken cover stops before a paid task; optional-image modes keep existing selection. Pure unit matrix covers both reference states; user waived local UI.

See `docs/video-plaza-stream.md` and `.trellis/tasks/11-18-video-spending-records/verification.md` for evidence and release boundaries.

### Scope / Trigger

Video required-reference quote/default-cover behavior, including MiniMax H3 Max R2V; spending remains display-only.

### Signatures

`videoPlazaInputModeForReference(image_input, hasReference)` and `createVideoCoverReference(QueryClient, conversation, retryCoverUrl, upload)`; existing work GET and reference POST. Conversation DTO adds optional nullable `source_work_id` from the existing column.

### Contracts

Manual reference wins. Quote always uses configured Backend price matrix and r2v for required-reference models, independent of upload. Only explicit Generate prepares the selected retry cover, source-work cover or latest ready output; no arbitrary asset. Pass the uploaded explicit reference ID into the unchanged submit contract.

### Validation & Error Matrix

Missing/denied/expired cover, non-HTTPS/credential URL, oversized20MiB, fetch10s or upload failure stops before paid submit and preserves draft. Reference changes/unmount invalidate preparation before upload and submission. Error messages never contain signed URLs. No automatic retry; existing upload deadline60s remains.

### Good/Base/Bad Cases

Good: no manual image plus source work cover produces an authorized reference ID. Base: manual image remains authoritative. Bad: silently using a different conversation image or submitting r2v with null reference.

### Tests Required

Existing unit suites assert all mode/reference combinations, source/retry/current-output selection, ownership-read failure, missing/unsafe/oversized cover and explicit reference upload. Shared compatibility and all consumers typecheck; user waived local UI, real Telegram/CORS/expiry/P95 remain release validation.

### Wrong vs Correct

Wrong: absent reference means t2v for every model or price guessed from a thumbnail. Correct: capability determines quote mode, configured matrix determines price, authorized prepared cover satisfies non-t2v input before submit.

## 2026-11-19 local candidate

聊天与会话 / 只将本请求关闭连接触发的确切取消识别为interrupted；并发发生的真实数据库错误保留。共用身份singleflight及后台生成/计费行为继续沿用 / 真实关闭、SDK期限、权限/身份故障、并发共享、恢复与一次HTTP终态

影像创作 / 可见feed首页critical、分页normal、预取background，保持同key去重；视频同轮取源一次、最多4块、逐块fence；应用关闭等待收尾，保留未知创建/发布保护 / 源hash、HEAD恢复、丢PATCH响应、租约丢失、停止时的已知/未知状态

Implementation and verification: `docs/mobile-performance-round2.md`, `.trellis/tasks/11-19-mobile-performance-round2/verification.md`. Production P95 acceptance remains pending deployment and a new 48h window; no schema migration or public DTO change.
