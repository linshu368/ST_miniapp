# 技术设计

## 1. 复用调研

| 检索对象                                                                                             | 结论                                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `features/payment/domain/rechargeRules.ts` `buildVipProductSnapshot` / `RechargeUseCase.createOrder` | 复用。窗口内把快照的金额换成续费价，并加两项快照，其余流程不动                                                                                                 |
| `billing.complete_payment_order`                                                                     | **不改**。履约只认订单快照（`amount_cents` 等），续费标记不影响入账；`vip_purchase_grants.order_id` 非空且一一对应订单，畅聊计算用 join 读订单上的标记         |
| `MiniappVipRepository.readLatestGrantAt`                                                             | 扩展为 `readLatestGrant`：同一条索引查询，再按主键 join `billing.payment_orders` 取两列                                                                        |
| `free-zone/access.ts` `welcomeWindow` / `weeklyWindows` / `coveredUntil`                             | 扩展。续费：天数用订单快照；付款时刻落在畅聊日里，就把那次畅聊日放进「之前的时段」，开通礼自然接在后面。开放中的结束时间改成首尾相接的整段（加入下一次畅聊日） |
| `growth/prompt-rules.ts` + `routes/growth-prompts.ts` + `features.record_growth_prompt_event`        | 复用增长弹窗管线：新 kind `vip_renewal`，展示上限用已有的「次数 + 间隔」参数表达「北京日期内一次」                                                             |
| `components/growth/vip-free-zone-card.tsx`（居中礼券样式）                                           | 复用样式，新卡片 `vip-renewal-card.tsx`                                                                                                                        |
| `vip/vip-expiry-reminder.ts` + 每小时 Cron + `features.insert_vip_expiry_reminder`                   | 复用 Cron、批处理、重试和行锁内核对。文案改由后端拼（RPC 本来就收 title/body），窗口 `expiring_soon`（前 3 天）换成 `renewal_open`（前 7 天）                  |
| `growth/bot-silence-recall.ts` 私信发送、`pm-permission.ts`、主键占坑                                | 把 sendMessage 抽成 `growth/telegram-dm.ts` 共用；私信任务照召回任务做成进程内定时任务，用新的小表占坑                                                         |
| `admin-client` `defineManagedConfig`                                                                 | 复用，登记一个 `vip_renewal_config`，后台通用 JSON 编辑器与 CLI 自动支持                                                                                       |
| `/api/vip/status`                                                                                    | 扩展，返回 `renewal_offer`；VIP 卡、VIP 页、秘境细条都读这一个查询                                                                                             |

不复用的：

- `vip_plans_config` 不加续费价字段。续费是单独的功能，按 CONTRACT §3.4 一个功能一个 `<feature>_config`。
- 不新建通用「私信任务」框架，只建本功能用的投递表。

## 2. 数据落位（CONTRACT §3.1 / §3.2）

### 2.1 `billing.payment_orders` 加两列

| 列                   | 类型                             | 含义                                                                                     |
| -------------------- | -------------------------------- | ---------------------------------------------------------------------------------------- |
| `vip_renewal`        | `boolean NOT NULL DEFAULT false` | 下单时在续费窗口内、按续费价成交                                                         |
| `vip_free_chat_days` | `smallint NULL`                  | 这单送几天免费畅聊的快照；`NULL` 表示按当时的 `free_zone_config.access.vip_welcome_days` |

逐条核对 §3.1：

- **同性质**：M，订单快照。
- **同写入模块**：`MiniappPaymentOrderRepository.create`。
- **同写入时机**：建单时一次写完。
- **同生命周期**：订单永久保留。
- **有读者**：畅聊计算读 `vip_free_chat_days` 和续费标记；续费率统计读 `vip_renewal`。

表状态是 active。加 CHECK：`vip_renewal` 只能出现在 `product_type='vip'` 的订单上；`vip_free_chat_days` 只能出现在 VIP 订单上，取值 1–31。

### 2.2 新表 `features.vip_renewal_dm_deliveries`

- **含义**：续费私信每条一行，用来占坑和记录投递结果。
- **性质**：S，同 `features.bot_silence_recall_deliveries`。
- **写入**：`backend/src/features/vip/renewal-dm.ts`。没有其他读者，只用于排障和人工复核。
- **主键**：`(user_id, valid_until, kind)`，`kind ∈ {renewal_open, vip_day, last48}`。
- **列**：`status ∈ {pending, sent, forbidden, failed}`、`telegram_message_id`、`error_detail`、`created_at`、`sent_at`。
- **生命周期**：随功能上线和删除；每人每个会员周期最多 3 行，量很小，不清理。
- **跨域引用**：`user_id` 外键到 `app_core.users`，`ON DELETE CASCADE`。
- **权限**：开 RLS，只授 `service_role`。

