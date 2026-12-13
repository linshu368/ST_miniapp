<!-- 2026-12-11 前 packages/shared/migrations/README.md 的逐条迁移记录，原样归档，不再更新。现行写法与执行方法见 packages/shared/migrations/README.md；每条迁移的说明以文件头为准。 -->

# 2026-12-11 删除已关实验 exp_new_user_bonus 的数据库钩子（本地 PG17 验证，生产函数原文已核对）

`20261211_remove_new_user_bonus_hooks.sql`：

- `billing.grant_new_user_signup_bonus(uuid)`、`features.claim_daily_checkin(uuid)` 去掉 `analytics.resolve_experiment_config(..., 'exp_new_user_bonus', true)` 钩子。实验已关（`enabled=false`），钩子恒返回 NULL；删除后注册送币按 `miniapp_new_user_signup_bonus_credits`（默认 600）、新手签到按 `miniapp_checkin_new_user_credits`（默认 60），流水 metadata 与签到返回不变。
- 属主、权限、search_path、SECURITY DEFINER 不变。执行前核对两个函数现行原文 md5（旧生产原文或本迁移新文本），否则拒绝执行；TEST 与生产原文一致（2026-12-11 只读核对）。
- **执行：TEST → 生产，与应用发布顺序无关。**

验证：`bash scripts/test-remove-new-user-bonus-hooks-migration.sh`（底座 = 生产表结构 + 7 个函数原文，md5 与生产一致；同一组场景迁移前后各跑一遍：注册送币与重复调用只发一次、新手/老用户/VIP 签到、同日重复签到拒绝、实验关闭但有历史分组的用户，金额、钱包、流水与返回完全一致；属主/权限不变；缺配置走默认 600/60；重跑无变化；原文不符拒绝执行）。回滚见文件头。

# 2026-12-11 剥离幕间进入归因（本地 PG17 验证，生产函数原文已核对）

`20261211_strip_mujian_entry.sql`：

- 幕间站点已移出主项目，后端已删 `/api/growth/mujian-entry` 与幕间跨域来源。`traffic.record_app_entry` 只保留秘境通用归因：建用户、首次进入时间（`miniapp_entered_at`）、首个已登记来源（`source_id`）、渠道点击 +1；`p_surface` 只接受 `'mijing'`，返回只剩 `recorded` / `source_id`。签名、属主、执行权限不变。
- 删除只有该函数读写的 `traffic.app_entry_facts`（生产 5875 行，幕间 3 行；2026-12-11 只读核对无其他函数、视图、定时任务、外键、触发器、RLS 引用）。数据不保留。
- 执行前核对现行函数 md5，表还在而原文不符就拒绝执行；表已删视为已执行，重跑无变化。DROP 短暂锁该表与 `app_core.users`，`lock_timeout` 5s。
- **执行顺序：后端先发布（新后端只传 `'mijing'`、不读 `eligibility`/`converted`）→ TEST → 生产。**

验证：`bash scripts/test-strip-mujian-entry-migration.sh`（底座 = 生产表结构 + 迁移前 4 个函数原文，md5 与生产一致；迁移前旧函数写入两端事实；迁移后表已删、属主/权限/search_path 不变；新用户首个来源与点击、重复进入与换来源不重复计、未登记来源与自然流量、老幕间用户补首次进入时间、仅 Bot 进入的老用户；幕间与各类非法输入拒绝且不落库；同一新用户两次启动并发只建一个用户只记一次点击；重跑无变化；函数原文不符时拒绝执行且表保留）。回滚见文件头。

# 2026-12-11 TG 简介挂链接 v2：星尘池容量上限 + 手动领取 + 每日后台巡检（本地 PG17 验证）

`20261211_bio_link_vault.sql`（任务 `12-11-bio-link-vault`，前置 `20261210_bio_link_reward.sql`）：

- `billing.bio_link_rewards`（M）加 `claimed_at timestamptz` 与未领部分索引：`reward_ledger_id IS NULL` 表示池中待领，非空表示已领入流水；历史自动发放行回填 `claimed_at = granted_at`。保留 `billing.grant_bio_link_reward(uuid,date,integer)`（同步写 `claimed_at`）兼容发布过渡期。
- 新增 `billing.accrue_bio_link_reward(uuid,date,integer,integer)`（同北京日只产一次、当日已领空不再重产、满 `cap_credits` 停涨）、`billing.claim_bio_link_rewards(uuid)`（同用户事务锁，合并全部未领行经 `grant_bonus_credits` 一次入通用星尘并回填 `reward_ledger_id`/`claimed_at`）、`billing.get_bio_link_vault_summary(uuid,date)`（只读汇总）。
- 新表 `features.bio_link_states`（S）：记录已挂过链接用户的最新状态（`linked/removed/unreadable`）与最近检测北京日期，历史领过奖用户幂等回填；配套只读 RPC `features.list_bio_link_scan_candidates(date,integer,integer)` 供每日巡检只扫 `linked`、今日未查、未领空且池未满的用户。
- `admin.validate_bio_link_config` 兼容新增可选 `cap_days`（1～30，老配置无此字段照常通过）；`analytics.bio_link_daily` 保留原 7 列，末尾追加 `claimed_users`、`claimed_credits`。
- **执行顺序：TEST → 生产 → 后端 → 前端/运营台 → 用户确认 diff 后 admin CLI 发布 `bio_link_config` v3（30 / 3 / 900）。**

验证：`bash scripts/test-bio-link-vault-migration.sh`（在 20261210 迁移之后连跑两遍、历史回填、30→60→90 封顶停涨、满仓领空归 0 当天不重涨、次日再涨、断链保留待领挂回后合并领取、双会话并发领取只入账一次、巡检候选过滤、新旧 `bio_link_config` 校验、权限与看板视图、重跑无变化）。回滚见文件头。

# 2026-12-10 TG 简介挂链接领奖 + 拉新改送畅聊（本地 PG17 验证，生产函数原文已核对）

`20261210_bio_link_reward.sql`（任务 `12-10-bio-link-reward`）：

- 新表 `billing.bio_link_rewards`（M）：简介挂链接每日奖励，`UNIQUE (user_id, reward_date)`（北京日期）即幂等键；`billing.grant_bio_link_reward(uuid,date,integer)` 同事务经 `grant_bonus_credits` 入账并回填 `reward_ledger_id`，日期只许北京今天 ±1。流水类型 CHECK 追加 `bio_link_reward`（保持 NOT VALID）。
- 拉新奖励改送邀请人免费畅聊：`invite_reward_logs` 加 `free_chat_hours`、`credits` 允许 0（新 CHECK 星尘/畅聊二选一）；两个 check 函数改为只读判定返回 `eligible`；`grant_invite_reward(text,uuid,text,timestamptz)` 锁关系 → 复判 → 记台账 → `grant_free_chat_manual(…,'invite','invite_reward:<log id>')` → 消息；`bind_invite` 去掉库内补判；规则由 `traffic.read_invite_reward_rule` 读 `free_chat_days`，缺失即不发；`admin.validate_invite_reward_rules` 换新形状；`admin.list_invite_records` 记录带 `free_chat_hours`。按旧规则领过 200/2000 的关系视为已领。
- `features.grant_free_chat_manual`：按用户事务锁，起点再取该用户未结束 grant 的最大结束时间（两笔同时到账不重叠）。
- `traffic.ensure_invite_code(uuid, boolean DEFAULT true)`：false 时不记首次进入邀请中心。
- `record_growth_prompt_event` 白名单加 `bio_link`；托管 key `bio_link_config` 登记 + `admin.validate_bio_link_config`（迁移不写值，缺配置功能关闭）；看板视图 `analytics.bio_link_daily`。
- **执行顺序：TEST → 生产 → 后端 → admin CLI 发布 `miniapp_invite_reward_rules`（新形状）与 `bio_link_config` → 前端/运营台。** 迁移后到配置发布前拉新奖励不发（旧星尘奖励已停）。

验证：`bash scripts/test-bio-link-reward-migration.sh`（底座 = 生产表结构 + 迁移前 13 个函数原文，md5 与生产一致；旧形状配置 skipped；门槛前后、复判、旧 200 关系 duplicated、发放顺延与消息、二次 duplicated；首付订单校验/首笔认定/接在上一笔后；同一邀请人两笔并发不重叠；简介奖励首发/重复/越界日期/两会话同时领只发一次；邀请码不记首次进入；弹窗白名单与间隔；两个托管配置的合法/非法形状；权限与看板视图合计；再跑一遍数据不变）。回滚见文件头。

# 2026-12-10 角色卡周度淘汰分流 RPC（UGC 转私密并通知创作者 / 官方卡直接归档删除）

`20261210_lobby_character_elimination_rpc.sql`：配套 `qualified-v2` 周度半自动淘汰机制，新增两个 `admin` RPC 供 `pnpm admin character elimination-candidates` 与 `pnpm admin character eliminate` 调用，不加表、不加列：

- `admin.list_character_elimination_candidates(integer)`：只读返回 `analytics.lobby_elimination_candidates` 候选列表，并附带 `is_ugc` 与预计处置动作（`ugc_to_private_and_notify` / `official_archive_delete`）。
- `admin.eliminate_characters(uuid[])`：在同一把布局锁内按卡来源原子分流——玩家自建 UGC 卡（`app_core.character_creations` 存在）保持 `character_listings.enabled = true`（确保后续改版重提仍可正常走审核上架），将 `character_creations.visibility` 从 `public` 转为 `private`，并向 `owner_user_id` 写入一条 `features.notifications` 站内系统消息（`action_path = '/create'`）；官方卡（无 `character_creations`）直接写入 `character_listings.enabled = false` + `archived_at` 归档删除，不发通知；若 `character_listings` 状态有变化则同步推进 `character_layout_state` / `character_layout_releases` 版本并记 `admin.audit_logs`。
- 可重复执行。**执行顺序：TEST → 生产 → CLI/后端发布。** 回滚见文件头。

# 2026-12-10 角色卡质量评分 v2 与周度置信淘汰视图（本地 PG17 验证，生产函数原文已核对）

`20261210_lobby_quality_score_v2.sql`：彻底替换角色卡质量评分机制为 `qualified-v2`（纯老用户证据、冻结物理标尺、三阶段 `20% / 55% / 25%` 漏斗与经验后验标准差），老分数与 `trusted_*` 吃老本字段彻底作废、新分数直接驱动排序与个性化轮换，并提供周度半自动淘汰评估视图：

- `features.lobby_ranking_scores` 追加衍生列：`n_eff`、`exposure_n_eff`、`score_sd`、`attraction_score`、`depth_score`、`value_score`、`below_median_prob`、`is_unattended`、`anchor_version` 及值域约束 `lobby_ranking_scores_v2_bounds_check`（保留原列以兼容 `analytics.card_quality_sessions` 与滚动发布）。
- 新表 `features.lobby_quality_weekly_snapshots`（D）：主键 `(week_start_date, character_id)`，按上海自然周落快照与全历史累计老用户证据数 `cumulative_vet_evidence`；RLS 开，只授 `service_role`；后台刷新任务自动清理超过 180 天的历史周快照。
- 新视图 `analytics.lobby_elimination_candidates`（D）：只读展示当前可发现卡的 v2 分数、三阶段分、`below_median_prob`、连续两周满足 `n_eff >= 8 & P(score < 45) >= 85% & depth_score < 60` 且两周间有新增老用户证据的 `is_elimination_candidate`，以及 `is_unattended`；只授 `service_role` 与 `first_token_metrics_reader`。
- `admin.validate_lobby_ranking_params(jsonb)`：前置核对生产函数去 `\r` 后 md5（`eba33bd85be65527073a0e4a7131bd6d`），扩展可选 `quality_v2` 配置对象校验，既有线上配置零改动兼容。
- 纯增量兼容，可重复幂等执行。**执行顺序：TEST → 生产 → 发布后端。** 回滚见文件头。

# 2026-12-10 写卡助手 System Prompt 接入运营平台

`20261210_creator_assistant_prompt.sql`：在 `admin.managed_config_keys` 登记 `creator_assistant_prompt`（纯文本，存 `runtime_config.text_value`），并在 `admin.validate_managed_config_value` 的 `story_memory_prompt` 分支前原地插入校验分支（只收纯文本、去空白后 1–24000 字，与 `CreatorAssistantPromptSchema` 一致）。不加表、不加列、无锁表；未发布配置前后端自动回退到手册内置默认模板，发布后下一次提问立即生效。**执行顺序：TEST → 生产**（前后端发布前后均可安全执行）。回滚见文件头。

# 2026-12-09 清理两笔卡住的对话预留（一次性）

`20261209_release_stale_chat_holds.sql`：两笔 12-02 的对话扣费回复已送达，但结算一直没落地，停在 pending 并各占 15 星尘预留，用户一周用不了这 30。用户决定清掉：两行标为 `waived` 并写 `settled_at`（不扣费），`guard_chat_reservation` 随之把预留清零。只认这两个 id，且只在仍是 pending、未结算、未扣费时才改；TEST 上为空操作，可重复执行。生产只读核对：全库只有这两行占着预留，12-02 09:43 之后没有新的卡住预留。本地 PG17（`fixtures/merge_bonus_into_main_baseline.sql` 底座）验证：清理前别的扣费只能用未预留部分，清理后两行 waived、预留为 0、余额可全额使用，第二次执行改 0 行。不需要回滚。

> **验证脚本的保留期（2026-11-30 起）**：每份迁移的验证脚本只用于执行前验证。迁移在生产执行满 7 天、且没有其他脚本依赖后删除，下文"验证："里的路径可能已不在仓库，按 Git 历史取回（`git log --all -- scripts/test-xxx.sh`）。11-30 首次清理删除了 72 个文件。哪些到期可删：先导出生产账本（`SELECT filename, applied_at::date FROM supabase_migrations.repo_migrations ORDER BY 1;`，每行"文件名 日期"），再跑 `pnpm migrations:stale-tests --applied <导出文件>`（只列不删，`--json` 看每个保留原因）。

# 2026-12-09 老专项余额全部并入通用（本地 PG17 验证，生产函数原文已核对）

`20261209_merge_bonus_into_main.sql`：接上一条，用户追加"老用户的星尘也全部转通用，去掉所有专项的说法"。不加表、不加列：

- `wallet_ledger_entry_type_check` 追加 `bonus_merge`（保持 NOT VALID）。
- `billing.refund_wallet_debit`：退款一律退回通用（流水、`wallet_refunds` 都记 main）；对话与视频退款都经它。锚点替换。
- `billing.reconcile_llm_usage`：多扣返还一律退回通用。锚点替换。
- 进行中对话的专项预留（`usage_charges.reserved_bonus_credits`）转为通用预留，数额不变。
- 专项 > 0 的钱包：专项全部转入通用，每人一条 `bonus_merge` 流水（amount = 转入数，main +、bonus −，`reference_type = bonus_merge`）；不改 `updated_at`，总额不变。
- 之后专项恒为 0；扣费函数里「专项优先」的分支自然不再生效，不改。
- 事务开头以 EXCLUSIVE 锁住 `user_wallets` 与 `usage_charges`（普通读不受影响），`lock_timeout` 5s，拿不到锁整份回滚、重跑即可。可重复执行。**执行顺序：TEST → 生产**，接口不变，前后端发布前后都可执行。

验证：`bash scripts/test-merge-bonus-into-main-migration.sh`（底座 = 生产表结构 + 迁移前 7 个函数原文，md5 与生产一致；先确认迁移前退款回专项；表被占用时迁移超时且不留半截；连跑两遍不多记；逐人总额不变、专项清零、只给原专项持有人记一条流水；进行中对话的预留仍护住且结算扣通用；迁移前扣了专项的单子退款全回通用且幂等；多扣返还回通用；原专项现在标准/旗舰也能用；函数与生产不符时整份回滚）。回滚：两个函数用 `fixtures/merge_bonus_into_main_baseline.sql` 里的原文重建；已并入的余额不转回（确需时按 `bonus_merge` 流水逐人反向）。

# 2026-12-09 赠送星尘全部进通用钱包（本地 PG17 验证，生产函数原文已核对）

`20261209_gifts_to_main_wallet.sql`：用户 12-09 决定不再要专项星尘，之后所有赠送都进通用钱包，数额不变。只改 5 个函数，签名、权限、调用方不变，不加表、不加列：

- `billing.grant_bonus_credits`（赠送统一入口：注册赠送、作者分成、邀请、运营赠送、图片/视频分享）：余额与流水改记 main。
- `billing.grant_vip_reward`（VIP 开通赠送、全部签到）：专项/通用两部分合并，经上面入口一次记入通用、一条流水。
- `billing.complete_payment_order`：充值单（含新人首充）的 `bonus_credits` 随本金一起记入通用；订单列仍记赠送数，页面「含赠送」照旧。锚点替换。
- `billing.submit_drama_survey`：问卷奖励记入通用。锚点替换。
- `billing.reverse_character_creator_reward`：撤回作者分成先扣专项（旧分成）再扣通用，只扣作者进行中对话没预留的部分，差额照旧记欠款。
- 不改：已有专项余额（扣费仍专项优先，自然花完）；扣费、预留、退款与多扣返还（原路退回）；接口字段。
- 可重复执行；锚点对不上整份回滚。**执行顺序：TEST → 生产**，接口不变，前后端发布前后都可执行。

验证：`bash scripts/test-gifts-to-main-wallet-migration.sh`（底座 = 生产表结构 + 迁移前函数原文，6 个函数 md5 与生产一致；先确认迁移前赠送进专项；连跑两遍；充值 11800+2000 全进通用且重复回调不重发、旧专项余额不动；月卡 0+3000 与在途旧快照 4000+1000 都进通用且一单一条流水；VIP 签到 150、新人签到 60 进通用且同日第二次被拒；通用赠送入口；问卷进通用且不重复；撤回先专项后通用、预留不动差额记欠款；迁移后无任何正向专项流水；函数与生产不符时整份回滚）。回滚：用 git 历史中迁移前的函数定义重建（即 `fixtures/gifts_to_main_wallet_baseline.sql` 里的 5 个函数），已进通用的赠送不回退。

# 2026-12-09 用户自己加的回复风格（本地 PG17 验证）

`20261209_user_reply_styles.sql`：回复风格开放用户自己加标签（用户 12-09 定：每人最多 5 个，像预设标签一样开关，可改可删）。

- 新表 `app_core.user_reply_styles`（E）：`name`（1–5 字，只显示）、`instructions`（1–300 字，开着时原样拼进主体模板「用户手写要求」）、`is_enabled`、`deleted_at`（删除只打时间，记录保留供统计）；部分索引 `(user_id, created_at, id) WHERE deleted_at IS NULL`；RLS 开，只授 service_role（无 DELETE 权限）。
- 新函数 `app_core.create_user_reply_style(uuid,text,text)`：按人取事务级建议锁后数在用数量，满 5 个抛 `P0409 user_reply_style_limit`（后端映射 409）。修改、软删除是单行 UPDATE。
- 旧后端不认识新表，先执行无影响。**执行顺序：TEST → 生产 → 发布后端 → 发布前端。**

验证：`bash scripts/test-user-reply-styles-migration.sh`（连跑两遍、5 种非法内容被 CHECK 拒绝、300 字边界、第 6 个被拒、他人名额独立、软删除腾名额且记录保留、两会话交叉并发只到 5 个（去掉锁时该断言失败，已核对）、权限与 RLS、随用户级联）。回滚见文件头。

# 2026-12-07 多端用户与模型调用成本来源端归属（本地 PG17 验证）

按顺序逐文件执行，**严格先库后码（TEST → 生产 → 后端发布）**，均支持幂等重跑，完整回滚步骤见各文件头：

1. `20261207_users_origin_surface.sql`（前置：`20261204_product_session_renewal.sql`、`20261205_web_guest_chat.sql`）：
   - `app_core.users` 加列 `origin_surface text NOT NULL DEFAULT 'telegram'` + 格式约束 `^[a-z][a-z0-9_]{1,31}$`（`NOT VALID` → `VALIDATE`），未来新端免改表 DDL；
   - 历史 `tg_id IS NULL` 账号幂等回填 `'web'`；
   - 原地更新 4 个建号 RPC（`app_core.ensure_user`、`issue_telegram_session`、`issue_guest_session`、`issue_email_session`），末尾追加带默认值的 `p_origin_surface`，老后端兼容、老账号跨端登录不覆盖 `origin_surface`、仅授 `service_role`。
2. `20261207_llm_calls_client_surface.sql`（前置：`20261202_llm_call_costs_provider_name.sql`）：
   - `ops.llm_calls` 加可空列 `client_surface text` + 格式约束（`NOT VALID` → `VALIDATE`）；
   - `analytics.llm_call_costs` 视图末尾追加 `l.client_surface`（历史行直接透出 `NULL`，不做 `COALESCE`），保留 `service_role` 与 `first_token_metrics_reader` 授权。
3. `20261207_chat_turn_costs_client_surface.sql`（前置：`20261127_chat_cost_platform.sql`、`20261207_llm_calls_client_surface.sql`）：
   - 双事务：事务 1 为 `analytics.chat_turn_costs` 加可空列 `client_surface text` + 格式约束并更新 `analytics.refresh_chat_costs(timestamptz)` 聚合写入（优先 `role = 'primary'`，兜底取该轮任意非空值，历史行保留 `NULL`）；事务 2 轻刷最近 24h 并执行 postflight 断言。

验证：`bash scripts/test-surface-attribution-migrations.sh`（前置顺序守卫、幂等重跑、格式约束、历史回填、跨端老账号不可变性、历史行 `NULL` 透出、多路竞速聚合与权限边界）。

# 2026-12-04 Web 登录常用自动续期（本地 PG17 验证）

`20261204_product_session_renewal.sql`：Web 登录 7 天固定过期 → 30 天不用才过期（用户 12-04 确认）。

