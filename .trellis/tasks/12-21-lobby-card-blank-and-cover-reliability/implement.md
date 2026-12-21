# 执行计划（implement.md）

## 执行顺序

### Phase A：后端封面签名长 TTL、单飞与 360×480 缩略图化

1. 修改 `packages/backend/src/features/creator/covers.ts`：
   - 拆分公开大厅缩略图缓存（`24h` 签名 TTL / `12h` 进程缓存 / `360×480 cover q68`）与详情原图缓存（`60min` 签名 TTL / `30min` 进程缓存）。
   - 为公开大厅封面补齐 `inflight` 单飞去重与有界并发（上限 6）单条 `createSignedUrl(..., { transform })`，以及 `misses > 24` 时的批量 `createSignedUrls(..., 86_400)` 兜底。
   - 补齐结构化降级日志（`event: 'creator_cover.public_sign_degraded'`，不记录 URL/token）。
2. 更新/补充 `packages/backend/src/features/creator/covers.test.ts`：
   - 覆盖缩略图参数透传、缓存命中与 12h 过期边界、并发单飞去重、单张签名失败不拖垮同批、`misses > 24` 批量降级、以及详情原图不带缩略图且缓存互不污染。

### Phase B：前端缓存过期清理与推荐帧修复

3. 修改 `packages/frontend/src/lib/api/characters.ts` 与 `packages/frontend/src/lib/lobby-recommendation-state.ts`：
   - 抽出 `isSignedStorageUrl` 与签名过期清理逻辑，同时覆盖 `/object/sign/`（45 分钟保守窗口）与 `/render/image/sign/`（6 小时窗口）。
   - 在 `readLobbyRecommendation` 中对超期 `head_cards` 剥离签名 URL，并在 `checkedLobbyReadFrame` 中避免对未命中新 `head_cards` 的旧卡保留过期签名 URL。
4. 修改 `packages/frontend/src/lib/api/lobby-recommendations.ts` / `character-gallery.tsx`：
   - 当复用缓存批次因签名剥离或入场 `recheck` 1500ms 超时导致首屏缺图时，允许在首屏稳定后做 1 次有限后台补拉（5s 超时）。
   - 在 `st_page_critical_visual_terminal` 补充受控枚举字段 `cover_kind`（更新 `packages/frontend/src/lib/perf/grafana-schema.ts` 与相关调用点）。
5. 补充/更新单元测试（`characters-cache.test.ts`、`lobby-recommendation-state.test.ts` 等），覆盖过期签名剥离与跨批次帧更新失败路径。

### Phase C：前端大厅海报卡 Android WebView 渲染加固

6. 修改 `packages/frontend/src/components/characters/lobby-poster-card.tsx`：
   - 移除首屏 `[content-visibility:auto] [contain-intrinsic-size:0_240px]`。
   - 改为稳健的 `h-full w-full` 流式主按钮结构，减少多余 `transition-opacity` 叠层，拆分 `tagLine` 的 `pr-12` 与 `truncate`。
7. 修改 `packages/frontend/src/components/characters/character-cover-image.tsx`：
   - 将内联 `ref` 改为 `useRef` + `useLayoutEffect` 同步检查缓存命中。
8. 修改 `packages/frontend/src/components/roleplay/roleplay-header.tsx`：
   - 发现页吸顶 `<header>` 移除 `backdrop-blur-xl` 改用高不透明度底色，降低 Android WebView 合成压力。

## 验证清单与可执行命令

1. **后端校验**：
   - `pnpm --filter @miniapp/backend typecheck`
   - `pnpm --filter @miniapp/backend test -- src/features/creator/covers.test.ts src/routes/characters.test.ts src/routes/lobby-recommendation.test.ts`
   - `pnpm lint:backend-logging`
2. **前端校验**：
   - `pnpm --filter @miniapp/frontend typecheck`
   - `pnpm --filter @miniapp/frontend test -- src/lib/api/characters-cache.test.ts src/lib/lobby-recommendation-state.test.ts src/lib/supabase-image.test.ts`
   - `pnpm --filter @miniapp/frontend lint`
   - `pnpm --filter @miniapp/frontend build`
3. **全局静态与复杂度检查**：
   - `pnpm lint:complexity`
   - `pnpm -r typecheck`
4. **UI 回归验收**（本地与发布后）：
   - 本地复用 `packages/ui-tests`：`pnpm test:ui --grep @roleplay` 与 `@lobby-rotation`
   - 建议提醒工程师在 `packages/ui-tests` 补充“过期签名缓存首屏恢复 + 长标签省略”回归场景
   - 发布后人工真机验收：Android Telegram Mini App 冷启大厅、停留 >1h 后复开、切换分类/换一批、从详情/对话返回大厅、全屏查看大图清晰度
   - 发布后 24–48h Grafana Loki 对比：`st_page_critical_visual_terminal` 按 `os`/`cover_kind`/`cache` 的 `error`/`absent` 占比与 `st_page_critical_visual` P95

## 审核门禁与回滚点

- **开工前门禁**：确认 `surface_policy` 与 `player_assistant_docs`（均需用户明确确认 `confirmed_with_user: true`），通过 `surface_policy_gate.py`、`player_assistant_docs_gate.py`、`logging_planning_gate.py`、`mobile_performance` 检查后再执行 `task.py start`。
- **回滚点**：
  - 后端独立提交：如 Signed Image Transformation 出现异常，回退 `covers.ts` 的 `transform` 参数即可回到批量 `createSignedUrls(..., 86_400)`，不丢失 24h TTL 收益。
  - 前端独立提交：渲染加固与缓存清理各自内聚，可直接按提交回滚，无持久化 schema 变更。
