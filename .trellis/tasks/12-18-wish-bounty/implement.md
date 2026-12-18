# 执行计划：心愿墙星尘悬赏

## 1. 数据库（先做，先测）

1. 底座 `packages/shared/migrations/fixtures/wish_bounty_baseline.sql`：复用 `creator_reward_no_secondary_baseline.sql` + `20261216_creator_reward_no_secondary.sql` 得到生产现行 billing（脚本核对两个资金函数 src md5 与生产一致），再补心愿相关表/约束/索引/函数的生产原文（只读采集，CRLF→LF）与最小 `app_core.can_discover_character` 依赖表。
2. 迁移 `packages/shared/migrations/20261219_wish_bounty.sql`：
   - `lock_timeout 5s`；前置守卫：目标表、函数存在；两个资金函数 src md5 等于采集值；心愿四个函数 src md5 等于采集值。
   - 建两张 billing 表（RLS、只授权 service_role SELECT）、两列、索引、COMMENT。
   - 约束扩展（ledger 读现有表达式拼接；通知 kind/形状重建）。
   - 资金函数精确替换（每处恰好命中一次）并核对替换后 md5。
   - 新建/改写函数，授权；pg_cron 两层 IF。
   - 末尾自检：新函数 ACL、约束接受新类型。
3. 测试 `scripts/test-wish-bounty-migration.sh` + `tests/wish_bounty_seed.sql` + `tests/wish_bounty_scenarios.sql`（一次性 PG17 容器、非超级用户执行场景）：
   - 锁被占 → 迁移超时零改动；执行两次幂等；资金函数原文漂移 → 守卫整份回滚。
   - 发布：免费/悬赏扣款、余额不足整条不落、同 id 重试不重扣、不同内容 409；分成池优先扣。
   - 撤回：无回应退款（分成池恢复）、有回应 409、重复撤回安全。
   - 回应：旧卡、同作者第二张、自己的卡、过期都拒绝；免费心愿旧行为不变。
   - 到期：0/1/多张三种分支、通知；分配到期按轮数（含分支继承轮不计、去重）、全 0 平分、余数归属。
   - 手动分配：总额不符/给无效卡/负数/小数/超 60 字评价拒绝；成功后评价进评论并标记；重复 request_id 幂等、换 id 409；手动与到期任务交错不重复发。
   - 对账：`sum(hold) = sum(award)+sum(refund)+sum(在托管)`；每条 ledger 与业务行一一对应；`wish_bounty_award` 计入分成池。
   - 权限：service_role 不能直接调 billing 新函数和到期函数；anon/authenticated 什么都不能调。

## 2. 共享契约与后端

- `shared/src/api/character-wishes.ts`、`notifications.ts`、`character-social.ts`、`creator-characters.ts`、创作数据契约。
- `features/character-wishes/repository.ts` 改直连 `callDbFunction`；新增 `allocate`。
- `routes/character-wishes.ts`：错误映射（按 message 映射 409 code，余额不足 402），日志字段；新路由 allocation。
- `routes/creator-characters.ts` 关联失败带 reason。
- `routes/notifications.ts` 解析新 metadata。
- `features/character-social/repository.ts` 评论加 `is_wish_owner_review`。
- `wallet-spending.ts` 三种文案；`creator/analytics-query.ts` 收益加悬赏。

## 3. 前端

列表 / 发布抽屉 / 详情 + 规则抽屉 / 分配页 / 通知跳转 / 评论标签。React Query hooks 放 `lib/api/character-wishes.ts`。

## 4. 文档

registry、`docs/architecture/creator-lobby-growth.md`、`generation-billing.md`、玩家助手与写卡助手手册、模块知识（module-updates.json）。

## 5. 验证命令

```bash
bash scripts/test-wish-bounty-migration.sh
pnpm lint:migrations && pnpm lint:db-contract && pnpm lint:backend-logging && pnpm lint:complexity
pnpm --filter @miniapp/shared test
pnpm --filter @miniapp/backend test -- character-wish wallet-spending notifications
pnpm --filter @miniapp/frontend test -- notifications recharge
pnpm -r typecheck
pnpm --filter @miniapp/frontend build
```

## 6. 环境验证与发布

1. TEST：workflow `mode=apply environment=test` 单文件执行；MCP 只读核对 shape/ACL/约束。
2. Railway development（DEV_AUTH_BYPASS，`curl --http1.1`）：发布悬赏、余额不足、撤回退款、列表筛选排序、回应拒绝原因、详情字段；到期路径 TEST 无 pg_cron，以本地脚本为准。
3. 对账 SQL（TEST/生产只看聚合）：

```sql
SELECT
  (SELECT coalesce(sum(-amount),0) FROM billing.wallet_ledger WHERE entry_type='wish_bounty_hold') AS held,
  (SELECT coalesce(sum(award_credits),0) FROM billing.wish_bounty_awards) AS awarded,
  (SELECT coalesce(sum(b.bounty_credits),0) FROM billing.wish_bounties b WHERE b.status='refunded') AS refunded,
  (SELECT coalesce(sum(bounty_credits),0) FROM billing.wish_bounties WHERE status IN ('collecting','allocating')) AS escrow;
-- held = awarded + refunded + escrow
```

4. 生产：迁移 → 核对 → 后端（Railway）→ 前端（Vercel）；发布后核对 pg_cron 任务存在、`cron.job_run_details` 无失败，按日对账。
5. 建议纳入 `packages/ui-tests`：心愿墙筛选/排序、发布带悬赏、详情规则抽屉、分配页（预分、全给它、确认）。本次先补 fixture 与 `@wishes` 场景，真实扣款不在模拟里验证。
