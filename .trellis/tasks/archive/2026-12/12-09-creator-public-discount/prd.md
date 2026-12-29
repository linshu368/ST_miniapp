# 作者自用折扣：公开卡 6 折、私密卡原价

## Goal

作者用自己创作的角色卡聊天，原来不分公开私密一律 8 折。改为：卡在大厅公开才享受 6 折，私密卡不再有作者折扣。用意是鼓励作者把卡公开。

## 用户确认（2026-12-09）

- 公开卡自用 6 折；私密卡自用原价。
- VIP 权益不变：私密卡的 VIP 作者照样享受 VIP 折扣（目前 9.5 折）；公开卡 VIP 作者取 VIP 折扣与 6 折中更低的，不叠加。
- 可见性「公开」选项下轻提醒一句自用 6 折。
- 12-09 追加：创作列表「公开你的角色」弹窗说明也加「自己用 6 折」。

## 规则

- 「公开」＝ 在大厅能看到，与 `discoverableCharacterWhere` / SQL `can_discover_character` 同口径：`state='ready' AND visibility='public' AND approved_revision IS NOT NULL`，且上架（listing enabled、未归档）。公开卡提交更新、审核中或被拒时大厅仍挂旧版，照样算公开；首次公开审核通过前不算；被运营下架的不算。
- 每轮在计费准备时按卡当时状态判定，写进不可变计费快照；已扣的不追溯。
- 畅聊、免费轮不变。作者自用仍不产生 40% 创作奖励（数据库已排除）。
- 「仅限自创」畅聊范围（free-zone own_cards）只看作者身份，不受本改动影响。

## 实现范围

- shared：`CHARACTER_CREATOR_SELF_DISCOUNT_RATE` 0.8 → 0.6。
- backend：`creator-billing.ts` 一次查询同时取作者和是否在大厅可见；生成链路（generation-prepare → precheck）与模型目录 / 付费钱包拦截（routes/models.ts）只在「作者本人 + 在大厅可见」时给自用折扣；畅聊 own_cards 仍用作者身份。
- frontend 文案：创作页「使用自己的角色 8 折」卡片、新人创作邀请「8 折」、可见性「公开」说明。
- 不改数据库：`billing.charge_llm_usage` 只按快照里的 payable_credits 扣，不校验折扣率（12-09 读生产函数原文确认）。

## 影响（近 14 天，按卡当前状态）

- 私密卡自用：41 位作者、885 轮付费，原价 15001、实扣 11990 → 改后非 VIP 原价、VIP 9.5 折。
- 公开卡自用：30 位作者、1680 轮，原价 26254、实扣 20986 → 6 折约 15750。

## Acceptance Criteria

- [ ] 非 VIP：公开卡自用 0.6；私密卡自用原价（discount_rate null）；别人的卡原价
- [ ] VIP：公开卡自用 0.6；私密卡自用 0.95（discount_source 不出现 creator）
- [ ] 审核中（从未通过）的公开卡、被下架的公开卡不给自用折扣；已公开卡更新待审时照给
- [ ] 模型目录显示价、付费钱包拦截与实际扣费三处一致
- [ ] 畅聊 own_cards 判定不变
- [ ] shared / backend / frontend typecheck 与相关测试通过
- [ ] 上线后生产只读核对：发布后自用扣费 公开 0.6、私密非 VIP 原价、私密 VIP 0.95

## Android/iOS 性能 P95 门禁

不适用：不改页面结构；计费准备里原本就按主键读 character_creations，这里多带出可见性字段和一行 listing（同一请求并行读取），不新增接口。
