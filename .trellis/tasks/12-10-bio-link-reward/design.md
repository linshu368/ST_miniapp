# 设计：TG 简介挂链接领奖 + 拉新改送畅聊

## 1. 复用调研

| 检索对象                                                                                               | 结论                                                                                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `traffic.invite_codes` / `ensure_invite_code`                                                          | 复用本人 8 位码。函数会顺手记「首次进入邀请中心」（影响「邀请有礼」角标），开机检测不能触发它 → 加参数 `p_mark_center_entered boolean DEFAULT true`，简介流程传 false。                                                                                               |
| `traffic.bind_invite` / `invite_relations`                                                             | 复用绑定（一个新人只认第一个码、注册 30 分钟内）。函数末尾 `PERFORM check_invite_chat_rounds_reward` 去掉，改由后端绑定成功后调发奖助手（发奖要后端算顺延起点）。                                                                                                     |
| `check_invite_chat_rounds_reward` / `check_invite_first_paid_reward` / `grant_invite_reward`           | 判定逻辑（关系、3 轮、首付认定、去重键 `invite_reward_dedup`）原样保留；发放从星尘改为畅聊。改为两段：check 只读判定返回 `eligible`，后端算邀请人畅聊顺延起点后调 `grant_invite_reward(…, p_extend_from)` 原子写记录 + 畅聊 + 消息。旧星尘路径删除，不留包装层。      |
| `traffic.invite_reward_logs`                                                                           | 复用为拉新奖励台账（同写入方、同时机、同读者：邀请中心、运营查询）。加 `free_chat_hours`，`credits` 允许 0；CHECK 保证「星尘」与「畅聊」二选一。                                                                                                                      |
| `features.free_chat_grants` + `grant_free_chat_manual` + `freeZoneCoveredUntil`                        | 复用：畅聊开放判定已读该表，写进去即生效。`grant_free_chat_manual` 加按用户事务锁并把起点再取 `max(该用户未结束 grant 的 ends_at)`，防止同一人两笔并发顺延重叠（运营手动延长也受益）。`manual-extend.ts` 里算顺延起点的代码抽成 `readFreeChatCoveredUntil` 两处共用。 |
| `billing.grant_bonus_credits`                                                                          | 星尘统一入口；新增 `billing.bio_link_rewards` 记账表 + `grant_bio_link_reward` 同事务写流水（契约 §2.1「发星尘」）。                                                                                                                                                  |
| `features.notifications`                                                                               | 拉新到账消息在 `grant_invite_reward` 同事务插入（照 `grant_community_join_free_chat`）。                                                                                                                                                                              |
| 增长弹窗（`GROWTH_PROMPT_KINDS`、`record_growth_prompt_event`、`GrowthPromptHost`/`GrowthPromptCard`） | 复用：加 `bio_link` 种类；上限由 `user_marks` 原子判定；卡片复用礼券样式。                                                                                                                                                                                            |
| `useFeature('profile.invite')` + `applyIdentityConstraints`                                            | 复用邀请的多端与 TG 身份约束，不新增 feature id（`ClientPolicyFeaturesSchema` 是 strict，加 key 会让旧前端解析失败）。                                                                                                                                                |
| `lib/telegram-links.ts`                                                                                | 复用 bot username 缓存；新增 `buildMainMiniappLink`（短链，无 `/app`、无 `https://`）。                                                                                                                                                                               |
| `community/telegram-client.ts` 的 `clientFetch` 写法                                                   | 照抄写 `getChat`（5 秒超时、观测打点）。                                                                                                                                                                                                                              |
| Sheet / Dialog / `useTelegramBackButton(…, 'dialog')`                                                  | 抽屉复用 `components/ui/sheet`，返回键先关抽屉；下拉手势自己加在把手区。                                                                                                                                                                                              |
| 邀请中心复制 `handleCopy`                                                                              | 照「点击同步栈内 writeText」硬约束。                                                                                                                                                                                                                                  |

不复用：没有现成的「读用户简介」代码；没有通用的轮询检测（只在回到前台和手动点时检测）。

## 2. 数据落位（迁移 `20261210_bio_link_reward.sql`，单文件）

### 2.1 新表 `billing.bio_link_rewards`（M）