- `app_core.auth_sessions`：去掉 `auth_sessions_check`（最长 7 天 1 分钟），换成 `auth_sessions_lifetime_check`（同一次登录最长 1 年 1 分钟）。表只有个位数行。旧上限若以别的名字存在则整份拒绝。
- `issue_email_session` / `issue_telegram_session`：签发上限 `7 days 1 minute` → `30 days 1 minute`，按「锚点恰好一处」原地替换，函数其余部分与线上逐字一致（12-04 已核对生产定义与仓库一致）。
- 新函数 `app_core.renew_product_session(text, timestamptz) RETURNS timestamptz`：先过 `read_product_session`（撤销、过期、找回中、凭据版本、管理员一律续不回来），再把到期时间顺延到 `min(传入值, 登录时间 + 1 年)`；顺延不足一天不写（每个会话一天最多写一次）。返回新到期时间或 NULL。空参数、非法摘要、过去或超过 30 天的到期时间 22023。只授 service_role。
- 只放宽和新增，旧后端（签 7 天、不续期）照常。**执行顺序：TEST → 生产 → 发布后端。**

验证：`bash scripts/test-product-session-renewal-migration.sh`（11-29 两份登录迁移搭底、迁移前先签一个旧会话、连跑两遍、原有登录迁移断言照样通过、30 天签发/31 天拒绝、旧 7 天会话可续、一天内不重复写、Telegram 会话可续、一年封顶、注销/过期/找回中/不存在续不回来、4 种非法参数不写库、SECURITY DEFINER 与授权）。回滚见文件头。

# 2026-12-03 运营手动延长免费畅聊（本地 PG17 验证）

`20261203_free_chat_grants.sql`：新表 `features.free_chat_grants`（一次延长一行：起止、小时数、操作人、原因）和函数 `features.grant_free_chat_manual(uuid,integer,timestamptz,text,text)`，给运营 CLI `free-zone extend` 用。

- 开始 = `greatest(now(), 后端算好的当前畅聊结束时间)`，结束 = 开始 + 小时数；每次调用新增一行，不幂等（是有意的）；小时数 1..720，起点最远 62 天后，用户必须存在，操作人必填。
- 表和函数只授 service_role；不碰钱包，不动其他表。旧后端不认识新表，**先执行无影响**。执行顺序：TEST → 生产 → 发布后端。

验证：`bash scripts/test-free-chat-grants-migration.sh`（连跑两遍；无已有畅聊从现在起、接在已有畅聊后、过去起点按现在、非法小时数/过远起点/空操作人/用户不存在不落库、权限）。回滚见文件头。

# 2026-12-03 各板块使用时长（本地 PG17 验证）

`20261203_usage_time.sql`：看老用户把时间花在哪些板块（用户 12-03：决定往哪里发力；2 小时粒度；全部老用户 / 付费老用户两层）。

- `ops.usage_time_observations`：用户 × 2 小时格（北京偶数点）× 板块的有效使用秒数，单格封顶 7200；user_id 软引用、不建外键；RLS 开、不授任何角色直读。保留 400 天，生产 pg_cron `usage_time_observations_retention` 每天北京 04:37 清理（TEST 无 pg_cron 只建函数）。
- `app_core.record_usage_time(uuid, jsonb)`：后端 `POST /api/telemetry/usage-time` 调用，按服务端时间归格、按板块排序原子累加；SECURITY DEFINER，只授 service_role；非法上报（空、超 16 项、板块格式错、秒数非 1–900 整数、板块重复）整体拒绝。
- `analytics.usage_time_buckets`（每格每板块，带中文名）、`analytics.usage_time_user_days`（每人每北京日，`is_veteran` / `is_payer`），授 service_role 与 first_token_metrics_reader。
- **执行顺序：TEST → 生产 → 发布后端与前端。** 先执行迁移无副作用（没有写入方）。
- 验证：`bash scripts/test-usage-time-migration.sh`（连跑两遍、累加与封顶、10 种非法上报不写库、人群判定、授权、保留期守卫与分批清理、两会话交叉顺序并发 40 次不丢更新不死锁）。回滚见文件头。

# 2026-12-02 apipaths 作为第 3 个中转平台（本地 PG17 验证，生产只读结构已核对）

`20261202_apipaths_provider_expand.sql`：把 `apipaths` 加进所有写死 `packy` / `onexmodel` 的位置，只扩展、不动钱、不改历史成本。

- 三个 provider CHECK（`ops.llm_calls`、`experience.chat_generation_attempts`、`experience.chat_generation_requests`）与 `ops.llm_calls.llm_calls_relay_cost_check`（raw_usage ≤ 32 KiB 的中转平台口径）加入 `apipaths`：事务内 `NOT VALID`，事务提交后再 `VALIDATE`（不挡写入；`ops.llm_calls` 约 57 万行）。
- 函数按「锚点恰好一处」原地替换：`admin.validate_model_catalog_core`（不改则无法发布 apipaths 模型）、`experience.record_llm_call_metadata`、`experience.select_chat_generation_delivery`、`experience.list_chat_settlement_candidates`、`admin.validate_llm_relay_provider_config`（`apipaths` 键可缺省，已发布的旧配置不受影响）。**不使用整函数 md5 守卫**：`select_chat_generation_delivery` 在 20261124 后被 20261126 改过。
- `analytics.llm_call_costs` 两处中转平台口径（`cost_usd` 不补 0、`cost_pending` 含未知 USD）扩为含 `apipaths`；保留 reloptions 与授权。
- 守卫：任一锚点缺失/次数不对、现有 CHECK 既非旧形态也非新形态、成本视图口径找不到，都在任何 DDL 之前整体拒绝；已含 `apipaths` 的对象跳过（重跑无变化）。
- **执行顺序：TEST → 用户批准后生产 → 部署后端 → 运营发布 apipaths 模型。** 先执行迁移没有副作用。
- 验证（2026-12-02，本机 PG17，用生产只读采集的函数/约束/视图定义搭同形库）：连跑两遍（第二遍无变化）、4 个约束 VALID、5 个函数和视图含 `apipaths`、授权保留、apipaths 行可写入且 raw_usage 超 32 KiB 被拒、策略校验（旧配置通过 / 缺换算依据的 USD 被拒 / 未知键被拒）、人为破坏锚点后整份拒绝且无任何改动。本地夹具关闭了函数体校验（缺 `billing.usage_charges`），生产里引用表都存在。
- 回滚：不收窄 CHECK、不删历史；出问题在 Admin 下架 apipaths 模型并移除 `APIPATHS_API_KEY`，数据库层面 forward-fix。

# 2026-12-02 官方社群入群奖励改为免费畅聊（本地 PG17 验证）

`20261202_community_join_free_chat.sql`：入群奖励不再发 500 星尘，改发免费畅聊（天数由后端从 `free_zone_config.access.community_days` 传入，默认 3）。

- `features.community_reward_claims` 加 `free_chat_starts_at` / `free_chat_ends_at`；`reward_credits > 0` 的 CHECK 换成 `community_reward_claims_reward_kind_check`（旧记录只有星尘、新记录星尘为 0 且畅聊起止都有）。现有行都满足旧形态，表百余行。
- 新函数 `features.grant_community_join_free_chat(uuid,text,text,integer,timestamptz,bigint)`：资格校验、建议锁、幂等照搬旧函数；开始 = `greatest(now(), p_extend_from)`（后端算好的当前畅聊结束时间，顺延叠加），结束 = 开始 + 天数 × 24h；写站内通知「N 天免费畅聊已到账」。不碰 billing。只授 service_role。
- 旧函数不动，旧后端照常发星尘，先执行无影响。**执行顺序：TEST → 生产 → 发布后端。**

`20261202_community_join_free_chat_cleanup.sql`：**新后端部署成功、确认不回滚之后**执行。删旧函数 `features.grant_community_join_reward(uuid,text,text,integer,bigint)` 与配置行 `miniapp_official_community_reward_credits`；守卫：新函数不存在或还有函数 / 视图引用旧函数名就拒绝。

验证：`bash scripts/test-community-join-free-chat-migration.sh`（两份各连跑两遍；体验中顺延、过去起点按现在、重复领、领过星尘的老用户、老成员手动验证、收据不符 / 早于活动 / 错群、非法天数与过远起点、形态约束、关闭、不依赖星尘配置、两会话竞态只发一次、权限、清理守卫两种拒绝）。回滚见文件头。

# 2026-12-02 每次调用成本视图加实际供应商列（本地 PG17 验证）

`20261202_llm_call_costs_provider_name.sql`：`analytics.llm_call_costs` 末尾加 `provider_name`（取 `ops.llm_calls.provider_name`），给看板「聊天｜02 兜底成功率与失败原因」按实际供应商拆兜底 / 重写结果。同批后端改动让补成本任务把查到的供应商填进落败、超时、重写的调用（以前只有交付那一路有）。

- 在现行定义的选择列表末尾原地追加一列，其余原样；依赖视图 `llm_turn_costs`、`free_zone_call_costs` 按列名引用，不受影响；授权保留，末尾核对 reader 与 service_role 仍能读。
- 守卫：已有该列跳过；现有输出列不是 12-02 生产的 17 列，或找不到唯一的 `l.completion_tokens FROM` 就拒绝。
- 与后端发布互不依赖。验证：本地 PG17 用生产视图原文连跑两遍（第二遍跳过）、reader 读新列与依赖视图；TEST 执行后 inspect。回滚见文件头（一般不需要）。

# 2026-11-30 数据库重组收尾清理（本地 PG17 验证）

`20261130_db_reorg_cleanup.sql`（不需要发布后端，没有代码读写这些对象）：用户 11-30 确认，删掉重组后剩下的无用对象。11-30 生产只读核对：下列对象没有函数、视图、定时任务、权限策略或代码引用，pg_stat_statements 10-23 起没有调用。

- 删 `experience.chat_message_images`：聊天配图 11-19 下线后的只读归档（274 行，最后写入 9-29）；扣费记录在 `billing.wallet_ledger`，不动。表有 4 个外键指向热表，先逐个删外键（每个一个事务），再删表，不同时持有多张热表的锁。存储桶 `miniapp-chat-images` 不能用 SQL 删，执行后经 Storage 接口清空并删除。
- 删 3 个没有调用方的函数：`billing.deduct_wallet_credits(uuid,numeric)`（ST 时代直接改余额、不记流水的旧扣费入口）、`features.get_character_favorite_counts(uuid[])`、`admin.validate_platform_preset_payload(jsonb)`。
- 删 `billing.usage_charges.quote_expires_at`：6b-1a 建表时的预留列，从未写入（49 万行全空）。
- 守卫在第一个块：函数 / 视图 / 定时任务还提到这些名字、预留列有值、归档表 11-20 后有写入，就整体拒绝，什么都不删。全表检查只拿共享锁。每个 DDL 的 lock_timeout 1 秒，拿不到锁等 2 秒重试，最多 10 次；中途放弃时已删的外键不回退，整份重跑即可补完。对象不存在就跳过（TEST 可能不同构）。
- 验证：`bash scripts/test-db-reorg-cleanup-1130.sh`（守卫拒绝 5 种、持锁时重试、拿不到锁报错后重跑补完、重跑不变、空库通过）。回滚见文件头，函数原文在测试夹具里。

# 2026-11-30 长期记忆：重新排队卡住的压缩任务（一次性数据修正）

`20261130_story_memory_rearm.sql`：过八成的会话并入连续超长，连续 5 次失败后转 failed，只有用户继续聊天才会被唤醒。#1285 与 prompt v5 上线后把失败中的任务（pending / failed 且 last_error 不为空、会话未删除）重新排到马上执行，attempts 清零。running 的行不动。幂等；不改结构、不碰档案内容。**在 #1285 部署成功之后执行**。

# 2026-11-30 通用增长 A/B 实验底子 + 实验一（新用户赠币/签到）（本地 PG17 验证）

`20261130_growth_experiments_ab.sql`：建立可长期复用的服务端 A/B 实验底子，并接入实验一（`exp_new_user_bonus`）。

- **复用底子**：
  - `analytics.experiment_assignments`：用户级分组冻结表（`(user_id, experiment_key)` 联合主键，`ON CONFLICT DO NOTHING`）；开启 RLS，只授 `service_role` 读写与 `first_token_metrics_reader` 只读。
  - `analytics.resolve_experiment_config(p_user_id, p_experiment_key, p_persist)`：读 `app_core.runtime_config['growth_experiments']`，按 `enabled`（止损优先）→ `overrides`（测试白名单不落库）→ 冻结行 → `eligible_since` → PG17 内置 `sha256` 万分比确定性分桶；返回 `{experiment_key, variant, params, overridden}`。
  - `analytics.experiment_user_outcomes`：Grafana 通用 A/B 指标视图（渠道、开聊、核心沉浸、D1/D3/D7 留存、余粮、建单与 72h/7d/累计付费与收入），授 `service_role` 与 `first_token_metrics_reader`。
  - `admin.managed_config_keys` 登记 `growth_experiments`，并在 `admin.validate_managed_config_value` 的 `status_memory_model_config` 分支前插入校验分支（锚点必须恰好一处）。
- **实验一一次性钩子（跑完可移除）**：`billing.grant_new_user_signup_bonus(uuid)`（生产原文 md5 守卫 `c5972acf…`）与 `features.claim_daily_checkin(uuid)`（生产原文 md5 守卫 `368cb219…`）按 `exp_new_user_bonus` 覆盖注册赠币与新手期签到星尘。迁移不写 `runtime_config` 值，默认关闭，上线零影响。
- 验证：`bash scripts/test-growth-experiments-migration.sh`；SOP 见 `docs/ab-experiments-sop.md`。

# 2026-11-27 长期记忆：回退 1 个被程序删了条目的档案版本（一次性数据修正）

`20261127_story_memory_rollback_trimmed.sql`：#1244 在线期间（北京 15:49–16:22），会话 fab618c5 被程序删了 6 条最早的剧情条目。用户定「不删条目，早期剧情只合并简化」，回到删之前的版本，任务清零重跑。幂等；不改结构。

# 2026-11-27 长期记忆：回退 2 个被错误精简的档案版本（一次性数据修正）

`20261127_story_memory_rollback_wrong_section.sql`：#1238 的超长兜底按位置精简了生产 prompt v2 的第一个板块（亲密关系）。#1244 修复前有 2 个会话的出错版本已提交。删除这 2 个会话在出错任务开始之后的版本，回到之前的正常版本，任务清零重跑（已修复代码重新并入，章节从 chat_history 重读）。幂等；不改结构。

# 2026-11-27 长期记忆：退避封顶 60 分钟 + 重新排队卡住的任务（本地 PG17 验证）

`20261127_story_memory_retry_cap.sql`：

- `experience.finish_story_memory_job` 失败退避改为 2、4、8、16、32 分钟后封顶 60 分钟，其余语义不变（成功清零、连续 5 次 failed、20261120 守卫）。顺带修掉 attempts ≥ 31 时的 integer 溢出。
- 把失败中的任务（pending / failed 且 last_error 不为空、会话未删除）重新排到马上执行。running 的行不动。
- 守卫：函数体 md5 必须是 20261110 原文；已是新版本则跳过替换，重跑只会再排队一遍（不会有新行）。
- **在后端「压缩改走 Surplus、只精简第一个板块」部署成功之后执行**。先执行也无害，旧代码会再失败一次。

验证：`bash scripts/test-story-memory-migration.sh`。

# 2026-11-27 聊天成本：删掉按上游模型的单价表（本地 PG17 验证）

`20261127_chat_cost_platform.sql`（在 `20261127_chat_cost_drop_prices.sql` 之后）：付费档同时有 Surplus 与 OpenRouter 的同名模型，看板要按平台分开。`analytics.chat_turn_costs` 加 `platform`（首发那一路的 `ops.llm_calls.provider`，常量默认 'unknown'，只改元数据），`analytics.refresh_chat_costs` 原地替换（同口径，只多写 platform），再回填北京 11-20 起。两个事务：加列与换函数先提交（不挡看板读），回填单独一个事务；回填拿不到建议锁（cron 正在刷）就报错，重跑整份即可。前两份没执行就拒绝。验证：`bash scripts/test-chat-cost-rollups-migration.sh`（三份依次执行：回填平台、其余列不变、付费 Surplus 首发 + OpenRouter 兜底记 surplus、重跑幂等、无 pg_cron、顺序守卫、reader 读列）。

`20261127_chat_cost_drop_prices.sql`（在 `20261127_chat_cost_rollups.sql` 之后）：用户只看业务调用维度的成本，看板已删两张上游单价图。`analytics.refresh_chat_costs` 原地替换为只刷每轮成本（去掉小时单价段，其余同口径），同一事务里随后 `DROP analytics.chat_model_prices_hourly`；cron 命令与授权不变。前一份迁移没执行就拒绝。验证：`bash scripts/test-chat-cost-rollups-migration.sh`（两份依次执行：表已删、刷新后每轮数据不变、cron 与授权不变、无 pg_cron、顺序守卫）。

# 2026-11-27 聊天每次调用成本的两张派生表（本地 PG17 验证）

`20261127_chat_cost_rollups.sql`：给看板「聊天｜03 每次调用成本」用，产品与计费不读，与后端发布互不依赖。

- **新表**：
  - `analytics.chat_turn_costs`：每轮一行，全部上游调用成本之和 + 成本结构 + 待补 / 补不到 / 估算计数；
  - `analytics.chat_model_prices_hourly`：每小时 × lane × role × 供应商 × 上游模型，只算真实账单的成本与 token。
- **刷新函数** `analytics.refresh_chat_costs(p_since)`：按轮 upsert、按小时删后重算、删 180 天前；建议锁防并发；只收最近 31 天。
- **pg_cron**：每 15 分钟刷 26 小时；北京 04:23 刷 8 天。TEST 没有 pg_cron 只建表与函数。
- **索引**：先在事务外 CONCURRENTLY 建 `ops.llm_calls` 聊天 lane 的 dispatched_at 部分索引。
- **回填**：北京 11-20 起，最多 30 天。
- **守卫**：`analytics.llm_call_costs` 缺所需列就整体回滚。
- **验证**：`bash scripts/test-chat-cost-rollups-migration.sh`，覆盖：
  - 成本结构拆分；
  - 待补、补不到、中转渠道无美元不当 0；出字前 4xx 拒绝算已知 0；
  - 与 llm_turn_costs 逐轮一致；
  - 跨起点的轮不截断、晚到成本补上、重跑幂等；
  - 单价只算真实账单；
  - 31 天守卫、建议锁、180 天清理、权限与 RLS；
  - 部分索引可用、无 pg_cron、守卫回滚。
- **回滚**见文件头。

# 2026-11-26 状态栏 / 记忆栏模型调用记成本（本地 PG17 验证）

`20261126_panel_llm_calls.sql`（先执行迁移，再发布写面板行的后端；只扩展）：`ops.llm_calls.chat_history_id` 改可空；`llm_calls_lane_check` 加 `status_bar` / `memory_bar`；新列 `panel_trigger` + `llm_calls_panel_shape_check`（聊天 lane 必须有轮次、不能有触发方式；面板 lane 相反）；两个约束先 NOT VALID、提交后 VALIDATE；`analytics.llm_call_costs` 只在现行定义的 WHERE 上追加聊天 lane 条件（对不上整体回滚）；新视图 `analytics.panel_call_costs` / `analytics.panel_refresh_revenue` 只授 service_role 与 first_token_metrics_reader；面板行部分索引 CONCURRENTLY。经营核心 `refresh_core_daily` 按轮次 id 汇总，面板行轮次为空，不受影响。验证：`bash scripts/test-panel-llm-calls-migration.sh`。回滚见文件头。

# 2026-11-26 状态面板立即更新收费（本地 PG17 验证）

`20261126_status_refresh_charge.sql`（先执行迁移，再发布调用新函数的后端；只扩展）：`wallet_ledger_entry_type_check` 追加 `status_refresh`（保持 NOT VALID）；`usage_charges_kind_check` 追加 `status_refresh`（先 NOT VALID 提交、再单独 VALIDATE，生产约 46 万行不拿排他锁扫表）；`billing.apply_wallet_debit` 类型白名单只替换已知那一行（2026-11-26 生产实测原文），函数体其余、OID、属性、权限不变；新函数 `billing.charge_status_refresh(uuid,uuid,uuid,numeric)` 同事务记 `usage_charges` 一行 + 专项优先扣费，charge id 幂等，余额不足（含聊天预留占用）记 failed 不扣，只授 service_role。验证：`bash scripts/test-status-refresh-charge-migration.sh`（专项优先拆分、不足、幂等、预留保护、跨用户、旧类型、权限、重放、未知守卫整体回滚）。回滚见文件头。

# 2026-11-26 畅聊专用兜底第二步：建轮次接受 Surplus 兜底模型名（本地 PG17 整条链路验证）

`20261126_free_zone_surplus_fallback_begin.sql`（执行后才能重新发布 free_zone_config.fallback）：`experience.begin_chat_generation_observation` 冻结兜底模型名的格式检查放宽为「OpenRouter 写法或 Surplus 写法」，其余不变。事故背景：第一份迁移漏了这一处，11-26 14:02:47–14:11:20 打开 fallback 后畅聊轮次在建轮次时全部 22023，已置空回滚。锚点恰好一处（生产函数 md5 a2827dea…），已改过跳过。验证：`bash scripts/test-free-zone-surplus-fallback-chain.sh`——生产原文的建轮次 / 兜底意图 / 观测 / 交付预览 / 选交付 / 首字上报整条链路（md5 逐个核对），复现事故、修后整条走通、付费 OpenRouter 兜底不变、非法名字仍拒、重跑跳过、函数被改过则拒绝。回滚见文件头。

# 2026-11-26 畅聊专用兜底（Surplus）（本地 PG17 验证）

`20261126_free_zone_surplus_fallback.sql`（先执行迁移，再发布调用四参函数的后端）：新增重载 `experience.prepare_chat_generation_fallback(uuid,uuid,numeric,text)`，兜底 provider 只收 openrouter / surplus，其余与三参版本一致（三参保留给付费兜底与滚动发布中的旧进程）；`experience.select_chat_generation_delivery` 的 Surplus 分支只在首发赢时写每轮那一行 Surplus 调用记录。锚点恰好一处（2026-11-26 生产实测，md5 392e0acf…），已补过跳过；不改表、不写数据，新函数只授 service_role。验证：`bash scripts/test-free-zone-surplus-fallback-migration.sh`（fixture 为生产原文并核对 md5）。回滚见文件头。

# 2026-11-24 Packy / OneXModel（TEST catalog 已核对，远端迁移未执行）

