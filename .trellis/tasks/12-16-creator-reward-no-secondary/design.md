# 技术设计：作者分成星尘不参与二次分成

## 1. 复用调研与方案取舍（门禁 1 & 3：复用与最小充分方案）

### 1.1 已检索并复用的现有原语

- `billing.user_wallets`：用户钱包权威余额行锁边界（`protect_chat_reserved_balance` 触发器保护进行中对话预留）。
- `billing.wallet_ledger`：所有星尘增减的唯一事实流水表（`registry.yaml` 规定 `metadata` 键集合已冻结，不得往 `metadata` 塞新键）。
- `billing.grant_bonus_credits`：包括 `creator_reward` 在内的全部非充值星尘入账唯一 RPC。
- `billing.apply_wallet_debit` / `billing.refund_wallet_debit`：主聊天、视频预扣、状态栏刷新、小说解锁、新版语音的统一扣款与退款 RPC。
- `billing.settle_image_plaza_generation` / `billing.charge_voice_usage` / `billing.reconcile_llm_usage`：现存直接 `UPDATE billing.user_wallets` 的三条计费/对账 RPC。
- `billing.charge_llm_usage` → `billing.grant_character_creator_reward(billing.usage_charges)` / `billing.reverse_character_creator_reward(uuid)` / `billing.lock_character_creator_wallets`：作者分成计提、撤回与双钱包字典序防死锁行锁。
- `packages/backend/src/features/creator/analytics-query.ts`：创作者后台收益查询（仅读 `credited_amount` 与 `reversal_recovered_amount`）。
- `packages/backend/src/infrastructure/repositories/MiniappWalletRepository.ts` & `wallet-mapping.ts`：`select *` 后通过 `toWalletBalance` 显式映射 `main_credits`/`bonus_credits`/`total_credits`，忽略未知内部列。

### 1.2 拒绝的替代方案与过度设计

1. **拒绝复活 `user_wallets.bonus_credits` 作为作者分成专用钱包**：
   - 违反 `2026-12-09`“星尘只有一种，所有功能都能用”的产品规则；`shared/src/api/wallet.ts` 中标准/旗舰文本、图片、视频、语音均为 `main_only`，塞回 `bonus_credits` 会导致作者无法用分成星尘消费高阶模型与媒体，还会重新触发前端旧“专项星尘”UI 与 `wallet-bonus-grant` CI 守卫。
2. **拒绝新建独立表或逐笔 FIFO 核销流水表**：
   - 双池水位与 `user_wallets` 是严格 1:1、同域（`billing`）、同性质（`M`）、同事务锁与同生命周期，按 `docs/db/CONTRACT.md` §3.1 直接作为 `user_wallets` 的内部列最简洁，无需额外 JOIN 或新锁。
3. **拒绝向 `wallet_ledger.metadata` 或 `usage_charges.quote` 塞 JSON 字段**：
   - 违反 `CONTRACT.md` §3.3（计费分支值必须是真列，`wallet_ledger.metadata` 已冻结）。
4. **拒绝修改 Frontend / Admin / Shared 契约 / Backend TS 代码**：
   - 分成计提与钱包扣退 100% 收口在 `billing` 数据库 `SECURITY DEFINER` RPC 内，应用层零改动即可天然生效且支持先库后码/平滑回滚。

---

## 2. 数据结构与不变量设计

遵循 `docs/db/CONTRACT.md` §3.1 & §5 命名约定，在 `billing` 域三张 `active` 的 `M` 表各扩展一个强类型列（同步更新 `docs/db/registry.yaml` 的 `note`）：

### 2.1 `billing.user_wallets`

- 新增列：`creator_reward_credits numeric(14,1) NOT NULL DEFAULT 0`
- 新增约束：`user_wallets_creator_reward_credits_bounds_check`：
  `CHECK (creator_reward_credits >= 0 AND creator_reward_credits <= main_credits)`
- 语义：当前 `main_credits` 中属于“作者分成所得、不可参与二次分成”的未消耗水位；`main_credits - creator_reward_credits` 即为可参与分成的普通星尘池。

### 2.2 `billing.wallet_ledger`

- 新增列：`creator_reward_delta numeric(14,1) NOT NULL DEFAULT 0`
- 语义：该笔流水对 `user_wallets.creator_reward_credits` 的有符号变动量（`creator_reward` 入账为 `+p_credits`；消费划扣分成池为 `-v_from_reward`；原扣款退款恢复为 `+v_reward_restore`；分成撤回为 `-v_reward_rev`；其余流水为 `0`）。
- 作用：
  1. `grant_character_creator_reward` 直接按 `p_charge.debit_ledger_id` 读取该列，精确获知本轮扣费中有多少来自作者分成池；
  2. `refund_wallet_debit` 与 `reconcile_llm_usage` 读取原扣款流水的 `creator_reward_delta` 原路退回分成池，彻底封堵“扣款后失败退款把分成池洗白为普通池”的漏洞。