### 2.3 配置 `vip_renewal_config`

```json
{ "enabled": true, "price_cents": 5288, "free_chat_days": 6 }
```

- 登记进 `admin.managed_config_keys`，带 `admin.validate_vip_renewal_config(jsonb,text)`。
- 迁移不写值。上线后用 admin CLI 发布；配置缺失或无效时整套功能关闭。
- 窗口 7 天是代码常量 `VIP_RENEWAL_WINDOW_DAYS`，数据库窗口函数里也写 7 天。两边要一致，所以不放进配置。

### 2.4 数据库函数（domain: features）

- `features.vip_expiry_reminder_window`：
  - 原来的 `expiring_soon`（北京日期为今天 +3）换成 `renewal_open`：`valid_until - 7 天 <= now < valid_until`，且到期日不是今天。
  - `expires_today` 加上 `now < valid_until`，到期后不再发。
- `features.list_vip_expiry_reminder_candidates`：候选条件跟着窗口改，签名不变。
- `features.insert_vip_expiry_reminder`：允许的窗口改为 `renewal_open` / `expires_today`。
- `features.insert_due_vip_expiry_reminder`：删除。新后端改用 `insert_vip_expiry_reminder`，文案由后端拼。
- `features.record_growth_prompt_event`：白名单加 `vip_renewal`，其余原文不动。
- `admin.validate_vip_renewal_config`：新建。

## 3. 核心计算

### 3.1 续费优惠（`backend/src/features/vip/renewal-offer.ts`，纯函数）

输入：

- 配置、月卡（原价、赠送星尘）
- 会员到期时间 `U`、现在 `now`
- `free_zone_config.access`：`vip_weekly`，以及平时的开通礼天数 `vip_welcome_days`

条件：配置开着，且 `U - 7d <= now < U`。不满足返回 `null`。

计算步骤：

1. **畅聊日 W**：窗口 `[U-7d, U)` 里的那一次每周畅聊日。用 `weeklyWindows(weekly, U-7d)`：有 `current` 取 `current`，否则取 `next`。要求 `W.start < U`，并且 `W.end > now`（畅聊日已经过去就不再提 8 天）。
2. **阶段 `phase`**：
   - `now` 在 W 里 → `vip_day`
   - 否则 `now >= U - 48h` → `last48`
   - 否则 → `open`
