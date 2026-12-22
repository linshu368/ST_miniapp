# 定向反馈收集弹窗 · 技术设计

## 1. 复用调研

| 检索对象            | 位置                                                                                                                                                                | 结论                                                                                                                                                                                                                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 回访公告弹窗        | `frontend/src/components/notifications/entry-notification-dialog.tsx`                                                                                               | **复用视觉结构**（Radix Dialog、`z-[10020/10021]`、`rounded-[24px]` 卡片、头部渐变、`max-h-60` 滚动正文、底部 `border-t` 操作区）。不直接改它：它的 props 是通知列表，硬塞表单会让两个功能耦合。新建 `feedback-campaign-dialog.tsx` 复刻同一套 class，不抽公共组件（只有两处使用，抽象收益低） |
| 回访公告摘要请求    | `GET /api/notifications/entry-digest`（`routes/notifications.ts:190`，后台优先级、每次打开一次、`staleTime 60s`、`retry:false`）+ `useEntryNotificationDigestQuery` | **复用来携带待弹问卷**：响应加可选字段 `feedback_campaigns`，客户端**不新增入场请求**（性能约束，见 §8.1）                                                                                                                                                                                     |
| 公告弹窗宿主        | `frontend/src/components/notifications/entry-notification-host.tsx`                                                                                                 | **扩展**：同一宿主里决定本次弹问卷还是公告，问卷弹窗组件按需动态加载；不新增宿主、不改 `providers.tsx` 与 `growth-prompt-host.tsx`                                                                                                                                                             |
| 弹窗位              | `frontend/src/lib/growth/prompt-visit.ts` `claimPromptSlot / isPromptSlotTaken`                                                                                     | **复用**，问卷与公告共用公告宿主已有的抢位逻辑                                                                                                                                                                                                                                                 |
| 平静时刻判断        | `entry-notification-host.tsx` `isCalmMoment / isEntryNotificationRoute`                                                                                             | **复用**：导出路由判断，问卷宿主只在同一组入口路由弹                                                                                                                                                                                                                                           |
| 礼券金色            | `growth-prompt-card.tsx`                                                                                                                                            | 只借「+N 星尘」徽标的金色渐变 class                                                                                                                                                                                                                                                            |
| 星尘发放            | `billing.grant_bonus_credits(uuid,numeric,text,text,text,jsonb)`                                                                                                    | **复用**，`entry_type='survey_reward'`（已在 CHECK 内、星尘明细已展示）、`reference_type='feedback_campaign'`（无约束），不改 CHECK、不改明细页                                                                                                                                                |
| 星尘明细            | `backend/src/infrastructure/repositories/wallet-spending.ts`                                                                                                        | 已按 `survey_reward` 展示「问卷填写奖励」，**不改**                                                                                                                                                                                                                                            |
| 一次性标记          | `features.user_marks`                                                                                                                                               | **不复用**：key 是固定登记表，不适合每份问卷动态 key，也无法给运营做投放统计                                                                                                                                                                                                                   |
| 旧短剧问卷          | `20261113_drama_survey.sql` / `analytics.drama_survey_responses`                                                                                                    | **不复用**：题目写死、放错域、registry 标 drop                                                                                                                                                                                                                                                 |
| 个人通知 / 运营赠送 | `admin.send_personal_notification`、`066_admin_outreach_credit_grant.sql`                                                                                           | 参考 tg_id 解析与审计写法；不复用其 RPC（走 supabase-js，新代码按规则直连）                                                                                                                                                                                                                    |
| 运营后台 API        | `backend/src/routes/admin-free-zone.ts` + `features/admin-access/session.ts` `authorizeAdminActor`                                                                  | **复用**鉴权与路由写法，actor 来自服务端                                                                                                                                                                                                                                                       |
| 菜单与 CLI          | `admin-client/src/menu.ts` `ANCHORED_VIEWS / DEDICATED_VIEW_LABELS`、`admin-cli/src/coverage.ts`                                                                    | **扩展**：新增专用页 `feedback_campaigns`，补 CLI 命令                                                                                                                                                                                                                                         |
| 端标识              | `shared/src/api/client-policy.ts` `CLIENT_SURFACES / parseClientSurface`、`frontend/src/lib/policy/runtime-surface.ts` `currentClientSurface()`                     | **复用**。注意 `lib/api/client.ts` 对 Cookie GET 会降级为 Simple Request 省略 `X-Client-Surface`（`client.retry.test.ts:457`），所以摘要请求用 `?surface=` 查询参数传端（加查询参数不破坏 Simple Request）                                                                                     |
| 数据库访问          | `backend/src/lib/db.ts` `queryRestShapedRows / callDbFunction`                                                                                                      | **复用**直连                                                                                                                                                                                                                                                                                   |
| 邮箱身份            | `app_core.email_identities` ⋈ `auth.users`                                                                                                                          | 发布函数内解析，不在后端另查                                                                                                                                                                                                                                                                   |

