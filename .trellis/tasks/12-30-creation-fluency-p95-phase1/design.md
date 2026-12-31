# 技术设计：创作板块页面与按钮 P95 优化（一期）

## 1. 背景与数据证据

本设计基于 2026-12-30 生产实测数据：

- **Loki 72h 三端看板**：`/creation/data` P95 5.4s~7.3s、`/edit` TG P95 2.9s~3.4s、`/new` App 7 次卡死 & TG iOS 2.6s、`/creation` TG P95 1.45s~1.58s vs App 111ms、`/chat/:id/test` 0 ready & 10 次卡死；按钮 `creator_ai_polish` 42 次 stalled、`creator_upload_cover` 1.5s~3.9s、`creator_publish` 2.1s~4.9s、`creation_new_character` TG-A 603ms。
- **Prometheus 24h**：`POST /api/creator/covers` P95 2.36s、`POST /test-session` 1.88s、`GET /api/creator/analytics` 1.85s、`PATCH /api/creator/characters/:id` 1.40s、`GET /api/creator/characters` 574ms。
- **连接池安全核验（Prometheus 24h / 7d）**：共享 Prisma 池（Supavisor 事务池 `:6543`，`connection_limit=10`，`pool_timeout=10s`）近 7d `pool_timeout=0`，当前均速 8.6 QPS / 峰值 19.2 QPS，P50=33ms / P95=94ms（稳态占池 0.28 条、峰值 1.8 条，余量 >80%）。拟迁直连的创作接口合计约 **443 次/天**（0.005 QPS，峰值 0.16 QPS），仅占全站 67.1 万次/天的 **0.066%**，且 `analytics` SWR 会净减少慢查询占池时间。

## 2. 复用调研

| 既有能力                                     | 位置                                                            | 决策               | 说明                                                                                                                            |
| -------------------------------------------- | --------------------------------------------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| `queryRestShapedRows` / `callDbFunction`     | `packages/backend/src/lib/db.ts`                                | **复用**           | 统一直连 Postgres 入口，自动返回与 PostgREST 同形的行与 SQLSTATE 错误结构。                                                     |
| `resolvePublicCreatorCoverUrls` 批量签名模式 | `packages/backend/src/features/creator/covers.ts`               | **复用/抽取**      | 已有批量查表 + `createSignedUrls` 分块签名逻辑，同模式复用于原图批量签名，消除列表 N+1。                                        |
| `analyticsCache` / `analyticsInflight`       | `packages/backend/src/features/creator/analytics-repository.ts` | **原地升级为 SWR** | 已有 `expiresAt`（30s）、`staleUntil`（5min）与单飞 Map，无需引入外部缓存。                                                     |
| `useProductSession` / 用户身份状态           | `packages/frontend/src/lib/auth/session.ts` 等                  | **复用**           | 新建页直接读取已登录 DB userId（需实现前确认 session 返回字段与 `owner_user_id` 一致性），免去为拿 `ownerId` 请求整张角色列表。 |
| `usePageReady` / `action-tracker.ts`         | `packages/frontend/src/lib/perf/`                               | **复用**           | 补齐 `/chat/:id/test` 的 `usePageReady`，对齐 `creator_ai_polish` UI 反馈点。                                                   |

## 3. 核心设计方案

### 3.1 前端：消除创作内部串行瀑布与冗余包体（零首开影响）

1. **`/creation/characters/new` 去除伪依赖与二次跳转**：
   - 检查 `useProductSession()` / `user-profile-store` 中的 DB `userId`：当已有登录态 userId 时，新建页直接作为 `ownerId` 使用，**不再调用 `useCreatorCharactersQuery(true)`**；仅当未命中时降级请求一次轻量身份源或原查询兜底，确保绝不阻断。
   - `creation-hub.tsx` 中「开始创作角色」点击时直接 `router.push(\`/creation/characters/new?draft=\${createUuid()}\`)`，省去进入 `/new`后的`useEffect → router.replace`。
   - 对当前点击新生成的 `draftId`（或标记 `fresh=1` / 内存刚创建集合），`useCharacterEditorDraft` 跳过首次 IDB 读取阻塞，首帧即 `localReady=true`。