- 含义：简介挂链接每日奖励记账，一人一天一行。
- 列：`id uuid pk`、`user_id uuid FK app_core.users`、`reward_date date`（北京日期）、`credits numeric CHECK > 0`、`ledger_id uuid FK billing.wallet_ledger`（同事务回填）、`granted_at timestamptz`。
- 约束：`UNIQUE (user_id, reward_date)` 即幂等键；同时作为「最近一次挂着」的查询索引。
- 写入：只经 `billing.grant_bio_link_reward`；owner `backend/src/features/bio-link`；读者：检测接口（今天发过没有 / 发过没有）、增长弹窗（近两天挂着没有）、看板。
- 生命周期：永久（钱）。RLS 开，只授 service_role。
- 跨域：FK 只指根实体 users、wallet_ledger。

### 2.2 改已有结构

- `billing.wallet_ledger_entry_type_check` 追加 `bio_link_reward`（保持 NOT VALID）。
- `traffic.invite_reward_logs`：加 `free_chat_hours integer`；`invite_reward_logs_credits_check` 换成 `invite_reward_logs_reward_check CHECK ((credits > 0 AND free_chat_hours IS NULL) OR (credits = 0 AND free_chat_hours BETWEEN 1 AND 720))`。存量行都是星尘，校验通过。
- 函数（全部按 §3.5 原地替换；返回类型变化的 DROP + CREATE，同 PR 改后端调用方）：
  - `billing.grant_bio_link_reward(uuid, date, integer)` 新：日期只许北京今天 ±1；`INSERT … ON CONFLICT DO NOTHING` → 首次才 `grant_bonus_credits(…,'bio_link_reward','bio_link_reward', row_id)` 并回填 `ledger_id`；返回 `(status granted|duplicated, credits, ledger_id)`。
  - `traffic.check_invite_chat_rounds_reward(uuid)`：只读，返回 `(status, relation_id, inviter_user_id, free_chat_days, total_round, threshold_rounds)`；status = `no_relation | duplicated | skipped | below_threshold | eligible`。规则读 `miniapp_invite_reward_rules` 的 `free_chat_days`，缺失视为 skipped（旧配置形状不会误发）。
  - `traffic.check_invite_first_paid_reward(uuid, text)`：只读，首付认定原样，返回 `(status, relation_id, inviter_user_id, free_chat_days)`。
  - `traffic.grant_invite_reward(text, uuid, text, timestamptz)`：锁关系行 → 再读规则 → 写台账（去重键冲突即 duplicated）→ `features.grant_free_chat_manual(inviter, days*24, p_extend_from, 'invite', 'invite_reward:<log_id>')` → 插消息；返回 `(status, free_chat_hours, starts_at, ends_at)`。
  - `traffic.bind_invite`：去掉末尾的轮数检查。
  - `traffic.ensure_invite_code(uuid, boolean DEFAULT true)`：false 时不记首次进入。
  - `features.grant_free_chat_manual`：签名不变；加 `pg_advisory_xact_lock(hashtextextended('free_chat_grant:'||user_id,0))`，起点 = `max(now, p_extend_from, 该用户未结束 grant 的最大 ends_at)`。
  - `features.record_growth_prompt_event`：白名单加 `bio_link`。
  - `admin.validate_invite_reward_rules`：新形状 `{ rules: [{ rule_key, enabled, free_chat_days(1..30), threshold_rounds? }] }`，不再要 credits / total_cap_credits。
  - `admin.list_invite_records`：签名不变，`reward_entries` 每项加 `free_chat_hours`。
  - 托管 key `bio_link_config`：`admin.managed_config_keys` 登记 + `validate_managed_config_value` 锚点加分支调 `admin.validate_bio_link_config`。迁移不写值。

### 2.3 配置

`bio_link_config`（运营托管，shared zod `BioLinkConfigSchema`）：

```json
{
  "enabled": true,
  "daily_credits": 16,
  "monthly_credits": 500,
  "intro_text": "秘境AI  ——免费高质量的无限制成人AI聊天平台",
  "prompt": {
    "enabled": true,
    "min_account_age_days": 7,
    "max_shows": 2,
    "min_interval_hours": 24
  },
  "tutorial": { "ios": [], "android": [] }
}
```

缺失或解析失败 → 功能关闭（不显示入口、不发奖）。`miniapp_invite_reward_rules` 改为：

```json
{
  "rules": [
    {
      "rule_key": "invitee_chat_rounds",
      "enabled": true,
      "threshold_rounds": 3,
      "free_chat_days": 1
    },
    { "rule_key": "invitee_first_paid", "enabled": true, "free_chat_days": 3 }
  ]
}
```

