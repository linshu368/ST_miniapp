# 技术设计

## 1. 复用调研

| 检索对象                                                                                                                  | 结论                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `features/novels/catalog.ts` 目录快照（`likeCount`、10 分钟刷新、随快照读 `novel_feed_config`）                           | 复用：付费判定用快照里的 `likeCount`；`novel_paywall_config` 随快照一起读；快照补 `char_count`（算"后面还有多少字"）                                         |
| `features/novels/feed.ts` `novelDetail` / `novelChapter`                                                                  | 扩展：详情带 `paywall`，章节按权限截断 / 拒绝                                                                                                                |
| `features/vip/vip-status.ts` `VipStatusService.getStatusStrict`                                                           | 复用：付费书判定读会员状态，失败抛错 → 503（不降级成非会员）                                                                                                 |
| `billing.charge_status_refresh` + `StatusRefreshChargeRepository`（11-26）                                                | 照抄模式：新函数 `billing.charge_novel_unlock`，同事务写 `usage_charges` 一行 + `apply_wallet_debit`（`main_then_bonus` 实际是专项优先，已在生产函数体确认） |
| `billing.usage_charges_subject_idx (kind, subject_id)`                                                                    | 复用：查"是否解锁过"走这个索引，不新建表、不新建索引                                                                                                         |
| `admin.validate_managed_config_value` 单层 CASE + `novel_feed_config` 分支写法                                            | 照抄：新 key `novel_paywall_config` 一个分支                                                                                                                 |
| 前端 `useVipStatusQuery`、`useWalletBalanceQuery`、`/vip?returnTo=`、`/profile/recharge?returnTo=`、`safePaymentReturnTo` | 复用：弹窗读会员 / 余额，一键跳转并带回阅读页                                                                                                                |
| 前端 `chat-model-switcher` 的 VIP Dialog、`components/ui/dialog`                                                          | 复用 Dialog 组件，样式按对比稿礼券                                                                                                                           |
| `NovelToc`、`ReaderScrollView` 的 `ScrollEnd`、`ReaderPageView` 末页                                                      | 扩展：锁定章节标记、试读结尾换成锁卡                                                                                                                         |

不复用：`features.novel_*` 新表（"解锁过"就是 `usage_charges` 里那一行 charged 记录，再建表会复制同一事实）。

## 2. 数据落位（CONTRACT §3.2）

- **不新建表。** 解锁事实 = `billing.usage_charges` 一行：`kind='novel_unlock'`、`subject_id = novel_id`（soft ref → `app_core.novels`）、`status='charged'`、`quote.charge = {main_credits, bonus_credits}`；永久保留（billing 规则）。流水 `wallet_ledger.entry_type='novel_unlock'`、`reference_type='novel_unlock'`、`reference_id=charge id`。
- 新函数 `billing.charge_novel_unlock(p_charge_id uuid, p_user_id uuid, p_novel_id uuid, p_amount numeric) returns jsonb`，权威写入方 `backend features/novels`（经 `NovelUnlockRepository`，billing 域）。只授 `service_role`。
- 新托管 key `novel_paywall_config`（C，`app_core.runtime_config`），`admin.managed_config_keys` 登记 + 校验分支。
- 约束扩展：`usage_charges_kind_check` + `wallet_ledger_entry_type_check` + `apply_wallet_debit` 白名单各追加 `novel_unlock`（照 20261126 的锚点替换写法）。

## 3. 契约（`packages/shared/src/api/novels.ts`）

