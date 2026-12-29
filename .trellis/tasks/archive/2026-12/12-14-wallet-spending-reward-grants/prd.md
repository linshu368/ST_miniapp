# 钱包明细补充奖励赠送入账记录（PRD）

## 1. 背景与问题

线上用户反馈「挂简介领星尘」领取后未收到星尘，实际排查确认 `POST /api/bio-link/claim` 已成功经 `billing.grant_bonus_credits` 入通用钱包（`main_credits`），但用户领取后立即查看「我的 → 消费明细」（`/profile/spending`）时，页面只展示模型/媒体/状态刷新扣费和退款，不展示任何奖励赠送入账流水，导致用户误以为奖励未到账。

## 2. 需求与范围

1. **后端明细聚合扩展（`GET /api/wallet/spending`）**：
   - 保留既有文本对话扣费、语音/图片/视频/状态更新扣费以及文本/视频原路退款明细。
   - 补充 `billing.wallet_ledger` 中常见星尘奖励与赠送入账流水：
     - 简介挂链接领取：`bio_link_reward`（`简介挂链接奖励`，支持按 `metadata.days` 展示领取天数）
     - 每日签到：`checkin_bonus`（`每日签到奖励`）
     - VIP 开通赠送：`vip_bonus`（`VIP 开通赠送`）
     - 邀请好友：`invite_reward`（`邀请好友奖励`）
     - 官方社群：`community_reward`（`加入社群奖励`）
     - 影像广场分享：`image_plaza_share_reward`（`广场分享奖励`）
     - 问卷填写：`survey_reward`（`问卷填写奖励`）
     - 心愿墙奖励：`wish_reward`（`心愿奖励`）
     - 创作者激励：`creator_reward`（`创作激励`）
     - 正向运营/新人赠送：`adjustment` 且 `reference_type IN ('signup_bonus', 'outreach_grant')` 且 `amount > 0`（`新人注册赠送` / `官方赠送`）
   - 排除负向调整（如调账扣减）及内部合并流水（`bonus_merge`），避免误展示为赠送。
   - 按 `created_at` 倒序合并返回，每类独立限 100 条，不因高频聊天扣费挤掉赠送记录。
2. **契约兼容扩展（`@miniapp/shared`）**：
   - 在 `WalletSpendingRecord` 兼容新增可选字段 `direction?: 'debit' | 'credit'`，保留既有正数 `charged_amount` 与退款字段语义。
3. **前端页面升级（`/profile/spending` 与「我的」入口）**：
   - 入口文案与页面标题由「消费明细」改为「星尘明细」，副标题同步为「最近消费、退款与奖励赠送」，空态与错误提示文案同步调整。
   - 入账行（奖励赠送与原路退款）统一以 `+XX.X` 与区分色（绿色系）展示，奖励赠送行使用礼盒图标区分；扣费行保持 `-XX.X`。
   - 路由路径 `/profile/spending` 保持不变以兼容既有跳转与监控模板。
4. **多端策略**：
   - 已与用户确认本功能为各端共有（`shared_all`），TG 小程序、Web 与 Android 统一展示。

## 3. 约束与非目标

- 只读查询现有 `billing.wallet_ledger`，不修改数据库结构、不新增 migration、不改动任何计费或钱包余额写入逻辑。
- 不在本任务中新增分页或筛选 Tab，保持最小充分改动。

## 4. 验收标准

1. 用户领取简介挂链接星尘、每日签到或获得其他奖励赠送后，在「我的 → 星尘明细」中能看到对应 `+XX.X` 入账记录（含准确时间、中文名称、状态与入账区分色）。
2. 原有文本、语音、图片、视频预扣/退款、状态更新扣费展示与正负号不受影响。
3. 负向 `adjustment`、`bonus_merge` 及他人流水不会出现在当前用户的明细中。
4. 任意一段账本查询失败时整个接口返回错误（不返回残缺明细）。
5. `shared`、`backend`、`frontend` 全量 typecheck、相关单测、`lint:complexity`、`lint:backend-logging` 与前端 lint 均通过。
