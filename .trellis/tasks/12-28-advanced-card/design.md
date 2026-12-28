# 高级创作：技术设计

依据：`ST_miniapp/labs/card-import-probe/春水还原报告.md`（下称报告）、同目录 `承接方案.md`、`tools/assemble.py`（拼装的参照实现）。

## 1. 复用调研与边界

| 部分                                             | 处理                                  | 位置                                                             |
| ------------------------------------------------ | ------------------------------------- | ---------------------------------------------------------------- |
| 账号、星尘、VIP、分成                            | 复用                                  | `features/billing`、`generation/billing/creator-billing.ts`      |
| 模型调用、首字兜底、扣费、断流恢复               | 复用，只换「提示词从哪来」            | `features/generation`、`conversations/turn-execution.ts`         |
| 会话、消息、停止、重新生成、删除                 | 复用                                  | `experience.chat_sessions / chat_history`、现有 RPC              |
| 归属、可见性、审核状态、修订号、使用权           | 复用 `character_creations` 一行作外壳 | `app_core.mutate_creator_character`                              |
| 会话锁定内容版本、分支继承版本                   | 复用                                  | `character_versions` + 两个现有触发器                            |
| 大厅、收藏、评论、举报下架                       | 复用，读外壳的名字、简介、封面、标签  | 不改                                                             |
| 图片上传、生图、签名链接                         | 复用                                  | `character_cover_assets`、`creator/covers.ts`                    |
| 外链图片下载                                     | 从 `lib/user-avatar.ts` 抽出公共函数  | 新 `lib/remote-image.ts`                                         |
| 卡内容、导入、拼装、世界书、规则、聊天页、编辑器 | **新建**                              | `features/advanced-card`、`features/advanced-chat`、前端同名目录 |

不能复用的原因：现有聊天页和 `reply-renderer` 会去掉作者的样式与脚本；现有拼装会加平台规则、记忆和人设；`CharacterDraftSchema` 总上限 15 万字，真卡的引导页一项就有 9～14 万字。

## 2. 数据

### 2.1 迁移一：`app_core`（第 1 步）

**`app_core.character_creations.card_format`**：`text NOT NULL DEFAULT 'simple' CHECK (card_format IN ('simple','advanced'))`。只是类型标记，不是卡内容；创建时写入，之后不变。

**`app_core.advanced_card_drafts`**（性质 S，owner `features/advanced-card`）

| 列                                             | 说明                                                        |
| ---------------------------------------------- | ----------------------------------------------------------- |
| `character_id uuid` PK → `character_creations` | 一张卡一行                                                  |
| `content_detail jsonb`                         | 当前草稿，结构由 shared 的 `AdvancedCardContentSchema` 定义 |
| `import_source text`                           | `chunshui` / `fengyue` / `tavern` / `blank`                 |
| `raw_import jsonb NULL`                        | 原始文件内容，导入时写一次，不返回前端                      |
| `updated_at`                                   |                                                             |

**`app_core.advanced_card_versions`**（性质 E，不可变，owner 同上）

| 列                                              | 说明                                               |
| ----------------------------------------------- | -------------------------------------------------- |
| `version_id uuid` PK → `character_versions(id)` | 与现有版本一对一                                   |
| `prompt_snapshot jsonb`                         | 只含拼提示词要用的内容（含作品名），每轮只读这一列 |
| `display_snapshot jsonb`                        | 引导页、CSS、显示规则、背景图；进聊天页才读        |
| `created_at`                                    |                                                    |

会话仍绑 `chat_sessions.character_version_id`，所以分支继承、旧对话锁定版本都不用另做，也不用给会话表加列。

生命周期：草稿随卡存在；版本只增不改不删，有会话引用就保留。跨域引用：无新增（`experience` 仍只引用 `character_versions`）。不与现有表重复：`character_creations.draft` 仍只存外壳字段。

两张新表都开 RLS，只授权 `service_role` 读；写入只走下面的函数。同一 PR 更新 `docs/db/registry.yaml`，写 `COMMENT`。

### 2.2 外壳怎么填

