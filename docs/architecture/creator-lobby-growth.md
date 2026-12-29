# 创作者、大厅与增长

> 本文只写现状，是 [架构说明](../ARCHITECTURE.md) 的业务细节部分；改到这块时再读。历史做法查 git 历史。

## 用户角色创作与 AI 审核

`app_core.character_creations` 保存作者草稿、可见性和审核revision，`character_access_grants` 固定历史收藏/使用资格，`character_cover_assets` 保存私有持久封面身份。作者更新只改变卡片；`app_core.character_versions` 持有不可变内容，`experience.chat_sessions.character_version_id` 在第一条真实用户轮次写入事务内绑定，空会话不固定，分支继承。生成、换回复、角色附图和已聊详情读取相同版本，官方卡原行为保持。保存草稿不会覆盖已发布runtime。11-02 AI审核通过服务端已存draft_runtime后，以固定approved/reason结果及expected_revision提交CAS发布；拒绝/格式异常均不替换卡级已发布内容。审核正文由managed text key creator_character_review_prompt维护，JSON schema、严格解析、权限和结果字段由代码固定；固定验收使用模拟结果；Admin一级「角色卡审核」维护规则，独立试审API复用相同模型和硬编码协议，可使用未发布正文且不改配置或卡；旧人工待审页面、列表/详情/人工决定HTTP入口已退场，不再由运营逐卡审批。当前仅审核文字资料。本人创作、封面和润色通过独立鉴权API；展示DTO不包含私有system prompt。润色复用generation既有provider transport，独立于用户收费聊天，不写聊天历史；预设与背景由shared固定Markdown组合。

## 大世界卡（导入现成的卡）

界面上叫「大世界卡」，上面那种叫「纯文本卡」；代码和表里沿用 `advanced` / `simple`。和纯文本卡是两套，靠 `character_creations.card_format`（`simple` / `advanced`）分开，创建后不变。归属、可见性、大厅、收藏、评论共用同一行外壳；正文只在 `app_core.advanced_card_drafts`，发布后写成不可变的 `advanced_card_versions`。

- 入口：创作页「大世界卡」导入（春水、风月、酒馆的 JSON / PNG，酒馆另有 CHARX）或新建，编辑页 `/creation/advanced/:id`。识别和转换都在服务端 `features/advanced-card/convert/`，原文件整份留在 `raw_import`，不返回前端。
- 写入只走 `app_core.mutate_advanced_card`：同一事务里先写外壳、再写正文。外壳请求必须带正文的 `content_hash`，否则只改正文的保存会被外壳函数当成重复请求丢掉。
- 简洁接口改不动高级卡，反过来也一样：类型不一致按「不存在」处理。
- 编辑页每次存完整的一份，只替换改到的部分，所以界面上没有的字段会原样保留。
- 编辑页的预览和对话页共用 `components/advanced-chat/advanced-stage.tsx` 及同一批部件，按手机真实大小画好再整体缩小。改对话页的层级、底色或部件名只改这一份，预览自动跟着变；对比用例是 `packages/ui-tests/tests/advanced-preview-match.spec.ts`。
- 引导页和平台美化可以说一句话来改（`POST /api/advanced-cards/:id/assist`，免费，只返回改好的内容、不保存）。模型走状态栏那条通道，台账 lane 是 `card_guide` / `card_look`。已有内容只收改动片段，每段都要对得上原文（`features/advanced-card/assist/edits.ts`）；模型自己编的外部图片、字体地址会去掉。整页色值存的是「色相 饱和度% 亮度%」，模型写 `#rrggbb` 由服务端换算，引用处包上 `hsl()`。
- 美化改完，编辑页在看不见的地方按白天、夜间各量一遍（`lib/advanced-card/stage-inspect.ts`），只把这次新带来的问题交回去再改一次，还剩的直接告诉作者。人设、世界书、破甲词不提供代写，鼓励作者自己写。
- 大厅、作者主页、收藏、角色资料和「我的作品」的封面右上角带「大世界」标记，纯文本卡不带。列表接口只在大世界卡上返回 `card_format`，缺省就是纯文本卡。
- 外链图片由 `lib/remote-image.ts` 转存：只允许公网 https，按解析到的地址连接，每次跳转都重查。

