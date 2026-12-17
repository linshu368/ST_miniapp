# 设计：进群奖励改为免费畅聊

## 复用调研

| 检索对象                                                        | 结论                                                                                                                                                                                                                                                                                                                                   |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `features.grant_community_join_reward`（生产函数，20260911 版） | **不复用，改为新函数**：旧函数核心是发星尘（`billing.grant_bonus_credits` + 钱包流水），签名带 `p_reward_credits`。新函数 `features.grant_community_join_free_chat` 复制其资格校验（配置锁、建议锁、排除名单、收据校验、`ON CONFLICT` 幂等），去掉发星尘，改为写畅聊起止时间。旧函数在后端发布后由清理迁移删除（扩展 → 发布 → 收缩）。 |
| `features.community_reward_claims`                              | **扩展**：加 `free_chat_starts_at` / `free_chat_ends_at`（同一写入者、同一写入时机、同生命周期，读者是畅聊开放判定）。旧行 500 星尘记录不动；新行 `reward_credits = 0`，CHECK 放宽为「旧：星尘 > 0 且畅聊为空 / 新：星尘 = 0 且起止都有、结束晚于开始」。                                                                              |
| `features/free-zone/access.ts` `evaluateFreeZoneAccess`         | **扩展**：事实里加进群畅聊起止；开放来源加 `community`；开通礼起点顺延；结果里加 `inFreeGrant`（取代 `inTrial` 给 VIP 弹窗用）、`trialEndsAt`；`recentlyEnded` 加 `community`。纯函数，已有单测覆盖。                                                                                                                                  |
| `features/free-zone/access-facts.ts`                            | **扩展**：并行多读一次进群畅聊（`community_reward_claims` 按 `(user_id, community_chat_id)` 唯一索引前缀查）。                                                                                                                                                                                                                         |
| `features/community/facts.ts`                                   | **扩展**：加 `readCommunityFreeChat(userId)`。                                                                                                                                                                                                                                                                                         |
| `routes/community.ts` `grant()`                                 | **替换**：先算顺延起点（读配置 + 用户事实 + 判定），再调新函数。webhook 与手动验证两条路径共用。                                                                                                                                                                                                                                       |
| `features/community/welcome.ts`                                 | **修改**：欢迎语写天数。                                                                                                                                                                                                                                                                                                               |
| `features/growth/prompt-rules.ts` + `routes/growth-prompts.ts`  | **扩展**：进群弹窗加场景 `trial_ended`（体验刚结束，每次结束一次，不占 2 次 / 24h 额度）；VIP 弹窗加场景 `community_ended`，进群畅聊期间不弹。事件接口按场景算上限（VIP 已有同样写法）。                                                                                                                                               |
| `record_growth_prompt_event` / `features.user_marks`            | **复用**：上限仍由数据库函数原子判断，场景上限 = 当前次数 + 1、间隔 0（和 VIP 同招）。                                                                                                                                                                                                                                                 |
| 前端 `GrowthPromptCard` / `VipFreeZoneCard` 的 `Ticket`         | **扩展** `GrowthPromptCard`：奖励区按 kind 换成冰蓝「N 天 · 免费畅聊」；不抽公共组件（只此一处）。                                                                                                                                                                                                                                     |
| `lib/free-zone.ts` `freeZoneStatusText`                         | **扩展** via `community`。                                                                                                                                                                                                                                                                                                             |
| 运营平台 `FreeZoneAccessEditor` / `freeZoneForm`                | **扩展**：加「进群送畅聊天数」。                                                                                                                                                                                                                                                                                                       |
| `packages/ui-tests` growth 场景 fixture                         | **修改**为新字段，加体验结束场景。                                                                                                                                                                                                                                                                                                     |

## 有效期计算

```
领奖时：base = 判定(此刻).state.kind == 'open' ? 判定.endsAt : null
函数内：starts = greatest(now(), coalesce(base, now()))；ends = starts + 天数 × 24h
```

- `判定.endsAt` 是此刻开放中最晚结束的来源（福利期 / 体验 / 开通礼 / 周四畅聊日），正好是「当前畅聊到期」。
- 起止落库，以后改配置（体验时长、天数）不会回溯改变已发的时间。
- 读用户事实失败：不降级成「从现在算」（会吞体验），直接抛错 → 收据记 failed，沿用现有人工补偿；webhook 仍回 2xx。
- 总开关 `config.enabled` 或 `access.enabled` 关着：判定不看进群畅聊（和其他身份开放一样），领奖照常记录起止（从现在算）。