```ts
NOVEL_PAYWALL_CONFIG_KEY = 'novel_paywall_config'
NovelPaywallConfigSchema = { enabled: boolean, min_likes: int 1–1e6, trial_chars: int 100–10000, unlock_credits: int 1–100000 } (strict)
DEFAULT_NOVEL_PAYWALL_CONFIG = { enabled: true, min_likes: 999, trial_chars: 1500, unlock_credits: 180 }

type NovelAccess = 'trial' | 'vip' | 'unlocked'
interface NovelPaywall { access; trial_chars; unlock_credits; vip_expired: boolean }
NovelDetail.paywall: NovelPaywall | null          // null = 免费书
NovelChapter.trial: { chars; chapter_chars; remaining_chars } | null   // 非 null = 本章只给了试读部分

POST /api/novels/:id/unlock  body { credits }     // 客户端看到的价格
UnlockNovelData { outcome: 'charged' | 'already_unlocked' | 'vip' | 'free'; charged_credits }
错误码：NOVEL_LOCKED(403，章节) / PRICE_CHANGED(409) / INSUFFICIENT_CREDITS(402，与前端现有充值跳转谓词一致)
```

`NovelSummary`（列表）不加字段：书架不标。

## 4. 服务端流程

`features/novels/paywall.ts`（新）：

- `paywallOf(snapshot, index)`：开关关 / `likeCount < min_likes` → `null`。
- `resolveAccess(userId, novelId)`：并行 `getStatusStrict` + `isUnlocked`；会员 → `vip`，解锁过 → `unlocked`，否则 `trial`；`vip_expired = !active && valid_until != null`。任一失败抛错 → 503。
- 免费书不读会员、不查解锁（零额外查询）。

章节 `GET /:id/chapters/:no`：

- 付费书 + `trial`：第 1 章 → `trialParagraphs(paragraphs, trial_chars)`（`chapters.ts` 纯函数：整段放得下就放；放不下且剩余预算 ≥ 30% 或一段都没有，截到预算内最后一个句末，没有句末就硬截且不拆代理对）；`chapter_chars` = 全章字数，`remaining_chars = max(0, char_count − chars)`。第 2 章起 → 403 `NOVEL_LOCKED`。
- 缓存：付费书（不论权限）`private, no-store`；免费书保持 `private, max-age=86400`。

解锁 `POST /:id/unlock`：

1. 书不存在 → 404；免费书 → `outcome:'free'`，不扣。
2. `credits ≠ unlock_credits` → 409 `PRICE_CHANGED`（消息带新价格）。
3. 会员有效 → `outcome:'vip'`，不扣。
4. RPC `charge_novel_unlock`（charge id 后端每次新生成）：`charged` / `already_charged` → 成功；`insufficient` → 402。

数据库函数：

1. `pg_advisory_xact_lock(hashtextextended('novel_unlock:'||user||':'||novel, 0))` —— 同一人同一本串行，连点 / 重试 / 多副本并发都只扣一次；
2. 已有同 (user, novel) `charged` 行 → `already_charged`（走 `usage_charges_subject_idx`）；
3. `apply_wallet_debit(..., 'main_then_bonus', amount, 'novel_unlock', ...)`；余额不足（含被聊天预留占住）→ 返回 `insufficient`，**不写 failed 行**（不留无意义记录，也不挡下次购买）；
4. 写 `usage_charges` charged 行。

## 5. 前端

- `lib/api/novels.ts`：`useNovelUnlock()` mutation（成功后 `setQueryData` 详情 `access='unlocked'`、清本书章节缓存、刷新钱包）；`refreshNovelAccess(client, id)` 供从会员页 / 充值页回来时调用（详情 + 章节 + 会员状态）。
- 详情面板：`paywall?.access === 'trial'` → 「免费试读」+ 说明行；目录锁定第 2 章起。
- 阅读器（`novel-reader.tsx`）：`locked = paywall?.access === 'trial'`。
  - 锁定时视图拿到的 `chapterCount = 1`，起点强制第 1 章；不预取后续章。
  - 进度换算：锁定时保存的位置 = 试读内位置 × `chars / chapter_chars`（全章比例），解锁后从全章同一处接着读；锁定时读回位置 = 已存位置 ÷ 比例（超出即试读末尾）。为此锁定时先等第 1 章返回再定起点。
  - 试读末尾：`ScrollEnd` / 翻页末页换成锁卡（两个入口）。滚动模式「试读结束」进入视野时自动弹一次（每次打开阅读器最多一次）；翻页模式翻到最后一页不弹（会挡住还没读的字），在最后一页再往后翻才弹。
  - 读完返回：回到列表，不再自动重开详情面板（用户 12-01 指出打断；同时去掉收藏页的同样行为）。
  - 弹窗 `novel-paywall-dialog.tsx`（新）：礼券两张（全本畅读 / 免费畅聊）、主按钮 VIP、次按钮星尘二次确认、余额不足跳充值、「以后再说」；Telegram 返回键先关弹窗。
  - 回到页面（`visibilitychange` / 挂载）且仍锁定时调用 `refreshNovelAccess`，开通完成即解锁。