### 2.3 `billing.character_creator_rewards`

- 新增列：`excluded_reward_credits numeric(14,1) NOT NULL DEFAULT 0`
- 约束调整：
  - 新增 `character_creator_rewards_excluded_credits_check`：`CHECK (excluded_reward_credits >= 0 AND excluded_reward_credits < charged_amount)`
  - 原 `character_creator_rewards_check1` 更新为：`CHECK (reward_amount = round(((charged_amount - excluded_reward_credits) * reward_rate), 1))`
- 语义：记录本轮玩家实扣 `charged_amount` 中因属于分成池而被剔除不计提二次分成的星尘额。当整轮实扣全部来自分成池（`excluded = charged`）或剔除后四舍五入奖励为 `0` 时，直接 `RETURN` 不插行（保持 `reward_amount > 0` 原约束与创作者看板兼容）。

---

## 3. 核心账本函数状态流转

设扣减前钱包满足不变量 $0 \le R \le M$（$R = \text{creator\_reward\_credits}$，$M = \text{main\_credits}$）：

1. **`billing.grant_bonus_credits`（入账）**
   - `v_reward_delta := CASE WHEN p_entry_type = 'creator_reward' THEN p_credits ELSE 0 END;`
   - `UPDATE billing.user_wallets SET main_credits = main_credits + p_credits, creator_reward_credits = creator_reward_credits + v_reward_delta ...`
   - `INSERT INTO billing.wallet_ledger (..., creator_reward_delta) VALUES (..., v_reward_delta)`。

2. **消费出账（`apply_wallet_debit`、`settle_image_plaza_generation`、`charge_voice_usage`、`reconcile_llm_usage` 正向补扣）**
   - 持有 `billing.user_wallets FOR UPDATE` 行锁后，读取表上真实当前 `creator_reward_credits`（注意：`apply_wallet_debit` 在扣减对话预留计算可用余额前，先保存真实表水位 `v_actual_reward_pool := v_wallet.creator_reward_credits`）。
   - 优先划扣分成池：`v_from_reward := LEAST(v_actual_reward_pool, v_main)`。
   - 代数安全性：因 $0 \le R \le M$ 且 $0 \le v_{\text{main}} \le M$，更新后 $R' = R - \min(R, v_{\text{main}}) = \max(0, R - v_{\text{main}}) \le M - v_{\text{main}} = M'$ **恒成立**，即便存在并发对话预留也绝不会破坏 `0 <= R' <= M'` 或触发 `protect_chat_reserved_balance`。
   - `wallet_ledger` 写入 `creator_reward_delta = -v_from_reward`。

3. **防漏兜底触发器（纵深防御）**
   - 在 `billing.user_wallets` 上增加轻量 `BEFORE UPDATE` 触发器 `clamp_creator_reward_credits_on_wallet_update`（与现有 `protect_chat_reserved_balance` 同级）：若未来有任何未显式更新 `creator_reward_credits` 的直接写路径扣减了 `main_credits`（使得 `NEW.creator_reward_credits > NEW.main_credits`），自动按优先消耗分成池规则夹紧 `NEW.creator_reward_credits := GREATEST(0, LEAST(NEW.creator_reward_credits, NEW.main_credits))`，配合 `CHECK` 约束双重兜底。

4. **作者分成计提（`billing.grant_character_creator_reward(p_charge billing.usage_charges)`）**
   - 前置判断（非空规则、`charged_credits > 0`、非 `pending/free/failed/refunded`、`v_creator <> p_charge.user_id`、`charge_key` 未发过奖）保持原样。
   - 通过 `p_charge.debit_ledger_id` 查询 `billing.wallet_ledger.creator_reward_delta`：
     - `v_excluded := LEAST(p_charge.charged_credits, GREATEST(-COALESCE(v_debit_reward_delta, 0), 0));`
     - `v_eligible := p_charge.charged_credits - v_excluded;`
     - `IF v_eligible <= 0 THEN RETURN; END IF;`
     - `v_reward := round(v_eligible * (v_rule->>'rate')::numeric, 1);`
     - `IF v_reward <= 0 THEN RETURN; END IF;`
   - 后续欠款冲抵 `outstanding_debt`、调用 `billing.grant_bonus_credits(..., 'creator_reward', ...)`（自动把作者实得 `v_credit` 计入该作者的 `creator_reward_credits`！）及插入 `character_creator_rewards`（带 `excluded_reward_credits = v_excluded`）保持同一事务原子提交。

