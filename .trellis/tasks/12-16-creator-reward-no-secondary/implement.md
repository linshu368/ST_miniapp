# 执行计划（implement.md）：作者分成星尘不参与二次分成

## 1. 交付文件清单

1. `packages/shared/migrations/20261216_creator_reward_no_secondary.sql`
   - 前置对象与函数形状守卫（不匹配整份回滚）；
   - `billing.user_wallets` 新增 `creator_reward_credits` 与边界 `CHECK` + 纵深防御夹紧触发器；
   - `billing.wallet_ledger` 新增 `creator_reward_delta`；
   - `billing.character_creator_rewards` 新增 `excluded_reward_credits` 并更新 `character_creator_rewards_check1`；
   - 仅首次建列时按 $O(N)$ 前缀和极值公式精确回填历史作者存量分成池；
   - 更新 `grant_bonus_credits`、`apply_wallet_debit`、`settle_image_plaza_generation`、`charge_voice_usage`、`reconcile_llm_usage`、`refund_wallet_debit`、`grant_character_creator_reward`、`reverse_character_creator_reward`（保持函数签名、owner、`SECURITY DEFINER`、`SET search_path TO 'pg_catalog'` 与既有 ACL 不变）；
   - 末尾自检（所有钱包 `0 <= creator_reward_credits <= main_credits`）。
2. `packages/shared/migrations/fixtures/creator_reward_no_secondary_baseline.sql`
   - 从生产当前表结构与迁移前函数原文构建的隔离本地 PG17 底座。
3. `packages/shared/migrations/tests/creator_reward_no_secondary_scenarios.sql`
   - 覆盖存量回填、全额分成池 0 二次分成、混合池 0.1 小数精确计提、非对话消费（生图/语音/状态栏/小说）优先核销分成池、退款原路恢复防洗白、撤回分成优先扣作者分成池且保护对话预留、非超管/API 角色 ACL 校验。
4. `scripts/test-creator-reward-no-secondary-migration.sh`
   - 一次性本地 PG17（或 `--network none` Docker 容器）完整回归：前置行为确认 → 锁超时回滚验证 → 迁移连跑两遍幂等验证 → 全场景断言 → 函数形状不符拒绝验证。
5. `docs/db/registry.yaml` & `docs/architecture/generation-billing.md`
   - 同步登记三张表新增列说明与“作者分成星尘优先划扣且不参与二次分成”的架构现状。

## 2. 执行与验证步骤

1. **阶段 A（底座与迁移编写）**
   - 固化生产前置函数与表结构 fixture；
   - 编写 `20261216_creator_reward_no_secondary.sql` 及场景断言 SQL、隔离执行脚本。
2. **阶段 B（本地隔离 PG17 与仓库静态检查）**
   - 运行 `bash scripts/test-creator-reward-no-secondary-migration.sh`
   - 运行 `pnpm lint:migrations`
   - 运行 `pnpm lint:legacy`
   - 运行 `pnpm lint:backend-logging`
   - 运行 `pnpm --filter @miniapp/shared test` 与受影响包 `typecheck`（`pnpm -r typecheck`）
   - 运行 Trellis 门禁检查（`logging_planning_gate.py`、`surface_policy_gate.py`、`module_knowledge.py check`）
3. **阶段 C（文档与规范同步 + 提交前人工审核）**
   - 更新 `docs/db/registry.yaml`、`docs/architecture/generation-billing.md` 与 `module-updates.json`；
   - 汇总全部变更路径、diff 摘要与测试结果，呈交用户审核后按规范提交（不自动 commit、不自动 push、不直接写远端数据库）。

## 3. 远端发布与回滚门禁（合入 main 后执行）

1. **按日对账（执行前后各一次）**：核对 `billing.wallet_ledger` 与 `billing.character_creator_rewards` 已结束自然日笔数与总额不变。
2. **TEST 环境**：经 GitHub Actions `db-migrate.yml`（`mode=apply, environment=test`）单文件执行并核验结构、约束与读写。
3. **生产环境**：经用户独立明文授权后，通过 `db-migrate.yml`（`mode=apply, environment=production, confirm_production=RUN_PRODUCTION_MIGRATION`）执行，核对 74 位作者回填总额与线上新分成流水。
4. **回滚 / Forward-Fix**：已执行迁移文件严禁改写；若需恢复二次分成行为，单独提交 forward-fix 迁移将 `grant_character_creator_reward` 改回按全额 `charged_credits` 计提，保留已记录的账本列与历史数据。