`character_creations.draft` 存一份合法的 `CharacterDraft`，这样现有大厅、详情、作者列表不用改：`name`＝作品名（≤120），`description`＝简介，`opening`＝第一条开场白（没有就空），`tags`＝去重后前 10 个，其余为空。完整标签在 `content_detail` 里。`characters.system_prompt` 保持空，避免现有链路误用。

### 2.3 写入函数

`app_core.mutate_advanced_card(user, character, action, expected_revision, payload)`，`action` 为 create / save / publish：

1. 同一事务里先调用 `mutate_creator_character` 写外壳，沿用它的归属检查、限频、修订号冲突、可见性和上架。
2. 再写 `advanced_card_drafts`。
3. 本次产生了新的发布版本时，写 `character_versions(audience='published')` 和 `advanced_card_versions`。

`mutate_creator_character` 要改两处（沿用仓库「读现行定义、只替换恰好一处、对不上就拒绝」的写法）：

- 传入的卡类型与这一行不一致时按「不存在」处理，防止简洁接口覆盖高级卡。可见性和删除两类共用。
- 高级卡不检查「开场白、角色背景必填」；必填项由上面的函数自己检查：封面、作品名、简介、标签、人设与规则、内容分级。

坑：该函数用「上次请求与这次相同」判断重复提交，而外壳里看不出正文变化。所以外壳请求要带 `content_hash`，否则只改正文的保存会被当成重复而丢掉。

### 2.4 迁移二：`experience`（第 1 步，紧接迁移一）

`bind_creator_character_version` 加一个分支：高级卡的作者第一次发消息时，把草稿拆成两份快照写入 `advanced_card_versions`；其他玩家用发布时已写好的版本。版本缺失就报「卡不可用」，不退回外壳内容。

### 2.5 迁移三、迁移四

迁移三 `20261228_advanced_chat_settings.sql`：

- `experience.advanced_chat_settings`（S）：一段对话最多一行。记忆轮数、本对话的系统 / 前置 / 后置提示词、四项模型参数。空值表示没调过。
- `app_core.user_advanced_chat_preferences`（S）：一个玩家最多一行，对所有高级卡对话生效的四项模型参数。
- 两张表各自只有一个写入函数，按补丁改；开分支时触发器把设置复制过去（与春水一致）。

迁移四 `20261228_advanced_chat_continue_story.sql`：原地放宽两个现有函数，只对高级卡生效，简洁卡行为不变。

- 开轮函数：允许玩家的话是空串（继续剧情）。
- 重新生成函数：玩家没说话的那一轮也能重新生成；玩家删掉那句话的仍然拒绝。

自动摘要要建 `experience.advanced_chat_summaries`（S）与 `experience.advanced_chat_summary_jobs`（J），见 5.5，收费口径定了再写。

不往 `chat_history`、`users` 加列。

## 3. 接口（契约先放 `packages/shared/src/api/advanced-cards.ts`）

| 接口                                                | 用途                                                                             |
| --------------------------------------------------- | -------------------------------------------------------------------------------- |
| `POST /api/advanced-cards/import`                   | `{id, file_name, raw}`；`id` 由前端生成，重复提交返回同一张卡                    |
| `POST /api/advanced-cards`                          | 新建空白卡                                                                       |
| `GET /api/advanced-cards/:id`                       | 作者读草稿、修订号、图片地址                                                     |
| `PATCH /api/advanced-cards/:id`                     | `{expected_revision, content}`                                                   |
| `POST /api/advanced-cards/:id/image-transfers`      | `{url}`，转存一张外链图片，同一链接重复调用返回同一结果                          |
| `POST /api/advanced-cards/:id/publish`              | `{expected_revision, visibility}`，发布当前内容；公开直接通过，不审核            |
| `PUT /api/advanced-cards/:id/visibility`            | 同样的参数，已发布的卡在公开和私密之间切换，不改内容                             |
| `DELETE /api/creator/characters/:id`                | 沿用                                                                             |
| `GET /api/v1/conversations/:id/advanced-view`       | 聊天页要的显示内容；已有消息时不带引导页                                         |
| `PATCH /api/v1/conversations/:id/advanced-settings` | 记忆轮数等                                                                       |
| `POST /api/v1/conversations/:id/messages`           | 沿用，加可选 `opening_index`：点开场白时由服务端取原文，不受 8000 字输入上限影响 |