## 2. 数据落位（CONTRACT §3.2）

全部放 `features` 域（随本功能上下线），表名前缀 `feedback_campaign`。钱只进 `billing.wallet_ledger`，业务表只存 `wallet_ledger_id`。

### 2.1 `features.feedback_campaigns`（E）

- 含义：一份反馈问卷（运营配置 + 发布后冻结的内容与名单输入）。
- 权威写入：`backend/src/features/feedback-campaigns/admin-*`（草稿 CRUD 直连 SQL；发布 / 结束走 DB 函数）。读者：用户侧 pending 查询、运营平台、CLI。
- 生命周期：永久保留（发布过的问卷关联资金流水与回答）；草稿可硬删。
- 列：
  - `id uuid pk default gen_random_uuid()`
  - `name text`（1–60，内部名）
  - `title text`（1–40）、`body text`（1–2000）、`placeholder text`（0–60）
  - `min_chars int`（1–2000，默认 2）、`max_chars int`（≥ min_chars，≤ 2000，默认 500）
  - `reward_credits int`（0–1000）
  - `surfaces text[]`（非空，元素 ⊆ telegram/web/android，CHECK）
  - `target_tg_ids text[]`、`target_emails text[]`（运营输入，合计 1–5000；邮箱入库前小写去空格）
  - `starts_at timestamptz not null default now()`、`ends_at timestamptz null`（> starts_at）
  - `status text`：`draft | published | ended`
  - `created_by uuid`、`published_at / published_by`、`ended_at / ended_by`、`created_at / updated_at`
- 冻结规则：`status <> 'draft'` 时只允许改 `name`、`ends_at`、`status→ended`，由 BEFORE UPDATE 触发器拒绝其他列变化（数据库必须保证的不变量，符合 §3.5 触发器用途）。

### 2.2 `features.feedback_campaign_deliveries`（S）

- 含义：发布时定格的投放名单，一账号一行，记录最新投放状态。
- 权威写入：发布函数插入；用户侧 shown / respond 更新。读者：pending 查询、运营统计与明细。
- 主键 `(campaign_id, user_id)`；`campaign_id` FK → campaigns ON DELETE CASCADE；`user_id` FK → `app_core.users` ON DELETE CASCADE。
- 列：`matched_by text`（`tg_id | email`）、`status text`（`pending | shown | dismissed | submitted`）、`shown_at`、`shown_surface text`、`closed_at`、`created_at`。
- 索引：`(user_id) WHERE status = 'pending'`（pending 查询）；`(campaign_id, status)`（统计）。

### 2.3 `features.feedback_campaign_responses`（E）

- 含义：用户提交的回答。与投放行写入时机不同（§3.1），单独成表。
- 主键 `(campaign_id, user_id)` FK → deliveries。列：`answer_text text`（1–2000）、`surface text`、`submitted_at`、`wallet_ledger_id uuid null`（奖励 0 时为空）。
- 不存金额：金额以流水为准（运营明细 join `billing.wallet_ledger`）。
- 保留：永久（本期不做自动清理；如需清理答案原文另开任务，流水保留）。

