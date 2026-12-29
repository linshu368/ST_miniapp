# 2026-12-29-direct-room：阶段 2 新用户首次打开跳过广场直进高转化角色卡实验

## 前置收口：`2026-12-07-head-cards`（22 天数据归档）

- **样本量**：Control (`native_top6`) `561` 人 vs Treatment (`data_top6_r1`) `538` 人（跑满 22 天）
- **核心结果**：
  - 节点 2 激活（首会话 ≥5 轮，全量分母）：`30.5% → 34.6%`（`+4.1pp`；开聊分母 `55.9% → 63.3%`，`+7.4pp`）
  - 节点 3 留存（护栏）：`18.4% → 19.3%`，成熟 D1 次留 `18.1% → 19.2%`
  - 节点 4 付费：实付 `11 (2.0%) → 12 (2.2%)`，ARPU `¥1.569 → ¥1.422`
- **下游检查结果**：`无恶化`
- **选卡产出与动作**：为避免进房前路径重叠干扰，关闭 `2026-12-07-head-cards`，提取其中首会话 ≥5 轮转化最高且在架的 Top-3 角色卡作为 `2026-12-29-direct-room` 落地卡池：
  1. `73deb475-142f-415e-8fe7-0c53b64a51b9`（首会话 ≥5 轮 `75.0%`，≥10 轮 `58.3%`）
  2. `62662313-6475-47f5-b30f-229a9995d772`（首会话 ≥5 轮 `69.2%`，≥10 轮 `53.8%`）
  3. `774e928c-ac8d-42d0-9fc2-d1bba6bae301`（首会话 ≥5 轮 `57.7%`，样本 n=26）

## 实验契约声明（`2026-12-29-direct-room`）

- **实验类型**：正式假设实验
- **主目标节点**：**节点 2（注册 → 激活）** — 注册后首次会话内完成真实对话 ≥5 轮（全量入组新用户分母）
- **护栏节点**：**节点 3（激活 → 留存）** — 激活用户在 D1–D3 内再次回来且累计 ≥30 轮
- **实验假设**：近 7 天基线有 `40.4%` 新用户在广场未进房即流失；对 Telegram MiniApp 首次进入（0 轮）的新用户跳过广场直进高转化角色卡对话页（角色先开口 + 前 3 轮破冰词 + 前 5 轮 Gemini 3 Flash + 顶栏「返回发现」随时回广场），仅在首次打开生效一次，可显著提升全量激活率且不恶化节点 3 留存。
- **对照组（Control）**：`enabled: false`，首次进入停留在角色广场自由选卡
- **实验组（Treatment）**：`enabled: true, character_ids: [Top-3 角色卡]`，按用户 ID 确定性分配一张落地卡，首次进广场时自动跳转一次对话页
- **复盘节奏**：上线后 **3 天（2027-01-01）** 与 **7 天（2027-01-05）** 对比两组全量激活率、进房率、首条消息率与 D1/节点 3 留存
- **下游检查结果（实验结束时填写）**：待观察（取值：`无恶化 / 待观察(样本不足) / 恶化`；放量前提为 `无恶化`）

## 技术改动

1. `packages/shared/src/api/growth-experiments.ts` & `packages/shared/src/api/settings.ts`：新增 `EXP_DIRECT_ROOM_20261229_KEY`、`DirectRoomExperimentParamsSchema` 与 `UserOnboardingSchema.direct_room`。
2. `packages/backend/src/features/growth/direct-room-experiment.ts` & `packages/backend/src/routes/user-onboarding.ts`：仅对 Telegram MiniApp 原生、24h 内注册且 `total_round === 0` 的新用户在 `GET /api/users/onboarding` 同点分桶入组（`persist: true`），实验组返回确定性落地卡 ID，异常一律 fail-open 返回 `null`。
3. `packages/frontend/src/components/onboarding/direct-room-redirect.tsx`、`use-onboarding.ts`、`onboarding-store.ts`、`characters/page.tsx`：本地无引导缓存的首次打开立即拉取 `/api/users/onboarding`（老用户命中 `localStorage` 零请求），实验组首次进广场单次 `router.push` 进入对话页（`source=discover` 保留「返回发现」），带 `?continuation=` 分享参数或已明显滚动浏览时不打断。
