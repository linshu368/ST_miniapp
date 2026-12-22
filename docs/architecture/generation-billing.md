# 生成与计费

> 本文只写现状，是 [架构说明](../ARCHITECTURE.md) 的业务细节部分；改到这块时再读。历史做法查 git 历史。

**星尘只有一种**：2026-12-09 起赠送一律进通用星尘（`main_credits`），旧专项星尘已全部并入通用（流水类型 `bonus_merge`），`bonus_credits` 恒为 0。下文和代码里残留的「专项」「先扣 main 再扣 bonus」只是兼容路径。

## `features/generation` 目录与文件分工

根目录保留聊天轮次主管道与对外统一入口 `index.ts`，其余模块按职责归入 5 个子目录：`billing/`（预检、结算、补偿、回捞）、`providers/`（OpenRouter / Surplus / Venice / Relay 传输与元数据）、`costs/`（`ops.llm_calls` 台账与成本补查）、`alerts/`（供应商余额监控与告警）、`tasks/`（写卡润色/审核、状态栏、记忆压缩、广场翻译与打标等辅助任务）。

| 文件                               | 职责                                                                                                                                                                                                            |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `resolve-model.ts`                 | 权威模型解析：用户 `selected_model_id` → 模型目录 → `ResolvedModel`                                                                                                                                             |
| `billing/precheck.ts`              | 定档扣费额与计费快照、余额预检（402 判定，不构造响应）                                                                                                                                                          |
| `upstream.ts`                      | 上游转发原语 + SSE tap（逐字节透传、抓 `generation_id` / `finish_reason`、判 `[DONE]`）                                                                                                                         |
| `prompt-caching.ts`                | Anthropic `cache_control` 断点注入（system + 窗口内历史最后一条，不打本轮输入）                                                                                                                                 |
| `execute.ts`                       | `GenerationService`：把上面串成一条出口，供对话链路直调                                                                                                                                                         |
| `billing/apply-charge.ts`          | settle / sync-job 共用的定档扣费拼装：闸门标签 → `charge_llm_usage`（不回写 `chat_history`）。已 charged / free 的行可重入：RPC 幂等                                                                            |
| `billing/settle.ts`                | 先落请求时定价快照 → 补用量元数据 → `applyLlmCharge` → 回写计费列与 `llm_billing_settled_at`；fire-and-forget。成功结算后顺带调拉新 3 轮奖励（`features/growth/invite-rewards.ts`，送邀请人畅聊，失败只打日志） |
| `billing/sync-job.ts`              | 计费的第二条到达路径：30 秒轮询回捞 24h 内用量元数据不全**或结算未完成**的行。无 charge 行按快照补建；定档 pending / charged / free 都走 `applyLlmCharge`（历史 usage 对账仍走 `reconcileLlmUsage`）            |
| `providers/openrouter-metadata.ts` | OpenRouter 用量统计（`/generation?id=`）的唯一读取与字段映射入口，settle / sync-job 共用                                                                                                                        |
| `providers/venice-metadata.ts`     | Venice chat completion 终态 usage/token/时延映射与目录价格成本估算                                                                                                                                              |

`billing/settle.ts` 是 fire-and-forget 的：它第一步要等 OpenRouter 的异步用量统计（约 1.5 秒起），挂在请求里会让用户在回复已经流完之后继续等。它与请求内同步的 `finalizeTurn` 写同一行 `chat_history` 的**不同列**，列归属见 `ConversationHistoryRepository` 头注释，因此谁先落地都不会互相覆盖。

## 上游平台与调用明细

**上游平台**：OpenRouter、Venice、Surplus Intelligence、Packy、OneXModel 等经 provider registry / runtime / directory 统一接入 generation 出口，调用台账统一记 `ops.llm_calls`，成本补查走 `ops.llm_cost_jobs`。凭据只在 Backend；OneXModel 变量统一为 `ONEXM_*`。接入方法见 [中转平台接入](../relay-providers.md) 与 [Surplus 调用规范](../../.trellis/spec/backend/app/surplusintelligence-calls.md)。

OpenRouter 的原始调用元数据写入 `experience.openrouter_chat_history`，通过唯一 `chat_history_id` 与主表一对一关联，父行删除时级联删除。获取 generation ID 后幂等建占位；结算和 24 小时回捞使用同一 mapper，并统一消费厂商原名：`provider_name`、`finish_reason`、`usage`、可选 `usage_cache`、四个 `native_tokens_*`、`latency`、`generation_time`、`model`。保留 `llm_generation_id` 与经过内容过滤的 `llm_generation_data`。计费函数单独返回金额/结算结果，主表仓储显式接收这些结果；上游 `finish_reason` 与主表业务 `llm_finish_reason` 各有归属，取消/超时优先。Venice 的字段映射与专表保持原有结构。