### 2.4 权限

三张表开 RLS，`REVOKE ALL FROM PUBLIC, anon, authenticated`，只授 `service_role`。函数 `SECURITY DEFINER SET search_path = pg_catalog`，只授 `service_role`。

### 2.5 registry

同 PR 在 `docs/db/registry.yaml` 登记三张表与函数 owner；`billing.wallet_ledger.owner` 追加 `survey_reward 经 features.respond_feedback_campaigns（reference_type=feedback_campaign）`。

## 3. 数据库函数

| 函数                                                                                                     | 作用                                                                                                                                                 | 关键点                                                                                                                                                                                                                                                                   |
| -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `features.resolve_feedback_campaign_targets(p_tg_ids text[], p_emails text[])`                           | 预览：返回 `matched_count`、`unmatched_tg_ids`、`unmatched_emails`、`sample`（≤10，含 tg_id / 脱敏邮箱）、`fingerprint`（排序后 user_id 列表的 md5） | STABLE；邮箱经 `auth.users.email` 小写匹配 → `app_core.email_identities.user_id`；按 user_id 去重，`matched_by` 优先 tg_id                                                                                                                                               |
| `features.publish_feedback_campaign(p_id uuid, p_actor uuid, p_expected_fingerprint text)`               | 发布                                                                                                                                                 | `FOR UPDATE` 锁草稿；重新解析，fingerprint 不符 → `RAISE 'target_changed'`（P0001 + 明确 message）；`matched_count = 0` 拒绝；批量插 deliveries；`status=published`；写 `admin.audit_logs`（action `feedback_campaign.publish`，after 只含计数与 fingerprint，不含邮箱） |
| `features.end_feedback_campaign(p_id, p_actor)`                                                          | 手动结束                                                                                                                                             | `status=ended, ended_at=now()`；写审计                                                                                                                                                                                                                                   |
| `features.respond_feedback_campaigns(p_user_id uuid, p_surface text, p_answers jsonb, p_dismiss uuid[])` | 用户提交 / 关闭                                                                                                                                      | 见 §4.3；返回每份结果与到账合计                                                                                                                                                                                                                                          |

待弹查询与 shown 认领是单条 SQL，在后端用 `queryRestShapedRows` 执行（带 `RETURNING`），不建函数。

## 4. 用户侧数据流

### 4.1 拉取：并入 `GET /api/notifications/entry-digest?surface=<telegram|web|android>`

- 不新增入场接口。摘要路由在现有 `Promise.all([official, personal])` 旁**并行**执行待弹问卷查询，由 `features/feedback-campaigns/repository.ts` 提供（通知路由只调用、不内联 SQL）。
- 待弹查询独立超时 **800ms**、独立 catch：超时 / 异常 → `feedback_campaigns: []` + `warn feedback_campaign.pending_degraded`，**不影响摘要原有结果和状态码**；问卷保持 pending，下次打开再拉。
- SQL：deliveries(status=pending, user_id=当前) ⋈ campaigns(status=published, `starts_at <= now()`, `ends_at IS NULL OR ends_at > now()`, `surfaces @> ARRAY[surface]`) 按 `published_at` 升序取 5 条；走部分索引 `(user_id) WHERE status='pending'`，绝大多数用户无行，属于单次索引探测。
- 缺 surface 或非法 surface → 不查问卷，返回空数组（旧前端无此参数 → 行为与现在完全一致）。
- 契约：`EntryNotificationDigestData` 新增可选 `feedback_campaigns?: FeedbackCampaignPrompt[]`（`id, title, body, placeholder, min_chars, max_chars, reward_credits`），旧前端忽略。

### 4.2 认领显示 `POST /api/feedback-campaigns/shown { surface, campaign_ids }`

