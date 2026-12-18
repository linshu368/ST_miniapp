# 设计：心愿墙星尘悬赏

规则见 `prd.md`。本文件只写怎么做。

## 1. 复用调研

| 检索对象                                                                                                                                                               | 结论                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `features.character_wishes / _supports / _responses` + `character_wish_dto / list / read / mutate`（`20261102_character_wishes.sql`，11-23 改名后生产原文 md5 已采集） | **扩展**：心愿表加 `is_anonymous`，回应表加 `review_comment_id`；四个函数原地改写（list 加带默认值的 `p_filter`，需 DROP 旧签名） |
| `billing.apply_wallet_debit`（生产 src md5 `e10657899b8f333940be51073c85eb05`）                                                                                        | **复用**做托管扣款，`main_only`；按原文精确替换把 `wish_bounty_hold` 加进允许类型                                                 |
| `billing.refund_wallet_debit`                                                                                                                                          | **原样复用**做退款（按 debit_key 原路退、恢复分成池、幂等），reason=`wish_bounty`                                                 |
| `billing.grant_bonus_credits`（src md5 `22f22fe535c4b4879b740c0765562c79`）                                                                                            | **复用**发放；精确替换让 `wish_bounty_award` 也计入分成池（悬赏收入再花出去不产生 40% 分成，口径同作者分成）                      |
| `features.create_character_comment`                                                                                                                                    | **不复用**：它有每分钟 3 条限流且一次分配可能多张卡；分配函数直接插 `features.character_comments`（遵守同一 body CHECK）          |
| `features.notifications` + `uq_notifications_business_key`                                                                                                             | **复用**，新 kind `character_wish_bounty`，business_key 去重                                                                      |
| 轮数口径 `features/creator/analytics-query.ts`                                                                                                                         | **复用同一口径**（success、去掉分支继承轮、按 session×turn 去重），用 `idx_chat_history_character_user_created_at`                |
| 余额不足 402 `INSUFFICIENT_CREDITS` + 前端 `lib/recharge-redirect.ts`                                                                                                  | **复用**                                                                                                                          |
| `wallet-spending.ts` 的奖励/退款分段                                                                                                                                   | **扩展**三种文案                                                                                                                  |
| 创作数据 `analytics-query.ts` 的 `reward_events`                                                                                                                       | **扩展**一类 `bounty` 收入                                                                                                        |
| `linkPublishedWish`（发布时关联心愿）                                                                                                                                  | **扩展**返回拒绝原因                                                                                                              |
| 前端 `character-wishes-*.tsx`、`lib/api/character-wishes.ts`                                                                                                           | **扩展**；新增分配页一个组件文件                                                                                                  |
| pg_cron 先例 `20261203_usage_time.sql`（两层 IF 兼容 TEST 无 pg_cron）                                                                                                 | **复用写法**                                                                                                                      |

不新建后台任务表：到期处理是对 `wish_bounties` 状态的一次性推进，没有重试/租约需求；单条失败在子事务里吞掉，下一轮 5 分钟后自然重试。

## 2. 新对象坐标（CONTRACT §3.2）

### 2.1 `billing.wish_bounties`（M）

- 含义：每条有悬赏的心愿一行，记托管金额、托管/退款流水、状态与两个截止时间。
- 权威写入：`billing.hold_wish_bounty / refund_wish_bounty / open_wish_bounty_allocation / award_wish_bounty`（仅由 `features` 的心愿函数调用）。读者：心愿列表/详情函数、分配函数、到期函数。
- 生命周期：永久保留（钱）。
- 跨域引用：`wish_id` 软引用 → `features.character_wishes`；`owner_user_id` FK → `app_core.users`（ON DELETE CASCADE，与流水一致）；`hold_ledger_id`/`refund_ledger_id` FK → `billing.wallet_ledger`。
- 已有事实：`wallet_ledger` 只有流水，没有表记"托管中/待分配"的状态 → 新表，不复制流水金额以外的事实。
- 列：`wish_id uuid PK`、`owner_user_id`、`bounty_credits numeric(14,1) CHECK IN (300,1000,3000)`、`status text CHECK IN ('collecting','allocating','settled','refunded')`、`collect_ends_at`、`allocate_ends_at`、`hold_ledger_id NOT NULL`、`refund_ledger_id`、`settle_source text CHECK IN ('manual','auto','single')`、`allocation_request_id uuid`、`settled_at`、`created_at`。状态与列一致性用 CHECK 锁住（settled ⇔ settled_at/settle_source 非空；refunded ⇔ refund_ledger_id 非空）。
- 索引：`(collect_ends_at) WHERE status='collecting'`、`(allocate_ends_at) WHERE status='allocating'`。