先执行 `20261124_relay_provider_cost_view.sql`，验证后再执行 `20261124_relay_provider_expand.sql`。用户明确要求修正原两份 SQL；失败版本 checksum 见任务 research。两份现已兼容 `analytics` 改名及 PG17 反解析，扩展守卫按当前 TEST 五个函数核对，保留首字/恢复配置与权限。第二份含 CONCURRENTLY，使用单文件 psql workflow，不包整文件事务；生产需独立核对，不能重跑历史建表/改名迁移来恢复旧 schema。三种布局验证与运行时/上游边界见[接入说明](../relay-providers.md)。

# 2026-11-18 视频提示词5000字（本地候选，远端未执行）

2026-11-23 本地候选：`20261123_chat_history_streaming_index.sql`为独立非事务CONCURRENTLY索引；`20261123_chat_wallet_reservations.sql`为原子预留与余额不足永久失败，先兼容Backend再启用。无历史追扣/预留回填，TEST和生产独立验证，财务forward-fix。见仓库根`docs/chat-sync-wallet-safety.md`。

`20261118_media_plaza_message_prompt_5000.sql`：消息content CHECK从1–2000扩为1–5000，validated已知shape守卫与目标重放，事务5秒锁/30秒语句上限，RLS/ACL/其他约束不变。先TEST及同名tests/postflight，再独立确认production，之后发布消费者；图片API仍2000。回滚应用时保留5000存储约束，不能截断已保存长内容。具体步骤见[视频运行手册](../video-plaza-stream.md#视频提示词5000字)。

# 2026-11-17 广场视频 Stream（本地候选，TEST未执行）

必须按 delivery扩展 → 已核验的test_assets数据切换 → 新应用发布/核验 → contract收缩 顺序逐文件执行，不能按字典序批跑。三文件及回滚/容量/锁/权限说明见[运行手册](../video-plaza-stream.md)。数据迁移恰好13行CAS，固定TEST身份，保留封面/业务主键/账务；源MP4清理是应用验收后的独立步骤。新J表RLS/service-only，发布/退款同一attempt锁及租约token；5s锁/30-60s语句预算，未知结果不重放或删除。生产不在本次执行范围。

# SQL 迁移文件

## 2026-11-24 创作者删除自己的角色卡（本地 PG17 验证，TEST/生产未执行）

`20261124_creator_character_delete.sql`（先执行迁移，再发布读 `deleted_at` 的后端）：

- `app_core.character_creations.deleted_at`：作者删除时间，NULL = 未删除。
- `app_core.mutate_creator_character` 新增 `delete` 动作：同一把锁下转私密并写 `deleted_at`，重复删除原样返回；删后 create/save/publish/visibility 一律 P0404。卡内容与 `published_revision` 不动，已有 access grant 的玩家继续用。
- 整体替换函数前校验现行源码 md5（`160f07ab…`，2026-11-24 生产实测）或已含 `deleted_at`（重跑），对不上就拒绝；ACL 不变（只 service_role）。
- 本地 PG17 验证：旧函数 md5 对上 → 迁移 → 重跑 → 断言（越权 404、幂等、不可发现、grant/作者仍可用、外人不可用、卡内容不动、删后写入 404、草稿可删、ACL）；函数被改过时拒绝执行且事务整体回滚。

## 2026-11-24 出字后兜底配置登记 `chat_recovery_config`（本地 PG17 验证）

`20261124_chat_recovery_config.sql`：`admin.managed_config_keys` 登记 `chat_recovery_config`，`admin.validate_managed_config_value` 在 `status_memory_model_config` 分支前插入校验分支（只收 JSON 对象，恰好 fallback_first_token_ms / interruption{enabled, stall_ms} / refusal{enabled, check_chars, keywords}，分段先判类型再取值，均以 22023 拒绝）。锚点必须恰好一处（生产 2026-11-24 实测一处），已加过跳过。迁移不写配置值，没配时后端按关闭处理。验证：`bash scripts/test-chat-recovery-config-migration.sh`。回滚见文件头。

## 2026-11-24 出字后兜底：交付那一路的结束方式 + 擦掉重写的兜底调用（本地 PG17 验证）

`20261124_llm_calls_stream_end.sql`（扩展，先执行迁移，再发布后端）：

- `ops.llm_calls.stream_end`：被交付给用户的那一路出字后怎么结束的（completed / stalled / stream_error / content_filter / provider_error / disconnected / refused / cancelled / output_cap / length），按平台 + 模型聚合中断率与拒答率；被兜底救回的轮次在 `chat_history` 记 success，只有这里看得到首发曾经中断。
- `llm_calls_role_check` 增加 `rewrite`（出字后中断或拒答，擦掉重写）；兜底调用各自一行，成本由现有补查任务按 generation_id 补，自动计入每轮总成本视图。
- 约束 NOT VALID 后 VALIDATE；`lock_timeout` 5 秒。只加不删、重跑安全。迁移未执行时后端这两处写入失败只记 warn，不影响对话与计费。
- 验证：`bash scripts/test-llm-calls-stream-end-migration.sh`（旧行不变、rewrite 与新列可写、非法值被拒、重跑、回滚语句）。
- 回滚见文件头。

## 2026-11-23 恢复对话 prompt 快照（只留 7 天，本地 PG17 非超级用户验证）

`20261123_chat_prompt_snapshots.sql`（先执行迁移，再发布调用它的后端）：

- `ops.chat_prompt_snapshots`：每轮发给模型的 messages，开发与产品排查用，非业务数据。后端在开轮放行之后用 `setImmediate` 异步写、不 await，失败只记 `conversation.prompt_snapshot.save_failed` warn，不影响首字与本轮结果。
- 写入口 `experience.record_chat_prompt_snapshot`（SECURITY DEFINER，只授 service_role，同一轮重放时覆盖）；service_role 不能直接读写表。
- 清理 `ops.cleanup_chat_prompt_snapshots`：生产 pg_cron `chat_prompt_snapshots_retention` 每天 20:17 UTC（北京 04:17）删 7 天前的；TEST 没有 pg_cron，只建函数。
- 验证：`bash scripts/test-chat-prompt-snapshots-migration.sh`（有 / 没有 pg_cron、权限、写入与覆盖、拒绝非数组、清理只删 7 天前的、重跑不变）。
- 回滚见文件头；删掉的快照不可恢复。

## 2026-11-23 数据库重组阶段 6b-1c 写方切换（三）：轮次计费只在 `billing.usage_charges`，删旧扣费表与轮次计费列（本地 PG17 非超级用户差分验证）

按顺序执行，前后跑 R1 文本按日对账：

1. `20261123_db_reorg_p6b1c_turn_billing_rpc.sql`（扩展）：新增 `billing.record_chat_turn_charge`、`billing.save_chat_turn_quote`。这一版仍写轮次计费列（镜像照旧同步），新旧后端可同时在线。
2. 后端发布：结算与补结算只调这两个函数（不再直接 UPDATE 轮次计费列）；Prisma 去掉两张旧表的模型。
3. `20261123_db_reorg_p6b1c_turn_billing_contract.sql`（收缩，每个 DO 块单独提交、可重跑）：
   - 守卫：只有已知函数和两个展示视图引用要删的列与旧表；旧扣费表、去重表每个 key 都在新表且金额、状态、流水一致；已关联轮次的 4 列与新表逐行一致。
   - 切换（不锁业务表）：两个写入口改为直写新表（语义与镜像相同）；开轮函数的报价快照、交付函数的供应商改写 `usage_charges.quote.snapshot`；轮次镜像改为空操作。等 5 秒后补上切换那一刻在途旧版调用只写进轮次列的值。
   - 老数据：没有编号的付费老轮次（生产 3173 轮，7 月 / 9 月）补 `historical` 行并写回编号；有报价快照的失败轮次把快照收进计费行（轮次照旧没有编号）；超过 24 小时还停在 `quoted` 的报价收口（交付成功没扣上的记 `waived`，其余 `failed`，实扣 0）。
   - 读方去掉旧列回退：看板日汇总（新旧函数各刷一遍昨天，相同才保留）、两个展示视图（等锁 1 秒、重试）。
   - 删轮次镜像触发器和 4 列（拿表锁上限 1 秒、重试），再删旧扣费表、去重表、它们的触发器函数和旧重载 `grant_character_creator_reward(llm_usage_charges)`。

- 验证：`bash scripts/test-db-reorg-p6b1c-turn-billing.sh`。开轮、交付、看板函数用生产原文夹具 `fixtures/p6b1c_turn_billing_*_original.sql`（md5 与生产相同）。11 个轮次场景下"扩展 + 镜像"与"收缩后直写"两条路径的计费行逐行相同（唯一预期差异：开轮只登记编号、还没报价就失败的轮次，旧路径留一行空报价，新路径不建行）；老数据补齐、过期报价收口、在途写入补漏、展示每轮星尘不变；三种守卫拒绝且不改任何东西；重跑跳过。
- 展示变化：编号被清掉的失败轮次不再下发 `credits_per_turn: 0`（前端按"不知道"跳过，不当成免费轮）。
- 回滚：forward-fix。删掉的 4 列的值都在 `usage_charges`，需要时可按编号重建。

## 2026-11-23 数据库重组：删除旧名字兼容层（阶段 7 第一批收缩）与无人读取的 prompt 快照表（本地 PG17 非超级用户验证）

`20261123_db_reorg_p7a_naming_contract.sql`（前置：后端 #1095 已发布、看板 01 已改新名字、旧名字停止调用）：

- 前置检查：新 schema 都在；旧 schema 只剩兼容视图与 SQL 转发函数；兼容层之外没有函数、定时任务还提旧名字。
- 逐个删转发函数、兼容视图，再删三个空 schema，都不带 CASCADE：还有对象依赖就整体回滚。
- PostgREST 暴露列表、`extra_search_path` 去掉旧名字并重载。已执行过就跳过。
- 验证：`bash scripts/test-db-reorg-p7a-naming.sh`（收缩阶段：库外视图依赖、兼容层外函数用旧名字时拒绝；三个库删除成功；新名字照常可读；重跑跳过）。
- 回滚：重跑 `20261123_db_reorg_p7a_naming.sql` 的兼容层部分；数据不受影响。

`20261123_db_reorg_drop_prompt_observations.sql`（不需要后端发布）：

- `ops.chat_prompt_observations`（生产 5.7GB，几乎全在 TOAST）只有开轮函数写、每小时清理任务删，没有读者：后端、视图、看板、记忆栏 / 状态栏 / 长期记忆都不读。
- 开轮函数只去掉写快照的 5 行（原文必须恰好一处），messages 仍用来派生展示元数据；删清理任务、清理函数和表（不带 CASCADE）。
- 验证：`bash scripts/test-db-reorg-drop-prompt-observations.sh`。开轮函数用生产原文夹具 `fixtures/drop_prompt_observations_begin_original.sql`（md5 7b94cf83）。改写后与原文的差异恰好是这 5 行，所有者、权限、注释、其他定时任务不变。没装 pg_cron 的库照常执行；锚点漂移、别的函数还用这张表时拒绝且不改任何东西。
- 回滚：按 p5 / p5b 迁移重建表、清理函数与定时任务，按夹具重建开轮函数。删掉的快照不可恢复。

## 2026-11-23 分支继承分叉那一刻的状态栏、记忆栏

`20261123_branch_panel_inheritance.sql`（只替换 `get_chat_status`、`get_chat_memory` 两个函数，返回列不变；先于或晚于后端发布都可以）：

- 分支只带长期记忆压缩点之后的轮次、从 1 重新编号，原读法却按父会话编号排序、返回：分支里"最新一轮 − 上次记录的轮次"是负数，状态栏、记忆栏几十上百轮不更新；父会话记录锚在被压缩的轮次上时分支还继承不到。
- 新读法：本会话记录锚在当前路径上；祖先记录锚在分叉点（含）之前，换算成本会话编号后落在已有轮次里的必须正是继承的那一版，落在分支开头之前（≤ 0）的也继承；按本会话编号取最新，同一轮本会话优先；`anchor_turn_index` 返回本会话编号。记忆快照里的轮次号由后端 `rebaseMemoryBarState` 平移。
- 迁移内核对：替换前读得到记录的分支，替换后必须仍读得到（新候选集是原来的超集），否则回滚。生产只读试跑：166 个分支选中记录不变，6 个随即恢复自动更新；最大分支 6.7ms（原 9.7ms）。
- 回滚：按 git 历史恢复两个函数原定义。

## 2026-11-23 数据库重组阶段 7 第一批：schema 去掉 `miniapp_` 前缀、6 个表改名（扩展步，本地 PG17 非超级用户 + PostgREST 验证）

`20261123_db_reorg_p7a_naming.sql`（不需要先发后端；后端、Grafana 切新名字后再做收缩）：

- 改名：
  - schema：`miniapp_analytics`→`analytics`、`miniapp_features`→`features`、`miniapp_traffic`→`traffic`；
  - 表/视图：`grafana_core_daily`→`core_daily`、`v_card_quality_session`→`card_quality_sessions`、`telegram_community_update_receipts`→`community_update_receipts`、`user_lobby_recommendations`→`lobby_recommendations`、`character_ranking_scores`→`lobby_ranking_scores`、`user_character_exposures`→`lobby_exposures`；
  - 名字带旧表名的约束、索引、策略一起改；`refresh_grafana_core_day`→`refresh_core_daily`。
- 提到旧名字的函数（限定名、审计字面量、`search_path`、按名字引用的约束）、两个看板定时任务、对象注释全部换新名字。
- 旧名字兼容层：三个旧 schema 里每个表/视图一个 `security_invoker` 视图、每个函数一个转发函数，权限逐条照抄。旧后端（Prisma、原生 SQL、PostgREST、RPC）和 Grafana 照常读写。
- PostgREST 暴露列表、`extra_search_path` 在旧名字前加入新名字并重载。
- 一个事务；热表改名 `lock_timeout` 1 秒，拿不到锁整体回滚、原样重跑；已执行过就跳过。
- 验证：`bash scripts/test-db-reorg-p7a-naming.sh`。旧库、新库、兼容层三套跑同一组场景（含后端原生 SQL、RLS 读者），导出逐行相同；PostgREST 新旧 profile 结果相同；重跑无操作。
- 回滚：删兼容 schema、改回旧名字、按改写前定义重建函数、定时任务改回原名。一般不需要：旧后端在兼容层下本来就能跑。
- 设计：`.trellis/tasks/11-23-db-reorg-p7-naming/design.md`。

## 2026-11-23 状态栏/记忆栏模型放运营平台

`20261123_status_memory_model_config.sql`（不依赖后端发布：后端读不到这个 key 就用默认模型）：

- `admin.managed_config_keys` 登记 `status_memory_model_config`（JSON：`primary_model` 首发 Surplus 模型名、`fallback_model` 兜底 OpenRouter 模型 ID）。
- `admin.validate_managed_config_value` 在 `story_memory_config` 分支前原地加一个分支：只收恰好这两个字符串键、去空白后 1–200 字；锚点必须恰好一处，已加过跳过；迁移内核对合法/文本/缺字段/多字段/空值五种输入。
- 迁移不写配置值，首版用运营平台 CLI 发布。回滚：把该 key 的 `retired_at` 设为当前时间。

## 2026-11-23 记忆栏拆出正文：清理旧记忆区残留

`20261123_memory_bar_legacy_cleanup.sql`（**后端发布不再读 `memory_rules_mode` / `memory_rules` 的版本后执行**；做法同 `20261119_status_bar_legacy_cleanup`）：

- 两个开始轮次的函数不再写/返回 `memory_rules_mode`，守卫函数不再看这一列；各函数读现行定义、只替换恰好一处，对不上就拒绝执行，已改过的跳过。
- 守卫触发器只看 `choice_rules_mode`；删 `experience.chat_history.memory_rules_mode` 及其 CHECK（元数据操作，`lock_timeout` 5 秒）。
- 配置校验分发去掉 `memory_rules`；托管 key `memory_rules` 退役（保留发布历史），删没发布过的草稿与运行值。
- `pref_show_memory` 不动（新记忆栏按它决定是否记录）。回滚：列数据不可恢复（已无读者），函数按 git 历史反向替换。

## 2026-11-23 记忆栏 prompt 放运营平台

`20261123_memory_bar_prompt.sql`（不需要后端发布；先于记忆栏上线执行）：

- `admin.managed_config_keys` 登记 `memory_bar_prompt`（纯文本）。
- `admin.validate_managed_config_value` 在 `story_memory_prompt` 分支前原地加一个分支：只收文本、去空白后 1–12000 字。锚点必须恰好一处，已加过跳过；迁移内核对合法/空白/JSON/超长四种输入。
- 初稿用运营平台 CLI 发布，迁移不写配置值。回滚：把该 key 的 `retired_at` 设为当前时间。

## 2026-11-23 记忆栏拆出正文模型：记忆记录表与玩家要求列

`20261123_memory_panel.sql`（**先于后端发布执行**，纯新增）：

- `experience.chat_memory_snapshots`（D）：记忆栏每次有变化的检查结果，`memory_snapshot` 整份快照（≤32KB、字数列 ≤4000），同会话同锚点唯一；RLS 开、只授 service_role。
- `experience.get_chat_memory(session)`：当前路径上最近一条（路径与祖先会话判定同 `get_chat_status`）。
- `experience.record_chat_memory(…, expected_previous_id)`：按会话加锁，当前最新不是调用方读到的那条就放弃（返回 NULL）；同锚点覆盖。
- `app_core.user_character_preferences.memory_request`：玩家对记忆栏的要求，1–300 字或 NULL。
- 回滚：回退应用即可；删除对象见文件头（会丢记忆记录与玩家要求，需用户同意）。

## 2026-11-23 数据库重组阶段 6b-1c 写方切换（二）：扣费链路直写 `billing.usage_charges`（本地 PG17 非超级用户差分验证）

`20261123_db_reorg_p6b1c_charge_chain.sql`（不需要后端发布，前后跑 R1 文本按日对账）：

- 扣费、对账、退款三个函数改为读写新表，不再写旧扣费表。旧表的镜像、`prepare`、`retain` 触发器随之失效，收缩时删。
- 旧表 BEFORE INSERT 触发器的免费模型失败规则搬进扣费函数。
- 新表一行属于哪种情况：
  - 有扣费明细：已扣费；
  - 没有明细、终态：已归档；
  - `quoted`：还没扣费，写回这一行；
  - 找不到：新建。
- 新增：
  - `billing.chat_charge_json`：拼回旧形状给后端，生产最近 1 天 3948 笔逐条相同；
  - `billing.chat_archived_charge_result`；
  - `grant_character_creator_reward(usage_charges)` 重载；
  - `usage_charges(generation_id)` 唯一部分索引（`CONCURRENTLY`）。
- 一个事务里：先用真实数据核对返回形状，再按原文 md5 切换三个函数并核对新 md5。
- 验证：`bash scripts/test-db-reorg-p6b1c-charge-chain.sh`。
  - 夹具 `fixtures/p6b1c_charge_chain_originals.sql`、`fixtures/p6b1c_charge_chain_gate.sql` 是 md5 校验过的生产原版。
  - 33 个场景下新旧两条路径的返回值、钱包、流水、新表、分成记录逐行相同。
- 回滚：用原版夹具里三个函数的定义重建。

## 2026-11-21 数据库重组阶段 6b-1c 写方切换（一）：看板日汇总、交付函数改读 `billing.usage_charges`（本地 PG17 非超级用户验证）

`20261121_db_reorg_p6b1c_grafana_delivery.sql`（不需要后端发布）：

- 看板 `refresh_grafana_core_day`：
  - 扣费额、报价和扣费明细里的模型改读新表，不再关联旧扣费表；
  - 失败收尾清了编号的轮次，用户选的模型取开轮请求（与原快照逐条相同）；
  - 显示名只取有报价的行，成本去掉旧表兜底。
- 交付 `select_chat_generation_delivery`："计费身份已登记"的守卫改读新表；写供应商留到写方切换第 3 步。
- 一个事务：先用旧函数刷新昨天的看板并记下结果，替换后用新函数再刷一遍，结果不同就整体回滚。
- 生产只读模拟：近 14 天 243 个分组新旧逐项相同。
- 验证：`bash scripts/test-db-reorg-p6b1c-grafana-delivery.sh`（8 项）。

## 2026-11-21 数据库重组阶段 6b-1c 前置：扣费时刻记进 `usage_charges.quote.charge.charged_at`（本地 PG17 非超级用户验证）

`20261121_db_reorg_p6b1c_charge_time.sql`（先于读新表的后端发布执行）：

- 消费记录要从旧扣费表改读 `usage_charges`。两边条目、金额、状态、型号、metadata 逐条相同，只有时间不同：新表 `created_at` 是这一轮开始的时间。
- 旧表镜像触发器在 `quote.charge` 里多写 `charged_at`（旧表 `created_at`）。守卫原文 md5，恰好替换一处。
- 存量分 3 个固定边界的窗口回填，可重跑。自检：旧表每一行在新表都有相同的扣费时刻。
- 验证：`bash scripts/test-db-reorg-p6b1c-charge-time.sh`（6 项）。

## 2026-11-21 数据库重组阶段 6b-1b 读方切换（二）：4 个数据库函数改读 `billing.usage_charges`（本地 PG17 非超级用户验证）

`20261121_db_reorg_p6b1b_reader_functions.sql`（不需要后端发布）：

- 计费门禁、结算回捞、元数据补查、回复反馈 4 个函数，把读报价快照、结算时间的地方换成 `usage_charges`。其余逻辑和输出列不变。
- 结算回捞不再列出没有计费编号的轮次：结算本来就跳过它们，改读后只是不再占扫描名额。
- 前置守卫：近 3 天快照、结算时间与新表逐行相等；交付过却没有编号的轮次为 0。
- 一个事务里逐个守卫原文 md5、锚点恰好命中、核对结果 md5。替换函数不锁业务表。
- 回滚：锚点互换反向替换。
- 验证：`bash scripts/test-db-reorg-p6b1b-reader-functions.sh`（11 项：夹具函数 md5 与生产一致；改前改后门禁、扫描、反馈结果相同；改读后跟随新表；重跑空操作；函数漂移、数据不一致时整体拒绝）。

## 2026-11-21 数据库重组阶段 6b-1b 前置修复：`usage_charges.quote` 补回被删掉的 null 键（本地 PG17 非超级用户验证）

`20261121_db_reorg_p6b1b_fix_quote_nulls.sql`（不需要后端发布）：

- 6b-1a 的镜像触发器和回填用了 `jsonb_strip_nulls`，报价快照里值为 null 的键（`discount_rate`、`vip_valid_until`）和扣费明细里的 null 键被删掉。生产近 7 天 47924 / 49593 轮不等于轮次表原值。金额、结算时间、应扣不受影响，也还没有读者。
- 镜像触发器改为原样写快照（守卫原文 md5，恰好替换一处）。
- 分 11 个时间窗、每窗单独提交：快照从轮次表原样重拷，扣费明细从扣费记录按镜像同口径重建。只改不一致的行，可重跑。
- 自检近 14 天快照和扣费明细逐行相等。
- 验证：`bash scripts/test-db-reorg-p6b1b-fix-quote-nulls.sh`（6 项：用真实 6b-1a 文件重现缺陷、修复后逐行相等、之后的结算更新保留 null 键、重跑空操作、函数漂移拒绝）。

## 2026-11-21 数据库重组阶段 6b-1b 读方切换（一）：展示视图的每轮扣费额改读 `billing.usage_charges`（本地 PG17 非超级用户验证）

`20261121_db_reorg_p6b1b_display_views.sql`（不需要后端发布）：

- `chat_history_display`、`session_chat_history` 的 `deduction_rate` 改为 `COALESCE(usage_charges.charged_credits, chat_history.deduction_rate)`，按 `llm_charge_id` 关联。`session_chat_display` 读前者，跟着生效。
- 回退到旧值只为没有计费编号的轮次（10 月前老数据、开轮前被拒的轮次）；6b-1c 删列前给老数据补计费行。
- 输出列名、类型、`security_invoker` 都不变。
- 一个事务：守卫视图定义 md5 → 底表全量比对新旧扣费额（不一致就拒绝）→ 替换 → 抽查视图近 7 天。
- 验证：`bash scripts/test-db-reorg-p6b1b-display-views.sh`（10 项；夹具视图 md5 与生产一致，三个视图前后逐行相同）。

## 2026-11-20 数据库重组阶段 6b-1q 收缩：退役角色卡免费额度（本地 PG17 非超级用户验证）

`20261120_db_reorg_p6b1q_free_model_contract.sql`（**退役代码发布后执行**；校验放宽见 `20261120_db_reorg_p6b1q_free_model_expand.sql`）：

- 前置守卫：目录没有免费模型、额度表近 1 小时没有写入；表已删则空操作。
- `experience.report_chat_first_token` 去掉"截止时释放额度预留"整段，`admin.validate_managed_config_value` 去掉两个 key 的分支。两处都守卫生产原文 md5、恰好一处替换、核对结果 md5。改完等 5 秒。
- 退役 `miniapp_character_free_chat_quota_limit` / `miniapp_free_quota_exhausted_dialog_config`（`retired_at` + 删 `runtime_config` 行）。
- 守卫没有其他函数引用后，删两个额度函数、弹窗校验函数和两张额度表（遗留 34 条 `reserved` 随表删除，免费轮本就不扣钱）。
- 验证：`bash scripts/test-db-reorg-p6b1q-free-model-contract.sh`（10 项，生产函数原文 md5 作夹具）。

## 2026-11-20 数据库重组阶段 6b-1q 扩展：退役"免费模型"前放宽两个校验（本地 PG17 非超级用户验证）

`20261120_db_reorg_p6b1q_free_model_expand.sql`（**先于退役代码发布**，与现有代码兼容）：

- `admin.validate_model_catalog_prd` 的 `is_free`、`admin.validate_fixed_llm_deduction_config` 的 `freeQuotaExhausted` 改为"可以不带，带了照原规则校验"。md5 守卫原地替换（目录校验函数是 `\r\n` 换行），核对结果 md5。
- 自检：当前生产配置照样通过；去掉两个字段后也通过；`is_free` 不是布尔仍被拒。
- 验证：`bash scripts/test-db-reorg-p6b1q-free-model-expand.sh`（10 项）。

## 2026-11-20 数据库重组阶段 6b-1a 的 TEST 前置对齐（二）（本地 PG17 非超级用户验证）

`20261120_db_reorg_p6b1a_align_test_orphans.sql`：扩展文件在 TEST 重跑时撞了用户外键——去重表没有用户外键，TEST 有几条 key 属于已删除的用户（生产为 0）。建表、镜像触发器、按轮次回填已在 TEST 完成，只有"补无轮次旧 key"那一块回滚。

- 没有这类 key → 空操作（生产）；有：NOTICE 汇总后，只在迁移账本有 TEST 专用文件的库上删除，否则拒绝。
- 之后扩展文件按原校验和在 TEST 重跑。
- 验证：`bash scripts/test-db-reorg-p6b1a-align-test-orphans.sh`（重放 TEST 的失败、无标记拒绝、只删已删用户的 key、扩展重跑自检通过、生产形态空操作）。

## 2026-11-20 被取消的模型调用改按"输入 token × 输入单价"粗估（本地 PG17 非超级用户验证）

`20261120_db_reorg_p6a2c3_prompt_estimate.sql`（**后端发布后执行**）：只观测、不进扣费。

- 重算 `ops.llm_calls` 里 `cost_source = 'estimated'` 的行：输入 token 取同一轮其他调用上报的值（优先同模型），乘 11-20 从 OpenRouter 模型目录取的输入单价（覆盖现有 10 个模型）；缺输入 token 的记 unavailable；不在单价表里的模型不动。
- 在看板刷新锁下重刷 14 天日汇总。
- 验证：`bash scripts/test-db-reorg-p6a2c3-prompt-estimate.sh`。

## 2026-11-20 数据库重组阶段 6b-1a 的 TEST 前置对齐（本地 PG17 非超级用户验证）

`20261120_db_reorg_p6b1a_align_test_charges.sql`：6b-1a 扩展在 TEST 被前置守卫拦下（26 轮扣费记录金额与 `deduction_rate` 不一致，TEST 有人手改过的数据；生产为 0）。

- 没有不一致或新表已存在 → 空操作（生产）。
- 有不一致：先用 NOTICE 打出按月份 / 来源的汇总；只在迁移账本里有 TEST 专用文件的库上，把这些轮次的 `deduction_rate` 对齐为扣费记录金额；否则拒绝，什么都不改。
- 之后 `20261120_db_reorg_p6b1a_usage_charges_expand.sql` 按原校验和在 TEST 重跑。
- 验证：`bash scripts/test-db-reorg-p6b1a-align-test.sh`（生产形态空操作、无 TEST 标记拒绝、对齐后扩展自检通过、重跑空操作）。

## 2026-11-20 数据库重组阶段 6b-1a：建 `billing.usage_charges` 并回填文本扣费（本地 PG17 非超级用户验证；用户 11-20 确认 Q1 免费行永久保留、Q2 遗留状态原样迁移）

`20261120_db_reorg_p6b1a_usage_charges_expand.sql`（不需要后端发布）：

- 前置守卫：扣费记录 / 去重表的金额与 `chat_history.deduction_rate` 一致（不看最近 10 分钟），不一致就什么都不建。
- 建表（RLS、只给 service_role）；`llm_usage_charges` 与 `chat_history` 上装镜像触发器（同事务）。三个写入函数不动；"每用户留 100 条"的删除不镜像。
- 回填全部历史：按轮次时间分 8 个窗口逐条提交，避免长事务让进行中轮次等锁；另补没有对应轮次的扣费记录和去重 key。
- 自检：每一轮新表实扣 = `deduction_rate`；扣费记录、去重表、轮次的每个 key 在新表都有行。
- 验证：`bash scripts/test-db-reorg-p6b1a-usage-charges.sh`，12 项：7 类 key 的映射；镜像经历报价、扣费、对账；"留 100 条"裁掉的行仍在新表、重放仍被拒；前置守卫拒绝时不建任何对象；重跑安全。

## 2026-11-20 VIP 只卖月卡：运营配置校验去掉周卡

`20261120_vip_month_only.sql`（**后端发布只认月卡的版本后执行**）：

- `admin.validate_vip_plans_config` 只接受 `{"month": …}`；`admin.validate_vip_plan_terms` 去掉只对 week 生效的赠送为 0 分支，其余逐字不变。
- 不动历史订单 / 会员 / 开通记录里的 week 和表约束；线上现存配置里的 week 由后端读取时丢弃，执行后在运营平台发布一次只含月卡的 `vip_plans_config` 即清掉。
- 守卫：两个函数的现行定义要对得上（旧版或本迁移已执行的版本），否则拒绝执行。

## 2026-11-20 数据库重组阶段 6a-3：删语音耗时列 `chat_message_audio.latency_ms`（本地 PG17 非超级用户验证）

`20261120_db_reorg_p6a3_voice_latency_contract.sql`（**后端发布、确认停写后执行**）：

- 没有读者（耗时已在后端日志），不建 `ops.media_generation_calls`，直接删列。
- `billing.charge_voice_usage`（`641552b7…` → `aaf7970d…`）、`billing.settle_voice_generation`（`32795fc2…` → `44fa84e5…`）去掉 `latency_ms` 赋值，只动这几处赋值，与金额无关。提交后等 5 秒，守卫"近 15 分钟无新写入、无函数引用"通过后删列。
- 验证：`bash scripts/test-db-reorg-p6a3-voice-latency.sh`，8 项：后端未停写时只改函数不删列；四条扣费路径补丁前后结果一致；重跑；漂移拒绝。

## 2026-11-20 数据库重组阶段 6a-2c-3 补充：看板实扣星尘改取每轮扣费额（本地 PG17 非超级用户验证）

`20261120_db_reorg_p6a2c3_core_daily_stars.sql`（不需要后端发布）：

- 原来实扣星尘 / 扣星尘请求取 `billing.llm_usage_charges`，该表每用户只留最近 100 条，重度用户当天的记录在收盘刷新前就被清掉，缓存值普遍少算；上一步重刷 14 天后旧日子缺得更多。
- 改取每轮 `experience.chat_history.deduction_rate`：生产 11-07～11-20 逐日与钱包流水 `chat_debit / llm_usage` 完全相等，且不会被清理。型号与成本兜底仍读扣费记录。
- `refresh_grafana_core_day` 两处替换（md5 `98cab2eb…` → `11ea7976…`），等看板刷新锁后重刷 14 天。
- 验证：`bash scripts/test-db-reorg-p6a2c3-core-daily-stars.sh`，7 项：夹具为当前生产原文、清理后的扣费记录不再影响星尘、成本不变、重跑、漂移拒绝。

## 2026-11-19 数据库重组阶段 6a-2c-3：看板日汇总改为每轮总成本（本地 PG17 非超级用户验证）

`20261119_db_reorg_p6a2c3_core_daily_cost.sql`（不需要后端发布）：

- `refresh_grafana_core_day` 两处替换（生产原文 md5 `aca12800…` → `98cab2eb…`）：每轮成本 = 该轮全部上游调用（首发 + 兜底，三家供应商）已确定成本之和，与 `llm_turn_costs` 同口径；按当天轮次 id 关联调用（扩展迁移补建的行 `created_at` 是迁移时刻）；还有调用在等成本补查的轮次当天先不算"已记录成本"；没有调用行的轮次仍用扣费记录的成本。原口径只取扣费记录或 OpenRouter / Venice 其中一家，不含 Surplus 与兜底。
- 一次性补标：补查任务只扫近 7 天、有发出时间的行，扩展搬入的窗口边缘行（有发出时间、已超 7 天、仍为空）按补查规则记 `unavailable`；没有发出时间的历史行（7–8 月旧明细照搬，不算待补）不动。生产补标 31 行。（TEST 执行的是收窄前的版本，补标 183 行测试数据，TEST 账本记的是旧校验和。）
- 先等看板刷新锁，再重刷 14 天日汇总，整条曲线同一口径。
- 验证：`bash scripts/test-db-reorg-p6a2c3-core-daily.sh`，8 项：新旧口径对照、待补轮次、无调用轮次、补建行、补标范围、重跑、漂移拒绝。

## 2026-11-19 数据库重组阶段 6a-2c-3 收缩（二）：落败片段只在 `ops.llm_calls`（本地 PG17 非超级用户验证）

`20261119_db_reorg_p6a2c3_discarded_contract.sql`（不需要后端发布）：

- `observe_chat_generation_attempt` 把竞速落败调用的片段写进 `ops.llm_calls.discarded_detail`（attempt 那一行，缺行就建，只补空值）。终态守卫改看 ops 里是否已有片段，语义不变。守卫生产原文 md5 `3a7ef089…`，三处替换，结果 `00305dbb…`。
- 提交后等 5 秒，补复制扩展之后新写的片段，删 `attempts.discarded_response`。
- 生产核对：没有视图依赖这一列，只有 observe 函数读写。
- 验证：`bash scripts/test-db-reorg-p6a2c3-discarded.sh`，11 项：清洗、截断与拒绝照旧；终态；缺行建行；补搬；删列；重跑；漂移拒绝。

## 2026-11-19 数据库重组阶段 6a-2c-3 收缩（一）：删畅聊调用台账 `free_zone_calls`（本地 PG17 非超级用户验证）

`20261119_db_reorg_p6a2c3_free_zone_calls_contract.sql`（后端发布 #1001 核对、`force_rerun` 重跑扩展文件补搬增量后执行）：

- 守卫：近 15 分钟旧表没有新行；旧表每一行在 `ops.llm_calls` 都有对应（`lane = free_zone` + 角色 + 槽位）。
- 畅聊两个成本视图改为 `llm_call_costs` / `llm_turn_costs` 中 `lane = free_zone` 的子集（列名不变，授权照旧），删旧表。
- 并入 attempt 行的 OpenRouter 调用，`provider_model` 变为带日期版本名；本步不改每轮总成本（扩展时已有 106 轮 Surplus 调用改用响应金额）。
- 验证：`bash scripts/test-db-reorg-p6a2c3-contract.sh`（两种拒绝、视图前后一致、删表、授权、重跑）。

## 2026-11-19 数据库重组阶段 6a-2c-3 热修：Surplus 函数只认代表 attempt 的那一行（本地 PG17 非超级用户验证）

`20261119_db_reorg_p6a2c3_surplus_owner_fix.sql`：

6a-2c-3 起，畅聊并发的每一路 Surplus 调用各占 `ops.llm_calls` 一行，一轮可有多条 Surplus 行。原先按"轮次 + Surplus"取一行的地方会取到多行：

- `record_surplusintelligence_call` 报 P0003，畅聊胜出那一路的 Surplus 元数据记不上（11-19 11:22–11:27 UTC 共 16 次；交付环节也调用它，期间 2 个畅聊轮次交付记录没存上、用户看到回复中断，畅聊免费未扣费，收费轮不受影响）；
- prepare / claim / `read_surplus_call` 可能取错行；
- `free_zone_turn_facts` 把畅聊多路轮次重复计数。

修法：四个函数各一处加 `attempt_id IS NOT NULL`（生产原文 md5 守卫，结果 md5 核对），视图关联加同样条件。验证：`bash scripts/test-db-reorg-p6a2c3-surplus-owner.sh`（复现 P0003，修后只更新代表行、视图每轮一行；重跑无操作；漂移拒绝）。

## 2026-11-19 数据库重组阶段 6a-2c-3 扩展：文本对话模型调用归一化 + 每轮总成本（本地 PG17 非超级用户验证）

`20261119_db_reorg_p6a2c3_call_ledger_expand.sql`（扩展，**后端发布前执行**；只增补不覆盖）。计划见 `.trellis/tasks/11-19-db-reorg-p6-billing/design.md`（6a-2c-3）。

- `ops.llm_calls` 加 `lane`（chat / free_zone）、`role`、`slot`、`candidate_id`、`dispatched_at`、`end_reason`：约束 NOT VALID 后单独 VALIDATE。Surplus 每轮唯一索引改为只约束代表 attempt 的那一行（`attempt_id IS NOT NULL`），与待补成本索引一起 CONCURRENTLY 建。`ops.llm_cost_jobs` 加 kind `call_cost`、次数上限 8。
- 搬数据：
  - 近 7 天收费轮 attempt 补 role、派出时间、结束原因，未交付调用建待补行；
  - 畅聊 `free_zone_calls` 里代表 attempt 的那一路并入 attempt 行（按 generation_id，否则取胜出者），其余各路另起行；
  - 落败片段复制到 `discarded_detail`（7 天前的只搬片段）。
- `list_llm_call_metadata_gaps` 去掉 `finish_reason` / latency / generation_time 条件（原文 md5 守卫），修 sync-job 预算被永远缺这些字段的轮次占满。
- 新视图 `miniapp_analytics.llm_call_costs`（每次调用）/ `llm_turn_costs`（每轮总成本 = 首发 + 兜底全部调用，统一美元），授权同畅聊成本视图。
- 验证：`bash scripts/test-db-reorg-p6a2c3-migration.sh`（16 项，含畅聊每轮总成本前后逐轮一致、重跑无变化、缺口函数漂移拒绝）。
- 生产只读预估（11-19）：收费轮补全约 5.35 万行、新建 1539 行；畅聊 27604 行中 21455 行并入 attempt 行、6149 行另起行；落败片段 7374 条。

## 2026-11-19 数据库重组阶段 5b 第三步：pg_repack 在线重写 `chat_history`（本地 PG17 演练）

`20261119_db_reorg_p5b_pg_repack_extension.sql`：建 `pg_repack` 扩展（可用版本必须是 1.5.2，否则拒绝且不建；已装则只核对版本）。之后在 Database Migration workflow 选 `mode=repack`、`repack_table=experience.chat_history`：从 tag `ver_1.5.2`（提交 `9f36c65b`）编译同版本客户端，经 Supavisor 会话端口 5432 执行 `pg_repack -k --no-order --no-kill-backend --wait-timeout=120`，只在开头和换表时短暂加锁、拿不到就放弃不杀连接，复制期间读写照常；被删除的 `history` 旧值不会复制，换表后约 23GB 立即释放。执行前后打印表/TOAST/索引大小，残留触发器视为失败。演练：`bash scripts/rehearse-pg-repack.sh`。**11-19 已执行：TEST 63MB → 7.2MB；生产 `chat_history` 24GB → 1.3GB、整库 30GB → 7.8GB，无残留，主服务无报错。**

## 2026-11-19 数据库重组阶段 5b 第二步：删 `chat_history.history`（本地 PG17 非超级用户验证）

`20261119_db_reorg_p5b_drop_history.sql`：守卫（近 1 天没有写 history；最近 6 天带计费快照的轮次都在 `ops.chat_prompt_observations`；没有函数按列名读写 history，生产正文核对零误报；视图依赖由 DROP COLUMN 自身拒绝）后 `ALTER TABLE experience.chat_history DROP COLUMN history`（只改目录，锁等待 5 秒）。旧值仍占 TOAST 约 23GB，第三步用 pg_repack 在线重写释放。验证：`bash scripts/test-db-reorg-p5b-drop-history.sh`。**11-19 TEST 首次被旧守卫（近 1 天窗口）拒绝、#994 改固定切换点后，TEST 与生产均已执行（生产 10:23 UTC），主服务无报错。**

## 2026-11-19 数据库重组 4b：聊天配图下线（本地 PG17 非超级用户验证）

`20261119_db_reorg_retire_chat_images.sql`（**代码发布后执行**）：功能 9-29 起关闭，用户 11-19 确认下线。同一 PR 的代码删除配图 worker（每约 3 秒空轮询 `claim_chat_image_jobs`）、`/api/v1/images/*` 与会话配图接口、聊天页配图入口、运营台「图片生成配置」页与图片文本模型测试接口。迁移在一个 DO 块里：守卫没有未结束任务与租约；15 个配图配置 key 退役，删其 `runtime_config` 生效行（含模型 API Key；草稿是发布记录的来源，与发布历史一起保留）；`admin.validate_managed_config_value` 去掉这些 key 的死分支（守卫生产原文 md5 `969279…`，结果 `f23fce…`）；删 `claim_chat_image_jobs`、`billing.settle_image_generation`、两个配图校验函数；`experience.chat_message_images` 收回 API 角色权限、只读归档（274 行与扣费流水、存储桶都保留）。验证：`bash scripts/test-db-reorg-retire-chat-images.sh`。**11-19 代码发布 #986 后执行：TEST 首次因删草稿撞外键整体回滚（#988 修正、abandon 后重跑），TEST 与生产均为 15 key 退役 / 15 行配置删除 / 4 函数删除，生产核对通过、空轮询已停。**

## 2026-11-19 数据库重组阶段 5b 第一步：prompt 快照保留 7 天（本地 PG17 非超级用户验证）

`20261119_db_reorg_p5b_prompt_retention.sql`：建清理函数 `ops.cleanup_chat_prompt_observations(保留期, 每批, 最多批数)` 与 pg_cron `chat_prompt_observations_retention`（每小时第 17 分，保留 7 天；TEST 无 pg_cron 只建函数）；把 5a 之前最近 7 天带计费快照的 `chat_history.history` 按批复制进 `ops.chat_prompt_observations`（`created_at` = 轮次时间，已有行不动）。约 50 秒一轮，没复制完报错，按原文件重跑。不改 `chat_history`。计划见 `.trellis/tasks/11-19-db-reorg-p5-chat-history/design.md`（5b）。验证：`bash scripts/test-db-reorg-p5b-retention.sh`。**11-19 TEST（14 行）、生产（6 轮共复制 46864 行，ops 合计 48392 行 / 4.5GB，最近 7 天带快照的轮次无遗漏）已执行，清理任务已启用。**

## 2026-11-19 数据库重组：删卡片位次快照（本地 PG17 非超级用户验证）

`20261119_db_reorg_drop_card_position_snapshot.sql`：停 pg_cron 任务 `card_position_hourly_snapshot`（生产 jobid 5，TEST 无 pg_cron）并删 `miniapp_analytics.card_position_snapshot`（约 176MB，无视图 / 函数 / 代码读者，用户 11-19 确认）。一个 DO 块，停任务与删表同进同退；还有别的任务写这张表或有视图 / 函数读它时拒绝；重跑只打印已完成。验证：`bash scripts/test-db-reorg-drop-card-position-snapshot.sh`。**11-19 TEST（表本来不存在）、生产（停 jobid 5 并删表）已执行并核对。**

## 2026-11-19 数据库重组阶段 6a-2c-2：Surplus 调用明细镜像进 `ops`（本地 PG17 非超级用户验证）

`20261119_db_reorg_p6a2c2_surplus_expand.sql`（扩展，**后端发布前执行**）。计划见 `.trellis/tasks/11-19-db-reorg-p6-billing/design.md`（6a-2c-2）。

- 第一段：`ops.llm_calls` 补列（total_tokens / reported_cost_usd / capture_status）与 Surplus 每轮唯一索引；建 `ops.llm_cost_jobs`（请求记录补查状态）；旧表 `experience.surplusintelligence_chat_history` 加 AFTER INSERT/UPDATE 镜像触发器（三个写入函数过渡期不动）；读 RPC `read_surplus_call` / `list_surplus_request_record_candidates`。第二段：复制存量（与触发器并发时以触发器的新值为准）。成本 `cost_usd = buyer_cost_micro ÷ 1e6`。
- 后端（同一 PR）：Surplus 仓库 4 处 PostgREST 读改走 RPC；`free-zone/call-costs.ts` 改查 `ops.llm_calls`。
- 验证：`bash scripts/test-db-reorg-p6a2c2-migration.sh`（三个写入函数为生产原文；存量复制一致、之后每次写入同事务原样镜像、读 RPC、补查候选与旧扫描逐行一致、权限、重跑不重复）。
- 发布：TEST → 生产执行扩展 → 后端发布 → 两次采样确认旧表 PostgREST 读停涨 → 收缩（三个函数直接写 ops、`free_zone_turn_facts` 改读 ops、删触发器与旧表）。**11-19 扩展（#978）、发布（#979）、收缩（#981）均已在 TEST 与生产执行并核对。**
- `20261119_db_reorg_p6a2c2_surplus_contract.sql`（收缩，后端发布 #979、旧表 PostgREST 读停涨后执行）：第一段把 prepare / record / claim 改为直接读写 `ops.llm_calls` + `ops.llm_cost_jobs`（规则逐条照旧，旧表列约束改在写入前统一校验、违反仍报 23514；守卫为生产原文 md5 或已是新版本），`free_zone_turn_facts` 改读 ops，提交后等 5 秒；第二段自检旧表每行在 ops 里相同或更新，删镜像触发器、触发器函数与旧表。验证：`bash scripts/test-db-reorg-p6a2c2-contract.sh`（同一段 43 步脚本分别经生产原文函数 + 镜像与改写后的函数执行，每步结果码与最终调用 / 任务行完全一致；看板畅聊视图一致；自检不通过时拒绝并保留旧表，重跑完成）。

## 2026-11-19 数据库重组阶段 6a-2c-1：OpenRouter / Venice 调用元数据迁 `ops.llm_calls`（本地 PG17 非超级用户验证）

`20261119_db_reorg_p6a2c1_llm_calls_expand.sql`（扩展，**后端发布前执行**）。计划见 `.trellis/tasks/11-19-db-reorg-p6-billing/design.md`（6a-2c）。

- 建 `ops.llm_calls`（每次上游调用一行，id = attempt id；预留 Surplus 列；RLS，只授 service_role）与三个 RPC：`record_llm_call_metadata`（按轮次 + generation_id 定位调用，generation_id 为空取交付调用，只补空值；Venice 微美元 ÷1e6）、`read_llm_call_metadata`（交付的 OpenRouter 调用，字段名同旧明细表）、`list_llm_call_metadata_gaps`（交付调用缺元数据的已结束轮次，新的在前）。
- 一个事务内复制两张明细表全部行：能对上交付调用的用 attempt id，10-23 前旧行沿用原行 id、attempt_id 为空；成本统一美元，非法数值丢弃。不改交付仲裁、看板日汇总，不删表。
- 后端（同一 PR）：新 `LlmCallRepository` 取代 `OpenRouterChatHistoryRepository` / `VeniceChatHistoryRepository`；结算、回捞补齐、批量读、补齐扫描全部改走 RPC；Venice 元数据改用中性字段名。
- 验证：`bash scripts/test-db-reorg-p6a2c1-migration.sh`（复制映射与换算、写入只补空值与拒绝、读与缺口扫描、权限、重跑不重复）。
- 发布：TEST → 生产执行扩展 → 后端发布 → 两次采样确认旧的明细表 PostgREST 读写停涨 → 收缩迁移（补复制窗口增量、交付仲裁不再插明细行、看板改读 ops、删两表）。**11-19 扩展、发布（#973）、收缩均已在 TEST 与生产执行并核对。**
- `20261119_db_reorg_p6a2c1_llm_calls_contract.sql`（收缩，后端发布 #973、旧读写停涨后执行）：第一段改 `select_chat_generation_delivery`（去掉 OpenRouter / Venice 明细插入，按原文替换）与看板日汇总（成本读 `ops.llm_calls`），提交后等 5 秒；第二段补复制扩展之后的增量（只补空值）、自检 14 天前到 36 小时前每轮成本新旧一致、最后删两张明细表（外键会短暂锁 chat_history）。第二段失败时第一段已生效，按原文件重跑即可。验证：`bash scripts/test-db-reorg-p6a2c1-contract.sh`（成本不一致拒绝且不留痕、重跑跳过第一段并完成、增量只补空值、看板日汇总逐行一致、交付仲裁行为不变）。

## 2026-11-19 数据库重组阶段 6a-2b：结算回捞候选只认交付调用身份（本地 PG17 非超级用户验证）

`20261119_db_reorg_p6a2b_settlement_candidates.sql`：只新增只读函数 `experience.list_chat_settlement_candidates(p_scan, p_since, p_limit, p_identity_before)`，不改表、不改既有函数，**先于后端发布执行**。计划见 `.trellis/tasks/11-19-db-reorg-p6-billing/design.md`（6a-2 细化）。

- 回捞任务的待结算（openrouter / venice / surplus）与缺身份扫描不再经 PostgREST 外键嵌入三张供应商明细表，身份取 `chat_generation_requests.delivery_attempt_id → chat_generation_attempts(provider, generation_id)`；后端删 `surplus-billing-recovery.ts`。
- 生产 11-19 近 7 天 47674 个有报价的轮次新旧两种来源逐行一致，只差 21 个没被交付的 Surplus 落败调用（不再把落败调用的 generation_id 挂到这一轮；均未成功、未扣费）。生产 EXPLAIN 约 18ms，与旧嵌入查询（9–21ms）相当。
- 验证：`bash scripts/test-db-reorg-p6a2b-migration.sh`（四种扫描的入选与排除、交付身份、落败调用不外泄、预算 1..50、只 service_role 可执行、重跑不变）。
- 发布：TEST → 生产执行迁移 → 后端发布 → 核对回捞无报错、未结算轮次不积压。**11-19 已执行（TEST/生产）并发布（#968）、核对。**OpenRouter 元数据补齐扫描仍读明细表，6a-2c 随 `ops.llm_calls` 一起改。

## 2026-11-19 数据库重组阶段 6a-2a：生成调用表删 7 个无读者的列（本地 PG17 非超级用户验证）

`20261119_db_reorg_p6a2a_attempt_columns.sql`，**后端发布、旧写入停涨之后执行**。计划见 `.trellis/tasks/11-19-db-reorg-p6-billing/design.md`（6a-2 细化）。

- 删 `experience.chat_generation_attempts` 的 `headers_ms / first_chunk_ms / http_status / provider_latency_ms / provider_latency_scope（常量）/ provider_name / provider_reported_model`：只被首字视图输出、这些输出列已无读者；首包/首块耗时在 OTel，供应商名/延迟/型号与 OpenRouter 明细重复。留调用身份、畅聊评估读的 3 个耗时、落败快照（6a-2c 迁 ops）。
- 后端（同一 PR）：`enrichGeneration` 只补 `finish_reason`；`observe` 只把 RPC 存的字段发过去。
- 迁移：`observe_chat_generation_attempt` 按原文删 6 行赋值（三段锚点要么全在要么全不在）；首字视图去掉 14 个输出列（35 列）与畅聊视图一起重建；删 7 列。一个事务、一个 DO 块；先删视图再锁 attempts；首字视图指纹前后一致；可重跑。
- 验证：`bash scripts/test-db-reorg-p6a2a-migration.sh`（先执行 6a-1 作为起点；observe 原文 md5 核对；单锚点漂移、多出读 attempts 的视图时拒绝且不留痕；8 步观测场景前后保留列、终态、拒绝一致；两个视图逐行一致；畅聊评估查询照常；重跑无变化）。
- 发布：后端发布 → 两次采样确认旧的 attempts 供应商列 UPDATE 停涨 → TEST → 生产。**11-19 已发布（#964）并在 TEST 与生产执行、核对。**

## 2026-11-19 数据库重组阶段 6a-1：生成请求表删 6 个无读者的测速列（本地 PG17 非超级用户验证）

`20261119_db_reorg_p6a1_request_timing_cleanup.sql`，纯数据库、不需要后端发布。计划见 `.trellis/tasks/11-19-db-reorg-p6-billing/design.md`。

- 删 `experience.chat_generation_requests` 的 `first_token_emitted_ms / client_request_dispatched_ms / client_wait_finished_ms`（10-29 起全空）与 `client_first_token_received_ms / client_backgrounded / client_reported_at`（只剩已退役的首字报告在读，客户端首字/渲染/切后台已由 Faro 记录）。门禁、交付仲裁、取消不读它们；冻结的请求参数与 `fallback_triggered_ms` 保留。
- `report_chat_first_token` 按原文替换那条 UPDATE 的列清单（只是不再落库这 5 列）；删 `miniapp_analytics.chat_first_token_report`；按生产定义重建 `chat_first_token_facts`（去掉 7 个输出列）与 `free_zone_turn_facts`，授权与 reloptions 照旧。
- 一个事务、一个 DO 块：守卫（锚点恰好一次、视图输出列与生产一致、依赖只有畅聊视图、属主）→ 改动前算首字视图指纹 → 改函数、删视图（只锁视图本身，不 LOCK 视图以免递归锁 chat_history）→ 锁请求表 → 重建视图 → 删列 → 指纹一致、无函数再引用这 6 列。可重跑。
- 验证：`bash scripts/test-db-reorg-p6a1-migration.sh`（夹具为生产函数与视图原文、md5 核对；锚点漂移与多出依赖视图时拒绝且不留痕；11 个首字上报场景前后返回值、保留列、免费额度释放、计费门禁判定一致；两个视图逐行一致；后端畅聊评估查询照常；重跑无变化）。
- 发布：TEST → 生产（执行前再采样一次确认 grafana_cloud 不再调用报告函数）→ 核对新轮次首字上报、畅聊评估、Grafana 01 畅聊面板。**11-19 已在 TEST 与生产执行并核对。**

## 2026-11-19 数据库重组阶段 5a：chat_history 瘦身——扩展与回填（本地 PG17 非超级用户验证）

`20261119_db_reorg_p5_chat_history_expand.sql`（扩展，只改目录与函数）+ `20261119_db_reorg_p5_chat_history_backfill.sql`（回填，扩展之后执行）。计划见 `.trellis/tasks/11-19-db-reorg-p5-chat-history/design.md`。

- `history`（发给模型的 messages，占表 95% 以上、每天新增 0.5–1GB）属观测：新表 `ops.chat_prompt_observations`（history_id 软引用），`begin_chat_generation_observation` 定稿时写它、不再写主表；已存 request_id 的比对改读展示投影。开轮/重生成不再写 `history`，列去掉 NOT NULL，删投影失效触发器。
- `first_token_preview` 归交付状态 `chat_generation_requests`（发布窗口两边都写）；`drive_mode` 从 `rich_reply_metadata` 转真列；删两个没人用的索引。
- 回填：存量会话轮次补齐展示投影（之后展示不再现场解析 history）、预览与 drive_mode 复制、校验两个 CHECK。文件不包事务、不依赖会话状态（经 Supavisor 事务池执行）：持久过程 + `\gexec` 多次 CALL，每次约 50 秒、逐批提交；投影或预览没做完就报错，重跑本文件继续。
- 验证：`bash scripts/test-db-reorg-p5-migration.sh`（夹具为生产函数与视图原文、md5 核对；同一场景扩展前后结果一致，只差 prompt 与预览的存放处；锚点不符拒绝且不留痕；可重跑；回填跳过被锁行、报未完成、重跑完成；收缩前后消息列表/会话展示/会话历史读到的结果一致，四种守卫拒绝不留痕，暖会话执行，收缩后准入/预览/重生成结果不变，可重跑）。
- 发布：TEST 扩展 → TEST 回填 → 生产扩展 → 生产回填 → 后端发布 → 核对 → 5b（按保留期搬历史快照并清空释放空间）→ 收缩。回滚：扩展不删列不删数据，旧后端照常工作。
- `20261119_db_reorg_p5_chat_history_backfill_fast.sql`：提速补充。原回填在生产每次 CALL 都按主键从头重走 keyset，完成越多重走越慢（每次从约 1 万行掉到约 1800 行），且按 UUID 顺序读 TOAST 是随机读。原文件有失败认领（生产不能 abandon），不改原文件：本文件先做预览与 drive_mode，再一次扫出全部待补投影、按 created_at 顺序补；做完后重跑原文件（剩余为 0）闭合认领。
- `20261119_db_reorg_p5_chat_history_contract.sql`（收缩，5a 后端上线、旧写入停涨后执行）：先按行锁把残留的 jsonb drive_mode 挪进列；主事务按读者顺序锁视图再锁表，守卫投影全覆盖、预览一致、list 函数为已知原文、无 cron 读；删 list_chat_message_page 与 4 个视图，重建 chat_history_display / session_chat_display（不再输出 upstream_status、display_fallback，不再从 history 现场解析，预览读 chat_generation_requests）、session_chat_history（直接建在主表上，current_chat_history 删除）与同签名的 list_chat_message_page；record_chat_delivery_preview 只写新列；投影去掉 projection_version；删 backfill_chat_history_display、chat_history.upstream_status / first_token_preview。history 列等 5b。可重跑。

## 2026-11-18 数据库重组阶段 4a：支付对账任务表 + 退避，支付事件迁 ops（本地 PG17 非超级用户验证）

`20261118_db_reorg_p4a_payment_reconcile_jobs.sql`（扩展）+ `20261118_db_reorg_p4a_payment_reconcile_jobs_contract.sql`（收缩，后端发布后执行）。计划见 `.trellis/tasks/11-18-db-reorg-p4-jobs/design.md` 4a。

- 修 bug：对账 worker 对 7 天内未入账的易支付单每 30 秒查一次、连查 7 天（实测每天约 3 万次查单/事件，平台查单接口被打出间歇 500）。新表 `billing.payment_reconcile_jobs`（插单触发器建行、回填可对账订单）+ `billing.claim_payment_reconcile_jobs`：领取时清掉已入账/已终结/出窗口任务，按 30s·2^n（封顶 2 小时）排下一次；多实例 SKIP LOCKED。7 天内每单约 90 次查单。
- `billing.payment_operation_events` 整表迁 `ops.payment_events`（约束/索引同步改名），旧位置留兼容视图；ops 不经 PostgREST，新后端用 Prisma 原生 SQL 读写。删无调用方的 `billing.record_checkout_confirmation`。
- 收缩：删兼容视图；删 `payment_orders` 的 4 个对账调度列与 3 个结账确认列（无读者）及其索引/约束。守卫：无函数/视图再引用。
- `20261118_db_reorg_p4a_record_payment_event.sql`：补丁。后端发布后发现对账 worker / payment-cron 两个 Railway 服务的 `DATABASE_URL` 与主服务不同（事务池 6543），Prisma 写 ops 全部失败（只丢事件，对账与退避正常）。加 `billing.record_payment_event`（SECURITY DEFINER，经 PostgREST 调用写 `ops.payment_events`，event_key 去重），后端事件写入改走它。
- 验证：`bash scripts/test-db-reorg-p4a-migration.sh`（回填范围、插单建任务、退避序列与封顶、清理、并发互斥、旧视图 upsert 去重、新后端原生 SQL、收缩守卫与删列、可重跑）。
- 发布：TEST 扩展 → 生产扩展 → 后端发布 → 核对（`fast_reconcile` 事件每小时从约 1250 降到个位数、旧调度更新语句停涨）→ TEST/生产收缩。回滚：扩展步不删列、兼容视图在，回退后端即可。

## 2026-11-18 数据库重组阶段 3d：配置校验链压成一层（本地 PG17 非超级用户验证）

`20261118_db_reorg_p3d_flatten_config_validator.sql`（单文件，无后端改动）。计划见 `.trellis/tasks/11-17-db-reorg-p3-user-state/design.md` 3d。

- `admin.validate_managed_config_value` 从 16 层（最外层 + 15 个 `*_before_*`）改为单层 `CASE p_config_key` 分发：先查是否托管，再走该 key 的分支；判断与报错原文照搬当前生效层（被上层遮蔽的死分支丢弃）。长校验拆成 `validate_reply_style_options`、`validate_pref_word_count_tiers`、`validate_payment_plans_config`、`validate_payment_plan_list`。
- 删旧链 16 个函数与只被退役分支用的 `validate_lobby_pinned_characters`、`validate_payment_prompt_dialog_config`；收权只留属主。
- 有意差异：退役 key 存草稿改为拒绝；未登记 `image_advanced_*` 的报错文案改为 not managed。其余 key 结果不变。
- 迁移内自检：合成样例 + `config_drafts` / `config_releases` / `runtime_config` 全部现存值逐条比新旧结果，不一致整体回滚（TEST/生产用真实辅助校验函数再比一遍）。守卫：16 层 md5 必须是写迁移时的版本，多出一层也拒绝；已压平则跳过。
- 含视频广场的 `image_plaza_video_model_catalog` 分支（生产 11-18 20:08 已按旧办法加在最外层）。
- `20261118_db_reorg_p3d_report_validator_layers.sql`：只读报告，把与生产不同的层打到执行日志（TEST 报出早期视频迁移多套两层且套入顺序不同）。
- `20261118_db_reorg_p3d_align_test_validator_chain.sql`：前置。链与生产一致或已压平则空操作（生产）；只在 TEST 重建成生产当前的 16 层，非 TEST 不一致拒绝。
- 验证：`bash scripts/test-db-reorg-p3d-migration.sh`（对齐前置建出生产链并覆盖空操作/拒绝/重建 TEST 形态；辅助函数用可探测替身；含守卫/自检拒绝、热会话调用方、可重跑）。
- 发布：TEST → 生产。回滚：按历史迁移重建旧链（新旧结果已逐条比对一致，通常不需要）。

## 2026-11-18 数据库重组阶段 3c：上架状态拆出 characters（本地 PG17 非超级用户验证）

`20261118_db_reorg_p3c_character_listings.sql`（扩展）+ `20261118_db_reorg_p3c_character_listings_contract.sql`（收缩，后端发布后执行）。计划见 `.trellis/tasks/11-17-db-reorg-p3-user-state/design.md` 3c。

- 新表 `app_core.character_listings`（每卡一行：enabled / sort_order / archived_at / last_listed_at / updated_at），从 characters 回填；插卡触发器自动建行。上架时间触发器、"测试卡不能上架"守卫移到上架表；卡片表留"测试卡必须有 card_hash"CHECK 与"已上架的卡不能改成测试卡"守卫。service_role 只读写不增删（导入脚本插卡后设上架值）。
- 运营 `get_characters` / `get_character_layout` / `publish_character_layout_draft` / `create_character`（改返回 jsonb，键不变）与 `can_discover_character` / `can_use_character` 整函数重写（md5 守卫：线上必须是写迁移时依据的版本）；创作者 `mutate_creator_character` / `review_creator_character` 只按原文替换写上架列的 3 句（匹配不是恰好一处就拒绝）；`v_card_quality_session` 改 join。删 0 调用的 `archive_character` / `set_character_enabled` / `reorder_characters`。
- 运营列表的"更新时间"取卡内容与上架两者较晚的一个（布局发布不再改卡片表的 updated_at，界面所见不变）。
- 发布窗口：上架表 → 卡片表 4 列单向镜像，供旧后端读；写入方在扩展步已全部换成写上架表。
- pg_cron `card_position_hourly_snapshot` 的命令文本直读旧列：扩展步用 `cron.alter_job` 改为 join 上架表（写入内容不变，命令与预期原文不一致就拒绝；TEST 无 pg_cron 跳过），收缩步守卫不得再有 cron 命令读旧列。
- 收缩：锁两表 → 删镜像 → 守卫（每卡恰有上架行且与旧列一致；无函数/视图再读旧列）→ 插卡触发器改按默认值建行 → 删旧 CHECK、3 个旧索引、旧触发器函数与 4 列。
- 验证：`bash scripts/test-db-reorg-p3c-migration.sh`（旧函数跑固定场景作基线，扩展后、收缩后逐字比对）。
- 发布：TEST 扩展 → 生产扩展 → 后端发布 → 核对 → TEST/生产收缩。回滚：扩展步不删列且镜像同步，回退后端即可（旧的 3 个 RPC 无人调用，不恢复）。

## 2026-11-17 数据库重组阶段 3b-2：资料进 users，settings 改名 user_preferences（本地 PG17 非超级用户验证）

`20261117_db_reorg_p3b2_user_profile.sql`（扩展）+ `20261117_db_reorg_p3b2_user_profile_contract.sql`（收缩，后端发布后执行）。计划见 `.trellis/tasks/11-17-db-reorg-p3-user-state/design.md` 3b-2。

- `app_core.users` 加 6 个资料列并回填；TG 资料刷新改为 `app_core.refresh_user_profile`，值没变不写。`avatar_url`（旧 TG 头像链接，无人读）不迁，收缩步删除。
- 扩展步建同名自动可更新视图 `app_core.user_preferences`（只含偏好列），新后端从发布起就用最终名字；`cs_feed.user_identities`（保留 security_barrier）与两个运营函数改读 users，输出不变。
- 发布窗口资料双向同步，新建 settings 行先从 users 填资料（不变式：窗口内两边一致，收缩步才能按 settings 补 users）。
- 收缩：锁表补齐 → 守卫（除 4 个偏好函数外无函数/视图引用旧表）→ 删视图、表改名（约束同步改名）、删 7 个资料列 → 4 个偏好函数换新表名。
- 验证：`bash scripts/test-db-reorg-p3b2-migration.sh`。
- 发布：TEST 扩展 → 生产扩展 → 后端发布 → 核对 → TEST/生产收缩。回滚：扩展步不删列且双向同步，回退后端即可。

## 2026-11-17 数据库重组阶段 3b-1：一次性标记进 user_marks（本地 PG17 非超级用户验证）

`20261117_db_reorg_p3b1_user_marks.sql`（扩展）+ `20261117_db_reorg_p3b1_user_marks_contract.sql`（收缩，后端发布后执行）。计划见 `.trellis/tasks/11-17-db-reorg-p3-user-state/design.md` 3b-1。

- 新表 `miniapp_features.user_marks`（`(user_id, mark_key)`，count / first_at / last_at / last_action）：并入 `growth_prompt_states`（`growth_prompt.<kind>`）与 settings 的 `vip_entry_seen_at`（`vip_entry.seen`）、`characters_last_seen_at`（`characters_latest.seen`）。写只经 `touch_user_mark` / `record_growth_prompt_event`（签名与判定不变）。
- 扩展步直接删 10-13 起只为回滚保留的 `*_full_rules_remaining` 三列、`claim_instruction_slot_modes` 等 4 个函数与触发器（后端不读，0 次调用）。返利表加 `user_id` 索引。
- 发布窗口：`growth_prompt_states` 留只读兼容视图；settings 两列与 user_marks 双向同步（只在值变化时写，`pg_trigger_depth` 防回环）。
- 收缩：删同步触发器与兼容视图，锁表补齐窗口残差；`share_image_plaza_artifact` 去掉写 settings 首发分享时间的 upsert（按原文定位，删掉的文本与预期不一致就拒绝）；删 settings 三列。首发分享改由 `billing.image_plaza_share_rewards` 是否有记录推导（生产 7 人与旧列完全一致）。
- 验证：`bash scripts/test-db-reorg-p3b1-migration.sh`。
- `20261117_db_reorg_p3b1_clear_orphan_first_share.sql`：收缩前置。TEST 有手工改过的测试数据（有首发分享时间、无返利记录），挡住收缩守卫；按新定义清空（生产 0 行，空操作）。
- `20261117_db_reorg_p3b1_video_share_first_share.sql`：收缩前置。原重组执行记录中，TEST 有视频广场分支（#566）建的 `billing.share_media_plaza_video`，生产当时无此函数；迁移按原文去掉 settings 首发时间写入（同一事务已写返利记录，行为不变）。视频分支合并后，首次安装或重建 `20261027_media_plaza_video.sql` 的分享函数，必须紧接着单文件执行该 forward-fix，再开放视频分享；原视频 SQL 保留为历史定义，不改写。若该环境曾因函数不存在而把 forward-fix 记为空操作，不能只看账本判定已修复，须核对安装后的函数定义；需要重跑时用既有 Database Migration workflow 的 `force_rerun`，仍须遵守环境确认、测试先行和生产批准。最终函数不得再写 `miniapp_user_settings.image_plaza_first_share_completed_at`。本次合并未查询或修改任何远程环境。
- 发布：TEST 扩展 → 生产扩展 → 后端发布 → 核对 → 清孤立首发分享、去掉视频分享的旧写入 → TEST/生产收缩。回滚：扩展步保留标记列且双向同步，回退后端即可。

## 2026-11-17 数据库重组阶段 3a：用户归因与轮数拆出 users（本地 PG17 非超级用户验证）

`20261117_db_reorg_p3a_user_attributions.sql`（扩展）+ `20261117_db_reorg_p3a_user_attributions_contract.sql`（收缩，后端发布后执行）。计划见 `.trellis/tasks/11-17-db-reorg-p3-user-state/design.md` 3a。

- 新表 `miniapp_traffic.user_attributions`（来源、bot/MiniApp 首次进入、历史标记）与 `experience.user_chat_stats`（累计轮数，以 users 为准合并 settings 那份）；从 users 回填。
- 新函数 `app_core.ensure_user`、`miniapp_traffic.enter_user`、`experience.increment_user_total_round`、`experience.user_total_round`。`record_app_entry`、`check_invite_chat_rounds_reward`、`cs_feed.user_profiles`、`traffic_daily_stats` 改读新表（视图输出不变）。删除 8 个无人使用的分析视图。
- 发布窗口：users 上的触发器把旧后端写的归因列同步到新表；`app_core.increment_user_total_round` 暂留为兼容壳。收缩步先在 users 锁内按回填规则再补一次（扩展执行期间旧后端只写进 users 的残差，生产实测 1 人差 1 轮），再删触发器、兼容壳与 users 的 5 列、settings.total_round（守卫：补齐后仍有缺口或仍有函数引用旧列时拒绝）。
- `20261117_db_reorg_p3a_drop_test_funnel_stats.sql`：收缩前置。TEST 独有的遗留视图 `miniapp_analytics.funnel_stats` 依赖 users.bot_entered_at，挡住删列（生产无此视图，执行为空操作）；删完复核再无视图依赖要删的列。
- 验证：`bash scripts/test-db-reorg-p3a-migration.sh`。
- 发布：TEST 扩展 → 生产扩展 → 后端发布 → 核对 → 删 funnel_stats → TEST/生产收缩。回滚：扩展步不删列，回退后端即可。

## 2026-11-17 数据库重组阶段 2c：看板账号只经视图读，清掉浏览器角色遗留授权（本地 PG17 非超级用户验证）

`20261117_db_reorg_revoke_reader_and_browser_grants.sql`。计划见 `.trellis/tasks/11-17-db-reorg-p2-observability/design.md` 2c。

- `miniapp_analytics.chat_first_token_facts` 改为所有者权限；收回 `first_token_metrics_reader` 对 `experience` 三张表的直接/列级 SELECT、USAGE，删除三条 `first_token_metrics_read` 策略。报表函数与后端读视图不受影响。
- 收回 `anon`/`authenticated` 在业务 schema（不含 `admin`）的全部表/视图权限。二者本就没有这些 schema 的 USAGE，行为不变。
- `experience.chat_history`、`miniapp_traffic.botlinks`、`traffic_clicks` 开启 RLS（访问者只有所有者与 BYPASSRLS 的 `service_role`）。
- 验证：`bash scripts/test-db-reorg-p2c-migration.sh`。`scripts/sql/grant-first-token-metrics-reader.sql` 同步为只授视图。
- 回滚：视图 `SET (security_invoker = true)` 并按旧版脚本重授；RLS 可 DISABLE。

## 2026-11-17 数据库重组阶段 2b 收尾：删除 ops 兼容视图

`20261117_db_reorg_drop_ops_compat_views.sql`：删除 `app_core.alert_incidents`、`app_core.alert_delivery_attempts`、`miniapp_features.free_zone_events` 三个临时兼容视图。

- 前置：生产后端已改读 `ops`（#879，11-17 14:40 部署），`pg_stat_statements` 中旧表名语句不再增长。
- 守卫：旧名仍是表时拒绝；视图之上若有依赖，`DROP VIEW` 不带 CASCADE 会回滚。
- 验证：`bash scripts/test-db-reorg-p2b-migration.sh` 末段（两次幂等、`ops` 表与数据不变、旧名是表时拒绝）。
- 回滚：重建同名视图（定义见 2b 迁移）。

## 2026-11-17 数据库重组阶段 2b：告警、畅聊事件迁入 ops；删除短剧旧 SQL 链路（本地 PG17 非超级用户验证）

`20261117_db_reorg_ops_alerts_free_zone_events.sql`（domain: ops）。计划见 `.trellis/tasks/11-17-db-reorg-p2-observability/design.md` 2b。

- `app_core.alert_incidents` → `ops.alert_incidents`；`app_core.alert_delivery_attempts` → `ops.alert_delivery_jobs`；`miniapp_features.free_zone_events` → `ops.free_zone_events`。`SET SCHEMA` 原样搬，分析视图 `free_zone_model_events` 自动跟随。
- 旧位置留同名兼容视图（`security_invoker`，授权同原表），给发布前的旧后端用；后端上线生产后由下一个 migration 删除。
- 验证：`bash scripts/test-db-reorg-p2b-migration.sh`。以 service_role 执行后端真实 SQL：旧 SQL 经兼容视图、新 SQL 直接打 `ops`，含 `FOR UPDATE`、`RETURNING`、`ON CONFLICT DO NOTHING`、`UPDATE ... FROM`（`SKIP LOCKED`）；序列接续、FK/RLS 随表、事件只追加、浏览器角色无权限。
- 发布：TEST → Production → 后端发布（改读 `ops`）→ 删兼容视图。回滚：兼容视图在，旧后端可直接回退。

`20261117_db_reorg_drop_drama_playback_sql.sql`（domain: miniapp_analytics）。

- 删除已停写的短剧 SQL 观测：`drama_playback_observations` 表、`drama_playback_facts` 视图、记录/清理函数、停用的 cron、组角色 `drama_metrics_reader`。11-01 之后有写入或有外部依赖时拒绝。
- 验证：`bash scripts/test-db-reorg-p2b-drama-migration.sh`（正常删除两次幂等；近期写入、外部视图两种情况拒绝且不改动；`grafana_cloud` 读其他分析视图不受影响）。
- 发布：TEST → Production，同时删 Grafana 看板 `st-drama-playback` 与两处链接。回滚：不可逆，结构可从 `20261027_drama_playback_observability*.sql` 重建，历史行以每日备份为准。

## 2026-11-17 数据库重组阶段 2a：经营看板日汇总刷新提速（本地 PG17 非超级用户验证）

`20261117_db_reorg_core_refresh_bounded.sql`（domain: miniapp_analytics，派生缓存）。计划见 `.trellis/tasks/11-17-db-reorg-p2-observability/design.md` 2a。

- 问题：`grafana_core_recent_30m` 在一条命令里刷新今天和昨天，每条 5s 超时、同一事务连坐。函数逐行随机查供应商明细表，当天 4533 行 5.8s，11-17 午后 8 次失败 6 次，看板停更。
- 函数同签名、同输出、同权限。openrouter/venice 明细先按 `created_at` 取 `[当天 00:00 - 5 分钟, 次日 01:00)` 再哈希配对（生产实测明细比聊天记录晚 0~111 秒写入）。计费表仍按 `charge_key` 查。
- cron 拆两个：`grafana_core_recent_30m` 只刷今天（20s）；新增 `grafana_core_yesterday_close`（`17 16-22 * * *` GMT，北京时间 00:17~06:17）只刷昨天（30s）。
- 验证：`bash scripts/test-db-reorg-p2a-migration.sh`。保留旧函数副本，在 3 天随机合成数据上逐天比较新旧输出逐行一致；把窗口改窄会被测试抓到。生产执行前只读比较 11-16 全天 8035 行，新旧写法 0 行不同。
- 发布：TEST 单文件 → Production 单文件，无应用代码改动。回滚：重新执行 `20261026_grafana_light_core.sql` 的函数与 cron 段。

## 2026-11-17 数据库重组阶段 1f：删除无读者的 analytics_grafana（本地 PG17 非超级用户验证）

`20261117_db_reorg_drop_analytics_grafana.sql`（domain: miniapp_analytics 为唯一看数入口）。

- 删除 `analytics_grafana`：11 个物化视图、35 个视图，约 1.7 MB。
  - Grafana 现存看板与告警零引用；物化视图自 10 月下旬起无人刷新；无函数、cron、外部视图依赖；仓库零引用。
  - 迁移内守卫：仍有引用时拒绝执行。
- 删除只在该 schema 上有授权的组角色 `grafana_reader`（`grafana_cloud` 的上级角色）。有残留依赖或无 ADMIN 时保留并打印 NOTICE。
- `grafana_cloud` 读 `miniapp_analytics` 不受影响。
- 验证：`bash scripts/test-db-reorg-p1f-migration.sh`（两次幂等；外部依赖存在时拒绝且不改动）。
- 发布：TEST 单文件 → Production 单文件，无应用代码改动。回滚：不可逆，视图定义可从历史 migration 取回。

## 2026-11-17 数据库重组阶段 1e：托管配置 key 登记表（本地 PG17 非超级用户验证）

`20261117_db_reorg_managed_config_keys.sql`（domain: admin + app_core.runtime_config）。计划见 `.trellis/tasks/11-17-db-reorg-p1-foundation/design.md` 1e。

- 新表 `admin.managed_config_keys(config_key PK, managed_via, retired_at, note)`：56 个运营托管 key 加 `miniapp_text_postprocess_config`（text_postprocess）。
- `admin.is_managed_config_key` 改为查表（operations_config 且未退役），NULL 入参仍返回 NULL，权限仍只给 postgres。迁移内先记录旧 9 层链对每个 key 的判断，替换后逐一比对，不一致即回滚。
- `config_drafts` / `config_releases` 的 key CHECK 与 advanced-image CHECK 改为外键引用登记表。历史中登记表外的旧 key 以退役身份补登。
- 删除 9 个 `admin.is_managed_config_key_before_*`（迁移内断言除这两个 CHECK 外无其他引用）。
- 退役 7 个 key（运营台已不展示、后端不读）：`miniapp_recharge_page_config`、`miniapp_payment_prompt_dialog_config`、`system_fallback_character_id`、`miniapp_daily_checkin_bonus_credits`、`media_feature_free_trial_limit`、`image_plaza_tags_feature_enabled`、`lobby_pinned_characters`。删除这些 key 以及另外 5 个零引用 key 的 `runtime_config` 行。
- `admin.validate_managed_config_value` 的 15 层不改，冻结：**以后新增托管 key = 登记表插一行 + 最外层原地加校验分支 + admin-client 注册**，不再改名套层、不再改 CHECK（CONTRACT §3.5）。
- 验证：`bash scripts/test-db-reorg-p1e-migration.sh`。以非超级用户 + CREATEROLE 执行，用生产链原文做夹具。覆盖两次幂等、逐 key 一致、NULL 语义、外键接受历史/拒绝未知、旧 CHECK 与包装函数已删、配置行增删、权限不扩大。
- 发布：TEST 单文件 → Production 单文件 → admin/shared 去掉两个零引用常量（先后不敏感）。
- 回滚：恢复某个退役 key 时，`UPDATE admin.managed_config_keys SET retired_at = NULL`，并重新写入 runtime_config 行。

> 备注（1c）：`20261117_db_reorg_cs_grants.sql` 在生产留有一条失败认领（`repo_migration_claims`）。生产未执行 `20261013_repo_migration_claim_recovery.sql`，`abandon_claim` 不可用。该认领只阻止原文件重跑，原文件已由 `_fix` 取代，不影响其他迁移。

## 2026-11-17 数据库重组阶段 1c 修正：遗留角色逐项撤权（本地 PG17 非超级用户验证）

`20261117_db_reorg_cs_grants_fix.sql` 取代下面 `20261117_db_reorg_cs_grants.sql` 在生产的执行。

- 原因：原文件用 `DROP OWNED BY cs_outreach_reader_v1` 撤权。生产的 postgres 不是超级用户，也不是该角色成员（只有 ADMIN），报 `permission denied to drop objects`，整个事务回滚、未生效。
- 原文件已在 TEST 记账，按账本规则不改。生产对原文件的失败认领以 `abandon_claim` 作废，之后不再执行原文件。
- 修正：按 `pg_shdepend` 逐项 REVOKE（表/视图、schema、数据库），断言无残留依赖后 `DROP ROLE`。生产核对过这些授权的 grantor 均为 postgres。其余撤权内容与原文件相同。
- 验证：`bash scripts/test-db-reorg-p1c-migration.sh` 改为以"非超级用户 + CREATEROLE"账号建对象并执行，与生产 postgres 同权。原文件在此条件下复现失败，修正版两次执行均成功，角色级读写断言通过。
- 发布：TEST 单文件（无客服角色，跳过）→ Production：先 abandon_claim 原文件，再执行本文件。

## 2026-11-17 数据库重组阶段 1c：客服账号只读视图层（生产执行失败已回滚，由上面的修正文件取代）

`20261117_db_reorg_cs_grants.sql`（domain: 外部读者授权）。前置：`20261117_db_reorg_ops_cs_feed.sql` 已执行，客服仓库已改读 `cs_feed`（ST_cs_platform 91c9593）。

- `cs_runtime_v1`：撤销 `app_core` / `billing` / `experience` 的表权限与 USAGE，只留 `cs`（客服自有）与 `cs_feed`。客服表到 `app_core.users` 的外键检查以表所有者身份执行，不受影响。
- `cs_persona_reader`：撤销全部业务 schema，只留 `cs_feed`、`miniapp_analytics`。旧画像簇按所有者决定直接丢弃。
- `cs_outreach_reader_v1`：零引用、无连接、不拥有对象（迁移内再次断言），`DROP OWNED` 撤权后删除。
- 验证：`bash scripts/test-db-reorg-p1c-migration.sh`（两次幂等；以角色身份读视图成功、读业务表被拒；经外键写 `cs.conversations` 成功；无这些角色的环境跳过）。
- 发布：TEST 单文件（无客服角色，预期跳过）→ Production 单文件。回滚：按 ST_cs_platform `db/migrations/009`、`016` 重新授权。

## 2026-11-17 数据库重组阶段 1d：清理无读者的结构（本地 PG17 验证，远端未执行）

`20261117_db_reorg_cleanup.sql`（domain: app_core / miniapp_traffic / miniapp_features / PostgREST 暴露配置）。计划见 `.trellis/tasks/11-17-db-reorg-p1-foundation/design.md` 1d。

- 删除 `app_core.users.st_handle`，零引用，唯一索引随列删除。`st_initialized_at` 保留：幕间资格函数在读它，阶段 3 再搬。
- `miniapp_traffic.botlinks` 的 `"Purchase_amount"` / `"Procurement_days"` 改名为小写；视图 `traffic_daily_stats` 按列号引用，输出不变。
- 删除 `miniapp_features.wish_roles` 与 `create_wish_role` / `complete_wish_role`。
- 从 authenticator 的 `pgrst.db_schemas`、`pgrst.db_extra_search_path` 去掉 `miniapp`、`cs_platform`，保持原顺序，旧值打印在 NOTICE。然后删除 `cs_platform`（CASCADE）与空 `miniapp` schema，提交时 NOTIFY pgrst 先重载配置、再重载 schema。没有这两个 GUC 的环境跳过改写。
- 注销两个停用 cron（`daily_metrics_midnight` / `noon`），删除 `public.compute_daily_metrics` / `show_dashboard`。
- 归档以 Supabase 每日备份为准（所有者确认）。删除不可逆；暴露列表可按 NOTICE 旧值恢复。
- 验证：`bash scripts/test-db-reorg-p1d-migration.sh`（两次幂等、暴露列表只少两项且顺序不变、视图输出不变、无 GUC / 无 pg_cron 环境安全跳过）。
- 发布：TEST 单文件 → Production 单文件 → 后端（只去掉不再使用的 cs_platform 域客户端，先后顺序不敏感）。上线后核对后端 `/health`、真实对话、运营台读写。

## 2026-11-17 数据库重组阶段 1a：建 ops 与 cs_feed（本地 PG17 验证，远端未执行）

`20261117_db_reorg_ops_cs_feed.sql`（domain: ops 新建 + cs_feed 新建）。规则见 `docs/db/CONTRACT.md`，计划见 `.trellis/tasks/11-17-db-reorg-p1-foundation/design.md`。前置：`app_core.users` / `miniapp_user_settings`、`billing.user_wallets` / `vip_memberships` / `payment_orders`、`experience.chat_sessions`。

- `ops`：空 schema，只给 service_role USAGE；撤销 PUBLIC，以及新函数默认的 PUBLIC EXECUTE。阶段 2 起承接上游调用明细、测速、事件、告警。
- `cs_feed`：给客服仓库读的只读视图层，不暴露给 PostgREST。
  - `user_identities`：用户 id、tg_id、展示名、username；
  - `user_profiles`：资料卡，输出列与客服 `users.ts` 的 `profileSelect` 逐列一致。
  - 视图归 postgres，带 `security_barrier`，做法与 `analytics_grafana` 现有视图相同。
  - `cs_runtime_v1`、`cs_persona_reader` 只在生产存在，存在时才授权视图 SELECT。旧的业务表授权暂不收回（阶段 1c 收回）。
- 验证：`bash scripts/test-db-reorg-p1a-migration.sh`（两次执行幂等；视图与客服原 SQL 在空名字、无钱包、无设置、已删会话、未完成订单等边界数据上逐行一致；客服角色在没有任何底表权限时能读视图；anon/authenticated 无权限）。
- 发布：TEST 单文件 → Production 单文件 → 客服仓库改读 `cs_feed`（1b）→ 收权（1c）。只新增对象，旧代码不受影响。
- 回滚：客服仓库切换前，`DROP SCHEMA cs_feed CASCADE; DROP SCHEMA ops;`；切换后先回退客服仓库。

## 2026-11-17 剧情模式（本地 PG17 验证，远端未执行）

`20261117_drive_mode.sql`（domain: app_core 用户偏好 + admin managed key）。前置：`app_core.miniapp_user_settings`、admin managed config 函数链。

- `app_core.miniapp_user_settings` 新增可空列 `pref_drive_mode`（无默认值，只改目录不重写表）+ CHECK `miniapp_user_settings_pref_drive_mode_check`（NULL 或 `^[a-z][a-z0-9-]{0,31}$`）。NULL 表示跟随默认档；是否为启用档位由后端写入时校验。
- managed key `drive_mode_options`：沿用改名包装链，库里只校验是带 `modes` 数组与 `default_mode_id` 字符串的 JSON 对象，字段规则在 shared `DriveModesConfigSchema`；草稿/发布表的 key CHECK 放宽到新 key，未知 key 仍拒绝。不预置 runtime_config 行（缺失时引擎注入保守规则、前端隐藏栏目）。
- 每轮档位写在既有 `experience.chat_history.rich_reply_metadata.drive_mode`（既有 CHECK 允许附加键），不改热表结构。
- 验证：`bash scripts/test-drive-mode-migration.sh`（连跑两次幂等、key 链与 ACL、草稿/发布约束、偏好列 CHECK）。
- 发布：TEST 单文件 → Production 单文件 → Backend/Frontend → 运营发布剧情模式、主体模板、回复风格。回滚：先回滚主体模板并停用剧情模式，再回退代码；需要时 `ALTER TABLE app_core.miniapp_user_settings DROP COLUMN pref_drive_mode`，函数链保留。

## 2026-11-16 畅聊每次上游调用的真实花费（本地 PG17 验证，远端未执行）

`20261116_free_zone_calls.sql`（domain: miniapp_features + miniapp_analytics 只读投影）。无前置依赖（不建跨 schema 外键）。

- 新增 `miniapp_features.free_zone_calls`：畅聊每次真正发出的上游调用一行（并发主请求每路一行、兜底一行，含落败/被取消的），唯一键 `(chat_history_id, role, slot)`。后端竞速结束时写入，花费由后台任务按 Surplus 账单明细 / OpenRouter 生成编号事后补上。`cost_source`：`surplus_bill`、`surplus_bill_matched`（响应头前就取消、没请求号，按「同模型 + 结算时间」从账单配上）、`openrouter_generation`、`estimated`（兜底中途停下又查不到，写入定期算好的估算值）、`unavailable`（按 0）。RLS 开启，撤销 PUBLIC/anon/authenticated；service_role 只有 SELECT/INSERT/UPDATE。
- 新增只读视图 `miniapp_analytics.free_zone_call_costs`（每次调用的有效花费）与 `free_zone_turn_costs`（每轮合计，`cost_pending` 的轮次统计时排除）；存在 `first_token_metrics_reader` 时授予 SELECT。
- 验证：`bash scripts/test-free-zone-calls-migration.sh`（每轮合计、查不到按 0、估算、约束、权限、重复执行）。
- 发布：TEST 单文件 → Production 单文件 → Backend（迁移未执行时后端写入失败只记日志，不影响对话）。回滚：先回退后端，再按文件头注释删除视图与表。

## 2026-11-13 短剧原因问卷（本地 PG17 验证，远端未执行）

`20261113_drama_survey.sql`（domain: miniapp_analytics + billing）。前置：`app_core.users`、`app_core.runtime_config`、`billing.user_wallets`、`billing.wallet_ledger`。

- 新增 `miniapp_analytics.drama_survey_responses`：一次性问卷答卷，每个账号每份问卷一行（提交或叉掉）。问卷只弹给前端本机追剧记录里有过有效观看的用户；答卷包含 Q2a/Q2b 选项编码与客户端上报的观看深度（有效观看剧数、最大集数）。只用于分析，产品运行时不读；"是否已领过奖励"由后端查 `billing.wallet_ledger`。按 schema 规范第 5 条归入 analytics：不是平台资产，也不属于某个 MiniApp 功能的运行状态。
- 新增 `billing.submit_drama_survey(...)`：在同一事务里写答卷、加 bonus 星尘、记流水（`entry_type='survey_reward'`，`reference_type='survey'`，`reference_id=survey_key`）。"每账号只领一次"由答卷表主键保证，并发提交只发一次；没有在 `wallet_ledger` 上新建唯一索引，避免建索引时阻塞扣费写入。流水类型约束按 `20261030` 的方式追加，使用 NOT VALID。
- RLS 开启，撤销 PUBLIC/anon/authenticated；service_role 对答卷表只有 SELECT/INSERT，函数只授予 service_role。
- `app_core.runtime_config.miniapp_drama_survey_enabled` 默认 false。
- 执行：2026-11-13 TEST（run 43391746773）、Production（run 43418231723）均已 COMMIT；TEST 真机核对提交与叉掉两类答卷落表正确。
- 发布：TEST 单文件 → Backend/Frontend（开关关，线上无变化）→ Production 单文件 → 打开开关。回收：`pnpm --filter backend drama-survey:report -- --out <path>`。
- 收尾：关开关 → 导出 CSV → DROP 函数与答卷表（语句见文件头）。`survey_reward` 流水是资金审计事实，保留。

## 2026-11-12 畅聊每轮事实补「生成中断」（本地 PG17 验证）

`20261112_free_zone_interrupted.sql`（domain: miniapp_analytics 只读投影）。前置：`20261112_free_zone.sql`。

- `miniapp_analytics.free_zone_turn_facts` 末尾追加两列：`primary_delivered`（这一轮由免费模型自己交付）、`interrupted`（免费模型开始出字后没写完就断了：`stream_interrupted` 且不是 `user_cancelled` / `content_filter`）。中断率 = interrupted / primary_delivered。
- 只用 `CREATE OR REPLACE VIEW` 追加列，已有列、属主与授权不变；重复执行无副作用。
- 验证：`bash scripts/test-free-zone-migration.sh`（新增中断口径断言、Grafana 角色可读）。
- 发布：TEST 单文件 → Production 单文件 → Backend（后端评估读这两列；迁移未执行时评估会记 metrics_failed，只是本轮不按业务数据判断）。回滚：先回退后端，再按文件头注释重建视图。

## 2026-11-12 历史回复改绑富文本规则 v19（本地 PG17 验证）

`20261112_rebind_text_postprocess_v19.sql`（domain: experience）。回复富文本规则 v18（11-05）删掉了 choice / status / memory / dialogue 四条停用规则，内置卡片和对白的样式写在它们的 css 里，随之丢失。11-12 已在运营平台回滚到 v17，生成了 v19。

- 只把 `experience.chat_history.postprocess_version` 从 18 改为 19，不碰正文。同一事务内先调用 `experience.text_postprocess_bind_enter()` 通过写保护。
- 保护条件：v19 快照与 v17 完全相同，且 v18 缺少 choice 规则。不满足时打印 NOTICE 并跳过，TEST 等规则版本号不同的环境会走这条分支。重复执行时改绑 0 行。
- 发布：TEST 单文件（预期跳过）→ Production 单文件。不准备回滚。

## 2026-11-12 畅聊（免费模型）栏目（本地 PG17 验证，远端未执行）

`20261112_free_zone.sql`（domain: miniapp_features + miniapp_analytics 只读投影 + admin managed key）。前置：已有 `miniapp_analytics.chat_first_token_facts`、`experience.surplusintelligence_chat_history`、`experience.chat_reply_feedback`。

- 新增 `miniapp_features.free_zone_models`（每个候选一行当前上下架状态，唯一写入方是后端评估任务）与 `free_zone_events`（只追加的上下架记录）。RLS 开启，撤销 PUBLIC/anon/authenticated；events 只给 INSERT/SELECT。
- 新增四个只读视图 `miniapp_analytics.free_zone_turn_facts / free_zone_dislikes / free_zone_model_states / free_zone_model_events`，评估任务与 Grafana 共用同一口径；存在 `first_token_metrics_reader` 时授予 SELECT（Grafana 经此角色读取，不需要基表权限）。
- `free_zone_config` 加入 managed key（包装函数复制原 ACL、放宽两表 CHECK）。不插入 runtime_config 行：后端缺省视为总开关关、候选为空。
- 验证：`bash scripts/test-free-zone-migration.sh`（managed key 链、状态约束、投影、权限、重复执行）。
- 发布：TEST 单文件 → Backend/Admin/Frontend（总开关默认关，线上无变化）→ Production 单文件 → 运营平台填候选池并打开开关。回滚：关总开关；删除对象见文件头注释。

## 2026-11-11 聊天历史展示投影（TEST 已执行，Production 待验证）

依次验证 `20261111_chat_history_display_metadata.sql` → `20261111_chat_history_display_reads.sql`，然后有限回填、核验覆盖/读写性能，再发布 Backend。新表归 experience；原始 prompt 和账务不迁移、不裁剪。service_role 保留原 admission 的 invoker 写权限，新对象对 anon/authenticated 不开放。

`maintenance/chat_history_display_backfill.sql` 和 `maintenance/chat_history_display_write_recovery.sql` 是同一 migration 来源下的人工维护/恢复脚本，**不加入自动 schema migration 队列**；前者每批独立事务，需要 psql `\gexec`，不得包在外层事务中。完整前置、锁/容量、重访与恢复顺序见 [操作说明](../chat-history-read-performance.md)。用户已确认两份扩展迁移在 TEST 执行，预检已核对对象存在；本地一次性 PG17 harness 覆盖回填/恢复，不代表 TEST 存量业务记录已完成回填或 Production 已执行。

## 2026-11-11 轻量文本专项星尘优先扣（本地 PG17 验证，远端未执行）

`20261111_light_text_bonus_first_debit.sql`（domain: billing）。前置：`20260921_wallet_debit_refund.sql`。

- 只改 `billing.apply_wallet_debit` 里 `main_then_bonus` 的拆分顺序：由「先通用后专项」改为「专项优先，不足部分再扣通用」。其余与原函数逐字一致（`CREATE OR REPLACE`，权限与注释重申）。起因：用户反馈轻量模型消耗了充值买来的通用星尘，专项星尘（只能给轻量模型用）反而闲置。
- 策略标识符保持 `main_then_bonus`：`charge_llm_usage` 的取值校验、在途快照、待恢复同步扣款都写着它，保持不变才能让在途扣款也走新顺序、不出现新旧混用窗口。含义自本迁移起为「轻量文本组合扣款：专项优先」。
- 不受影响：`main_only`（标准/旗舰/图片/语音）、余额不足整笔失败、`debit_key` 幂等、原路退款（按流水里的 main/bonus 数额还原）、创作者分成（按消耗额算）。
- 历史流水不改写：以 `main_delta` / `bonus_delta` 为准，不能用 metadata 里的 policy 字符串推断某笔的扣款顺序。
- 验证：`bash scripts/test-vip-billing-migrations.sh`、`bash scripts/test-first-token-fallback-local.sh`；`vip_billing_t2_scenarios` / `vip_llm_t4_scenarios` 的组合扣断言已改为专项优先，并新增「专项足够只扣专项、退款原路还原」。
- 发布：TEST 单文件（走 Database Migration workflow）→ 验证 → Production 单文件。后端无需同步发布：TS 侧 `allocateWalletDebit` 只是契约辅助，真实扣款只在 SQL。不准备回滚迁移，问题 forward-fix。

## 2026-11-10 会话长期记忆与正文字数水位（本地 PG17 验证，远端未执行）

`20261110_story_memory.sql`（domain: experience + admin managed key）。前置：`20261029_conversation_branches.sql`、`20261102_chat_message_overrides.sql`、`20261102_creator_review_prompt_config.sql`。

- 新增 `experience.story_memories`（记忆版本，全部保留）与 `experience.story_memory_jobs`（每会话一行任务状态），均 RLS，service_role 只读，写入只走四个 SECURITY DEFINER RPC（前移+建任务 / 领取 / CAS 提交 / 收尾退避）。均 FK `chat_sessions ON DELETE CASCADE`。
- 删除按轮数的旧泄洪：两个基础开轮函数里的 `apply_context_window_flood(...)` 调用原位替换为原样返回起点（锚点必须恰好一处，否则整笔失败），DROP 该函数，删除 `max_context_turns` / `retain_context_turns`。开轮 wrapper 链上的同名参数保留但不再使用。
- `fork_chat_session` 改为 4 参数：按"覆盖终点早于锚点的最新记忆版本"继承原文并复制记忆；删除 5 参数旧版本。
- `story_memory_config` / `story_memory_prompt` 加入 managed key（包装函数复制原 ACL、放宽两表 CHECK）。不插入 runtime_config 行，Backend 缺省用代码默认值。
- 验证：`bash scripts/test-story-memory-migration.sh`（先回放分支/覆盖基线，再断言 RPC 行为、分支记忆选择、权限、并发领取与账户级联）。
- 发布：TEST 单文件 → Backend/Admin → Production 单文件 → Backend/Admin。不准备回滚迁移，问题 forward-fix；不要把 Backend 回退到依赖 SQL 泄洪的版本。

## 2026-11-10 Surplus Intelligence 调用明细（本地实施，远端未执行）

当前执行入口为 `20261110_surplusintelligence_chat_history_compat.sql`。原 `20261110_surplusintelligence_chat_history.sql` 保留不改：在整份SQL以Windows CRLF提交时，其函数定义转为LF、匹配模板却保留CRLF，可能触发 `Unexpected installed delivery provider branch`。兼容文件完整包含原迁移功能，可直接用于原文件失败回滚后的环境；不需要先成功执行原文件，也不要重跑已记账原文件或加force_rerun绕过。

该迁移新增 `experience.surplusintelligence_chat_history`，以唯一 `chat_history_id` 关联父轮次，可选 attempt 必须同父；保存实际非正文请求参数、独立 request/generation ID、受控 body/SSE/header/request-record 数据和可用的用量/成本/时延投影。会话内容和计费权威仍在原链路；失败或输给 OpenRouter 的 Surplus 调用仍保留，不能凭明细存在推断交付胜者。

- 兼容修复仅把函数定义、全部多行匹配模板及替换文本统一为LF，并要求目标锚点唯一；不放宽未知分支、不用旧版函数覆盖现网锁/CAS/计费逻辑。原文件在其他环境若已成功，保持原filename/checksum，本兼容文件按独立文件记账。整份失败的原迁移处于显式事务中，不应提交部分新表；先核对账本及实际结构，再通过标准workflow执行新文件。

- 前置：现有多平台 catalog、first-token 表及 `20261026_first_token_nonretryable_conflicts.sql`、`20261028_first_token_race.sql`；目标必须已经支持当前请求登记/交付协议。迁移对安装中函数做带锚点的原位补丁，保留 OID/owner/ACL；未知 shape、旧40001永久重试或旧抢占限制会拒绝整笔操作。不要重跑旧文件绕过。
- 同文件修正 catalog provider 校验、generation 两表 provider CHECK、交付函数三分支；不会将 Surplus 写入 Venice。CHECK 扩展涉及现有表扫描，5s锁/60s语句预算，生产先独立评估大小/锁窗口，超预算停止，不扩大预算硬跑。
- 新表启用 RLS，撤销 PUBLIC/anon/authenticated，service_role 仅 CRUD；调用 RPC 仅 service_role 可执行，不给 metrics reader JSON 权限。请求16KiB、响应128KiB（数据库按JSONB文本UTF-8计数）；正文/思考/凭据字段递归拒绝。JSON允许项与缺口诊断由服务端严格mapper进一步约束。
- `prepare_surplusintelligence_call` 在 dispatch 前冻结参数；`record_surplusintelligence_call` 以行锁/CAS保全身份及非空证据，不修改主表。首次终态可更新首帧暂定用量，匹配不可变request ID的已完成详情可更新成本/用量查询投影；早期inline JSON证据仍保留，迟到首帧不回退终态投影。`claim_surplusintelligence_request_record` 原子领取补齐额度（最多6次，有界退避），允许超120秒残留调用的元数据恢复，避免多副本重复探测；详情权限不足只标不可用，不阻塞固定档位结算。
- 验证：扩展既有 `bash scripts/test-first-token-fallback-local.sh`，包含 migration重放、catalog校验、RPC/权限、ID与参数冲突、30位微美元精度/NULL/0、嵌套正文拒绝、容量、级联及Surplus输者/OR胜者。无Docker时隔离PGlite可验证SQL行为，但不能替代PG17/PostgREST、多连接并发、实际钱包及真实供应商验收。
- 发布：隔离回归 → TEST 单文件 workflow migration/shape及权限核对 → 新 Backend/shared/Admin 和真实小样本 → Production 独立单文件 workflow → 新应用 → CLI草稿/diff/用户明确同意后发布模型。生产配置发布不是本迁移的一部分；不能以TEST结果替代Production。
- 旧数据不回填未知参数或假响应；旧仅有Surplus计费快照的数据由兼容恢复处理。停止/恢复先禁用Surplus新流量并保留调用记录，使用兼容版本或受审阅forward-fix；禁止回退到把Surplus写进Venice的旧函数、DROP新表或重写旧账。

## 大厅评分去重

`20261104_lobby_ranking_refresh_state.sql` 新增一条后台专用记录，保存最近成功评分口径和完成时间，与分数同事务写入。先迁移、再发新应用；首次无成功记录需计算一次。回退应用保留该表。仅在本地隔离PG17验收。

## 2026-11-02 角色卡AI审核（本地验证，未执行远端）

用户暂停原直接公开发布，未执行的 `20261102_creator_direct_publication.sql` 已被本次审核方案替代，不应继续引用旧release-review或旧无条件放行方案。

1. `20261102_creator_review_prompt_config.sql`：仅增加运营审核正文text key，包装当前managed-key/validator并保留旧名单/ACL/两表CHECK与历史特殊key；正文1–12000 UTF16字长，默认规则ON CONFLICT不覆盖运营内容。输出结构不由配置控制。
2. `20261102_creator_ai_review.sql`：复用原mutate函数，只有服务端严格解析的approved/reason结果才能直接发布当前CAS版本；旧backend无review仍pending。排除server review措辞对客户端幂等身份的影响，不改权限/锁/会话快照；不批量通过原14张待审、不恢复禁用/归档。

未来部署顺序为两份迁移依次本地与TEST验证→Production→Backend/Admin→Frontend。本轮只本地开发，未触发远端workflow。验证复用 `bash scripts/test-creator-characters-local.sh`、`bash scripts/test-reply-style-options-local.sh`、`pnpm test:ui --grep @creator-review`。发布审核格式/超时失败不放行且不伪装成内容拒绝；恢复旧应用时保留pending兼容，不改已公开卡和历史聊天。

## 2026-10-30 用户角色创作（本地验收，远端未执行）

每个文件分别执行并记录账本，顺序固定：

1. `20261030_creator_cover_assets.sql`：持久封面身份与私有Storage bucket。
2. `20261030_creator_characters.sql`：作者草稿/审核、历史访问资格、owner CRUD；依赖既有角色社交/分支与用户根表。
3. `20261030_creator_character_versions.sql`：卡级不可变版本、真实开轮绑定与分支继承；空会话不锁版。
4. `20261030_character_creator_rewards.sql`：在当前归档/用户主动停止计费函数上追加实际扣费奖励、永久去重与退款回收；结构不符合预期会中止而不是覆盖旧函数。

先在TEST应用并检查ACL/RLS、公开审核、私密历史访问、既有聊天不变、真实存储上传及供应商调用，再安排生产。应用发布顺序为迁移 → Backend/Admin → Frontend。不能只发布前端。隔离PG17验证分别复用`bash scripts/test-creator-characters-local.sh`和`bash scripts/test-first-token-fallback-local.sh`，不连接真实账户或余额。

停止/恢复：首先隐藏创作入口、停止新审核/新卡发布，保留已用卡、不可变版本、历史访问资格、封面及奖励账本。已部署后不得直接删除session版本列或退回不认识版本的聊天后端，也不得删除奖励待抵扣余额；修复优先forward-fix，任何钱包恢复以既有账本核对，不手工改余额。覆盖资产使用不可变对象，失败上传只清理本次未被引用对象，不能清掉正在使用的封面。

本目录是仓库里**唯一**的 schema 变更源。现行规则以 [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md) 铁律 9 与 §7.4 为准，不要再引用已删除的 `DECISIONS.md` / `Schema划分设计.md`。

当前事实：

- 物理布局是 099 之后的八域（`app_core` / `experience` / `billing` / `miniapp_features` / `cs_platform` / `admin` / `miniapp_traffic` / `miniapp_analytics`）。`st_*` / `growth` / `miniapp_simulation` 已删。
- 新表必须在文件头声明 `-- domain: xxx`。跨域直连豁免见 ARCHITECTURE 铁律 8，不要另写一份地图。
- 新文件命名 `YYYYMMDD_<小写下划线描述>.sql`。三位数字编号已冻结，CI `pnpm lint:migrations` 拦截新编号。

## 现行执行通道

### 图片广场固定初始序位（2026-10-19，未执行）

文件：`20261019_image_plaza_initial_feed_order.sql`。前置：V2、seed_catalog、feed_like_order 三份 migration 的目标环境 shape 已核实。

- `experience.image_plaza_works` 加 nullable bigint、正数 CHECK 和 UNIQUE；一次编号所有未删除作品（包括有赞），模型内按源热度/时间/id，跨模型逐轮交错。不修改点赞、所有权、RLS/ACL 或生成/分享/导入流程；以后新增默认 NULL。
- 单事务持有 ACCESS EXCLUSIVE 锁，5 秒锁等待、60 秒每语句预算、100000 active 作品上限；阻塞期间分享/点赞/导入可能等待，必须维护窗口与容量验证。超预算停止，不自动重试/扩大阈值。重复执行明确拒绝，不重新编号。
- 保留既有点赞索引，新增零赞 partial 与最新索引。**候选索引还未得到真实 EXPLAIN/写成本验证**，本地无 PostgreSQL/Docker，不得将 unit mock 视为 SQL 验收。
- TEST preflight：核对列、约束、源热度类型、RLS/grants、现有索引、活跃作品规模与空间；确认没有已有 initial_feed_order。先隔离环境验证初始化原子回滚/重跑拒绝/并发，再 workflow 单文件 apply。
- postflight：比较前后权限；验证非空序位正数/唯一/覆盖，获赞与取消到零赞不重编号，新作品 NULL；实际 PostgREST `initial_feed_order::text` 与 NULL 混合方向游标、跨段 limit+1/字面搜索回归；1x/10x 合成规模首页/深页/搜索 EXPLAIN、点赞索引写成本与锁等待。仅保存结构/汇总，不提交业务行。
- 发布：TEST migration → Backend → Frontend → 真机/性能 → 独立 Production 审批；各环境独立初始化，不能复制 TEST 序位。当前没有执行任何远端迁移。
- 恢复：先回退 Frontend/Backend 到旧协议，保留新增列/索引（旧版本兼容）；初始迁移失败整笔回滚，结果未知先核对列/账本，禁止 force_rerun 重新编号。确认无消费者后才另审 DROP 索引/约束/列；错误初始化用独立 forward-fix 和新游标版本，不能删作品/点赞恢复。

**改库只有 GitHub Actions `Database Migration` 一条路。** 它才会查、写 `supabase_migrations.repo_migrations` 账本。

仓库 Secrets：

| Secret              | 用途                                                                               |
| ------------------- | ---------------------------------------------------------------------------------- |
| `TEST_DATABASE_URL` | test 库 **Session pooler** 连接串（端口 5432），必须包含 `zoqelpfhurwehlvypryl`    |
| `PROD_DATABASE_URL` | production **Session pooler** 连接串（端口 5432），必须包含 `wbtsfzozlmurljvglhpn` |

> Action 用 `psql -f` 执行整份 SQL（`supabase db query` 不能跑多语句文件）。直连 `db.*.supabase.co` 是 IPv6-only，GitHub-hosted runner 连不上。`SUPABASE_ACCESS_TOKEN` 只给本地 CLI 用，这个 workflow 不读。

步骤：GitHub → Actions → `Database Migration` → 选 `mode` 与 `environment`。

- **inspect**：只读。把日期命名迁移的 sha256 和 `repo_migrations` 对账，并探 R3 发奖入口、111 `st_handle` 是否可空、A 的结算两列。生产同样要填 `confirm_production`。
- **apply**：填 `migration_file`（如 `packages/shared/migrations/20260910_schema_migrations_ledger.sql`）。生产必须在 `confirm_production` 填 `RUN_PRODUCTION_MIGRATION`。查账本、执行、记账在同一次调用里；已执行且 checksum 一致会报 `MIGRATION_ALREADY_APPLIED`；文件被改过报 `MIGRATION_CHECKSUM_DRIFT`（写新迁移，不要改旧文件再跑）。`force_rerun` 只在文件未改时重跑 SQL，不覆盖首次记账。生产会拒绝 `104_rollback_voice_billing.sql`。`media_plaza` 视频 seed 文件按 `_seed_test_` / `_seed_production_` 与环境强绑定；TEST seed 还由 workflow 向单次 `psql` 会话注入 project ref 和 Storage 核验确认，禁止绕过 workflow 直接执行。
- **abandon_claim**：仅用于“SQL 已回滚/失败、没有账本成功行、原文件在失败认领后被修订”的恢复。先执行 `20261013_repo_migration_claim_recovery.sql`，再选择原 `migration_file` 并填写 `claim_abandon_reason`；脚本会在一个事务中锁定认领、复核无账本且 checksum 漂移、记录旧/新 checksum 与原因，然后删除认领，**不会执行目标 migration SQL**。之后才能以修订文件正常 `apply`。不得把它用于已记账文件、同 checksum 的可续跑认领，或代替生产问题排查。

应用启动**不会**自动跑 SQL；`packages/backend` 的 `start` 只做 `prisma generate`。workflow 校验 project ref：test 只能连 `zoqelpfhurwehlvypryl`，production 只能连 `wbtsfzozlmurljvglhpn`。

不要用的方式（不记账，不能当现行通道）：

- Supabase Studio SQL Editor、Management API 直改表结构
- 按历史三位数字前缀在 Studio 里手跑
- 本地 `pnpm supabase:db:query --file …` 对着远程库执行（仅排障时用，事后必须补账本）

### 本地 CLI（查询 / 调试）

SQL 源只在本目录；不要复制到 `supabase/migrations` 变成第二套来源。

```bash
pnpm supabase --version
pnpm supabase:status
pnpm supabase:start
pnpm supabase:stop
pnpm supabase login
pnpm supabase:link:test
pnpm supabase:link:prod
```

查库（不是发布）：

```bash
pnpm supabase:db:query -- --db-url "$DATABASE_URL" --file packages/shared/migrations/20260910_schema_migrations_ledger.sql
```

## 命名与账本

- **2026-09-10 起**：`YYYYMMDD_描述.sql`。存量三位编号文件锁死，新增编号会被 CI 拒绝（`scripts/check-migration-filenames.mjs`）。
- **账本** `supabase_migrations.repo_migrations`（建表：`20260910_schema_migrations_ledger.sql`）：workflow `apply` 执行前查重，已有记录且 checksum 一致则拒绝（`force_rerun` 可再跑 SQL，但不改首次 `applied_at` / checksum）；checksum 不一致拒绝，即使勾了 `force_rerun`。成功后写入 `filename / checksum / applied_by`。`20260914_repo_migration_ledger_events.sql` 补 `repo_migration_claims`（执行中认领）和 `repo_migration_events`（含 force_rerun 历史）；`20261013_repo_migration_claim_recovery.sql` 增加不可绕过的失败认领废弃审计。放在平台 schema，不进 `app_core`。不要用同 schema 下 CLI 的 `schema_migrations`（列是 `version`，没有 `filename`）。账本表不存在时，除账本迁移本身外会失败，不再静默放行。
- 账本只覆盖 2026-09-10 之后的新迁移，不回填更早历史。
- 查环境：Actions `mode=inspect`，或 `SELECT * FROM supabase_migrations.repo_migrations ORDER BY applied_at DESC`。
- 已执行文件被改过：用**新迁移**表达修正，不要改旧文件再跑。
- 本地协议回归（本机 Postgres，不连远程）：`pnpm test:migration-ledger`。

顺序依赖写在各文件头部「前置」，不要按文件名序号推断。并行分支撞号的存量（021/030/031/032/053/065/086/088/092/093/095 与 105/108/109）**同号含义可以不同**。099 已在 test 与生产执行完毕；其执行剧本是历史文档，见下方。

### 文本后处理版本（按环境账本核对后逐文件执行）

按顺序、一次一个文件：

1. `20260928_text_postprocess_versions.sql`：`app_core.text_postprocess_versions` 与 `miniapp_text_postprocess_config` 的专用草稿/发布/回滚/放弃事务。
2. `20260928_chat_history_postprocess_version.sql`：`experience.chat_history.postprocess_version`、当前消息视图和开轮 wrapper。必须在第 1 个文件成功之后执行。
3. `20260929_fix_text_postprocess_writer_guard.sql`：将专用 writer guard 改为事务本地设置，修复 PostgREST service role 跨 SECURITY DEFINER 边界时的误拒绝。必须在第 1 个文件成功之后执行。
4. `20260929_grant_text_postprocess_snapshot_insert.sql`：恢复专用发布 RPC owner `postgres` 对版本快照表的最小 `INSERT` 权限；`service_role` 保持只读，直接写仍由既有 trigger 拒绝。必须在第 1 个文件成功之后执行。
5. `20260929_grant_text_postprocess_snapshot_read.sql`：恢复对话开轮 wrapper owner `postgres` 和 Backend `service_role` 对版本快照的最小 `SELECT` 权限；要求两个 wrapper 仍为 `postgres` 所有的 `SECURITY DEFINER` 函数，拒绝未知 owner。必须在第 1、2 个文件成功之后执行。
6. `20260929_fix_text_postprocess_snapshot_fk_lock.sql`：补 owner `postgres` 的 `UPDATE(version)`，满足版本外键的 `SELECT FOR KEY SHARE` 权限检查；撤销 API 角色额外的表/列写权限，恢复 `service_role` 只读。保留 RLS、FK 和 ALWAYS 不可变触发器，无回填。要求第 1、2 个文件和既有授权修复完成；失败事务回滚，提交后采用 forward-fix，不恢复宽泛授权。
7. `20260930_fix_system_instructions_text_value_validation.sql`：恢复 Admin 平台规则模板使用 `text_value`、`value=NULL` 的既有契约，修复后续 validator 包装链把它误送入 JSON-only 守卫的问题。只替换最外层校验函数，不改配置数据、草稿、正式版本、RLS/grant 或富文本快照；迁移内验证合法文本、错误存储列、空值、缺失占位符及既有 VIP 分支。TEST 单文件执行和 Admin 保存/发布回读通过后才能继续 MiniApp 验收；Production 独立审批。
8. `20260930_bind_current_text_postprocess_on_turn_start.sql`：新增发送/重生成 current-postprocess RPC，在既有开轮事务内读取 `runtime_config` 权威指针、校验不可变 artifact 快照并绑定非空版本。保留旧显式 wrapper 的 `NULL=不绑定` 语义；新 Backend 必须在本文件之后发布，RPC 缺失或当前配置非法时不得降级开轮。无 backfill/表重写；TEST 冷启动首发通过后才规划 Production。
9. `20261013_accept_rich_reply_protocol_artifact.sql`：使发布/回滚的 artifact 守卫接受编译器写入的 `rich_reply_protocol` 描述符（版本 1 或 2，含 `enabled`）。不改草稿、正式指针或历史快照；先 TEST 单文件执行并完成一轮规则发布/真实生成验证，再单独审批 Production。

本地 SQL 回归应使用非 superuser 的 `postgres` 执行迁移（具备本地建库/建角色权限），另设隔离实例的 superuser `TEXT_POSTPROCESS_TEST_ADMIN` 执行恶意写入/replica 场景。例如在明确的本地 Unix socket 上运行 `PGHOST=/path/to/local/socket PGUSER=postgres TEXT_POSTPROCESS_TEST_ADMIN=local_test_admin bash packages/shared/migrations/tests/run-text-postprocess-t2.sh`。不要降权或修改共享开发实例已有角色；使用临时隔离实例。runner 覆盖缺失行锁权限、额外授权收敛、迁移重跑、非空/NULL 开轮、重生成、不可变快照、CAS、事务回滚和并发锁。

artifact 修订（2026-09-29，仍未执行远端）：首个文件在版本表新增 `artifact jsonb`，Backend 可终止 Worker 在事务前编译；publish/rollback 显式传 `p_source`、`p_artifact`，快照与当前指针/release/audit/draft 原子绑定。runtime config 不放 artifact。旧本地表通过 `ADD COLUMN IF NOT EXISTS` 与 `NOT VALID` CHECK 保留 NULL 历史；新行必须非 NULL，旧行在 MiniApp unavailable，不读时编译、不回填、不替代版本。历史 UPDATE/DELETE/TRUNCATE 无角色例外，trigger 为 `ENABLE ALWAYS`；恶意最高权限 DDL 仍不属于应用权限防护能力。

专用签名：`admin.publish_text_postprocess(uuid,uuid,text,integer,timestamptz,text,text,jsonb,jsonb)`、`admin.rollback_text_postprocess(uuid,uuid,text,integer,integer,jsonb,jsonb)`；最后两参数是 source/artifact。旧重载删除。SQL 对完整 payload 计算 SHA-256 request identity，source/artifact 不同必须冲突；Backend 重放读 outcome 的明确版本，不重新编译。未知结果仍查询原 request_id。

本地 runner 只接受 Unix socket；覆盖 fresh/replay/CAS/原子性、postgres/service_role/SECURITY DEFINER/replica session、旧无 artifact 表/旧重载、重跑、补丁漂移停止及恢复。TEST 仍须逐文件 preflight/apply/postflight 和业务读写验证；本修订不能证明远端 shape。

不播种规则，不回填旧消息，不改历史 migration。已有引用时不要 DROP 快照或该列。本地协议场景是 `fixtures/text_postprocess_t2_harness.sql` 加 `tests/text_postprocess_t2_scenarios.sql`，只对临时库执行，不能当作远端发布。

## 签到分档 forward-fix（2026-10-26，未部署）

**禁止**再对 TEST/Production 执行 `20261014_checkin_tiered_rewards.sql`：它会用静态白名单整表替换 `admin.is_managed_config_key`，在已有 `reply_style_options` 等草稿时触发 `config_drafts_config_key_check` 23514，并可能收窄图片广场等后续 key。

改用环境专用 safe 文件（单调 OR 包装白名单 + 扩 CHECK + VIP 对象转绝对整数 + `claim_daily_checkin`）：

| 环境                              | 文件                                             | VIP 绝对额默认                                | 说明                                                    |
| --------------------------------- | ------------------------------------------------ | --------------------------------------------- | ------------------------------------------------------- |
| TEST `zoqelpfhurwehlvypryl`       | `20261026_checkin_tiered_rewards_test.sql`       | `150`（可保留已有 number / `fixed_credits`）  | 先 workflow inspect，再单文件 apply；禁止 `force_rerun` |
| Production `wbtsfzozlmurljvglhpn` | `20261026_checkin_tiered_rewards_production.sql` | `90`（2026-10-26 只读确认自 `fixed_credits`） | TEST 成功并验收后再独立审批；禁止套用 TEST 的 150       |

两文件不可交叉执行。前置：`claim_daily_checkin`、VIP validator、`config_drafts/releases` 已存在；已有 `*_before_checkin_tiers` 前置函数会拒绝重跑。成功后 Admin 校验签到三键保存/发布，抽测 VIP/新用户/老用户领取；应用回退保留新 RPC 语义，配置用 Admin 发布调整，勿恢复 object 形 `vip_checkin_bonus_config`。

## 图片广场白名单恢复（2026-10-16，未部署）

`20261016_reconcile_image_plaza_managed_config_keys.sql` 修复平台规则静态白名单覆盖图片广场四个 key 的回归，同时保留现有合法 key、CHECK 表达式、验证状态与 validator 链。前置为 `20261012_image_plaza_v2.sql`；若计划部署 10/13 平台规则、10/14 标签开关迁移，先完成这些文件，再执行本恢复文件，勿倒序覆盖。

1. 在已确认 TEST 中只读核对三个相关 migration 的账本、函数定义/owner/ACL、两表 CHECK/验证状态与表大小；未知 shape 停止。当前 MCP 无 TEST 访问权限，仓库声明不代表实况。
2. 经 `Database Migration` workflow 选择 TEST，单文件 apply 本迁移，不用 SQL Editor 改库。一次性执行，禁止 `force_rerun`；已存在恢复前置函数会拒绝。
3. 内置自检检查四个 key、两表真实 CHECK、未知 key 拒绝、其他 key 行为不变、合法配置通过与非法配置拒绝。锁等待 5 秒/语句 60 秒，失败整笔回滚；不自动重试。锁超时先检查写流量/表容量。
4. 只读复核以下 SQL；在 Admin 保存模型/标签/分享提示草稿并回读，确认保存不更改正式配置；分别验证发布、历史恢复、平台规则/标签功能开关与 viewer 拒写。生产独立审批。

```sql
SELECT key, admin.is_managed_config_key(key) AS allowed
FROM unnest(ARRAY[
  'image_plaza_enabled', 'image_plaza_model_catalog', 'image_plaza_share_tip',
  'image_plaza_tags', 'image_plaza_tags_feature_enabled',
  'system_instructions', 'choice_rules', 'status_rules', 'memory_rules',
  'llm_model_catalog', '__unknown_config_key__'
]) AS keys(key);
-- 前置迁移齐全时合法 key 为 true，未知 key 必须 false。
SELECT conrelid::regclass, conname, convalidated, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conrelid IN ('admin.config_drafts'::regclass, 'admin.config_releases'::regclass)
  AND conname IN ('config_drafts_config_key_check', 'config_releases_config_key_check');
SELECT oid::regprocedure, pg_get_userbyid(proowner) AS owner, proacl,
       pg_get_functiondef(oid)
FROM pg_proc
WHERE pronamespace = 'admin'::regnamespace
  AND proname LIKE 'is_managed_config_key%';
```

无业务行写入/回填，RLS/表 grants 不变。重建已验证 CHECK 可能扫描历史行并持有 ACCESS EXCLUSIVE，低峰执行。提交后采用新 forward-fix 保留兼容范围，勿删历史记录或恢复旧窄白名单；应用回退无需回退此兼容迁移。

## Prisma

```bash
cd packages/backend
npx prisma generate
```

099 之后 `schema.prisma` 的 `schemas` 是 `["app_core", "miniapp_features", "billing"]`。`experience` / `cs_platform` 等无 Prisma model 的域走 `getDomainDb` 或全限定 SQL。

## 历史（不是现行规则）

下列文件已从工作区删除，需要时从 git 取回，并标明那是当时的决策而不是现在的权威：

| 内容                                     | 取回                                                  |
| ---------------------------------------- | ----------------------------------------------------- |
| 八域归属原稿                             | `git show 7541a54^:docs/schema归属地图.md`            |
| 099 执行剧本                             | `git show b4491cd^:docs/schema划分-一阶段执行计划.md` |
| ST 三 schema / DECISIONS 时代的本 README | 本文件改版前的 git 历史                               |

`st_platform` / `st_users` / `st_infra`（088）、`growth`（089）、`miniapp_simulation`（090）已删库。不要按「D014 三 schema」或「Studio + 数字前缀」执行新变更。

### 20261026_first_token_stage_budgets.sql

在20261023首token配置迁移之后，添加nullable兜底阶段时限、客户端实际等待、服务端超时阶段；扩展配置校验、原begin/report函数和invoker分析投影，不回填历史策略，不新增授权。TEST通过后单文件生产执行，再发布Backend/Admin、运营4/2/10配置、Frontend及v2看板。保留列/历史回滚应用，禁止改写旧迁移或releases。验证用`scripts/test-first-token-fallback-local.sh`（隔离本地PG17/PostgREST、reader ACL、身份/账务与v2失败率）。

# 短剧启动分析（2026-10-27，待远端执行）

`20261027_drama_playback_observability.sql` 仅新增 miniapp_analytics 的观察表、原子合并RPC、只读事实view、reader授权及初始关闭的有界清理job。无业务外键/写入，service_role写、浏览器角色无权限，Grafana只读；摘要14天/明细7天。先用 `bash scripts/test-drama-observability-local.sh` 验证本地PG17，再独立核对TEST/生产shape，通过Database Migration单文件流程执行。Backend开关默认false，迁移后才启用；回退关闭开关/清理job、撤reader，保留表，无业务数据恢复。详见 [发布与验收](../grafana/drama-playback-runbook.md)，源码不代表已迁移。

## 短剧生产 cron 权限 forward-fix

原 `20261027_drama_playback_observability.sql` 的production事务在直接UPDATE cron.job时被Supabase托管权限拒绝并回滚，源文件/失败认领不改写。新安装或恢复改为单独执行自包含 `20261027_drama_playback_observability_forward_fix.sql`，只将cron关闭动作替换为官方cron.alter_job；本功能对象/权限/数据策略不变。执行前确认对象回滚、目标函数存在且迁移角色可执行；job保持inactive。

## 签到自然日更新（2026-10-30，本地验证，远端未执行）

`20261030_checkin_calendar_day.sql` 仅替换 `miniapp_features.claim_daily_checkin(uuid)` 的时间表达式，保留当前奖励配置、owner/ACL、事务和唯一入账出口。按北京时间每天00:00恢复资格，旧记录按日期自然兼容，无回填。CRLF规范化；旧锚点不是恰好一处则全事务拒绝，完整重放无操作；锁5s/语句30s。

TEST先经Database Migration workflow逐文件执行、验证，再经授权生产迁移 → Backend → Frontend。隔离回归：`bash scripts/test-vip-billing-migrations.sh`。恢复用受审阅forward-fix同步RPC/Backend回滚动24h，已领余额/流水保留。不可重跑旧分档迁移，以免覆盖运营已发布数额。

### 20261102_chat_message_overrides.sql（本地候选，未远端执行）

experience 域增加会话局部消息覆盖，`change_chat_message` 仅允许所属会话最近十轮，用户/角色消息独立编辑或软删除，版本比较与会话锁防覆盖；不会新增生成/扣费事实。修改 `session_chat_history` 作为显示/入模的一致投影，新分支冻结覆盖，旧分支保持独立。删除不重排轮号，已删除用户输入不能重生成。已有窗口 A/B 不变。
先运行既有隔离 PG17 分支脚本验证权限、幂等、并发、分支、删除、计费事实不变；后续按单文件 TEST -> production migration -> Backend -> Frontend 发布。停用入口可止写，但不得回滚成旧投影导致已删除内容重新显示；保留覆盖表并 forward-fix。线上迁移与真实供应商缓存命中尚未验证。

### 20261102_lobby_quality_rotation.sql（本地候选，未远端执行）

新增miniapp_features个人推荐批次和角色曝光摘要，RLS开启、撤销浏览器访问、service_role受控CRUD；角色评分扩展qualified-v1可信历史，绝不回填旧评分。增量包装运营validator、保留owner/ACL/grant option/既有校验，重复执行不覆盖后续包装。无现有业务行重写或正式配置变更。

顺序：先隔离PG17验证（`pnpm test:lobby-ranking`），未来通过既有workflow先TEST单文件，再独立批准Production；应用发布后直接全量轮换，核验qualified-v1评分刷新；新证据未就绪时沿用旧排序。缺迁移不得发布新job。出现失败回退推荐消费者，保留表/可信历史，不自动DROP或清理用户状态。20s语句/3s锁预算，远端运行前另核前置shape和表锁预算；本地通过不等于远端已执行。

### VIP 混合奖励（2026-11-05）

`20261105_vip_mixed_rewards.sql` 先经测试环境再生产执行，随后发布应用，最后通过运营 CLI 发布混合签到与开卡赠礼配置。旧签到数字及旧订单继续兼容；开卡奖励使用订单两钱包快照，同事务入账且不增加实付收入。回退先恢复旧配置，保留混合发放支持处理在途订单。详见 `.trellis/tasks/11-05-vip-mixed-rewards/`。

## 2026-11-19 支付自动查单停查策略（本地候选）

`20261119_payment_reconcile_stop_policy.sql`：只在 J 表 `billing.payment_reconcile_jobs` 增 `unpaid_confirmations`（0..3）及 `last_unpaid_claim_at`。原 claim ABI 不变，DB 强制最多创建后 8 小时，并排除三次到期后明确未付任务；新 service_role-only RPC `record_payment_reconcile_unpaid(text,timestamptz)` 校验当前领取并防重。超龄只清理任务，停查不删订单、不修改支付或资金事实。历史回填只扫描当前 8 小时内任务的到期后自动 gateway/unpaid 事件，每单最多三条；失败、主动查询和到期前事件不计。

验证：扩展 `bash scripts/test-db-reorg-p4a-migration.sh`，在隔离 PostgreSQL 17 非超级用户运行，包括前后 shape、重放、旧领取、双会话计数、回调交错、ACL、claim 回退/前向恢复；本次在 Windows TEMP 原生 PG17 用同一 fixture/断言替换 Docker 传输执行通过，无远端业务数据。

发布：明确 TEST 目标并检查历史 p4a/record RPC/contract 已执行，暂停并排空两个自动任务，记录 jobs 规模、列/约束/函数签名/ACL/RLS、ops 按 order_id 索引及回填候选；逐文件执行本迁移后核对计数、权限和一次 claim。锁 5 秒/语句 30 秒超限停止；提交未知先核对迁移账本，不自动重跑。TEST 回归正常/待付/第三次/重启/双任务/8 小时/晚付通知与主动查询，再审批生产迁移；DB 先于两个新任务版本。线上 migration/部署尚未执行。

恢复：保留新增列、约束、RPC 和订单事实；仅从 `20261118_db_reorg_p4a_payment_reconcile_jobs.sql` 提取原 `CREATE OR REPLACE FUNCTION billing.claim_payment_reconcile_jobs` 函数体（不可重跑整份历史迁移），同时回退应用 8 小时守卫/停查逻辑。保留原 service ACL。若需恢复被超龄清理的任务，另审仅针对目标窗口、未入账 EP 订单的有界重建；不改订单/钱包/履约、不删停查计数。回退后仍须核对并发、晚付与告警事实。
