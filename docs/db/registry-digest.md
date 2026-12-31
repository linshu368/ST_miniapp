# 数据库登记精简版

由 `registry.yaml` 生成，只用来找表，不要手改。改了登记后跑 `node scripts/db-registry.mjs digest`。

找到相关的表以后，用 `node scripts/db-registry.mjs show <表名或 schema> …` 看完整登记，里面有谁来写、能不能加列、jsonb 允许哪些键。拿不准就多看几张：同一个 schema 的、同一个函数一起写的、命令末尾列出的"还提到它"的。碰钱的把 `billing` 整个看一遍。

性质：E 实体，S 状态，M 钱，J 任务，O 观测，C 配置，D 派生。没写用途的，看表名或查完整登记。

## auth

Supabase Auth 平台主体与受保护认证来源

- `users` E【别处拥有，不改】：仅登记本项目新增受保护来源键 product_realm=web，其他平台键不受此清单限制

## app_core

用户身份与资料、偏好、角色卡、全局运行配置

- `email_identities` E：邮箱 Auth subject 映射独立业务 UUID，随账号保留
- `auth_sessions` S：产品 Cookie 仅存 SHA256
- `guest_identities` S：Web 游客先聊；选「先以游客身份聊聊」时由 app_core.issue_guest_session 建 users 行+ 本行 + gu…
- `email_credential_states` S：subject 级密码恢复版本和互斥，随账号保留
- `auth_login_states` S：OIDC 浏览器绑定和 PKCE 密文，五分钟有效、终态保留一天
- `users` E：身份与资料；TG 建号走 app_core.ensure_user
- `user_preferences` S：用户级生成与语音偏好；回复风格、三个指令槽开关只经各自 RPC 原子更新
- `user_advanced_chat_preferences` S：玩家对所有高级卡对话生效的模型参数，每人最多一行
- `user_personas` E：用户的主角人设库；写只经 rpc:app_core.save_user_persona / delete_user_persona / pr…
- `user_character_preferences` S：用户 × 角色卡：补充设定+ 人设选择+ 玩家改过的状态栏 status_bar_detail+ 玩家对记忆栏的要求 memory_requ…
- `user_prose_presets` E：文风偏好多套；每人最多 10 套、至多一套生效
- `character_continuations` E：续章：玩家把聊满 40 轮的会话发布成一张卡，characters 同主键旁表，标题/简介/封面在 characters 行
- `user_reply_styles` E：用户自己加的回复风格标签
- `characters` E：只存卡内容；status_bar_detail = 卡上的状态栏：创作卡发布/审核通过时写入，运营给存量卡批量写入走 rpc:app_cor…
- `character_listings` S：每卡一行，插卡触发器建行
- `character_versions` E：不可变卡内容版本；会话按版本绑定
- `advanced_card_drafts` S：高级创作的当前草稿，一张卡一行
- `advanced_card_versions` E：高级卡的不可变内容，与 character_versions 一对一
- `card_mods` E：大世界卡的可选 MOD，一个一行
- `card_mod_versions` E：MOD 每次发布的不可变内容，外加列表排序筛选用的字数、条数
- `character_cover_assets` E：创作者私有封面资产；thumb_storage_path 存静态 360x480 WebP 缩略图路径
- `character_creations` S：作者草稿与审核状态；发布 CAS 同事务写 characters/versions，故留在 app_core
- `character_access_grants` S
- `novels` E：离线导入的上架小说元数据
- `novel_chapters` E：正文一章一行，每章 1–10000 字
- `runtime_config` C：key 规则见 CONTRACT §3.4
- `text_postprocess_versions` C

## experience

对话内容、交付状态、语音与附图产物、长期记忆

- `chat_sessions` E：message_count / last_message_at / last_message_preview 为 D 列，由触发器维护
- `creator_test_sessions` S：试聊会话的卡内容快照，「接着聊」原地覆盖，随会话级联删除
- `chat_history` E：计费只存 llm_charge_id
- `chat_generation_requests` S：名字像观测，实为交付状态与计费依据
- `chat_generation_attempts` S：上游调用身份+ 畅聊模型评估读的三个耗时
- `chat_message_audio` E【迁移中，不加列】
- `chat_reply_images` E：对话页画图，每画一次一行，追加写，旧图不删
- `user_chat_stats` D：读用 experience.user_total_round
- `continuation_snapshots` E：续章发布那一刻的长期记忆、状态栏、记忆栏，不可变，名字已换成 {{user}}
- `continuation_snapshot_turns` E：续章快照原文，记忆压缩点之后的轮次，不可变，随快照删除
- `continuation_seed_sessions` S：接手时给接手者建的隐藏种子会话，可见会话是它的普通分支
- `advanced_chat_settings` S：高级卡对话里玩家给这段对话做的设置，最多一行
- `advanced_chat_world_books` S：玩家给一段大世界卡对话单独加的世界书，最多一行，没有行 = 没加
- `advanced_chat_mod_choices` S：一段大世界卡对话里 MOD 九项内容各用谁的，最多一行，没有行 = 默认规则
- `card_mod_enables` S：MOD 启用在哪，有行就是启用
- `user_card_mods` S：玩家用过的、别人做的 MOD
- `chat_branch_turns` S
- `chat_folders` E
- `chat_history_display_metadata` E：每轮的 request_id 与首轮开场白
- `chat_message_likes` S
- `chat_message_overrides` S
- `chat_reply_feedback` E
- `story_memories` D
- `chat_status_snapshots` D：状态面板每次更新的结果，锚在当前路径的轮次版本上
- `chat_memory_snapshots` D：记忆栏每次有变化的检查结果，整份记忆快照 ≤4000 字，键以 shared MemoryBarStateSchema 为准
- `story_memory_jobs` J：任务表样板

