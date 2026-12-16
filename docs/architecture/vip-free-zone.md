# VIP 会员与畅聊

> 本文只写现状，是 [架构说明](../ARCHITECTURE.md) 的业务细节部分；改到这块时再读。历史做法查 git 历史。

## VIP 会员、策略与到期提醒

资格真相在 `billing.vip_memberships`。`GET /api/vip/status` 与 `POST /api/vip/entry-viewed` 由 `routes/vip.ts` 提供；`active` 只比较服务端 `valid_until` 与当前时间。`benefits` 把已发布折扣、非 VIP 新用户签到档（对比用）和 VIP 签到绝对额给未开通用户展示，缺字段时前端不补数字。一次性角标由 `entry-viewed` 在服务端记住。

商品、生成折扣、VIP 签到绝对额和媒体免费上限都在 Admin「VIP策略」里草稿/发布，经 `platform/runtime-config.ts` 读取。配置键是 `vip_purchase_enabled`、`vip_reminders_enabled`、`vip_plans_config`、`vip_text_discount_rate`、`vip_checkin_bonus_config`、`feature_free_trial_limits`；键名因兼容保留，但折扣同时适用于文本、语音与图片付费生成。非 VIP 签到分档由通用配置 `miniapp_checkin_new_user_credits`（注册≤14 天）与 `miniapp_checkin_veteran_credits`（注册>14 天）控制；遗留键 `miniapp_daily_checkin_bonus_credits` 保留可编辑但发奖不再读取。代码损坏回退是周卡 100 分 / 7 天、月卡 200 分 / 31 天 / 3000 专项星尘、折扣 0.95、VIP 签到绝对额 150、语音和初级图片各 3 次。周卡赠送固定为 0。已创建订单、已受理生成和已领取签到继续用各自快照。

支付仍走现有入账路径，进入 `complete_payment_order`。VIP 订单履约延长会员并按商品快照发放专项星尘；同一订单重复确认只履约一次。购买开关关闭时不能新建 VIP 订单，已履约会员继续有效。

到期提醒脚本是 `packages/backend/src/scripts/send-vip-expiry-reminders.ts`。`--dry-run` 只计数。`--write` 还要求已发布 `vip_reminders_enabled` 恰好为 true。窗口是 Asia/Shanghai 的到期当天和提前 3 天，同一周期不重复插入。Railway development 的 `stminiapp-vip-reminder-cron` 以 `--write` 运行；production IaC 不声明该 Cron。消息详情是 `GET /api/notifications/:id`；`POST /api/notifications/read` 必须带具体 id，只提交 scope 会 400。历史通知正文不因续费改写。

签到按北京时间每天 00:00 恢复（`next_claim_at` 由 shared `getNextDailyCheckinAt` 计算），奖励分档与发放事务在签到 RPC 内。VIP 开卡奖励使用订单快照，同事务入账，不增加实付收入。

## 畅聊（免费模型）

**畅聊按身份开放（2026-11-17）**：`free_zone_config.access`（默认关）打开后，福利期之外畅聊只对三类人开放（北京时间）：`trial_since` 之后注册的新用户注册起 `trial_hours` 小时；有效会员最近一次开通/续费（`billing.vip_purchase_grants.granted_at`）起 `vip_welcome_days` 天；有效会员每周 `vip_weekly` 窗口（默认周四 12:00 起 15 小时）。判定是纯函数 `features/free-zone/access.ts`，用户事实由 `access-facts.ts` 惰性读取（注册时间、最近开通），读失败临时放行并打 `free_zone.access_facts_failed`。对用户关闭时沿用原替换逻辑：选着免费模型的直接换成付费默认模型照常生成计费；前端在「免费 → 付费」那一轮前加分隔线（按 `ChatMessage.credits_per_turn` 推导，即已有的 `chat_history.deduction_rate`，0 为免费轮；切换原因不落库）。VIP 增长弹窗改为跟着畅聊走：试用/会员期间不弹，试用或福利期刚结束 → 被切到付费的下一轮后弹一次，会员畅聊日 → 非会员打开即弹；频次见 `access.prompt`（默认间隔 3 天、每 3 次停 30 天），仍复用 `record_growth_prompt_event` 的 `prompt='vip'` 记录。原「累计 50 轮」触发已去掉。

**进群送畅聊（2026-12-02）**：官方社群入群奖励从 500 星尘改为 `access.community_days`（默认 3）天免费畅聊，`access` 打开时才生效。发放走 `features.grant_community_join_free_chat`（不碰钱包），起止落在 `features.community_reward_claims.free_chat_starts_at/ends_at`；起点 = `max(now, 此刻已开放且首尾相接的畅聊到期时间)`（体验、开通礼、福利期、畅聊日都算），由后端 `freeZoneCoveredUntil` 算好传入，所以体验期内进群不会吞掉体验。开通礼也顺延：在体验或进群畅聊期间开通，5 天从它们结束后开始（按开通时间之前已领的进群畅聊算）。access 判定把进群畅聊当作一段 `via='community'`；畅聊期间不弹 VIP，结束后弹一次 `community_ended`。进群弹窗除了 13 轮，新人体验刚结束（非会员、栏目已关）再弹一次 `context='trial_ended'`，不占 13 轮的 2 次额度。

