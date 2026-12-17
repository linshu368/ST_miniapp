# Billing 账本与作者分成链路调研（2026-12-16）

## 1. 复用与现状盘点

1. **单一通用钱包现状（`2026-12-09` 后）**
   - `20261209_gifts_to_main_wallet.sql` 与 `20261209_merge_bonus_into_main.sql` 已将所有赠送（含 `creator_reward`）统一经 `billing.grant_bonus_credits` 记入 `billing.user_wallets.main_credits`，存量 `bonus_credits` 已合并清零（恒为 `0`）。
   - `packages/shared/src/api/wallet.ts` 的 `resolveBillableCapabilityRules` 将标准/旗舰文本、生图、视频、语音全部绑定为 `wallet_policy: 'main_only'`；前端多处仍保留 `bonus_credits > 0` 展示旧“专项星尘”兼容逻辑；`scripts/check-legacy-references.mjs` 的 `wallet-bonus-grant` 守卫禁止新迁移再增加 `bonus_credits`。因此**不能复活 `bonus_credits` 作为第二个外部钱包**。

2. **`billing.user_wallets` 全部写入路径（生产 `pg_proc` 全量盘点）**
   - **入账（`main_credits` 增加）**：
     - `billing.grant_bonus_credits`：所有赠送及 `creator_reward` 的唯一入口（`grant_vip_reward`、`claim_daily_checkin`、`grant_user_credits`、`grant_bio_link_reward`、`claim_bio_link_rewards`、`share_image_plaza_artifact`、`grant_character_creator_reward` 均经它入账）；
     - `billing.complete_payment_order`、`billing.submit_drama_survey`、`billing.grant_new_user_signup_bonus`：充值/问卷/注册入账（非作者分成）；
     - `billing.refund_wallet_debit`、`billing.reconcile_llm_usage`（`v_delta < 0` 多扣返还分支）：原扣款退回。
   - **出账（`main_credits` 减少）**：
     - `billing.apply_wallet_debit`：文本对话 `chat_debit`、对话内生图 `image_generation`、视频预扣 `media_plaza_video_reserve`、状态栏立即更新 `status_refresh`（`charge_status_refresh`）、小说解锁 `novel_unlock`（`charge_novel_unlock`）、新版语音结算 `settle_voice_generation` 统一入口；
     - 直写钱包的既有 RPC：`billing.settle_image_plaza_generation`、`billing.charge_voice_usage`、`billing.reconcile_llm_usage`（`v_delta > 0` 补扣分支）；
     - `billing.reverse_character_creator_reward`：付款方退款时从作者钱包回收已发放分成（不触碰作者进行中对话的 `reserved_main_credits` / `reserved_bonus_credits`，不足部分记 `billing.character_creator_reward_balances.outstanding_debt`）。

3. **作者分成唯一触发点与约束**
   - 全站仅 `billing.charge_llm_usage` 在末尾调用 `billing.grant_character_creator_reward(v_charge)`。
   - `billing.character_creator_rewards` 现有约束：
     - `character_creator_rewards_charged_amount_check`: `CHECK (charged_amount > 0)`
     - `character_creator_rewards_reward_amount_check`: `CHECK (reward_amount > 0)`
     - `character_creator_rewards_reward_rate_check`: `CHECK (reward_rate = 0.4)`
     - `character_creator_rewards_check1`: `CHECK (reward_amount = round((charged_amount * reward_rate), 1))`
     - `character_creator_rewards_check2`: `CHECK ((credited_amount + debt_offset_amount) = reward_amount)`
   - 下游消费者 `packages/backend/src/features/creator/analytics-query.ts` 只读取 `credited_amount` 与 `reversal_recovered_amount`，不读取 `charged_amount`。

4. **数据库契约约束（`docs/db/CONTRACT.md` & `docs/db/registry.yaml`）**
   - `billing.wallet_ledger` 的 `metadata` 在 `registry.yaml` 标记为 `[存量冻结，不加新键]`；
   - `CONTRACT.md` §3.3 要求参与计费、分支判断的字段必须是真列（禁止藏进 `metadata`），星尘列按 §5 使用 `*_credits numeric`（变动列与 `main_delta`/`bonus_delta` 对齐命名 `creator_reward_delta` 或 `creator_reward_credits`）。
   - `MiniappWalletRepository.ts` 与 `wallet-mapping.ts` 读取 `select * from billing.user_wallets` 后通过 `toWalletBalance` 显式投影 `main_credits`/`bonus_credits`/`total_credits`，新增内部列对前后端完全透明。

## 2. 生产库只读预演证据（`PROD` `wbtsfzozlmurljvglhpn`，仅聚合计数）

- 全库历史获得过 `creator_reward` 的作者共 `74` 人，累计净分成 `164,296.8` 星尘；
- 这 `74` 人历史 `wallet_ledger` 中 `refund` 行为 `0` 条；
- 采用 $O(N)$ 前缀和极值恒等式 $s_n = P_n - \min(0, \min_{1 \le j \le n} P_j)$ 按“消费优先划扣分成池”回放历史流水：
  - 执行耗时毫秒级（递归 CTE 因无 `(user_id, rn)` 索引会超时，禁止使用递归 CTE 回填）；
  - `74` 人中 `0` 人回放结果超过当前 `user_wallets.main_credits`（账本 100% 自洽）；
  - 当前仍有未消耗分成余额的作者共 `46` 人，精确回填总额 `93,062.0` 星尘（其余 `28` 人已自然消耗归 `0`）。