## 创作者数据

Frontend `/creation/data` → `lib/api/creator-analytics.ts`（用户隔离React Query）→ Telegram鉴权 `/api/creator/analytics` → creator analytics repository。一个只读接口按 section 返回 overview / works / rewards / feedback / characters，严格shared schema及服务端分页。首页每类3条，列表默认4条，选卡8条；page_size上限20。北京时间自然日、as_of分页截止时间、同一角色与周期过滤贯穿总览和明细。当前获赞/收藏独立于期间；评论按期间读取。

权威源：app_core.character_creations确定本人归属；experience.chat_history按(session_id,turn_index)合并成功revision，先取最早成功时间再筛窗口，排除作者及branch_inherited_turns范围；分支引用与会话message_count不参与。按同卡玩家>=10轮和>=2自然日衡量深聊/回访，跨卡总人数按人去重。billing.character_creator_rewards将credited_amount按created_at计正、reversal_recovered_amount按reversed_at计负，不把毛奖励/抵扣当到账，不按当前visibility过滤。公开反馈沿用稳定匿名作者；不向浏览器返回玩家ID、私人对话或原始draft。

参数化SQL限本人范围，事务只读、单查询6秒/事务8秒、服务端503明确失败；封面URL在事务外复用签名resolver，失败降级占位。无新DB对象/物化统计/后台任务，不写账务。现有隔离creator验收新增真实Prisma SQL PREPARE/EXECUTE验证；普通backend tests不触远端DB。页面fixture仅在ui-tests中，不进入生产组件。

## 角色心愿墙

`/wishes`、`/wishes/:id` 与 `/wishes/:id/allocate` → 身份隔离的 `lib/api/character-wishes.ts` → Telegram认证 `/api/character-wishes` → `features` 三张功能表及限定 service_role 的读写 RPC（新代码经 `callDbFunction` 直连）。心愿全站公开，API与数据库拒绝private；发布默认匿名，可选署名（`character_wishes.is_anonymous`），署名时 DTO 的 `author.name` 取当前昵称，匿名时为 null，任何时候都不输出许愿者 ID。支持使用显式布尔、唯一(wish,user)，人数包含许愿者本人。分页上限20；列表入口不提前读取心愿列表。列表 `filter=all|bounty`（悬赏中=征集中且未过截止）、`sort=newest|popular|bounty`（悬赏最高只按悬赏中的金额排，其余按最新），并返回 `open_bounty_count` 与本人 `pending_allocation_count`（「我的心愿」红点）。

角色回应只接受本人已有公开有效版本，展示已发布快照。回应关系和现有 `notifications`（kind=`character_wish_response`）在一个事务内写入，business_key去重；公开卡变私密/下架时不再在墙上展示。发布请求可带独立 `wish_id`，关联失败仍返回已发布角色及 `wish_response.status=not_linked`（规则拒绝时带 `reason`，前端只说明原因、不给重试），前端单独重试回应。来源保留在本地草稿流程元信息，不进入角色设定；封面生成往返保持同一草稿。

### 星尘悬赏（2026-12-19 `20261219_wish_bounty.sql`）

许愿人发布时可选 0/300/1000/3000 星尘（`CHARACTER_WISH_BOUNTY_TIERS`）。规则对用户只露金额、截止和结果，细则收在「?」抽屉：

