# 技术设计（Design）

## 1. 复用调研

- **Shared 契约**：复用 [packages/shared/src/api/wallet.ts](packages/shared/src/api/wallet.ts) 的 `WalletSpendingRecord` 与 `GetWalletSpendingData`，仅兼容新增可选 `direction?: 'debit' | 'credit'`，不另建新 DTO 或新接口。
- **Backend 路由与仓储**：复用 [packages/backend/src/routes/wallet.ts](packages/backend/src/routes/wallet.ts) 的 `GET /api/wallet/spending`、[MiniappWalletRepository.ts](packages/backend/src/infrastructure/repositories/MiniappWalletRepository.ts) 的 `listSpending` 与 [wallet-spending.ts](packages/backend/src/infrastructure/repositories/wallet-spending.ts) 的账本分段查询模式；复用既有 `toNumber` 与 `wallet-mapping.ts` 映射函数。
- **Frontend Hooks 与页面**：复用 [packages/frontend/src/lib/api/payment.ts](packages/frontend/src/lib/api/payment.ts) 的 `useWalletSpendingQuery`（已配置 `staleTime: 0`、`refetchOnMount: 'always'`）、[profile/spending/page.tsx](<packages/frontend/src/app/(main)/profile/spending/page.tsx>)、[profile-stardust-balance.tsx](packages/frontend/src/components/profile/profile-stardust-balance.tsx) 与 [document-title.ts](packages/frontend/src/web/document-title.ts)。
- **数据库**：复用现有 `billing.wallet_ledger` 及索引 `idx_miniapp_wallet_ledger_user_created (user_id, created_at DESC)`，不新建表/列/RPC。

## 2. 详细设计

### 2.1 Shared 契约

在 `WalletSpendingRecord` 新增：

```ts
/** 资金变动方向：credit 为入账（退款/奖励赠送），debit 为扣费；缺省时由调用方按退款标记兜底 */
direction?: 'debit' | 'credit';
```

### 2.2 Backend 查询与映射

在 `packages/backend/src/infrastructure/repositories/wallet-spending.ts` 新增 `listRewardGrants(db, userId)`：

- 并行发出两段带 `AbortSignal.timeout(5_000)` 的 `billing.wallet_ledger` 查询（按 `user_id` + `created_at DESC` 限 100 条）：
  1. `entry_type IN ('bio_link_reward', 'checkin_bonus', 'vip_bonus', 'invite_reward', 'community_reward', 'image_plaza_share_reward', 'survey_reward', 'wish_reward', 'creator_reward')`
  2. `entry_type = 'adjustment'` 且 `reference_type IN ('signup_bonus', 'outreach_grant')`
- 映射规则：
  - 仅保留 `toNumber(row.amount) > 0` 的行（防负向调整误入）。
  - `id`: `reward:${row.entry_type}:${row.id}`（全局唯一稳定键）。
  - `direction: 'credit'`，`source_label: '奖励赠送'`，`status: 'charged'`，`charged_amount: toNumber(row.amount)`，并带可选 `main_delta` / `bonus_delta`。
  - `bio_link_reward` 若 `metadata.days` 为大于 1 的正整数，状态文案显示 `已领取（${days}天）`，否则 `已领取`；其余奖励显示 `已到账`。
- `MiniappWalletRepository.listSpending` 将 `usage_charges`、`listMediaSpending`、`refundRows`、`listRewardGrants` 改为 `Promise.all` 并行执行，减少总往返延迟；同时为既有扣费行补 `direction: 'debit'`、为退款行补 `direction: 'credit'`。

### 2.3 Frontend 展示与缓存

- `profile/spending/page.tsx`：
  - 标题「星尘明细」，副标题「最近消费、退款与奖励赠送」，空态「还没有星尘收支记录」，错误提示「星尘明细没加载出来，再试一次吧」。
  - `SpendingRow` 通过 `const credit = item.direction === 'credit' || Boolean(item.refund_of) || item.source_label === '原路退款'` 判定入账，入账展示 `+XX.X`（绿色区分色），奖励行图标使用 `Gift`。
- `profile-stardust-balance.tsx` 入口文案与 `web/document-title.ts` 标题改为「星尘明细」。
- `useDailyCheckinMutation` 成功后顺带 `invalidateQueries({ queryKey: paymentKeys.spending() })`（与 `useBioLinkClaimMutation` 一致）。

## 3. 可靠性与最小充分方案

- **超时与故障隔离**：所有新增 `wallet_ledger` 查询均设 `AbortSignal.timeout(5_000)`；任一分段失败抛错，整体返回 500，不返回残缺账单。
- **幂等与并发**：纯只读查询，无写操作、无锁、无事务竞争。
- **可观测性**：复用 `platform/observability/http.ts` 对 `GET /api/wallet/spending` 的 HTTP 终态日志与 Supabase transport 观测（`db.supabase`），不新增冗余业务日志，也不输出流水正文。
- **拒绝的过度设计**：不引入通用账本抽象层、不新开 `/api/wallet/ledger` 平行接口、不增加额外筛选 Tab 或后端分页（与既有单页最近 100 条模型一致）。

## 4. 演进与发布顺序

- **兼容发布顺序**：**先发布 Frontend（或前后端一起发布），再发布 Backend**。前端先上线时兼容老后端无 `direction` 字段的响应（继续用 `refund_of`/`source_label` 兜底），后端随后上线返回 `direction: 'credit'` 后前端立即以 `+XX.X` 展示，零窗口误显 `-30.0`。
- **回滚**：纯应用层只读改造，直接回滚前端/后端部署即可，无数据影响。