## 判定里的分段

- 体验 `[注册, 注册 + trial_hours)`（同原来）。
- 进群 `[free_chat_starts_at, free_chat_ends_at)`。
- 开通礼起点 `= max(最近开通, 体验结束（若开通时还在体验中）, 进群结束（若进群领奖早于开通且开通时还没结束）)`，长度 `vip_welcome_days`，不超过会员到期。续费只看最近一次开通（与原来一致）。
- 周四畅聊日不变。
- 开放中的来源取最晚结束的那个作为 via/endsAt（原规则）。分段首尾相接，体验期内领奖时进群分段还没开始，via 仍是 `trial`，到点前端按 `ends_at` 重拉目录，无缝变成 `community`。

## 弹窗

- 进群：`context = 'trial_ended'` 条件：开关开、有体验且体验已结束不到 7 天、结束后没弹过进群卡（`last_shown_at < trialEnd`）、未领奖、不在排除名单、不在群里。`at_rounds = total_rounds + 1`。上限 = 当前次数 + 1、间隔 0。否则走原 13 轮（2 次 / 24h）。
- VIP：`inFreeGrant`（体验中或进群畅聊中）不弹；`recentlyEnded.reason = 'community'` → `community_ended`。
- 同次打开：服务端按 [进群, VIP] 顺序返回，前端取第一个到点的，所以体验结束那一轮弹进群；VIP 的 trial_ended 场景下次打开仍满足（last_shown_at 早于结束），自然挪后。

## 契约（旧逻辑直接替换，DAU≈50 不做兼容期）

- `CommunityGrowthPrompt`：`reward_credits` → `reward_days`，加 `context: 'rounds' | 'trial_ended'`。
- `CommunityEntryData` / `VerifyCommunityMembershipData`：`reward_credits` → `reward_days`；验证结果加 `free_chat_ends_at`。
- `FREE_ZONE_ACCESS_VIA` 加 `community`；`VIP_PROMPT_CONTEXTS` 加 `community_ended`；`FreeZoneAccessSchema` 加 `community_days`（1–31，默认 3）。
- 前后端同批部署；部署间隙前端读不到 `reward_days` 时显示默认 3（`?? 3`），不会出现 undefined。

## 可靠性

- 幂等与并发：沿用旧函数的 `pg_advisory_xact_lock(user:chat)` + 唯一约束 + `ON CONFLICT`；webhook 重投靠收据主键挡。
- 事务：领奖记录、通知、回填通知 id 同一事务。没有外部调用新增。
- 超时：新增读都走现有 Supabase 客户端；生成链路的事实读取仍惰性、并行，失败按原规则临时放行。
- 观测：webhook 日志加 `free_chat_days`、`extended`（是否顺延）；`growth.prompts.read` 加 `community_context`。不新增告警。
- 容量：`community_reward_claims` 当前百余行，按 `(user_id, community_chat_id)` 唯一索引查。

## 发布顺序与回滚

1. 迁移 `20261202_community_join_free_chat.sql`（加列、放宽 CHECK、建新函数）：TEST → 生产。旧函数不动，旧后端照常发星尘。
2. 后端 + 前端 + 运营平台发布（同一 PR）。
3. 清理迁移 `20261202_community_join_free_chat_cleanup.sql`（删旧函数、删 `miniapp_official_community_reward_credits` 配置行）：确认新代码在线后执行。
4. 配置：`free_zone_config.access.community_days` 缺省按 3 解析，不需要发布配置。

回滚：后端回滚到旧版本前需要旧函数，所以清理迁移在确认无需回滚后才执行；第 1 步加的列和新函数对旧代码无影响。若要恢复发星尘，回滚代码即可（清理前）。

## 拒绝的过度设计

- 不建通用「权益发放」表或框架；只给现有领奖记录加起止。
- 不做「体验快到期前 N 小时」的弹窗时机（用户选的是体验结束那一轮）。
- 不追溯续费时上一次开通礼的剩余天数（只看最近一次开通，与原规则一致）。