- **托管**：发布与扣款同一事务，`billing.hold_wish_bounty` 经 `apply_wallet_debit`（`entry_type=wish_bounty_hold`，先扣分成池）扣下并写 `billing.wish_bounties`（collecting，征集截止=发布+7天、分配截止=+10天）；余额不足整条不落，接口 402 `INSUFFICIENT_CREDITS`，前端跳充值。客户端 `request_id` 保证重试不重扣。平台不加钱、无保底。
- **回应资格**（仅悬赏心愿）：卡片首次发布晚于心愿、每位作者一张、不能回应自己的心愿、征集结束不再收；拒绝码 `WISH_CARD_NOT_NEW` / `WISH_ALREADY_RESPONDED` / `WISH_OWN` / `WISH_BOUNTY_CLOSED`（409）。悬赏心愿不显示「用已有作品回应」。
- **撤回**：征集中无回应可撤回，`billing.refund_wish_bounty` 经 `refund_wallet_debit`（`reason=wish_bounty`）原路退回、分成池恢复；有回应后锁定（`WISH_BOUNTY_LOCKED`）。不能提前结束征集。
- **到期推进**：pg_cron `character_wish_bounty_deadlines`（每5分钟）调 `features.close_due_character_wish_bounties`：0 张回应全额退回；1 张直接全给；多张转 allocating 并通知许愿人（`allocate_due`）。分配到期未分时按 `features.wish_bounty_turns`（许愿人与每张卡的有效轮数）用最大余额法自动分（余数按小数大、先回应、character_id 排序），全 0 平分。
- **手动分配**：`POST /api/character-wishes/:id/allocation` → `features.allocate_character_wish_bounty`，必须全部分完（可全给一张），整页一个 `request_id` 幂等；可选 ≤60 字公开评价，写成该卡评论并记 `character_wish_responses.review_comment_id`，评论区标「许愿人」（`is_wish_owner_review`）。没有运营人工判定，凑数回应靠评价约束。
- **发放**：`billing.award_wish_bounty` 每张卡一条 `grant_bonus_credits`（`entry_type=wish_bounty_award`），与作者分成同样计入 `creator_reward_credits`（再花不产生二次分成），明细在 `billing.wish_bounty_awards`。通知 kind=`character_wish_bounty`，metadata `{wish_id, event}`，event 为 `allocate_due` / `refunded` / `auto_settled` / `awarded` / `not_awarded`。创作数据收益把悬赏到账并入（kind=`bounty`），消费明细显示「心愿悬赏 / 悬赏退回 / 悬赏收入」。
- 对账口径：已托管 = 已发放 + 已退回 + 在途（collecting/allocating）。本地隔离验证 `bash scripts/test-wish-bounty-migration.sh`；页面验收场景 `wishes-bounty`。

## 角色详情署名与公开作者空间

用户卡详情通过既有 character_creations 归属关系读取当前昵称。大厅卡片不显示署名，导入卡沿用卡片自己的作者字段。公开空间 /creators/[id] 按作者的公开别名分页获取当前可发现的用户作品，排除测试卡。空间仅使用已发布版本，私人访问和历史会话资格不扩大公开范围。公开别名与昵称无关，不能用于鉴权。旧作品无需重发或数据回填。

每页最多12张，点赞（卡片赞+回复赞）和收藏直接随该页返回；用于判断是否有下一页的第13张不查计数。列表简介最多120字。首次加载的私有作品封面批量读取和签名，后续复用签名缓存。隔离数据库验证复用 scripts/test-creator-characters-local.sh。

## 续章的展示

续章在展示上就是一张带「续章」标记的卡（`kind: 'continuation'`），点赞、收藏、评论、举报复用角色卡接口。

| 位置     | 接口                                    | 说明                                                                 |
| -------- | --------------------------------------- | -------------------------------------------------------------------- |
| 底卡详情 | `GET /api/characters/:id/continuations` | 「玩家的续章 · N」，最热按接手人数排，人数不返回                     |
| 续章详情 | `GET /api/characters/:id`               | 多带 `continuation_detail`；下架、撤回只有分享者自己看得到           |
| 大厅搜索 | `GET /api/continuations?q=`             | 角色卡在前端本地匹配，续章走这个接口，结果拼在后面；没有搜索词时不变 |
| 作者空间 | `GET /api/creators/:id/continuations`   | 作者分享过才多出「续章」一栏                                         |
| 我的创作 | `GET /api/creator/continuations`        | 带接手人数和收益，只给本人；改封面标题简介、撤回、重新公开           |
| 收藏     | `GET /api/favorites`                    | 和角色卡混排                                                         |

