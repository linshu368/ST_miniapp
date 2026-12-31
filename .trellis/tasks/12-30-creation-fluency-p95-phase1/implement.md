# 实施与验证计划：创作板块页面与按钮 P95 优化（一期）

## 1. 实施顺序

### Step 1：后端直连与并发优化（独立可测）

1. `packages/backend/src/features/creator/covers.ts`：
   - 修复 `storeCreatorCoverBytes` 中 `input.id` → `id` Bug；
   - 抽取批量原图签名辅助函数（复用 `originalSigned` 缓存 + `createSignedUrls`）；
   - `storeCreatorCoverBytes` 改为内存生缩略图后 `Promise.all` 并行上传原图+缩略图，元数据 `INSERT` 迁直连 Postgres，成功后直接签名返回。
2. `packages/backend/src/features/creator/repository.ts` & `packages/backend/src/routes/creator-characters.ts`：
   - `CreatorCharacterRepository` 全量迁直连 `lib/db.ts`（`queryRestShapedRows` / `callDbFunction`）；
   - `list()` 改用批量原图签名，消除 N+1；
   - 核查并精简直接发布路径多余的 `repo.get`（保留 `MISSING_FIELDS` 与 `expected_revision` CAS 语义）。
3. `packages/backend/src/features/creator-test/repository.ts`：
   - `openCreatorTestSession` 迁直连 `lib/db.ts`。
4. `packages/backend/src/features/creator/analytics-query.ts` & `analytics-repository.ts`：
   - 移除冗余 `period_turns AS MATERIALIZED`，`summary.rounds` 改用 `COALESCE((SELECT sum(rounds) FROM player_card), 0)`；
   - `getCreatorAnalytics` 升级为 30s fresh + 5min SWR 后台单飞刷新。

### Step 2：前端创作板块去瀑布、拆包与埋点修复

5. `packages/frontend/src/components/creation/creation-hub.tsx` & `image-studio-entry.tsx`：
   - `CreatedCharacters`、`LikedNovels`、`CharacterDetailSheet`、`CreationBenefitsSheet` 改为 `dynamic(..., { ssr: false })`；
   - 「开始创作角色」带 `?draft=<uuid>` 跳转并增加交互 `router.prefetch`；
   - 「创作数据」（仅 `tab === 'created'`）增加交互 `router.prefetch` + `prefetchQuery(overview)`；
   - `ImageStudioEntry.warm()` 补齐 Studio 路由预取。
6. `packages/frontend/src/components/creation/character-editor.tsx`、`use-character-editor-draft.ts`、`created-characters.tsx`：
   - 新建页复用已登录会话 DB userId（去掉对 `useCreatorCharactersQuery` 的阻塞依赖），全新 `draftId` 跳过首次 IDB 阻塞；
   - 编辑页并行发起 `detail` 查询与 `loadCharacterDraft`；
   - `CharacterEditorDialogHost` 改为 `dynamic(..., { ssr: false })`；
   - `CreatedCharacters` 编辑入口加交互 `router.prefetch` + `prefetchQuery(detail)`。
7. `packages/frontend/src/components/creation/use-character-editor-polish.ts`、`use-character-editor-cover.ts`、`use-character-editor-submit.ts`、`lib/utils/cover-image.ts`：
   - `creator_ai_polish` 在弹窗打开绘制 `loading` 后收口 UI 反馈，保留模型级指标；
   - `creator_upload_cover` 本地压缩后先展示 `ObjectURL` 预览，画质阶梯 `[0.85, 0.8]`；
   - `creator_publish` 成功后异步清理 IDB 不阻塞反馈与跳转。
8. `packages/frontend/src/components/creator-test/creator-test-chat.tsx`：
   - 补齐 `usePageReady('/chat/:id/test', m.ready, false, Boolean(m.session.error))`。

## 2. 验证清单

### 静态与单测

- `pnpm --filter @miniapp/backend typecheck && pnpm --filter @miniapp/backend test -- src/features/creator src/routes/creator`
- `pnpm lint:raw-sql && pnpm lint:backend-logging && pnpm lint:complexity`
- `pnpm --filter @miniapp/frontend typecheck && pnpm --filter @miniapp/frontend test -- src/components/creation src/components/creator-test src/lib/utils/cover-image`
- `pnpm --filter @miniapp/frontend build && pnpm --filter @miniapp/frontend build:web`（核对 `/creation*` chunk 瘦身且首页 `/`、`/characters`、`/chats` chunk 无增长）

### 真实数据库与端到端链路

- 真实 PostgreSQL 上执行直连 SQL 验证：`CreatorCharacterRepository`（list/get/create/save/publish/visibility/delete 及 404/409 SQLSTATE）、`covers` INSERT 与重复 id 幂等、`analytics-query`（验证去掉 `period_turns` 后 `summary.rounds` 与旧查询结果完全一致）、`openCreatorTestSession`。
- `packages/ui-tests` 跑通创作主流程与主要失败路径（新建角色、编辑恢复本地草稿、上传封面失败恢复、润色弹窗加载与取消、进入创作数据、进入试聊页）。

### 上线后 24~48h Grafana 验收

- 对照 `st-fluency-android` / `st-fluency-web` / `st-fluency-telegram` 核验创作 5 页与 5 按钮 P95、`stalled` 归零情况；
- 对照非创作路由（`/characters`、`/chats`、`/chat/:id`、`/profile`）的 `st_page_launch` 与 `st_page_navigation` 确认零劣化；
- 对照 Prometheus 核验 `/api/creator/*` P95 下降且 `st_prisma_operation_duration_seconds_count{outcome="pool_timeout"} == 0`。