Surplus Intelligence 新增 `experience.surplusintelligence_chat_history`。实际非正文参数先冻结；响应按 body/stream/headers/request_record 保存厂商原名和受控嵌套字段，capture记录版本、完整性与排除/超限诊断，最大128KiB。ID与参数冲突拒绝，request ID不从generation ID猜测。Surplus输掉首字竞争时保留调用明细，OR胜者可有自己的明细；交付与固定档位结算只认原轮次和胜者快照。元数据恢复复用30秒调度的24h/50行窗口和每轮最多9次供应商读取预算，并发有界，不阻塞原计费恢复。新migration前向补齐catalog/provider CHECK及交付分支，不改历史迁移。接口与失败矩阵见 [Surplus调用规范](../../.trellis/spec/backend/app/surplusintelligence-calls.md)。

回捞五路独立各限 50/24h/DB 5s：两个 provider 的未结算、无调用身份、OpenRouter 缺 metadata、超时 streaming；按 parent 去重，单源/单行失败隔离。metadata 完整但账/额度未结可直接用专表已存事实恢复；缺 OpenRouter key 不停 Venice。无 ID 且成功但原因不足的记录停止自动推断，已确定失败按原 charge_id 收口；重启超时沿既有终态/额度恢复。

## 计费要点

**余额与预留**：付费轮的权威准入在开轮登记事务里完成，`billing.usage_charges` 保存本轮预留；统一扣款消费自己的预留，不动其他预留。余额不足由扣费 RPC 原子记为永久失败、实扣 0，统一返回 `insufficient_balance`（HTTP 402），充值后不追扣、不重开。缺钱包按 0 余额拒绝，预检不初始化钱包。

计费要点：

- 定档扣费（`billing_mode: 'fixed_tier'`，配置在 `runtime_config.llm_pricing_config`；模型目录不再有展示价、markup 与免费模型标记，免费聊天只走畅聊）。
- 实扣走 RPC `billing.charge_llm_usage`，幂等键是 `charge_id`。
- **finish_reason 计费闸门（081/082）**：固定档只有 `status=success`、`finish_reason='stop'` 且存在可见正文的自然收尾才扣星尘；finish_reason 未到时挂 `pending` 等 sync-job 回捞后结算；空回复、截断（length）、系统中断和上游错误不扣费；显式用户主动停止是受控例外，按持久化原价与权益结算。消费明细仍带 `reply_outcome`（complete / incomplete / empty）体验口径标签。
- **VIP 生成折扣与钱包分配**：有效会员的文本、语音和图片付费生成在受理时写入计费快照，按原价 × 已发布 `vip_text_discount_rate` 四舍五入为整数；免费体验仍优先且不叠加折扣，之后改配置不重算已受理快照。轻量文本先扣 `main_credits`，不足再扣 `bonus_credits`；标准/旗舰文本和媒体只扣 `main_credits`。余额不够则整笔拒绝。状态面板「立即更新」（2026-11-26 起所有人可用，每次 `STATUS_REFRESH_CREDITS`=6 星尘，不打 VIP 折扣）专项优先，经 `billing.charge_status_refresh`；先跑后扣，状态栏或记忆栏任一处记下新内容才扣，扣不到只记日志（见 `features/generation/billing/status-refresh-billing.ts`）；每 3 轮的自动更新不收费。已扣费后的失败按各自既有退款/清理路径幂等收口，不在 route 里直接改余额。
- **完成态拆开**：用量元数据补齐 ≠ 结算完成。`billing.usage_charges.quote.snapshot` 保存请求时定价快照；`settled_at` 有值才表示扣费行存在、额度已收口、金额已回写（轮次表只存 `llm_charge_id`，结算结果经 `billing.record_chat_turn_charge` 写入）。短暂扣费 / 额度 / 回写失败时元数据仍可先落，回捞按快照补建，不重新定价。

**主动停止**：取消 DTO 带 `reason=user_stop|first_token_timeout`。显式手动停止持久化 `user_cancelled`，若正常完成先通过 CAS 则按完成处理；已冻结报价的按原 charge_id 异步结算，免费权益先收口再解除会话占用。系统截止优先免扣；历史 cancelled 记录保持免扣。

## 星尘发放