- 前端在弹窗**即将渲染**前（已抢到 prompt slot）调用。
- `UPDATE deliveries SET status='shown', shown_at=now(), shown_surface=$s WHERE user_id=$u AND campaign_id = ANY($ids) AND status='pending' AND <campaign 仍有效且覆盖该端> RETURNING campaign_id`。
- 只渲染返回的 id；返回空则放弃本次弹窗（另一台设备已认领）。
- 认领请求失败（网络）→ 不弹，状态仍 pending，下次再试。

### 4.3 提交 / 关闭 `POST /api/feedback-campaigns/respond`

- 请求：`{ surface, answers: [{ campaign_id, answer }], dismissed: [campaign_id] }`；关闭弹窗时 `answers=[]`、`dismissed=全部`。
- 后端 zod 校验后调用 `features.respond_feedback_campaigns`，单事务内对每个 answer：
  1. 锁定 delivery（`FOR UPDATE`），要求 `status='shown'` 且 campaign `published` 且未过截止；已 `submitted` → 结果 `already_submitted`（幂等）；`dismissed` / 已结束 → `closed`。
  2. 按 campaign 的 `min_chars/max_chars` 校验 trim 后字数（按字符），不合规 → 整个请求 400（前端已预校验，到这里属异常输入）。
  3. 插 response；`reward_credits > 0` 时调 `billing.grant_bonus_credits(user, reward, 'survey_reward', 'feedback_campaign', '<campaign_id>:<user_id>', '{}'::jsonb)` 并回写 `wallet_ledger_id`（`wallet_ledger.metadata` 存量冻结、不加新键，来源只靠 `reference_type/reference_id`）。
  4. delivery → `submitted`, `closed_at=now()`。
- 对 `dismissed`：`status IN ('pending','shown')` → `dismissed`。
- 返回：`{ results: [{ campaign_id, status: 'submitted'|'already_submitted'|'closed', credits }], total_credits }`。
- 幂等与并发：deliveries 行锁 + responses 主键保证每份问卷每账号至多一条回答、一笔流水；重复请求得到 `already_submitted` 且不再发奖。不在 `wallet_ledger` 上加唯一索引（避免资金大表建索引锁）。

### 4.4 状态机

`pending →(shown 认领)→ shown →(提交)→ submitted`；`shown →(关闭/未填写)→ dismissed`；`pending →(运营结束/过期)` 保持 pending，查询时视为过期，不需要任务清理。`shown` 后 App 被杀未关闭：保持 `shown`，不再弹也不能再答（满足「只在第一次登录显示」）。

## 5. 前端

- `src/lib/api/notifications.ts`：`useEntryNotificationDigestQuery` 的请求路径追加 `?surface=${currentClientSurface()}`，其余参数（`queuePriority:'background'`、`retry:false`、`staleTime`）不变。
- `src/lib/api/feedback-campaigns.ts`：`claimFeedbackShown`、`respondFeedbackCampaigns`（mutation，`queuePriority:'normal'`，只有被投放用户、在弹窗时刻才会调用）；提交成功后 invalidate 钱包余额、星尘明细查询 key。
- `entry-notification-host.tsx` 扩展（不新增宿主）：
  - 摘要返回后先看 `feedback_campaigns`：非空则本次走问卷分支——**跳过「老用户回访」判断**（定向问卷不分新老用户），沿用现有 650ms + 平静时刻重试（8 × 1.5s）+ `claimPromptSlot()`，抢到位后调 shown，再渲染认领成功的问卷；公告本次不弹、保持未读，下次打开照常。
  - 为空则完全走原有公告逻辑，代码路径与现在一致。
  - 抢到位但 shown 失败 / 返回空：本次不弹（弹窗位不归还，避免同一打开连续弹两种）。
  - 选择逻辑抽成纯函数放 `lib/feedback/entry-selection.ts`，宿主文件只加分支，控制函数长度。