## media_plaza

图片广场

- `video_quotes` M【迁移中，不加列】：视频生成的报价；用户 11-19：视频生成计费并入 billing.usage_charges
- `video_attempts` E【迁移中，不加列】：混合 J/M：钱字段与租约在 6b-4 拆
- `video_artifacts` E：Stream UID/稳定链接与产物同生命周期
- `video_delivery_jobs` J【还没建】：唯一attempt交付、TUS会话/源hash/租约/退避
- `image_plaza_attempts` E【迁移中，不加列】
- `image_plaza_quotes` M【迁移中，不加列】
- `image_plaza_jobs` J【还没建】
- `image_plaza_conversations` E
- `image_plaza_messages` E：content 共享存储上限5000的前向迁移为本地候选，视频请求5000/图片请求2000
- `image_plaza_artifacts` E：图片广场产物原图元数据；thumb_storage_path 存静态 <=720w WebP 列表缩略图路径
- `image_plaza_reference_assets` E
- `image_plaza_works` E：like_count 为 D 列，只由 image_plaza_likes 决定
- `image_plaza_likes` S
- `image_plaza_feed_scores` D【还没建】：可重建的图片视频模型均衡排名

## billing

钱

- `payment_orders` M：4a 起只留订单与履约事实：对账调度在 payment_reconcile_jobs
- `payment_reconcile_jobs` J：每张可对账订单一行；20261214_payment_order_creating_and_4h_reconcile.sql调整为：仅 pe…
- `usage_charges` M：一次可计费动作一行，生命周期 quoted → reserved → charged / free / failed / waived / …
- `user_wallets` M：余额是流水的投影；first_paid_at / last_paid_at / total_paid_amount 是同事务维护的 D 列
- `wallet_ledger` M：creator_reward_delta 记录本笔流水对 user_wallets.creator_reward_credits 的有符号变…
- `wallet_refunds` M
- `vip_memberships` M
- `vip_purchase_grants` M
- `feature_free_trials` M
- `image_plaza_share_rewards` M：每次首发分享同一事务写一条，"已完成首发分享"即该用户有记录
- `bio_link_rewards` M：TG 简介挂链接每日奖励，一人一个北京日期一行
- `character_creator_rewards` M：excluded_reward_credits 记录本轮玩家实扣 charged_amount 中因来自作者分成池而被剔除的星尘数，rewa…
- `character_creator_reward_balances` M
- `continuation_share_rewards` M：续章分享者 15% 奖励，一笔文字扣费一行
- `wish_bounties` M：心愿悬赏托管，一条有悬赏的心愿一行
- `wish_bounty_awards` M：心愿悬赏发放，一张卡分到的悬赏一行，对应一条 wallet_ledger

## features

随功能上下线的产品状态