2. **`/creation/characters/:id/edit` 并行化**：
   - 将 `loadCharacterDraft({ ownerId, draftId: characterId, characterId })` 提前到 `CharacterEditorPage` 阶段，与 `useCreatorCharacterQuery(characterId)` **并行发起**，数据与本地草稿同时到达后直接合并初始化。
   - `CreatedCharacters` 卡片的编辑 `<Link>` 在 `onPointerEnter` / `onTouchStart` / `onFocus` 时触发 `router.prefetch` + `queryClient.prefetchQuery(creatorCharacterKeys.detail(card.id))`（受 `staleTime: 30_000` 保护）。
3. **创作路由内部拆包与按钮预取**：
   - `creation-hub.tsx`：`CreatedCharacters`、`LikedNovels`、`CharacterDetailSheet`、`CreationBenefitsSheet` 改为 `dynamic(..., { ssr: false })`（保留原有骨架/空态）。
   - `character-editor.tsx`：`CharacterEditorDialogHost` 改为 `dynamic(..., { ssr: false })`（仅在打开润色/恢复/导入弹窗时加载）。
   - 仅在创作页内部按钮交互时预取：
     - 「开始创作角色」按钮：`onPointerEnter / onTouchStart / onFocus` 触发 `router.prefetch('/creation/characters/new')`；
     - `ImageStudioEntry.warm()`：在现有 `prefetchImagePlazaConfig` 基础上补充 Studio 路由预取；
     - 「创作数据」按钮（仅 `tab === 'created'` 渲染）：`onPointerEnter / onTouchStart / onFocus` 触发 `router.prefetch('/creation/data')` + `prefetchQuery(overview)`。
4. **`/chat/:id/test` 补齐 `usePageReady`**：
   - 在 `CreatorTestChat` 调用 `usePageReady('/chat/:id/test', m.ready, false, Boolean(m.session.error))`，结束每次进页必报 `st_page_stall` 的状态。
5. **按钮体验与口径修复**：
   - `use-character-editor-polish.ts`：`setPolishOpen(true)` 与 `keepPolish({ ..., state: 'loading' })` 之后即通过 `feedbackAfterPaint(action)` 收口 `creator_ai_polish` UI 反馈（并在弹窗等待首字阶段展示清晰状态文案）；保留 `streamCreatorPolish` 内部 `creator.polish.headers / first_text / full` 不变。
   - `use-character-editor-cover.ts` + `cover-image.ts`：本地 Canvas 压缩（`QUALITY_STEPS` 改为 `[0.85, 0.8]`、目标阈值 `600KB`，保留不降破 `0.8` 地板）完成后，先生成临时 `URL.createObjectURL(blob)` 展示本地预览图与上传中状态，上传完成后替换正式 URL 并 `revokeObjectURL`。
   - `use-character-editor-submit.ts`：发布成功后 `void local.clear()` 异步清理本地草稿，不阻塞 `action.feedback()` 与 `router.replace`。

### 3.2 后端：创作热路径直连 DB、并行上传与 SWR 缓存

1. **`CreatorCharacterRepository`（`packages/backend/src/features/creator/repository.ts`）迁直连 DB + 批量签名**：
   - `list(ownerId)`：`queryRestShapedRows` 直连查 `app_core.character_creations`（全限定名，保留 `deleted_at IS NULL`、`ORDER BY updated_at DESC LIMIT 200`）；收集非空 `cover_asset_id` 一次批量签名（复用 `covers.ts` 批量 `createSignedUrls` 逻辑 + 现有进程内 `originalSigned` 缓存）。
   - `get()` / `getReviewMaterial()`：`queryRestShapedRows` 直连查询。
   - `remove()` / `mutate()`：`callDbFunction` 直连调用 `app_core.mutate_creator_character(...)`（保留完整参数类型标注与 `toDbFunctionError` SQLSTATE 透传）。
   - `creator-characters.ts`：`publishCharacter` 在公开直接发布路径下不再多做一次 `repo.get`（非直接发布或确需前置校验时才读；SQL 函数本身已做 ownership、必填字段与 `expected_revision` 原子校验）。