卡片列表、详情、会话列表的返回加可选 `card_format`，缺省视为 `simple`。

上限（保护用，远高于真卡）：请求体 8 MB；内容总计 2 MB；单个文本 50 万字；世界书 2000 条；文本规则 1000 条（与春水相同）、单条正则 5000 字。

## 4. 导入

前端只负责从 PNG / CHARX 里取出 JSON（和 PNG 本身作封面），服务端负责识别、转换、校验。这样换算规则只有一份，修了不用等前端发版。

- 识别顺序：春水（`braindance` 或 `ns`）→ 风月（有 `labels|lbls` 且有 `builtCss|inner_css`）→ 酒馆（`spec` 或 `data.name` 或 `first_mes`）→ 否则拒绝。
- 春水：字段一一对应。它导出时会省略「零值」（停用、0、空），所以缺 `enabled` 按停用处理。不认识的字段只计数返回，原文件整份留在 `raw_import`，不另存第二份。
- 风月：按别名表；同一含义有多个别名时取有值的那个；剩下不认识的字段记数返回。默认携带 6 条消息换算成 3 轮。
- 酒馆：按春水的转换方式。春水会丢的插入位置、概率等，我们也不参与拼装，原文件里留着。
- CHARX 是压缩包，仓库没有现成依赖；用浏览器自带的解压流读 `card.json`，解不开就提示改用 PNG 或 JSON。
- 图片：导入先建卡，再由前端逐张调用转存接口（最多 3 张并行）。失败的保留原链接，下次打开编辑页重试；没有封面不能发布。
- 内容里图片存成 `asset:<编号>`，读取时换成带时效的地址，不把临时地址写进库。

外链下载：只允许 https；解析出的地址必须是公网，并固定用这次解析的结果去连接；最多跳转 3 次、每跳都重查；单张 ≤20 MB、8 秒；只收 PNG / JPEG / WebP，按文件头判断。

## 5. 对话

### 5.1 分流

`generate.ts` 里按 `card_format` 选一个「提示词来源」对象，两种卡共用开轮、执行、计费和收口：

- 简洁：现有 `loadTurnPrompt` 原样搬进来，行为不变。
- 高级：`features/advanced-chat/prompt-source.ts`，读版本的 `prompt_snapshot`、历史、会话设置，调拼装器。

高级卡不读会话记忆、人设、补充设定；收口后不触发状态栏、记忆栏和富回复诊断。卡类型创建后不变，按卡编号在进程内缓存，不给简洁卡每轮多加一次查询。

`generate.ts` 已有 476 行，两个来源都放新文件，保持在 500 行内。

### 5.2 拼装器（`packages/shared/src/advanced-card/`）

纯函数、无 IO，结构对应 `assemble.py`：`macros`、`world-book`、`text-rules`、`assemble`。历史按轮数取，不带当时的前后置词。总长超过模型上下文时从最早的历史开始去掉，不动系统段和本轮输入。

春水有、但属于它自己缺陷的地方：导入数据里的常驻、副关键词、触发区域我们保留并生效，按「没被春水编辑器弄坏之前」的效果来。概率 0 当成 100、`{{char}}` 是作品名等照旧。

### 5.3 继续剧情、续写、模型参数

- 继续剧情：输入框空着点发送。新开一轮，玩家的话存空串，界面不显示气泡。发给模型的那条只有前后置词；一个都没有时放一句「（请继续）」，因为模型不收空消息。
- 续写：沿用「重新生成」的流程，存成同一条回复的新版本，内容从原文开始往后加。原文先写进新版本再请求模型，所以中途失败也不会丢。按一次收费。
- 续写时发给模型的：原来那一轮照旧，后面接已写的回复，再接一条不带前后置词的续写要求。要求的原文是我们自己写的。
- 模型参数逐项取第一个调过的：本对话 → 玩家全局 → 作者。都没调过就不传，用平台默认。换到兜底模型的那一次不带这些参数。
- 世界书不扫玩家给本对话加的提示词，续写时也不扫正在续写的那条回复（都是春水实测）。
- 只写了 AI 回复的开场白照样列出，点了把那段文字当玩家的话发出去（春水实测）。
- 作者的参数存在草稿里，随版本固定；导出文件里用我们自己的键 `modelParams`，春水的导出没有这一项。