5. **退款与撤回（`refund_wallet_debit`、`reconcile_llm_usage` 负向退回、`reverse_character_creator_reward`）**
   - `refund_wallet_debit`：读取原扣款行 `v_debit.creator_reward_delta`，令 `v_reward_restore := LEAST(v_main, GREATEST(-COALESCE(v_debit.creator_reward_delta, 0), 0))`，退回 `main_credits + v_main` 的同时恢复 `creator_reward_credits + v_reward_restore`，退款流水记 `creator_reward_delta = +v_reward_restore`。
   - `reconcile_llm_usage`（`v_delta < 0` 多扣返还）：统计同 `reference_id` 净扣减的分成池额度 `v_net_reward_debit := GREATEST(-COALESCE(sum(creator_reward_delta), 0), 0)`，恢复 `v_reward_restore := LEAST(v_main, v_net_reward_debit)`。
   - `reverse_character_creator_reward`：从作者未预留余额回收 `v_from_main` 时，优先扣减分成池 `v_reward_rev := LEAST(w.creator_reward_credits, v_from_main)`，撤回流水记 `creator_reward_delta = -v_reward_rev`。

---

## 4. 历史存量一次性精确回填（$O(N)$ 无递归算法）

对历史存在 `entry_type = 'creator_reward'` 流水的作者（生产实测共 74 人），记其按 `(created_at, id)` 排序后的每条非 `bonus_merge` 流水的分成池冲击量为：

- `entry_type = 'creator_reward' AND amount > 0`：$d_k = +\text{amount}$
- `amount < 0`（任意消费扣费或分成撤回）：$d_k = \text{amount}$（负数）
- 其他正向入账：$d_k = 0$

对于递推式 $s_0 = 0,\ s_k = \max(0, s_{k-1} + d_k)$，由前缀和 $P_k = \sum_{i=1}^k d_i$ 可严格证明闭式解：
$$s_n = P_n - \min\left(0,\ \min_{1 \le j \le n} P_j\right)$$

- **复杂度与锁表现**：单次窗口扫描 $O(N)$，生产 74 位作者只读实测耗时 `< 50ms`，`0` 人超出 `main_credits`，46 人回填非零（合计 `93,062.0` 星尘）。
- **重跑幂等保护**：仅在迁移首次新增 `user_wallets.creator_reward_credits` 列（`v_col_created = true`）时执行一次历史回填；若同一迁移文件被重跑，跳过历史回填，绝不覆盖迁移后新发生的消费状态。

---

## 5. 可靠性、演进回滚与可观测性（门禁 2、4、5）

- **并发与死锁**：`charge_llm_usage` 与 `refund_llm_usage_charge` 已在扣退前调用 `billing.lock_character_creator_wallets` 按 `ORDER BY user_id FOR UPDATE` 同时锁住玩家与作者的 `user_wallets` 行；新增列位于同一行，锁顺序 100% 保持一致，无死锁。
- **锁与超时**：迁移单事务内设 `SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '60s';`。PG17 `ADD COLUMN ... NOT NULL DEFAULT 0` 为元数据常量默认值操作，无需重写全表；仅更新 46 行作者钱包。
- **前置守卫**：迁移开头校验目标表、约束以及被修改函数的预期锚点/形状，不匹配立即抛错整份回滚。
- **发布顺序与回滚**：
  - 数据库内部闭环，应用层无接口与字段变更；**先执行 TEST 迁移 → 验证 → 执行生产迁移**，无需重启或联动部署前后端。
  - 若需回滚业务规则（恢复允许分成星尘二次分成）：单独编写前向回滚迁移，将 `grant_character_creator_reward` 恢复为按全额 `charged_credits` 计提即可，已记录的 `creator_reward_credits` / `creator_reward_delta` / `excluded_reward_credits` 事实保留不删，无数据丢失。
- **日志与可观测性接入**：
  - 本次不新增 HTTP 路由、外部调用或后台轮询任务；完全复用 `features/generation/billing/settle.ts`、`apply-charge.ts`、`sync-job.ts` 既有的 Pino 计费结算与失败日志（`llm.billing.*`）及 HTTP 终态日志。RPC 签名与返回 JSON 结构保持兼容，异常时由既有 `{ err }` 安全投影输出，不记录敏感信息。