### 2.2 `billing.wish_bounty_awards`（M）

- 含义：一次悬赏发给某张卡的一行（只存 >0 的）。
- 权威写入：`billing.award_wish_bounty`。读者：心愿详情、创作数据收益。
- 生命周期：永久保留。
- 跨域引用：`(wish_id)` FK → `billing.wish_bounties`；`character_id` 软引用 → `app_core.characters`（卡删了钱的记录也要留）；`creator_user_id` FK → `app_core.users`；`ledger_id` FK → `billing.wallet_ledger`。
- 列：PK `(wish_id, character_id)`、`creator_user_id`、`award_credits numeric(14,1) > 0 且为整数`、`chat_turns integer >= 0`（结算时快照，自动分配的依据）、`ledger_id NOT NULL UNIQUE`、`created_at`。

### 2.3 新列

- `features.character_wishes.is_anonymous boolean NOT NULL DEFAULT true`：E 表自身的展示属性，同模块在创建时写入；存量全是匿名 → 默认 true 不需要回填。
- `features.character_wish_responses.review_comment_id uuid`：S 表，许愿人分配时写；软引用 → `features.character_comments`。评价正文只存在评论表一处，详情与评论区都读它；部分索引 `WHERE review_comment_id IS NOT NULL` 供评论区标"许愿人"。

### 2.4 函数

| 函数                                                                           | 域/新旧             | 作用                                                                             |
| ------------------------------------------------------------------------------ | ------------------- | -------------------------------------------------------------------------------- |
| `billing.hold_wish_bounty(p_wish_id, p_user_id, p_credits)`                    | billing 新          | 插 bounty 行 + `apply_wallet_debit`（debit_key `wish_bounty_hold:<wish>`），幂等 |
| `billing.refund_wish_bounty(p_wish_id)`                                        | billing 新          | `refund_wallet_debit`（refund_key `wish_bounty_refund:<wish>`）→ refunded        |
| `billing.open_wish_bounty_allocation(p_wish_id)`                               | billing 新          | collecting → allocating                                                          |
| `billing.award_wish_bounty(p_wish_id, p_awards jsonb, p_source, p_request_id)` | billing 新          | 校验总额=悬赏、逐卡 `grant_bonus_credits` + awards 行 → settled                  |
| `features.character_wish_dto`                                                  | 改写                | 加 `bounty`、`author`                                                            |
| `features.list_character_wishes(..., p_filter text DEFAULT 'all')`             | DROP+CREATE         | 筛选 `bounty`、排序 `bounty`、`open_bounty_count`、`pending_allocation_count`    |
| `features.read_character_wish`                                                 | 改写                | 卡片加 `responded_at/is_mine/chat_turns/award_credits/review`                    |
| `features.mutate_character_wish`                                               | 改写                | create 带悬赏与署名；withdraw 退款或拒绝；respond 新规则；新动作 `allocate`      |
| `features.wish_bounty_turns(p_wish_id)`                                        | features 新（内部） | 许愿人 × 每张有效回应卡的轮数，分配页与自动分配共用                              |
| `features.close_due_character_wish_bounties()`                                 | features 新         | 到期推进，pg_cron 每 5 分钟                                                      |
| `billing.apply_wallet_debit` / `billing.grant_bonus_credits`                   | 精确替换            | 各一处字面替换，守卫前后 md5                                                     |

billing 新函数只授权 `postgres`（由 SECURITY DEFINER 的 features 函数调用），不给 service_role。features 新/改函数维持只给 service_role（到期函数只给 postgres）。

### 2.5 约束