3. **连续区间 `chain`**（只在有 W 时算）：
   - 开通礼区间是 `[W.end, W.end + N 天]`，N 是续费送的畅聊天数。
   - 下一次畅聊日 W' = W + 7 天。如果 `W'.start <= 开通礼结束`，结束时间取 `max(开通礼结束, W'.end)`。
   - `days = round((结束 - W.start) / 1 天)`。当前配置下是 8 天。
4. **返回字段**：`ends_at=U`、`phase`、`price_cents`、`original_price_cents`、`saved_credits = max(0, 原价 - 续费价)`、`bonus_credits`、`free_chat_days`、`normal_free_chat_days`、`vip_day`、`chain`。

这个函数被五处共用：下单、`/api/vip/status`、弹窗、提醒、私信。时间点由调用方传入。

### 3.2 下单

`RechargeUseCase.createOrder`：VIP 商品先拿到原价快照，再：

1. 用 `readVipRenewalTerms(userId, now)` 读会员到期时间和续费配置（严格读）。
2. 在窗口内：`amount_cents = 续费价`，`vip_renewal = true`，`vip_free_chat_days = N`。
3. 读失败：抛 `CheckoutError`，订单不创建，前端提示重试。不能悄悄按原价收会员的钱。
4. 网关商品名照旧「月卡」。

已知限制：同一个人在窗口内同时建两张订单并都付了，两单都是续费价。概率极低，影响最多每单 ¥6，不加锁。

### 3.3 畅聊

- **读取**：`readLatestGrant` 一次 join，返回 `{ grantedAt, renewal, freeChatDays }`。
- **事实**：`FreeZoneAccessFacts` 加 `lastVipGrantRenewal?: { freeChatDays: number } | null`。
- **`welcomeWindow`**：
  - 天数：续费用 `freeChatDays`，其他用 `vip_welcome_days`。
  - 续费时，用 `weeklyWindows(vip_weekly, grantAt).current` 取付款那一周的畅聊日；付款落在畅聊日里，就把它放进 `earlier`。不能用 now 的 current。
- **`personalSegments`**：会员有效时，再加上下一次畅聊日（截到会员到期）。
- **开放状态的 `endsAt`**：改成 `coveredUntil(全部时段, now)`。`via` 仍取当前结束最晚的那段。
- **效果**：周四续费后，聊天页显示畅聊到下周五 12:00。`freeZoneCoveredUntil`（进群/运营延长的顺延起点）也会把下一次畅聊日接上，对用户只会更有利。

### 3.4 弹窗

- **出现条件**：`/api/growth/prompts` 对有效会员调用 `resolveVipRenewalOffer`。`phase ∈ {vip_day, last48}`，且今天（北京日期）还没展示过，才返回 `{ kind:'vip_renewal', at_rounds:0, offer }`。排在列表最前，和非会员才有的 `vip` 弹窗互斥。
- **展示上限**：`maxShows = 已展示次数 + 1`，`minIntervalSeconds = 今天北京零点到现在的秒数`。数据库条件 `last_at <= now - interval` 就等价于「今天没展示过」，多设备同时弹只有一个成功。

### 3.5 提醒（每小时 Cron，复用）

候选人由 SQL 按新窗口列出，后端逐个处理：

1. 读 `valid_until`。
2. 用 TS 判断窗口（和 SQL 同口径）。
3. 拼标题和正文。
4. 调 `insert_vip_expiry_reminder`，在行锁内复核窗口和 `valid_until`。

| 窗口            | 标题               | 正文                                                                                                                                   |
| --------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `renewal_open`  | VIP 续费九折已开启 | 你的 VIP {M月D日 HH:mm} 到期。到期前续费送 6 天免费畅聊（平时 5 天），还省 600 星尘；{M月D日}（周四）畅聊日里续费，免费畅聊连续 8 天。 |
| `expires_today` | VIP 今日到期       | 今天 {HH:mm} 到期，九折同时截止。现在续费送 6 天免费畅聊，还省 600 星尘。                                                              |

- 优惠关着：退回到不带优惠的到期文案。
- 畅聊日已过或不存在：去掉「周四」那半句。
- 折扣字样由 `vipRenewalDiscountLabel(price, original)` 生成：`ceil(price/original*100)/10` 折，整数用中文数字，例如 52.88/58.88 → 「九折」。

### 3.6 私信（进程内任务，每 15 分钟一轮）

启动延迟 90 秒；同一进程内不并发；多副本靠主键占坑。

**候选人**：

- `vip_memberships.valid_until ∈ (now, now + 7d]`
- join `app_core.users`，要求 `tg_id` 是纯数字
- join `features.bot_pm_permissions`，要求 `allows_write_to_pm = true`
- 每轮最多 200 人

**每人的时间表**（纯函数 `planRenewalDm`）：

- 三个时间点：`open = U - 7d`；`vip_day = max(W.start, U - 7d)`，没有 W 就没有这条；`last48 = U - 48h`。
- 合并：`vip_day` 和 `open` 在同一个北京日期 → 去掉 `open`；`vip_day` 和 `last48` 在同一个北京日期 → 去掉 `last48`。
- 发送时机：`now < U` 时，只取最近一个已到点的。00:30–08:30 不发，到点后顺延。

**发送流程**：

1. 先占坑 `INSERT … ON CONFLICT DO NOTHING RETURNING`，抢到才发。
2. 每轮最多发 50 条。
3. sendMessage 5 秒超时，不重试（这个接口不幂等）。
4. 收到 403 → `markTelegramPmForbidden`。
5. 回写状态。

**按钮**：「去续费 ›」，web_app 打开 `${FRONTEND_URL}/vip`；`FRONTEND_URL` 不是 https 时，退回到小程序深链。

**私信文案**（HTML，数字取自配置）：

- `renewal_open`：VIP {日期 时间} 到期，九折续费已开启。{M月D日}（周四）畅聊日里续费，6 天免费畅聊接在畅聊日后面，连上下周四，**连续 8 天免费畅聊**。照样送 3000 星尘，九折还省 600 星尘。
- `vip_day`：今天是畅聊日。现在续费，免费畅聊一直到 {M月D日 HH:mm}，**连续 8 天**。你的 VIP {日期 时间} 到期，九折还省 600 星尘。
- `last48`：VIP {日期 时间} 到期，九折同时截止。现在续费送 **6 天免费畅聊**（平时 5 天），还省 600 星尘。

## 4. 接口与契约（shared）

- 新文件 `api/vip-renewal.ts`：
  - 常量：`VIP_RENEWAL_CONFIG_KEY`、`VIP_RENEWAL_WINDOW_DAYS = 7`
  - schema：`VipRenewalConfigSchema`、`VipRenewalOfferSchema`
  - 函数：`vipRenewalDiscountLabel`
- `VipStatusSchema` 加可选 `renewal_offer`（可为 null），旧前端忽略这个字段。
- `GROWTH_PROMPT_KINDS` 加 `vip_renewal`，新增 `VipRenewalGrowthPrompt`。
- `VipReminderWindowSchema` 改成 `renewal_open | expires_today`。

## 5. 前端

- `lib/vip/renewal.ts`：日期、倒计时格式化，以及「今天关过细条」的本地记录（键带北京日期）。
- `components/vip/renewal-chain.tsx`：连接条。
- `components/vip/renewal-countdown.tsx`：每秒刷新，只在挂载时计时。
- `components/growth/vip-renewal-card.tsx`：弹窗（甲）。宿主里 kind 为 `vip_renewal` 时渲染它，点主按钮去 `/vip`。
- `components/vip/vip-renewal-strip.tsx`：秘境页顶部细条，可关。
- `components/vip/vip-profile-card.tsx`：有效会员且在窗口内时，加一行续费提示。
- VIP 页：
  - 窗口内显示续费价，原价划掉；畅聊框换成 `VipRenewalFreeChat`。
  - 加一行「九折省 X 星尘 · 还剩…」。
  - 按钮文字「九折续费 ¥52.88」，VPN 提示框传续费价。
  - 页面已经 461 行，把月卡区块抽到 `components/vip/vip-monthly-plan-section.tsx`。

## 6. 可靠性

- **超时**：sendMessage 5 秒；数据库 RPC 沿用现有超时（Cron 8 秒，直连 5 秒）。
- **重试**：
  - Cron 沿用有限重试（3 次，指数退避，只重试可安全重试的错误码）。
  - 私信不重试。
  - 下单读失败直接失败，前端提示再试。
- **幂等**：
  - 消息中心：业务键是 用户 + valid_until + 窗口。
  - 私信：主键占坑。
  - 弹窗：条件 upsert。
  - 订单：快照在建单时一次写定。
- **并发**：多副本的私信任务靠主键互斥；Cron 插入在会员行锁内复核。
- **降级**：
  - 配置缺失或无效：功能关闭，打一次 warn。
  - `/api/vip/status`、弹窗读优惠失败：`renewal_offer=null`，打 warn，页面照旧。
- **容量**：窗口内会员是几十人。私信每轮最多 50 条；Telegram 限速每秒 30 条，单条串行发，远低于上限。
- **可观测**：见 `task.json.meta.logging_integration`。

## 7. 发布顺序与回滚

1. **TEST**：迁移 → dev 部署 → 用 admin CLI 在 TEST 发布配置 → 人工走一遍。
2. **生产**：先跑迁移，再合并 main 部署后端和前端，最后用 admin CLI 发布 `vip_renewal_config`（先给用户看 diff）。
   - 迁移对旧后端兼容：新列有默认值；旧的 `/api/vip/status` 不返回新字段；弹窗白名单只是多了一项。
   - 唯一的不兼容是删掉了 `insert_due_vip_expiry_reminder`。迁移和部署之间如果正好赶上整点 :20 的 Cron，那一轮会失败一次，下一小时由新代码补上，提醒不会丢。
3. **停止条件**：订单金额异常、畅聊计算报错、私信 403 激增。处理办法是先把 `vip_renewal_config.enabled` 设成 `false`，整套功能立刻关闭，不用回滚代码。
4. **回滚**：
   - 配置关掉后，代码可以留着不动。
   - 真要回滚：先回退后端，再写迁移删新列和新表、恢复旧函数（原文在 `fixtures/vip_renewal_discount_baseline.sql`）。
   - 已经按续费价成交的订单不追补差价。