### 5.4 花星尘前的提醒

重新生成、编辑后重新生成、继续剧情、续写四个动作先问一句，可以逐项关、总的关、或 7 天内不再问；这一轮免费时不问。提醒、外观和提示音只存本机。

### 5.5 自动摘要（未做，等用户定收费）

已知（报告第 1、15 节）：默认关；每 20 条消息摘要一次；原话放得下时不插，放不下才插在系统段提示词之后、世界书之前；可手动生成、手改内容。

打算：照会话记忆的做法用后台任务表，每段对话一份摘要，记到第几轮；调用记 `ops.llm_calls`，新增一个 `lane`。还缺两件事：怎么收费（用户定）、摘要的长度上限（要再测）。

### 5.6 作者写的正则

- 服务端：在 Node 的 `vm` 里执行，单条 50 毫秒、每轮总计 200 毫秒，超时跳过这一条并记日志。已在本机验证：会卡死的正则能在 51 毫秒时被中断；正常规则 100 次约 11 毫秒。Node 24、25 都能中断；生产是 Node 22，本机没有，由 CI（Node 22）跑 `regex-runner.test.ts` 确认，没过不合并。
- 前端：放进 Worker，超时就终止重建并显示原文。

## 6. 聊天页

### 6.1 路由

沿用 `/chat/:characterId`，所以大厅、最近对话、收藏、通知的入口都不用改。页面拿到 `card_format='advanced'` 才按需加载新页面；从列表进来时列表已带类型。简洁卡不多发请求，也不加载新代码。

### 6.2 显示

- 判断规则按报告第 10 节。气泡内直接显示的部分用现有依赖 DOMPurify 按实测的保留清单过滤。
- 作者 CSS 限定在聊天页根节点内，`#id` 按结尾匹配（消息里的 id 都加过前缀），部件名和层级与春水手机版一致。返回键和安卓返回手势放在作者 CSS 影响不到的地方，保证任何卡都退得出去。
- 小网页：`iframe srcdoc` + `sandbox`，不给 `allow-same-origin`。只接收自己创建的窗口发来的消息，只认高度和复制两种；玩家调字号时发一条缩放消息进去，不重新加载，里面填到一半的东西不会丢。离屏幕远的消息整条卸载，留同样高的空白。
- 边写边显示：内容截到第一个没闭合的标签，面板一闭合就出现；完整网页写完才出现。
- 改回复按整条原文改；简洁模式「尾部面板由服务端接回」的规则由服务端按卡片类型判断，契约层不拦。
- 引导页单独一层，页面重画不重载，否则玩家填的内容会丢。

### 6.3 作者脚本的隔离

沙箱里读不到登录信息。但 Telegram 和安卓壳会把原生接口注入到所有子窗口，不受沙箱限制，要单独处理：

- 每个小网页是两层沙箱窗口：外层是我们自己的壳，用内容安全策略禁止再开任何外部或 data 网页；内层才放作者内容，同样禁止子窗口、object 和表单跳转。
- 内层最先执行两段脚本：一段遮住 `TelegramWebviewProxy`、`webkit.messageHandlers`、`androidBridge`；一段盯着新增的节点（含影子节点），出现子窗口就立刻移除，防止作者从没遮过的空白子窗口里拿到接口。
- Chromium、WebKit、Firefox 各试 24 种绕法，全部碰不到；去掉防护时同样的绕法能碰到。Chromium 版放在 `ui-tests/tests/advanced-frame.spec.ts`。
- 安卓壳（Capacitor 7）默认只允许主窗口调用插件；系统 WebView 太旧时会退回老接口，子窗口也能调。前端检测到老接口时不运行作者脚本，提示更新系统 WebView。
- 还没在 Telegram 和安卓真机上验证，放在第 5 步，真机不过不发布。