**现行应用的星尘发放（注册 / 签到 / 运营赠送 / 邀请 / 社群）只发生在数据库 `SECURITY DEFINER` RPC 内**，且对应发奖 RPC 的「钱包 upsert + `bonus_credits` 加值 + `wallet_ledger` 记账」都收口在唯一入口 **`billing.grant_bonus_credits`**（`20260911_billing_grant_bonus_credits.sql`）；业务判定（配置、去重、上限、通知、审计）留在各 RPC。应用层只调 RPC、不做手动余额加减。CI 由 legacy guard `wallet-bonus-grant` 拦新迁移里再出现 `bonus_credits = bonus_credits + …`（见 [架构说明 §7.5](../ARCHITECTURE.md#75-legacy-guard禁止旧链路的新引用)）。充值入账（动 `main_credits` 与支付字段）是另一条已收口的路径，不走这个入口。发奖 RPC 的挂点：简介挂链接每日星尘在 `features/bio-link/`（`billing.grant_bio_link_reward`，2026-12-10）；社群入群在 `routes/community.ts`（webhook 自动 + 既有成员手动校验）。2026-12-10 起拉新奖励不再发星尘、改送邀请人免费畅聊（`features/growth/invite-rewards.ts` 两段式：`traffic.check_*` 只读判定 → 后端算邀请人畅聊顺延起点 → `traffic.grant_invite_reward` 锁关系复判、记台账、发畅聊），挂点为 `generation/billing/settle.ts` 每轮结算后、`PaymentSettlement.settlePaidOrder` 入账后、`/api/invite/bind` 绑定成功后。

## 创作者收益与作者自用折扣

创作者收益复用真实文本扣费RPC：不可变计费快照携带作者和卡ID，`billing.character_creator_rewards` 以永久charge key去重，40%实扣经 `billing.grant_bonus_credits`（`entry_type='creator_reward'`）记入通用星尘（`main_credits`），退款在同一事务回收；已花奖励记内部待抵扣，下次收益冲抵，不能阻止用户退款。2026-12-16 起（`20261216_creator_reward_no_secondary.sql`），为防止分成星尘二次/循环套娃分成且不拆回双钱包：对外仍为单一通用星尘（所有模型档位、生图、视频、语音、状态栏、小说均可照常消费），账本内维护 `user_wallets.creator_reward_credits` 水位与 `wallet_ledger.creator_reward_delta`；任意扣款与分成撤回均优先划扣 `creator_reward_credits`，退款按原扣款 `creator_reward_delta` 原路恢复，`grant_character_creator_reward` 按 `(charged_credits - excluded_reward_credits) × 0.4` 计提（全额来自分成池时不产生二次分成）。作者自用折扣只给在大厅公开的卡（与 `can_discover_character` 同口径：ready+public+有已通过版本+上架未归档），6折，与现有VIP折扣取更优惠者，不叠加；私密卡无作者折扣，VIP照常（2026-12-09 起，原为不分公开私密8折）。判定在 `features/generation/billing/creator-billing.ts` 的 `isCreatorSelfDiscount`，生成计费、模型目录显示价与付费钱包拦截共用；畅聊「仅限自创」只看作者身份。

**续章分享奖励 15%**（`20261222_continuations_billing.sql`）：在续章会话里付费聊天，底卡作者照拿 40%，分享者另拿 15%。后端把 `continuation_share_reward` 快照写进扣费明细，`charge_llm_usage` 在同一事务里调 `grant_continuation_share_reward`：剔除来自分成池的部分，按 charge key 去重，经 `grant_bonus_credits`（`entry_type=continuation_share_reward`）记入通用星尘并计入 `creator_reward_credits`，因此再花不产生二次分成。退款同事务追回（`continuation_share_reward_reversal`），欠款与作者奖励共用 `character_creator_reward_balances`。只分一层，只看会话所在那张续章的分享者；付款人就是分享者、或分享者已注销时不发。口径和 40% 一致，只算文字聊天，不含语音、图片。对账：`continuation_share_rewards.credited_amount` 之和 = 对应 `wallet_ledger` 入账之和。

心愿悬赏（2026-12-19）复用同一套钱包函数：托管 `apply_wallet_debit`（`entry_type=wish_bounty_hold`，先扣分成池）、撤回/无人回应 `refund_wallet_debit`（`reason=wish_bounty`，原路恢复分成池）、发放 `grant_bonus_credits`（`entry_type=wish_bounty_award`，与 `creator_reward` 一样计入 `creator_reward_credits`，再花不产生二次分成）。业务状态在 `billing.wish_bounties` / `billing.wish_bounty_awards`，规则见 [创作者、大厅与增长 · 星尘悬赏](creator-lobby-growth.md#星尘悬赏2026-12-19-20261219_wish_bountysql)。
