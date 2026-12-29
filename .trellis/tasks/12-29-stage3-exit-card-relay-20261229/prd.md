# 【阶段3】stage3-2026-12-29-exit-card-relay：首卡退出轻换卡接力实验

## 目标与实验契约

- **实验类型**：正式实验（阶段 3：激活 → 72h 沉浸 ≥30 轮）
- **实验 Key**：`stage3-2026-12-29-exit-card-relay`（采用 `stageX-` 前缀约定）
- **主目标节点**：阶段 3（触发池的 72h 沉浸率 = 注册后 72 小时内累计成功对话 ≥30 轮）
- **专属过程指纹**：玩过 ≥2 张卡比例、接力半屏点击进房率
- **相邻护栏节点**：阶段 4（付费 / ARPU），结项须满足「无恶化」
- **核心假设**：5–19 轮流失用户中 72%–83% 全程只聊过 1 张卡；当 Telegram 新用户只聊过当前这 1 张卡且在 3–25 轮之间点返回离开时，给出 3 张题材错开的 Top 高沉浸角色卡一键直达开聊，能显著提升「跨到第 2 张卡」比例并拉高 72h 沉浸率。

## 设计与实现范围（零 DB 迁移）

1. **共享契约与后台阶段标签**
   - `packages/shared/src/api/growth-experiments.ts`：新增 `EXP_STAGE3_EXIT_CARD_RELAY_20261229_KEY`、`ExitCardRelayExperimentParamsSchema`、`DEFAULT_EXIT_CARD_RELAY_CHARACTER_IDS`（4 张高沉浸在架卡，自动剔除当前卡后取前 3 张）及 `resolveExperimentStageLabel(key)`（识别 `stage2-` / `stage3-` / `stage4-`）。
   - `packages/shared/src/api/growth.ts`：新增 `GET /api/growth/exit-card-relay` 与 `POST /api/growth/exit-card-relay/events` 契约。
   - `packages/admin/src/components/GrowthExperimentsConfigEditor.tsx`：卡片标题旁自动显示 `阶段2 / 阶段3 / 阶段4` 中文标签。
2. **后端（`packages/backend/src/`）**
   - `UserMarksRepository.ts`：新增 `exitCardRelayTriggered: 'exit_card_relay.triggered'` 一次性标记。
   - `features/growth/exit-card-relay-experiment.ts`：第 3 轮预取使用 `persist: false`（不提前污染入组），校验仅聊过 1 张卡并解析封面地址；真正点击返回离开时由 `POST /api/growth/exit-card-relay/events`（`action='triggered'`）对称落入 `analytics.experiment_assignments` 并写 `user_marks`。
   - `routes/exit-card-relay.ts`：注册 `GET /api/growth/exit-card-relay` 与 `POST /api/growth/exit-card-relay/events`（`@frontend-ready: true`，仅 Telegram 原生会话入组）。
3. **前端（`packages/frontend/src/`）**
   - `hooks/use-exit-card-relay.ts`：聊天满 3 轮后静默预取，点左上角返回 / 原生返回键时 0ms 拦截：Control 直接返回大厅并异步记入组，Treatment 0ms 弹出底部半屏 `ExitCardRelaySheet`。
   - `components/growth/exit-card-relay-sheet.tsx`：复用 `Sheet` 与 `CharacterCoverImage`，点卡片一步直达 `/chat/{id}`，点「直接返回大厅」照常离开。

## 验收标准

- `vitest` 单测、`pnpm -r typecheck`、`pnpm --filter @miniapp/frontend build:web`、`pnpm lint:complexity`、`pnpm lint:backend-logging`、`pnpm lint:imports` 全部通过。