2. **`covers.ts`（`packages/backend/src/features/creator/covers.ts`）并行上传 + 直连写库 + Bug 修复**：
   - `storeCreatorCoverBytes`：
     1. 校验图片后，先在内存执行 `generateCoverThumbnail(bytes)`（失败降级 `thumb = null` 并记录 warn，**修复 `input.id → id`**）；
     2. 原图与缩略图通过 `Promise.all` 并行上传到 Supabase Storage（**绝不占用 DB 连接**）；
     3. 用直连 SQL（`prisma.$executeRaw` / `queryRestShapedRows`）写入 `app_core.character_cover_assets`（<30ms 短语句，失败补偿时**修复 `input.id → id`**）；
     4. 写库成功后直接对已知 `storagePath` 调 `createSignedUrl` 并写入 `originalSigned` 缓存，省掉再次 `findAsset` 查库。
3. **`creator-test/repository.ts` 迁直连 DB**：
   - `openCreatorTestSession` 中 `readCardFormat` 检查与 `experience.open_creator_test_session` RPC 迁直连 `db.ts`，保持 `P0404` / `55006` SQLSTATE 透传。
4. **`creator/analytics` SWR + 去冗余物化**：
   - `analytics-query.ts`：删掉 `period_turns AS MATERIALIZED (SELECT * FROM logical_turns)`，将 `player_card` 直接基于 `logical_turns` 聚合，并将 `summary.rounds` 改为 `COALESCE((SELECT sum(rounds) FROM player_card), 0)`（与 `count(*) FROM period_turns` 数学完全等价，减少大表二次物化与内存开销）。
   - `analytics-repository.ts`：命中 `cached && cached.expiresAt > now` 直接返回；命中 `cached && cached.staleUntil > now` 时**立即返回 `cached.data`**，并在后台触发单飞 `refresh`（`analyticsInflight` 去重，刷新失败仅记 warn 不覆写旧缓存）。

## 4. 连接池与隔离安全边界

- **连接池红线**：
  1. 绝不在 DB 事务内夹带 Storage 上传/签名或其他外部 HTTP 请求；
  2. 所有新增直连查询均为单语句短事务（<60ms），不使用会话级变量或 session advisory lock，完全兼容 Supavisor `:6543` 事务池；
  3. `analytics` 继续保留 `SET TRANSACTION READ ONLY`、`SET LOCAL statement_timeout = '6s'`、`maxWait: 2_000` 与上限 200 的有界缓存。
- **首开与其他模块零影响红线**：
  1. 不改动 `app/layout.tsx`、`providers.tsx`、`ProductAuthGate`、全局 TabBar；
  2. 不新增任何首开预取或公共 chunk 依赖。

## 5. 放弃的方案与理由

1. **放弃在一期直接修改 API 契约（合并保存发布 / 试聊附带消息 / multipart 上传）**：涉及 `packages/shared` 契约与旧版 Android APK 兼容窗口，拆入二期（`12-30-creation-fluency-p95-phase2`）在一期回收实测数据后按需推进。
2. **放弃把 `/creation` 预取放进首页或底部 TabBar 挂载阶段**：会增加冷启动与非创作用户的无效网络/JS 开销，违背「零影响首开与其他模块」约束。
3. **放弃扩大 Prisma `connection_limit` 或延长 `pool_timeout`**：生产实测 7d `pool_timeout=0`，余量 >80%，无需调参。

## 6. 兼容与回滚

- **兼容性**：零 DB 迁移、零破坏性 API 改动，兼容现有 Telegram / Web / Android APK 与历史 OTA 版本。
- **回滚**：前端回滚 Vercel / Android OTA 版本、后端回滚 Railway 部署或 `git revert` 单 PR，无数据迁移回滚风险。
