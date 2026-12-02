# 任务分解与验证

## 实现

1. migration `packages/shared/migrations/20261201_novel_paywall.sql` + `scripts/test-novel-paywall-migration.sh`；`docs/db/registry.yaml` 登记新 kind / entry_type / 函数 / key。
2. shared 契约：`novels.ts` 加配置、`NovelPaywall`、`NovelChapter.trial`、解锁请求 / 响应。
3. 后端：
   - `chapters.ts` `trialParagraphs`（+ 单测：整段、截句末、硬截、代理对、空、预算外）；
   - `catalog.ts` 快照带 `charCount` 与 `paywall` 配置；
   - `paywall.ts` 判定；`infrastructure/repositories/NovelUnlockRepository.ts`；
   - `feed.ts` 详情 / 章节 / 解锁；`routes/novels.ts` 新路由与错误码映射、缓存头、日志字段；
   - safe-log 白名单补新字段。
4. admin-client：`configSchemas.ts` + `menu.ts` 登记 `novel_paywall_config`。
5. 前端：API hooks、详情面板、目录锁、阅读器锁定模式、弹窗、回页刷新。
6. ui-tests：fixture 加付费书（试读 / 会员 / 已解锁三种状态）与解锁接口；`@novels` 加场景。

## 验证命令

```bash
pnpm --filter @miniapp/shared test && pnpm -r typecheck
pnpm --filter @miniapp/backend test -- novels
pnpm lint:backend-logging && pnpm lint:complexity && pnpm lint:db-contract
pnpm --filter @miniapp/frontend build
pnpm test:ui --grep @novels
bash scripts/test-novel-paywall-migration.sh   # TEST 库
```

## 失败路径（必须覆盖）

- 会员状态读取失败 → 详情 / 章节 503，前端显示重试，不显示锁。
- 直接请求付费书第 2 章（非会员）→ 403 `NOVEL_LOCKED`，阅读器显示锁卡。
- 价格被改 → 409，弹窗提示新价格，不扣钱。
- 余额不足 → 402 `INSUFFICIENT_CREDITS`，跳星尘商店并带回阅读页。
- 连点两次 / 网络重试 → 只扣一次（migration 测试脚本并发调用断言流水一条）。
- 会员解锁按钮不出现；会员调用解锁接口 → `outcome:'vip'` 不扣。
- 付费墙关闭 → 全部免费、章节恢复 1 天缓存。

## 人工场景（TEST 环境，真机）

1. 非会员：详情「免费试读」→ 读到试读末尾渐隐 + 弹窗 → 以后再说 → 文末「继续阅读」入口仍在 → 返回键先关弹窗。
2. 星尘解锁：余额足够 → 二次确认 → 扣 180（看钱包专项先扣）→ 原位置接着读。
3. 开通 VIP：跳会员页 → 支付 → 回到阅读页原位置接着读。
4. 会员过期（测试库改 valid_until）：弹窗文案「续费」、进度保留。
5. 翻页模式同 1–3。