两项配置在生产迁移、后端发布后用 admin CLI 发布（差异先给用户看）。

## 3. 接口与流程

### 3.1 `POST /api/bio-link/check`（新，`requireTelegramIdentity`）

请求 `{ force?: boolean, since?: string(ISO) }`；返回 `BioLinkStatusData`：

```ts
{
  enabled: boolean;
  state: 'linked' | 'missing' | 'removed' | 'unreadable' | 'unknown';
  bio_text: string;        // 复制内容：intro_text + ' ' + link
  link: string;            // t.me/<bot>?startapp=inv_<code>
  bot_username: string;    // 读不到简介时引导打开
  daily_credits: number; monthly_credits: number; invite_free_chat_days: number;
  granted_credits: number; // 本次调用发出的星尘（0 = 没发）
  invite: { invited_count: number; free_chat_days: number };
  new_invite_rewards: { count: number; free_chat_days: number }; // since 之后到账的拉新奖励
  tutorial: { ios: string[]; android: string[] };
}
```

服务端顺序：

1. 读配置；关闭 → `enabled:false`（其余字段空值）。
2. 并行：`ensure_invite_code(user, false)`、bot username、本人最近一次奖励日期、拉新统计（关系数、畅聊小时合计、since 之后的奖励）。
3. 最近奖励 = 北京今天 → `linked`，不调 Telegram。
4. 否则看进程内缓存（按用户，非 force 10 分钟、force 3 秒）；未命中调 `getChat(chat_id = tg_id)`（5 秒超时，不重试）：
   - 有本人链接 → `grant_bio_link_reward` → `linked`（granted_credits = 本次实发）；
   - 没有 → 发过奖 ? `removed` : `missing`；
   - `chat not found` 等 400 → `unreadable`；超时 / 5xx / 网络 → `unknown`（不缓存）。
5. 简介原文只在内存里做匹配，不进日志、缓存（缓存只存结论）、响应。

### 3.2 拉新送畅聊

- 3 轮：`settle.ts` 每轮结算后照旧调 `checkInviteChatRoundsReward(userId)`（移到 `features/growth/invite-rewards.ts`）→ check 返回 eligible → `readFreeChatCoveredUntil(inviter)` → `grant_invite_reward(relation, 'invitee_chat_rounds', invitee_id, coveredUntil)`。读顺延事实失败时 `p_extend_from = null`（数据库仍取已有 grant 的最大结束时间），奖励不丢。
- 绑定：`/api/invite/bind` 返回 `bound` 后补调一次同一助手（覆盖绑定前已满 3 轮的情况）。
- 首付：支付入账后照旧调 `checkInviteFirstPaidReward` → 同上，事件键 = 订单号，规则 `invitee_first_paid`。
- 并发：check 只读；去重键 + 关系行锁 + 用户级 grant 锁保证不重发、不重叠。

### 3.3 增长弹窗 `bio_link`

`GET /api/growth/prompts` 在社群、VIP 之后加：功能与弹窗开关开、TG 身份、注册满 `min_account_age_days`、近两天（北京昨天、今天）没有简介奖励、展示上限（`max_shows` 次、间隔 `min_interval_hours`）→ 返回 `{ kind:'bio_link', at_rounds: total_rounds + 1, monthly_credits, invite_free_chat_days, bio_text }`。`bio_text` 随弹窗下发，一键复制不等网络。展示事件上限按配置传给 `record_growth_prompt_event`。

### 3.4 前端

- `lib/api/bio-link.ts`：`useBioLinkStatusQuery`（POST check，force=false，staleTime 5 分钟，`useFeature('profile.invite')` 不可用或网页非 TG 身份时不发）+ `useBioLinkCheckMutation`（force=true，写回同一缓存）。
- `lib/bio-link/sheet-store.ts`（zustand）：`openSheet()` / `close()`。
- `components/bio-link/`：
  - `bio-link-host.tsx`：挂在 `GrowthPromptHost` 里（TG 与网页两处入口都已挂它）；开机拉一次状态；`granted_credits > 0` → 顶部提示「简介奖励已自动到账 · +16 星尘」并刷新余额；`new_invite_rewards` → 「有新人通过你的链接进来了 · 畅聊 +N 天」；since 存 localStorage（首次只记时间不提示）；挂抽屉。
  - `bio-link-sheet.tsx`：抽屉（交互稿同款）；打开期间回到前台自动 force 检测；成功关抽屉并提示「挂上了 · +16 星尘」；返回键先关、把手下拉关闭。
  - `bio-link-row.tsx`：「我的」页一行三态。
  - `copy.ts`：同步写剪贴板，失败震动提示。