链接：Telegram `startapp=ct_<id>`，网页和安卓 `/characters?continuation=<id>`，都在大厅打开详情。功能开关 `chat.continuation_share`。

## 大厅推荐

公开角色目录继续共享缓存；鉴权POST `/api/characters/recommendation` 兼容个人顺序ID和批次时间，新客户端可选取前12张公开角色摘要，支持open/resume/refresh/undo；曝光POST同路径`/exposures`合并最多40张。private no-store、每用户短事务锁、request_id/CAS、当前/上一批恢复，前端按用户隔离query/storage与返回位置。24h只在新浏览判定，浏览中不定时重排；搜索/最新沿用原用途。

`features.lobby_recommendations`保存当前/上一批完整顺序与3批头部摘要；`lobby_exposures`保存每用户卡最近实际曝光及3批幂等环。均RLS开启、仅后端权限，跨schema FK到app_core根用户/角色，删除级联。曝光需50%连续1秒，遮挡/hidden/搜索/最新/恢复中不计，前端合并、失败不阻塞。

原lobby_ranking_scores增加qualified-v1与可信分/样本/时间。启动及每小时在专用连接的任务锁内核对成功记录。同一评分口径24小时内跳过历史聚合；评分与完成时间在同一事务提交，失败按下次检查重试。评分job只以资历过滤后达到样本门槛的新证据写可信记录，不回填旧分。当前成熟低分优先；缺近期样本保留过去可信分，超过90天只给探索机会。抽选底线40、头档70是初版值；可轮换头档不足可用其他可靠卡补位。相邻前12目标最多2张重复，质量/库存不足时有标记地放宽，不保证没有库存时硬兑现。金框仍由列表/详情/收藏共用的全局资格出口决定，不按个人前排位置产生。

运营复用`lobby_ranking_params.rotation`（默认直接全量、24h、重复2、探索2）。2026-11-03 起停用运营固定位/主推候选：后端不再读取 `lobby_pinned_characters`，推荐排序、金框与个人轮换均按无固定位逻辑运行（数据库配置行保留未删）。运营不展示启用/灰度开关，保留新表和证据，不DROP。固定SQL/算法/HTTP验收`pnpm test:lobby-ranking`，UI `@lobby-rotation`沿用本地环境，未连接真实业务数据。

**大厅评分资格**：仍由 `lobby-ranking-refresh-job` 的独立连接离线聚合、短事务覆盖 `features.lobby_ranking_scores`，不进入大厅请求路径。以每个用户首次向某卡发起聊天的历史时间为准，要求全平台首次有效聊天满24小时、至少10个有效逻辑轮次完成在先；成功且输入/回复非空才算资历，同轮重生成只算一次。完成时间优先使用不早于记录创建的结算时刻，旧记录缺失时退回创建时间，不能证明旧记录秒级真实完成先后。D30/R48原参数、合格用户的发起轮次统计和观察期保持；活动卡无合格用户仍输出零样本，不能沿用旧成熟资格。

## 拉新、社群与增长弹窗

**拉新与社群**：裂变邀请在 `routes/invite.ts`，2026-12-10 起拉新奖励改送邀请人免费畅聊（`features/growth/invite-rewards.ts` 两段式：`traffic.check_*` 只读判定 → 后端算顺延起点 → `traffic.grant_invite_reward` 锁关系复判、记台账、发畅聊），挂点在每轮结算后、支付入账后和 `/api/invite/bind` 成功后。官方社群入群奖励在 `routes/community.ts`（webhook 自动 + 既有成员手动校验），现在送畅聊天数（见 [VIP 与畅聊](../architecture/vip-free-zone.md)）。TG 简介挂链接每日星尘在 `features/bio-link/`（`billing.grant_bio_link_reward`）。

**增长弹窗与实验**：`GET /api/growth/prompts` 返回当下满足条件的弹窗（进群、VIP、简介挂链接），展示上限由 `features.record_growth_prompt_event` 原子判定。A/B 实验配置在运营配置 `growth_experiments`，规则与台账见 [docs/experiments](../experiments/README.md)。