- `user_marks` S：(user_id, mark_key) 主键，mark_key = <功能>.<事件>，新标记不改表、在 USER_MARK_KEYS 登记
- `bio_link_states` S：TG 简介挂链接状态，仅记录已挂过链接用户的最新状态与最近检测北京日期，供每日后台巡检筛选与增长弹窗屏蔽
- `free_zone_models` S：上下架由运营手动操作，或连续拒单自动下架
- `character_comments` E
- `character_comment_reports` E
- `character_favorites` S
- `character_likes` S
- `novel_likes` S：小说喜欢 = 收藏；喜欢数 = novels.source_star_count + 本表计数
- `novel_reading_progress` S：每人每书最新阅读位置，最后写入为准
- `character_wishes` E：is_anonymous 发布时选匿名/署名
- `character_wish_supports` S
- `character_wish_responses` S：review_comment_id soft ref → features.character_comments，悬赏分配时许愿人的公开评价
- `lobby_ranking_scores` D：2026-12-10 升级 qualified-v2：纯老用户证据、45d 半衰期 + 跨公开版本 ×0.5、冻结物理锚点 20% 吸睛 /…
- `lobby_quality_weekly_snapshots` D：按上海自然周记录角色质量分 v2 快照与全历史累计老用户证据数 cumulative_vet_evidence，供周度连续两周低分淘汰候选核…
- `lobby_board_scores` D：大厅日榜、周榜、月榜的排序分，只存上榜的卡，每 3 小时整份重算
- `character_deep_experience_stats` D：30分钟切session、超过20轮计一次，供角色社交RPC追加到like_count
- `lobby_ranking_refresh_state` S：单行刷新水位
- `lobby_recommendations` D
- `lobby_exposures` S
- `daily_checkins` E：发放的星尘只在 billing.wallet_ledger
- `notifications` E
- `notification_reads` S
- `feedback_campaigns` E：定向反馈问卷配置与状态；发布后冻结文案、字数、奖励、投放端与名单，仅允许改 name/ends_at
- `feedback_campaign_deliveries` S：问卷×账号投递状态机，按账号跨端去重
- `feedback_campaign_responses` E：玩家文字回复与 wallet_ledger_id 引用
- `community_reward_claims` E：一人一群一行；2026-12-02 起入群奖励发免费畅聊，之前的行是星尘奖励
- `free_chat_grants` E：免费畅聊延长，一次一行；2026-12-03 起运营手动延长，2026-12-10 起拉新奖励也写
- `bot_pm_permissions` S：Telegram 私信可触达状态
- `bot_silence_recall_deliveries` S：阶段 3 Bot 沉默召回实验发送与对照保留记录，(experiment_key
- `vip_renewal_dm_deliveries` S：VIP 临期续费 TG 私信占坑与结果，主键 (user_id, valid_until, kind) 先占坑再发
- `community_reward_exclusions` S
- `community_update_receipts` J：webhook 收件箱与幂等

## traffic

渠道、入口、邀请、用户归因

- `user_attributions` E
- `botlinks` E：投放成本列 purchase_amount / procurement_days
- `traffic_clicks` D
- `invite_codes` E
- `invite_relations` E
- `invite_reward_logs` E：2026-12-10 前发星尘

## admin

运营平台过程

- `admin_users` E
- `audit_logs` E：运营审计属运营平台自身，不进 ops
- `config_drafts` C
- `config_releases` C
- `character_layout_drafts` C
- `character_layout_releases` C
- `character_layout_state` C
- `environment_config` C
- `managed_config_keys` C：运营托管 key 登记；config_drafts/config_releases 外键引用
- `validate_llm_relay_provider_config` C：Pure relay policy shape validator; shared schema and managed key regis…
- `validate_managed_config_value` C：函数而非表；20261211 起改为不含任何 key 名的通用分发：读 admin.managed_config_keys 的 value_…

## analytics

看数视图与离线汇总；Grafana/指标读者唯一入口

- `core_daily` D：cron core_daily_recent_30m 刷今天、core_daily_yesterday_close 刷昨天
- `chat_turn_costs` D：每次聊天调用一行的业务成本 = 这一轮全部上游调用之和，拆成首发交付 / 首发落败与取消 / 兜底 / 重写，另记待补 / 补不到 / 估算
- `creator_polish_run_costs` D：Grafana 读：角色卡润色每次一行，target、primary_model、各路调用数、总成本与首发 / 兜底拆分、待补 / 查不到 …
- `bio_link_daily` D：Grafana 读：北京日 × 当日产出人数与星尘、新绑定人数、3 轮/首付奖励次数、送出畅聊天数、当日实际领取人数与星尘
- `payment_order_ops` D：Grafana 支付运维看板 st-payment-ops：每笔订单一行，含注册来源端 origin_surface、下单来源端 clien…
- `payment_event_latency` D：Grafana 支付运维：仅 duration_ms 非空的支付事件，供耗时走势
- `usage_time_buckets` D：Grafana 读：每用户 × 2 小时格 × 板块一行，带中文板块名
- `usage_time_user_days` D：Grafana 读：每用户每北京日一行，is_veteran、is_payer
- `experiment_assignments` E：通用增长 A/B 实验的用户分组冻结表
- `lobby_elimination_candidates` D：角色卡周度半自动淘汰候选只读视图：对当前公开可见且已算 qualified-v2 的卡，标记连续两个上海自然周满足 n_eff>=8、P(s…

## ops

工程观测（上游调用明细、测速、事件、告警）

- `llm_calls` O：每次上游调用一行；代表 attempt 的那一路 id = attempt_id = experience.chat_generation_…
- `llm_cost_jobs` J：上游成本与用量的事后补查任务，每次调用一行
- `chat_prompt_snapshots` O：每轮发给模型的 messages，开发与产品排查用
- `usage_time_observations` O：前台有效使用时长，用户 × 2 小时格× 板块的秒数，单格封顶 7200
- `payment_events` O：event_key 去重
- `alert_incidents` O
- `alert_delivery_jobs` J：告警投递 outbox
- `free_zone_events` O

## cs_feed

给客服仓库读的只读视图

- `user_identities` D：客服对话列表/回访/告警用
- `user_profiles` D：客服资料卡；输出列与客服 users.ts profileSelect 一致，内部拆表时只改定义

## drama_archive

- `drama_likes` S【冻结，不加列】
- `drama_comments` E【冻结，不加列】

## 已删除或待删除，不要再用

- `app_core.miniapp_user_settings`
- `experience.chat_message_images`
- `billing.llm_usage_charges`
- `billing.llm_usage_charge_dedup`
- `traffic.app_entry_facts`
- `analytics.chat_model_prices_hourly`
- `analytics.drama_survey_responses`
- `ops.chat_prompt_observations`