- 403 `NOVEL_LOCKED`（并发过期等边界）→ 视图显示锁卡而不是"加载失败"。
- 文案（用户 12-01 要求）：不大段解释，规则收进小问号（`components/ui/help-button`）。详情只有「免费试读」+「会员专享 · 可试读 1500 字 ⓘ」；弹窗只有剩余字数标题、两张礼券、两个按钮、余额 ⓘ、「以后再说」；文末只留「— 试读结束 —」+「继续阅读」一个入口（重新打开弹窗）。
- 弹窗在付费书阅读期间保持挂载（只切 open）：解锁成功后先刷新权限再回调，卸载会丢掉成功回调。

## 6. 可靠性

| 项          | 设计                                                                                                                                           |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| 超时        | 会员状态读取沿用 supabase 默认 + 路由整体；解锁查询 / 扣费 RPC 5s `AbortSignal.timeout`；不自动重试扣费（幂等由数据库保证，客户端可手动再点）  |
| 幂等 / 并发 | 咨询锁 + 已解锁检查；`apply_wallet_debit` 行锁钱包；charge id 新生成，重复请求返回 `already_charged`                                           |
| 事务        | 扣钱与写 charged 行同一函数事务，不会扣了钱没解锁                                                                                              |
| 降级        | 会员 / 解锁读取失败 → 503 可重试（fail closed 但不误锁）；配置读坏 → 沿用上次 / 默认值并 warn；开关 `enabled=false` 即全部免费（≤10 分钟生效） |
| 一致性      | 喜欢数跨副本最多晚 10 分钟：跨过 999 的那几分钟两副本判定可能不同，可接受                                                                      |
| 容量        | 付费书每次详情 / 章节多 2 个点查（会员 + 解锁），免费书 0；DAU≈50                                                                              |
| 观测        | 见 task.json `logging_integration`                                                                                                             |

拒绝的过度设计：单独解锁表、按字数分档定价、解锁退款流程、会员状态进程缓存（开通后要立即生效）、书架标记。

## 7. 发布与回滚

1. migration `20261201_novel_paywall.sql`：TEST 执行 → 校验 → 生产执行（只扩展约束 / 白名单、新函数、新 key；旧后端不调用，先执行无影响）。
2. 后端 + 前端同一 PR 发布。发布即按默认值生效（999 / 1500 / 180、开）。
3. 停止条件：扣费异常、误锁会员 → 运营平台 `enabled=false`（不扣钱、全部免费），再 forward-fix。
4. 回滚：回滚后端即停用；函数、约束扩展保留（已有 `novel_unlock` 流水是资金审计事实，不删）。确需移除函数：`DROP FUNCTION billing.charge_novel_unlock(uuid,uuid,uuid,numeric);`，key 退役：`UPDATE admin.managed_config_keys SET retired_at=now() WHERE config_key='novel_paywall_config'`。
5. 碰钱：发布前后各跑一次按日对账（`usage_charges` 的 `novel_unlock` 行 vs `wallet_ledger` 同类型流水金额一致）。
