# 2026-12-07-first-recharge：新人首充破冰包 A/B 实验 + 支付渠道后端校验

## 背景与目标

- 线上低余额新用户仅 6.7% 付费，缺少 ¥6–9.9 的 0→1 破冰档；同时线上微信支付已通过 `miniapp_payment_plans.payment_channels.wxpay_enabled = false` 关闭。
- 开启 `2026-12-07-first-recharge`（50/50 正交实验），对比现有充值页（Control）与新人首充破冰包 **`¥6.80 = 1,000 星尘`**（`680 + 320 赠`，限购 1 次，注册 7 天内有效），检验对 D7/D14 ARPU 与 D7 付费转化率的净提升。

## 核心改动

1. **Shared 契约**：新增 `EXP_FIRST_RECHARGE_20261207_KEY`、`FirstRechargeExperimentParamsSchema`、`FirstRechargeOffer`，在 `GetPaymentPlansData` 与 `VipGrowthPrompt` 增加可选字段（向后兼容）。
2. **Backend**：
   - 新增 `resolveFirstRechargeOffer`（老用户 >30 天 0 RPC 快路径、实验分流、7 天有效期、`hasCompletedOrderForUser` 限购 1 次硬校验）。
   - `GET /api/payment/plans` 接入 `optionalProductAuth` 返回个性化 `first_recharge_offer`；`POST /api/payment/orders` 强校验禁用支付渠道（`PAYMENT_CHANNEL_DISABLED`）及首充资格（`FIRST_RECHARGE_INELIGIBLE`）。
   - `GET /api/growth/prompts` 在 `trial_ended` VIP 弹窗附带 `first_recharge_cta`。
3. **Frontend**：
   - 充值页新增 `FirstRechargeCard` 置顶展示并默认选中，付完即消失；
   - `VipFreeZoneCard` 在 `trial_ended` 且有首充资格时提供直达 `/profile/recharge` 的次级按钮。
