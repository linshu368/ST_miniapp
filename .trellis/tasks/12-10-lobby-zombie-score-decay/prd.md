# PRD：大厅推荐评分修复“僵尸高分卡吃老本”

## 背景与目标

- 线上诊断发现：全站 1,009 张在线可发现角色卡中，`trusted_score >= 70` 的 19 张头档卡里有 **13 张（68%）** 当前 80 天合格样本已跌至 `n_c < 20`（`min_users = 20`），其中 5 张当前真实窗口分已跌破 50 分（例如 `d247d790` 当前 `n_c = 19, score = 13.54`，`86abda2a` 当前 `n_c = 11, score = 35.11`），却在 `recommendation-ranking.ts` 的 `quality()` 中继续 100% 沿用 90 天内的历史 `trusted_score`（`76.77`、`81.88`）霸占老用户轮换的 **Top 头档池（前 4 槽位优先抽选）**。
- 根因：现有 `quality()` 在 `0 < sampleSize < minSample` 时将部分近期合格样本完全等同于 `sampleSize === 0`（零样本静默期），无视近期差评直取旧 `trustedScore`，直到第 20 个用户触发断崖暴跌。
- 目标：在不破坏“零样本静默期保留 90 天内历史可信分”与“低分差卡不得靠小样本先验收缩虚抬分数”两条既有不变量的前提下，消除 `0 < n_c < minSample` 期间的僵尸高分吃老本现象。

## 需求范围

1. **部分合格样本单向下调融合（`effectiveCardQuality`）**
   - `qualityVersion !== 'qualified-v1'` 或 `trustedAt` 缺失/超过 90 天：仍返回 `null`；
   - `sampleSize >= minSample`：仍直接采用当期成熟分 `score`；
   - `sampleSize === 0`（真正无新增样本的静默期）：仍保留 `trustedScore`；
   - `0 < sampleSize < minSample` 且存在 `trustedScore`：按当期样本权重 `w = sampleSize / minSample` 计算线性融合分 `blended = w * score + (1 - w) * trustedScore`，并取 `Math.min(trustedScore, roundToCents(blended))`（单向下调：近期表现恶化按证据比例拉低历史虚高分；已证实的低分差卡不因样本减少向中性分 50 收缩而被反向抬高）。
2. **与探索池及降级保护兼容**
   - 因近期恶化被拉低至 `< 40` 的旧可信卡仍返回非空有效低分（不进入 `explore` 冷启动探索位，符合“已证实变差不是冷启动探索机会”的既有规则）；
   - 线上实测生效后：在线头档卡（`>= 70`）由 19 张收敛为 8 张真优卡，可靠池（`>= 40`）由 70 张收敛为 59 张（远高于 20 张非降级轮换水位）。
3. **无 Schema / API 契约变更**
   - 纯后端内存排序逻辑修复，零数据库迁移、零外部 DTO 变更，部署即刻生效。

## 验收标准

- [ ] `recommendation-ranking.ts` 导出 `effectiveCardQuality` 并应用于 `buildRecommendationOrder`；
- [ ] `recommendation-ranking.test.ts` 覆盖：`0 < n_c < minSample` 近期恶化卡按比例拉低并移出头档/可靠池、近期仍优的小样本高分卡平滑保持、低 `trustedScore` 差卡不因小样本向 50 收缩而虚抬、`n_c = 0` 静默期保留历史分、`> 90d` 过期仅探索；
- [ ] `pnpm -r typecheck`、`lint`、`lint:complexity`、`lint:backend-logging`、`logging:validate` 及 backend 推荐排序单测全绿；
- [ ] 合入 `dev` → 发布 `main` 并核验 Railway 生产服务部署成功。
