# 执行计划（Implement）

## 1. 实施步骤

1. **Shared 契约**：在 `packages/shared/src/api/wallet.ts` 为 `WalletSpendingRecord` 增加可选 `direction?: 'debit' | 'credit'`。
2. **Backend 仓储与映射**：
   - 在 `packages/backend/src/infrastructure/repositories/wallet-spending.ts` 新增 `listRewardGrants`，补充全部奖励赠送 `entry_type` 及 `signup_bonus` / `outreach_grant` 正向赠送查询与映射，为视频/媒体/状态刷新记录补齐 `direction`。
   - 在 `packages/backend/src/infrastructure/repositories/wallet-mapping.ts` 为文本扣费与退款记录补齐 `direction`。
   - 在 `packages/backend/src/infrastructure/repositories/MiniappWalletRepository.ts` 的 `listSpending` 中并行读取并合并 `listRewardGrants`。
3. **Frontend 展示与文案**：
   - 更新 `packages/frontend/src/app/(main)/profile/spending/page.tsx`（标题、副标题、空态/错误态文案、入账 `+XX.X` 与绿色区分色、奖励行图标）。
   - 更新 `packages/frontend/src/components/profile/profile-stardust-balance.tsx` 与 `packages/frontend/src/web/document-title.ts` 文案为「星尘明细」。
   - 更新 `packages/frontend/src/lib/api/payment.ts` 的 `useDailyCheckinMutation` 刷新 `paymentKeys.spending()`。
4. **单测更新**：
   - 扩展 `packages/backend/src/infrastructure/repositories/MiniappWalletRepository.test.ts`，覆盖奖励赠送（含 `bio_link_reward` 多天/单天、`checkin_bonus`、`vip_bonus`、`signup_bonus`、`outreach_grant`）、过滤负向 `adjustment` / `bonus_merge` / 他人数据，以及查询失败抛错路径。

## 2. 验证清单

- `pnpm --filter @miniapp/shared test`
- `pnpm --filter @miniapp/backend test -- src/infrastructure/repositories/MiniappWalletRepository.test.ts`
- `pnpm -r typecheck`
- `pnpm --filter @miniapp/frontend lint`
- `pnpm lint:complexity`
- `pnpm lint:backend-logging`
- 规划门禁检查：`logging_planning_gate.py`、`surface_policy_gate.py`
- 失败路径检查：验证账本读失败抛错不返回残缺列表；验证 `direction` 缺失时前端仍对退款显示 `+`。
- 人工验收提醒：提醒后续将奖励赠送入账场景纳入 `packages/ui-tests`（复用 `spending-video` 同页路径 `/profile/spending`）。