- `wallet_ledger_entry_type_check` 追加 `OR entry_type IN ('wish_bounty_hold','wish_bounty_award')`（读出现有表达式再拼，TEST/生产表达式不同，NOT VALID 照旧）。
- `notifications_kind_check` 加 `character_wish_bounty`；形状检查加一支：personal/interaction、metadata 只含 `wish_id`、`event`（`allocate_due|refunded|auto_settled|awarded|not_awarded`），`action_path` 为 `/wishes/<id>` 或 `/wishes/<id>/allocate`。

## 3. 关键流程

锁顺序统一：（回应时先 `characters FOR SHARE`）→ 心愿行 `FOR UPDATE` → bounty 行 `FOR UPDATE` → 钱包（扣/退/发函数内部）。手动分配、到期任务、回应、撤回都先锁心愿行，所以互斥。

- **发布**：插心愿 → 有悬赏则 `hold_wish_bounty`。余额不足时 `apply_wallet_debit` 抛 `MAIN_CREDITS_INSUFFICIENT`，整事务回滚。客户端 UUID 重试：心愿已存在且 body/档位/署名一致 → 返回原结果，不重复扣（bounty 行与 debit_key 都唯一）；不一致 → P0409。
- **撤回**：无悬赏照旧。有悬赏：collecting 且无任何回应行 → `refund_wish_bounty` + withdrawn；有回应或已过征集 → `P0409 wish_bounty_locked`；settled/refunded 后允许撤回（只是隐藏）。
- **回应**（有悬赏时额外检查）：`status='collecting' AND now()<collect_ends_at`（否则 `wish_bounty_closed`）；卡首次发布时间（`character_versions` audience='published' 的最早 created_at）> 心愿创建时间（否则 `wish_card_not_new`）；同作者已有回应卡（`wish_creator_already_responded`）；回应者是许愿人（`wish_own`）。全部 P0409 + 机器可读 message，后端映射成 409 不同 code。
- **征集到期**：有效回应卡 = 回应行中 `can_discover_character` 为真的卡。0 → 退款 + 通知 `refunded`；1 → 全给 + 通知许愿人 `auto_settled`、作者 `awarded`；≥2 → `allocating` + 通知 `allocate_due`（带截止时间）。
- **手动分配**：心愿行锁内校验许愿人、`status='allocating'`、金额为非负整数且只给有效卡、总和恰为悬赏额；评价 1–60 字、无控制字符、只给有效卡。重复提交：已 settled 且 `allocation_request_id` 相同 → 返回成功；否则 `wish_bounty_not_allocating`。每张有评价的卡插一条评论（作者=许愿人）并回填 `review_comment_id`。通知作者 `awarded / not_awarded`。
- **分配到期**：按轮数最大余额法取整（并列按回应时间早者优先）；总轮数 0 → 平分、余数给最早回应。若到期时有效卡已为 0 → 退款。通知许愿人 `auto_settled`、作者 `awarded / not_awarded`。
- **到期函数**：`FOR ... SELECT wish_id ... ORDER BY 截止时间 LIMIT 50`，每条在 `BEGIN ... EXCEPTION WHEN OTHERS` 子事务里处理，心愿行 `FOR UPDATE SKIP LOCKED`，锁内复核状态与截止时间；失败 `RAISE WARNING`（进 cron.job_run_details）并继续下一条。

## 4. 接口与契约（`packages/shared/src/api/character-wishes.ts` 为准）

- 列表 query：`filter: 'all'|'bounty'`（默认 all）、`sort` 加 `bounty`；返回加 `open_bounty_count`、`pending_allocation_count`（当前用户待分配数，游客 0）。
- `CharacterWish` 加 `bounty: {credits,status,collect_ends_at,allocate_ends_at,settle_source}|null`、`author: {name}|null`（署名才有，名字 = display_name → tg_first_name → "玩家"，不暴露头像与 tg 信息）。
- 卡片加 `responded_at`、`is_mine`（当前用户是卡作者）、`chat_turns`（仅许愿人可见，否则 null）、`award_credits`、`review`（发放后公开）。
- 创建加 `bounty_credits`（0/300/1000/3000，默认 0）、`anonymous`（默认 true）。
- 新 `POST /api/character-wishes/:id/allocation`：`{ request_id, awards[{character_id,credits}], reviews[{character_id,text}] }` → `{ settled: true }`。
- 错误：402 `INSUFFICIENT_CREDITS`；409 `WISH_BOUNTY_CLOSED / WISH_CARD_NOT_NEW / WISH_ALREADY_RESPONDED / WISH_OWN / WISH_BOUNTY_LOCKED / WISH_BOUNTY_NOT_ALLOCATING`，其余维持原映射。
- 发布关联：`wish_response.reason?: 'closed'|'card_not_new'|'already_responded'|'own_wish'|'unavailable'`。
- 通知：`NotificationKind` 加 `character_wish_bounty`，metadata `{wish_id, event}`；前端只按校验过的 metadata 拼路径。
- 评论：`CharacterComment.is_wish_owner_review`。
- 消费明细：`wish_bounty_hold` → 「心愿悬赏」扣；refund reason `wish_bounty` → 「悬赏退回」；`wish_bounty_award` → 「悬赏收入」。
- 创作数据：`reward_events` 加 `billing.wish_bounty_awards`（按卡计入 earned）。

