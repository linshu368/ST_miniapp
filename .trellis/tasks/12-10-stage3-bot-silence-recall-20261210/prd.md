# 2026-12-10-bot-silence-recall：阶段 3 Bot 沉默召回实验

## 目标与实验契约

- **实验类型**：正式实验
- **主目标节点**：阶段 3（激活 → 沉浸）——注册后 72 小时内累计成功对话 ≥30 轮（触发池 72h 沉浸率）
- **相邻护栏节点**：阶段 4（付费 / ARPU），结项须满足「无恶化」才可放量；额外观测 Bot `403` 不可达率
- **核心假设**：对已聊满 5–29 轮且沉默 ≥4 小时的可触达 TG 新用户，由主 Bot 以最后聊天的角色口吻发 1 条私信并附一键直达该对话的 `web_app` 按钮，能把人拉回开启第二顿、显著拉升触发池 72h 沉浸率（当前基线 22.6%），且不伤害阶段 4 付费。

## 范围与设计

1. **数据库落位（`packages/shared/migrations/20261210_bot_silence_recall.sql` + `docs/db/registry.yaml`）**
   - `features.bot_pm_permissions`（坐标 `features × S 状态`，权威写入 `backend/src/features/growth/pm-permission.ts`，永久保留随 `app_core.users` 级联删除）：记录 TG 用户 `allows_write_to_pm` 状态与第 5 轮原生授权弹窗结果，不往 `app_core.users` 热表加列。
   - `features.bot_silence_recall_deliveries`（坐标 `features × S 状态`，权威写入 `backend/src/features/growth/bot-silence-recall.ts`，永久保留随 `app_core.users` 级联删除）：主键 `(experiment_key, user_id)` 保证每人每实验至多评估/发送一次，记录对照组保留、发送成功或 403/400 失败状态。
2. **共享契约（`packages/shared/src/api/`）**
   - `growth-experiments.ts` 新增 `EXP_BOT_SILENCE_RECALL_20261210_KEY` 与 `BotSilenceRecallExperimentParamsSchema`。
   - `growth.ts` 新增 `RecordTelegramPmPermissionBodySchema` 与 `RecordTelegramPmPermissionData`。
3. **后端（`packages/backend/src/`）**
   - `/api/growth/miniapp-entry` 顺带持久化 `initData.user.allows_write_to_pm`（不覆盖已通过原生弹窗获得的 `true`）。
   - 新增 `POST /api/growth/telegram-pm-permission` 记录前端第 5 轮原生 `requestWriteAccess()` 结果。
   - 新增 `bot-silence-recall.ts` 与 `bot-silence-recall-job.ts`（每 15 分钟扫描一次，北京时间 `00:30–08:30` 免打扰，严格 50/50 触发池分流，5s 超时不重试，`403` 自动回写不可达标记）。
4. **前端（`packages/frontend/src/`，零多余 UI）**
   - `lib/telegram/hooks.ts` 封装 `hasTelegramWriteAccess()` 与 `requestTelegramWriteAccess()`。
   - `hooks/use-chat-page.ts` 在 TG 端第 5 轮点击发送时（`localStorage` 终身仅 1 次且当前未授权）异步触发一次原生 `requestWriteAccess()`，并将结果上报后端；非 TG 端（Web）完全不触发。

## 验收标准

- `pnpm -r typecheck`、`pnpm lint:db-contract`、`pnpm lint:complexity`、`pnpm lint:migrations`、`pnpm lint:backend-logging` 全部通过。
- 新增 `bot-silence-recall.test.ts` 覆盖免打扰时段、文案 HTML 转义与 `web_app` 按钮、403/400 错误分类、对照组不发送与重复发送幂等性。