- 与增长弹窗的关系：不改 `growth-prompt-host.tsx`。与现有公告一样，若增长弹窗先抢到位，问卷保持 pending，下次打开再弹（认领发生在真正显示时，不会丢）。
- `src/components/feedback/feedback-campaign-dialog.tsx`（**通过 `import()` 按需加载**，只有拿到问卷的用户才下载这个 chunk，含表单与 mutation 代码）：
  - 头部：标题（单份时为问卷标题，多份时「回答问题领星尘 · N 题」）+ 合计可得「+X 星尘」金色徽标（X=0 时不显示）+ 关闭按钮。
  - 正文（可滚动）：每份一张卡片 = 标题、正文（`whitespace-pre-wrap`）、`textarea`（占位、字数计数、超限/不足提示、单卡奖励）。
  - 底部：「提交」按钮，至少一份合规才可点；提交中禁用防重复。
  - 关闭（X / 遮罩 / 返回键）→ respond(dismissed=全部)，请求失败也不再展示（状态已是 shown）。
  - 成功 toast：复用 `growth/reward-toast.tsx`。
- 纯文本渲染，不解析 HTML / Markdown。

## 6. 运营平台

### 6.1 Backend `/api/admin/feedback-campaigns*`（`authorizeAdminActor`，read 给 viewer，write 给 owner/operator）

| 方法   | 路径                                                                     | 说明                                                      |
| ------ | ------------------------------------------------------------------------ | --------------------------------------------------------- |
| GET    | `/api/admin/feedback-campaigns`                                          | 列表 + 统计（deliveries 按状态 count、流水 sum）          |
| GET    | `/api/admin/feedback-campaigns/:id`                                      | 详情（含 target 输入）                                    |
| POST   | `/api/admin/feedback-campaigns`                                          | 新建草稿                                                  |
| PUT    | `/api/admin/feedback-campaigns/:id`                                      | 改草稿全部字段；已发布只收 `name / ends_at`（触发器兜底） |
| DELETE | `/api/admin/feedback-campaigns/:id`                                      | 只删草稿                                                  |
| POST   | `/api/admin/feedback-campaigns/:id/preview`                              | 解析名单，返回计数、未匹配、样本、fingerprint、最多花费   |
| POST   | `/api/admin/feedback-campaigns/:id/publish`                              | `{ expected_fingerprint }`；不符 409 `TARGET_CHANGED`     |
| POST   | `/api/admin/feedback-campaigns/:id/end`                                  | 结束                                                      |
| GET    | `/api/admin/feedback-campaigns/:id/deliveries?status=&q=&cursor=&limit=` | 明细分页（limit ≤ 200），`q` 匹配 tg_id 或邮箱            |

明细行：`user_id, tg_id, email, matched_by, status, shown_surface, shown_at, answer_text, submitted_at, credits`。邮箱只在运营接口返回。

### 6.2 Admin 前端

- `menu.ts`：`DEDICATED_VIEW_LABELS.feedback_campaigns = '反馈收集'`，`ANCHORED_VIEWS` 挂在 `growth` 组（公告管理之后）。
- `FeedbackCampaignsView.tsx`（列表）、`FeedbackCampaignEditor.tsx`（表单 + 预览 + 发布确认，显示人数与最多花费）、`FeedbackCampaignResponses.tsx`（明细表、筛选、搜索、CSV 导出：前端翻页拉取，上限 5000 行，超出提示用 CLI）。每个文件 < 500 行。
- 写操作按钮防重复、结果明确提示。

### 6.3 admin-client / CLI

- `admin-client/src/feedbackCampaignsApi.ts`：上述 HTTP 调用，DTO 来自 `@miniapp/shared`。
- `admin-cli/src/commands/feedback.ts`：`feedback list | show <id> | save [--id] --file <json> | preview <id> | publish <id> [--yes] | end <id> [--yes] | responses <id> [--status] [--format json|csv]`；`publish/end/save` 走 `ctx.confirm`；`coverage.ts` 登记 `feedback_campaigns: ['feedback']`；README 更新。

## 7. Shared 契约