- `GrowthPromptCard` 加 `bio_link` 文案；`GrowthPromptHost.accept` 对 `bio_link`：同步复制 → 记 accepted → 关卡片 → 开抽屉。
- 充值页：「星尘不足」弹窗抽成组件（顺手把超长文件拆小），邀请按钮换成挂简介按钮（已挂上或不可用时不显示）；底部「邀请得星尘」→「邀请送畅聊」。
- 邀请中心：累计畅聊天数、记录 +N 天畅聊、文案去「3 轮」「赚星尘」；「我的」页角标「送畅聊」。

### 3.5 运营平台

- `admin-client` 注册 `bio_link_config`（schema、菜单、默认值、元数据）；admin 写专门编辑器 `BioLinkConfigEditor` 并在 ConfigValueEditor 分发（无通用 JSON 兜底，见记忆）。
- `InviteRewardRulesEditor` 改为编辑天数；邀请记录页显示「+N 天畅聊」。

## 4. 可靠性

| 项     | 设计                                                                                                                                                              |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 超时   | getChat 5 秒；数据库读沿用 supabase 客户端；check 接口整体不重试。                                                                                                |
| 重试   | getChat 不重试（用户可再点、明天再检测）；发奖失败等下一次检测/结算再判（check 只读、grant 幂等）。首付发奖只在入账时调一次，读顺延失败降级为 null 起点保证不丢。 |
| 幂等   | 每日奖励 `UNIQUE(user_id, reward_date)`；拉新 `invite_reward_dedup`；弹窗上限条件 upsert。                                                                        |
| 并发   | 同一人两台设备同时检测：唯一键只发一次；同一邀请人两笔畅聊：grant 用户级事务锁 + 取已有最大结束时间。                                                             |
| 限流   | Telegram bot 全局约 30 次/秒；按日活 200 级别、每人每天个位数次检测远低于上限；进程内缓存挡住重复检测（多副本各自缓存，最坏多调几次）。                           |
| 降级   | 配置缺失 → 关闭；Telegram 不可用 → `unknown`，界面照常可复制；拉新顺延事实读失败 → 起点降级。                                                                     |
| 隐私   | 简介原文不落库、不进日志；日志只记状态与耗时。                                                                                                                    |
| 可观测 | 见 task.json `logging_integration`；看板（清单第 12 项）另做。                                                                                                    |

## 5. 最小充分方案（拒绝的做法）

- 不做定时批量扫描所有人简介（按打开 App 检测已满足「每天自动」，省 Telegram 调用）。
- 不建简介状态表：「挂过」由奖励表推出；检测结论只放进程内缓存。
- 不新增 feature id、不改 client-policy 契约。
- 不做 Telegram Business 代改简介（12-10 已与用户确认）。
- 截图教程图片走配置 URL，不打进前端包；未配置时只显示文字步骤。

## 6. 演进与恢复

- 发布顺序：TEST 迁移 → 核对 → 生产迁移 → 后端 → admin CLI 发布 `miniapp_invite_reward_rules`（新形状）与 `bio_link_config`（差异给用户确认）→ 前端。
- 生产迁移后到配置发布前：旧星尘拉新已停、畅聊拉新因配置缺天数而 skipped（短暂空窗，用户已同意停旧奖励）；简介功能关闭。
- 旧后端兼容：迁移后旧后端调 check 拿到新返回列（`status` 仍在，不再是 granted）→ 只是不打 granted 日志；`ensure_invite_code` 旧调用默认 true 行为不变；`bind_invite` 返回不变。
- 回滚：关功能 = `bio_link_config.enabled=false`；停拉新畅聊 = 规则 enabled=false。代码回滚需配合迁移回滚（文件头写明：恢复旧函数原文在 `fixtures/bio_link_reward_baseline.sql`），已发星尘/畅聊不回收。
- 旧数据：已发的 200/2000 星尘记录保留并照常显示；按旧规则领过的关系不再领新奖。

## 7. 待真机核对（上线前）

- 简介里不带 `https://` 的 `t.me/...` 是否可点；点短链进来 `start_param` 是否带上并完成绑定。
- iOS / Android 中文界面截图各 3 张（用户团队出），配进 `bio_link_config.tutorial`。