后端心愿仓储随本次改到直连（`callDbFunction`），旧的 `getDomainDb('features')` 调用同时迁走（规则：改到哪迁到哪）。

## 5. 前端

- `character-wishes-list.tsx`：筛选条「全部 / ✦ 悬赏中 N」、排序加「悬赏最高」、卡片 ✦ 标签与状态；"我的"红点。
- `character-wish-composer.tsx`：档位 chips、匿名/署名切换、余额（复用钱包 hook）、不足跳充值。
- `character-wish-detail.tsx`：正文下方悬赏条 + "?" 规则抽屉；有悬赏隐藏"用已有作品回应"；作者看到"你的作品"；发放后每张卡金额与评价；许愿人待分配时"去分配"。
- 新 `app/(main)/wishes/[id]/allocate/page.tsx` + `components/creation/character-wish-allocate.tsx`：按轮数预分、±5%、平分、全给它、评价、确认抽屉。
- 超过 500 行的组件顺手拆（`lint:complexity`）。

## 6. 可靠性

| 方面   | 设计                                                                                                                                                              |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 超时   | 后端 RPC 8 秒（沿用）；分配同一事务内最多 ~20 张卡的发放，远低于 8 秒                                                                                             |
| 幂等   | 发布：心愿 id + debit_key 唯一；退款：refund_key 唯一（`refund_wallet_debit` 自带）；发放：awards PK + bounty 状态机 + `allocation_request_id`；通知 business_key |
| 并发   | 所有改动先锁心愿行；到期任务 SKIP LOCKED；同作者一张在锁内检查                                                                                                    |
| 事务   | 每个动作一个函数调用一个事务；扣款与心愿、发放与状态同生同灭                                                                                                      |
| 补偿   | 无外部调用，不需要补偿；失败整体回滚                                                                                                                              |
| 降级   | 到期任务失败不影响页面；下一轮重试；超过截止后手动分配仍允许，直到任务处理掉                                                                                      |
| 限流   | 发布要扣钱本身是门槛；回应沿用既有限制                                                                                                                            |
| 容量   | 心愿 47 条、回应 66 条，轮数查询走 `(character_id,user_id,created_at)` 索引                                                                                       |
| 可观测 | 路由日志加 `wish_id`、`bounty_credits`、`public_error_code`；到期失败 `RAISE WARNING` 进 `cron.job_run_details`；对账 SQL 写进 implement.md                       |

## 7. 最小充分方案

不做：众筹追加、运营判定、悬赏配置 key（档位与天数写死在函数与契约里，改动需要迁移，符合"规则稳定"）、后台任务表、单独评价表、通用托管框架。

## 8. 演进与恢复

- 顺序：迁移（TEST → 生产）→ 后端 → 前端。迁移后旧后端照常：列表多了默认参数、DTO 多了键（zod 非 strict 会丢弃）、创建不带悬赏即免费。
- 旧数据：存量心愿全部匿名、无悬赏，不回填。
- 停止条件：生产出现扣款与 bounty 行不对应、或到期任务连续报 WARNING → 前端隐藏档位（只能选免费），在途悬赏由到期函数按规则结清。
- 回滚：迁移执行后不改原文件；需要撤功能时 forward-fix：前端隐藏入口；已托管的钱继续按规则发放或退回，不删表。两处资金函数替换可由反向精确替换回滚。