`packages/shared/src/api/feedback-campaigns.ts`：用户侧 `FeedbackCampaignPrompt`（并在 `notifications.ts` 的 `EntryNotificationDigestData` 上加可选 `feedback_campaigns`）、`ClaimFeedbackShownRequest/Data`、`RespondFeedbackCampaignsRequestSchema`（zod）与 `RespondFeedbackCampaignsData`；运营侧 `AdminFeedbackCampaign`、`AdminFeedbackCampaignInputSchema`（字段上限与 §2.1 一致）、`AdminFeedbackCampaignPreview`、`AdminFeedbackDeliveryRow`。常量 `FEEDBACK_CAMPAIGN_MAX_PER_POPUP = 5`、`FEEDBACK_REWARD_MAX = 1000`、`FEEDBACK_ANSWER_MAX = 2000`。

## 8. 可靠性

| 项          | 设计                                                                                                               |
| ----------- | ------------------------------------------------------------------------------------------------------------------ |
| 超时        | 摘要内待弹查询 800ms（独立降级）；shown 3s；respond / publish 10s；前端沿用 api client 超时                        |
| 重试        | 摘要沿用现有 `retry:false`；shown / respond **不自动重试**（respond 幂等，用户可再点）；publish 不重试             |
| 幂等        | respond：行锁 + 主键；publish：草稿 `FOR UPDATE` + status 检查，重复发布返回 409                                   |
| 并发        | 多设备认领靠条件 UPDATE；多设备提交靠行锁                                                                          |
| 事务        | 发奖 + 回答 + 状态同一事务；发布插名单同一事务（≤5000 行，单事务可接受）                                           |
| 降级        | 待弹查询失败 / 超时 → 摘要照常返回、问卷为空；shown 失败 → 不弹，下次再来                                          |
| 补偿        | 无中间态，不需要补偿；运营误发只能结束问卷（已发星尘按流水对账，人工调账走既有流程）                               |
| 限流 / 容量 | 不新增入场请求；摘要内多一次部分索引探测；名单上限 5000、奖励上限 1000 → 单份最多 500 万星尘，发布确认显示最多花费 |
| 安全        | 回答纯文本渲染；surface 由客户端上报，只影响展示，不影响资金与一次性判定                                           |

### 8.1 性能影响评估（硬约束：不劣化首开与进入应用 P95）

**现有基线**（Sentry，近 7 天，2026-12-22 采集）：

| 页面就绪 `page.ready.duration` P95 | Android          | iOS              |
| ---------------------------------- | ---------------- | ---------------- |
| `/chats`                           | 1232ms（n=6517） | 1381ms（n=1474） |
| `/characters`                      | 1428ms（n=2678） | 1519ms（n=616）  |
| `/creation`                        | 837ms（n=1857）  | 860ms（n=253）   |
| `/novels`                          | 1305ms（n=546）  | 低样本           |
| `/profile`                         | 32ms（n=2722）   | 12ms（n=640）    |
| `/create`                          | 1343ms（n=141）  | 低样本           |

`GET /api/notifications/entry-digest` 客户端 `http.client` span：p50 479ms、P95 1566ms（n=1735）。

**入场时间线与本功能的位置**：首屏关键请求完成（`markCriticalSettled`，最迟 8s 兜底）→ 放行 enrich → **再等 1.5s** 放行 background → 公告宿主挂载并发出摘要请求（后台优先级）。页面就绪埋点在关键请求完成时就已经记录，本功能的所有动作都在它之后发生。