## 7. 编辑器

- 路由只有 `/creation/advanced/:id`。新建时编号由前端生成、地址带 `?new=1`：读不到就给空白页，第一次要存时才在服务端建出来，点进来看看不会多出空草稿。
- 保存逻辑在 `lib/advanced-card/editor-session.ts`（不依赖 React，可单测）：内容始终是完整的一份，每次只替换改到的部分，所以界面上没有的字段会原样存回去。
- 世界书的触发词、与或、排除词在界面上分三项，存的时候：没有排除词存 `keys` + `logic`，有排除词存成春水的表达式写法；拆不了的表达式原样给作者改。
- 去生图页时返回地址带 `?slot=<图位>`，选好图后回来填进对应图位。
- 「导出 JSON」用春水的文件格式（`shared/advanced-card/export.ts`），再导回来逐字一致；图片写当时可访问的地址。Telegram 和安卓里不能直接下载文件，改走系统分享，再不行就复制到剪贴板。
- 停手后自动存草稿；修订号冲突时提示并保留本地内容，不覆盖。
- 保存时以服务端返回的完整内容为底，只改动编辑过的字段。
- 生图回填复用 `use-character-editor-cover.ts` 的往返方式，每个图位各记一份生图会话。
- 预览作品：先保存，再新开一段普通对话，按正常规则扣费。

## 8. 发布

平台现在没有审核环节：`routes/creator-characters.ts` 的 `publishCharacter` 对公开发布直接通过，审核代码只是留着没用。高级卡照此办理，不新增、也不接审核。写入时沿用同样的「直接发布」结果，让大厅可见性判断（`approved_revision`）正常成立。

## 9. 开关与端

新增功能开关 `creation.advanced`：缺省隐藏，三端一起控制建卡入口。已发布的高级卡不受开关影响。按规范给缺省值，并从版本 2 的策略响应里剔除，避免旧前端解析失败。

## 10. 可靠性

| 情况                       | 处理                               |
| -------------------------- | ---------------------------------- |
| 导入重复提交、断网重试     | 前端生成编号，服务端幂等           |
| 图片转存失败               | 卡照常可用，保留原链接，可重试     |
| 保存时另一台设备已改       | 修订号冲突，提示选择，不覆盖       |
| 发第一条消息与发布同时发生 | 沿用现有锁顺序：先锁卡，再锁创作行 |
| 版本快照缺失               | 本轮失败并记错误，不用外壳内容凑合 |
| 作者正则超时               | 跳过该条，其余照常，记日志         |
| 进聊天页的显示内容读取失败 | 显示重试，不影响消息发送状态       |

## 11. 性能

- 每轮多读一列 `prompt_snapshot`（真卡约 1～3 万字节），替换原来读角色卡的那次查询，不增加往返。
- 引导页（约 100 KB）只在还没有消息时下发。
- 新页面和编辑器按需加载，不进公共包。

## 12. 演进与恢复

- 内容结构带 `schema_version`，读取时升级旧结构。`raw_import` 保证转换规则修正后可以重新转换，CG、背景音乐、点选项以后可以直接从里面取。
- 回滚：关闭 `creation.advanced`，再回退前后端。新表和列留着无害；已有的高级卡对话在旧前端会显示成普通对话，所以有公开卡之后只关入口，不回退聊天页。

## 13. 没选的做法

- 把高级内容塞进 `character_creations.draft`：上限、必填检查、列表读取都按简洁卡写，且幂等字段会让大内容存两份。
- 单独一套会话和消息表：大厅、分成、最近对话都要重做，且两套计费更容易出错。
- 服务端导入时同步下载全部图片：图床慢会拖垮导入，失败也难重试。

## 14. 风险

- 引导页复制在 Telegram 和安卓壳里能不能接住，必须真机测；接不住，这类卡开不了局，需要改开局方式。
- 作者 CSS 可能按春水的内部层级写，部件名对上也可能错位，要用真卡看。
- 还没有带世界书、文本规则的春水原生真卡，目前靠探测卡验证。
- 作者的 CSS 和引导页会加载外部字体等资源，国内可能慢；加载失败不能挡住内容显示。