**运营手动延长畅聊（2026-12-03）**：运营 CLI `pnpm -s admin free-zone extend <用户 UUID 或 Telegram ID> --hours N [--reason ...]` 给某个用户延长 N 小时（1–720），接在此刻已有畅聊（体验、进群、开通礼、畅聊日、福利期、之前的手动延长）首尾相接的到期时间之后，此刻没有就从现在起。落在 `features.free_chat_grants`（一次一行：起止、小时数、操作人、原因；函数 `grant_free_chat_manual` 只授 service_role），判定里是 `via='manual'` 段，需 `access.enabled` 才生效；接口 `POST /api/admin/free-zone/extend`（`dry_run` 只算不写，CLI 先用它给运营看差异）。写入不幂等，再执行一次再加一段。

**畅聊候选派单方式（2026-11-26）**：候选的 `route_objective`（运营平台线上状态表「派单」列）留空时，首发走统一的 Surplus 头（reliability、价格带 100%，从最便宜的卖家起算）；设了 latency（首字优先）或 reliability，首发按它排序，并把价格带放到 `FREE_ZONE_WIDE_TOLERANCE_PCT`（10000%，Surplus 服务端会截到允许的上限），让折扣底线以上的卖家都参与排序；价格上限仍由这个候选的 `X-Min-Discount` 把关，钉住的供应商白名单不变。实现：`surplus-route.ts` 的 `freeZonePrimaryRoute`。

**畅聊上下架与保上（2026-11-24 / 11-26）**：候选模型只由运营手动上架（固定一家 Surplus 供应商）或手动下架；真实请求连续被 Surplus 拒单（≥10 次且首尾 ≥10 分钟，`features/free-zone/unroutable-guard.ts`）自动下架。运营「保上」（`features.free_zone_models.pinned`，`POST /api/admin/free-zone/pin`，CLI `free-zone pin`）的模型在架期间不自动下架，连续拒单只记 `free_zone.unroutable_skipped`（`skip_reason=pinned`），这些轮次由兜底交付；手动下架同时取消保上。

**畅聊专用兜底（2026-11-26）**：`free_zone_config.fallback` 配了就给畅聊候选池轮次的首字兜底和出字后擦掉重写都改走 Surplus（模型目录「免费畅聊」板块的模型不用它，一律走付费档位兜底，2026-12-03；该板块也允许放 Surplus 模型，按「模型供应商路由」规则派单，和付费档一致）（默认 `deepseek-v4.1-flash-1017`），和模型目录里付费档位的兜底（OpenRouter）分开；留空沿用付费档位兜底。兜底按 `route_objective`（默认 latency）和 `price_tolerance_pct`（默认 1000）派单，`preferred_provider`（默认 mistral）、`backup_provider`（默认空）依次排在前面，只排序（`provider_order`）不限定；`min_discount_pct`（默认空，2026-12-11）设了就先带 `X-Min-Discount` 发，挡住涨价的卖家，被拒单（404 / 503）再去掉底线和点名、便宜的先上重发一次（`surplus-route.ts` 的 `sendWithSurplusFloor`，日志 `llm.surplus_floor.relaxed`），原价也兜；状态栏、写卡助手的兜底和记忆栏首发（与兜底同模型时）用同一条底线，`screening.blocked_providers` 随请求屏蔽（2026-12-16 起畅聊候选首发和记忆栏首发也读同一份，之前只有兜底读）；不计连续拒单、没有上下架。实现：`features/generation/surplus-route.ts` 生成首发 / 兜底各自的 Surplus 路由参数，建轮次冻结的兜底模型名允许 Surplus 写法（`begin_chat_generation_observation`，20261126\_…_begin 迁移；之前只认带斜杠的 OpenRouter 写法，11-26 首次打开时整段畅聊轮次建轮次失败约 8 分钟），兜底 attempt 用四参 `experience.prepare_chat_generation_fallback`（20261126 迁移），交付函数只在首发赢时写每轮那一行 Surplus 调用记录；Surplus 兜底和重写不代表 attempt（`ops.llm_calls.attempt_id` 为空），成本由 `call-costs` 按请求号查 Surplus 请求记录（`surplus-call-costs.ts`）；Surplus 兜底落败（首发后来先出字）不带落败片段，否则 `observe_chat_generation_attempt` 会以兜底身份再插一行代表 attempt 的 Surplus 台账、撞每轮唯一索引 `llm_calls_surplus_attempt_turn_idx`，整条观测回滚（11-26 打开后每小时约 7 次）。**所有 Surplus 请求**在 `upstream.forwardToUpstream` 统一带 `providers_blocked`，永远屏蔽阿里 `dashscope-cn`（`SURPLUS_ALWAYS_BLOCKED_PROVIDERS`）。
