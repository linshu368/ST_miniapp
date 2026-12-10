# Design：大厅推荐评分修复“僵尸高分卡吃老本”

## 1. 复用调研与最小充分方案

- **复用组件**：直接修改 `packages/backend/src/features/lobby/recommendation-ranking.ts` 中的质量评估纯函数（命名为 `effectiveCardQuality` 并导出以便单测直接锁定边界），复用 `features.lobby_ranking_scores` 既有列（`n_c`、`score`、`trusted_score`、`trusted_at`、`min_users`、`quality_version`）。
- **拒绝过度设计**：
  - 不改数据库表结构或 `persistRankingScores` 落表语义（DB 中 `trusted_score` 继续严格表示“最近一次 `n_c >= min_users` 成熟快照”，保持审计可追溯与回滚零成本）；
  - 不新增运行时配置开关。

## 2. 数学口径与边界条件

设当期合格用户数为 $n_c = \text{sampleSize}$，主池门槛为 $X_D = \text{minSample}$，当期窗口分为 $S_{\text{cur}} = \text{score}$，最近成熟可信分为 $S_{\text{trust}} = \text{trustedScore}$：

1. 若 `qualityVersion !== 'qualified-v1'` 或 `trustedAt` 缺失或 `now - trustedAt > 90d`：返回 `null`。
2. 若 $n_c \ge X_D$：返回 $S_{\text{cur}}$（当期成熟证据完全覆盖历史）。
3. 若 $S_{\text{trust}}$ 缺失：返回 `null`。
4. 若 $0 < n_c < X_D$ 且 $X_D > 0$ 且 $S_{\text{cur}}$ 有限：
   $$w = \frac{n_c}{X_D}, \quad S_{\text{blend}} = \operatorname{round}_{2}\bigl(w \cdot S_{\text{cur}} + (1 - w) \cdot S_{\text{trust}}\bigr)$$
   返回 $\min(S_{\text{trust}}, S_{\text{blend}})$。
5. 若 $n_c = 0$：返回 $S_{\text{trust}}$（纯静默期无新增负向证据，保留至 90 天过期）。

### 为什么取单向 $\min(S_{\text{trust}}, S_{\text{blend}})$？

- `ranking-score.ts` 在计算 $S_{\text{cur}}$ 时已对小样本做了向全局均值（~50 分）的贝叶斯收缩。对于历史已证实极差的卡（如 $S_{\text{trust}} = 6.25$），当样本滑落到 $n_c = 1$（哪怕这 1 人只聊 5 轮）时，先验收缩会把 $S_{\text{cur}}$ 拉到 `47.72`。若双向融合会把差卡虚抬进 `>= 40` 可靠池；单向 $\min$ 保证“升档必须靠攒满成熟样本，降档随近期恶化证据即时连续衰减”，且在 $n_c \to X_D$ 时与成熟低分连续衔接、消除 `19 -> 20` 的 60 分断崖。

## 3. 可靠性、演进与恢复

- **性能与故障模型**：纯内存算术运算（O(候选卡数)，约 1,000 次乘加，< 0.05ms），无新增 IO、锁或外部调用。
- **日志与可观测性**：复用 `recommendation.ts` 既有 `lobby_rotation.generated`（记录 `headCount`、`repeatCount`、`degraded`），线上 `new_reliable40 = 59` 远高于 12 卡头部的非降级水位，`degraded` 保持 `false`。
- **回滚**：无 DB 变更，若需回退直接 revert 提交即可即时恢复。