| 影响面              | 评估                                                                                                                                                                      | 措施                                                                                  |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| 首开 / 页面就绪 P95 | **无影响**：不新增任何关键或 enrich 阶段请求，宿主仍在 background 阶段挂载                                                                                                | 不改 `providers.tsx`、入场分波和并发帽                                                |
| 客户端请求队列      | **无新增入场请求**。并发帽 Telegram 4 / Web·Android 6，非关键请求占 3 / 4 槽；单独加一个后台请求会和支付、VIP 等请求抢槽（12-21 任务实测后台排队 2.2–2.5s），所以并进摘要 | 复用摘要请求；shown / respond 只发生在被投放用户的弹窗时刻                            |
| 摘要接口耗时        | 新查询与现有两次查询**并行**，走部分索引，正常是几毫秒，不会成为最慢的那个；最坏被 800ms 截断并降级                                                                       | 独立超时 + 独立降级；验收看摘要 P95 不超过 1566ms 的 +5%                              |
| 数据库负载          | 每次打开多一次索引探测，表很小                                                                                                                                            | 部分索引 `(user_id) WHERE status='pending'`                                           |
| JS 包体             | 弹窗、表单、mutation 代码按需 `import()`；公告宿主 chunk 只多一个分支判断                                                                                                 | 发布前对比公告宿主 chunk 体积，增量控制在 2KB（gzip）以内                             |
| 主线程 / 渲染       | 未被投放的用户不渲染任何新组件                                                                                                                                            | —                                                                                     |
| 迁移锁              | 新表对 `app_core.users` 建外键，会短暂持有 `users` 的 SHARE ROW EXCLUSIVE 锁，阻塞登录写入                                                                                | 建表单独放一个短事务，`lock_timeout = '2s'`，低峰执行，失败直接重跑；不改任何已有热表 |
| 被投放用户          | 多一次弹窗，以及 shown 和 respond 两个用户动作触发的请求，都发生在页面就绪之后                                                                                            | shown 用普通优先级，不用关键优先级                                                    |

**停止条件**：发布后 24 小时内，入场页 `page.ready.duration` P95 比基线高出 5% 以上，或摘要接口 P95 高出 10% 以上，先回滚前端（摘要请求恢复为不带 surface，后端不再查问卷）；如果是服务端查询导致，后端 forward-fix 为忽略 surface、直接返回空数组（一行改动）。

## 9. 日志

- 摘要内待弹查询降级：`warn feedback_campaign.pending_degraded`（`reason=timeout|error`、`duration_ms`），只在失败时打印，成功不打印（摘要已有 HTTP 终态）。
- 用户侧路由：每次请求一条 `event=feedback_campaign.operation`（`action=shown|respond`，`count`、`claimed_count`、`submitted_count`、`dismissed_count`、`total_credits`、`surface`、`duration_ms`、`public_error_code`）。
- 发奖：`feedback_campaign.reward_granted`（`campaign_id`、`credits`、`ledger_id`）。
- 运营侧：`admin.feedback_campaign.{created|updated|deleted|published|ended}`（`campaign_id`、`target_count`、`unmatched_count`、`reward_credits`、`actor_user_id`）。
- 禁止：回答原文、邮箱、tg_id 原值、问卷正文。故障 `error { err }`。

## 10. 演进、发布与回滚

- 发布顺序：TEST 单文件迁移 → 后端（摘要加可选字段，旧前端不带 surface 参数时不查问卷，零影响）→ 前端 / Admin → 生产迁移（低峰）→ 生产后端 → 前端。无功能开关：没有已发布问卷时不会弹任何东西，运营发布即生效。
- 旧数据：无。
- 灰度：先发给运营自己的 tg_id / 邮箱做真实验收。
- 停止条件：用户侧弹窗报错、发奖失败或对账异常 → 运营结束所有进行中问卷（立即停弹），再修复。
- 回滚：前端回滚即不再弹；后端回滚即接口消失；数据库对象 forward-fix，必要时 `DROP FUNCTION` 用户侧函数，表保留（含资金关联）。

## 11. 拒绝的过度设计

- 用户组 / 条件圈人、通用表单引擎、多题型：用户明确本期不做。
- 定时任务清理过期 pending：查询时判断即可。
- `billing.feedback_rewards` 记账表：流水 `reference_id` + 回答表 `wallet_ledger_id` 已能完整追溯，无需第二份资金事实。
- 功能开关 runtime_config：无问卷即无行为，开关不提供额外保护。
- 抽公共弹窗壳组件：两处使用，复刻 class 更简单。
