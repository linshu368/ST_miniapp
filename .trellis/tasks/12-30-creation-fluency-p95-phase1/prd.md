# 创作板块页面与按钮 P95 优化（一期）

## 1. 背景与目标

基于 Grafana 三端流畅度看板（`st-fluency-android` / `st-fluency-web` / `st-fluency-telegram`，2026-12-27 ~ 2026-12-30 近 72h 生产实测）与后端 Prometheus（近 24h）排查，创作板块存在明显长尾与误卡顿问题：

- **页面 P95 基线（72h，Web 端 0 样本不补零）**：
  - `/creation/data`：Android App **7,339ms** (N=13) / TG Android **5,393ms** (N=21) / TG iOS **6,438ms** (N=12)，11 次 >4s 卡死、2 次 error；后端 `GET /api/creator/analytics` P95 **1,849ms**。
  - `/creation/characters/:id/edit`：App **1,411ms** (N=18) / TG Android **2,929ms** (N=41) / TG iOS **3,386ms** (N=16)。
  - `/creation/characters/new`：App **1,475ms** (N=23，**7 次 >4s 卡死**) / TG Android **1,142ms** (N=79) / TG iOS **2,615ms** (N=26)。
  - `/creation`：App **111ms** (N=284) / TG Android **1,579ms** (N=332) / TG iOS **1,448ms** (N=146)。
  - `/chat/:id/test`：**0 条 ready 样本**，但有 **10 次 >4s 卡死** 与 8 次离开；后端 `POST /test-session` P95 **1,883ms**。
- **按钮 P95 与 stalled 基线（72h）**：
  - `creator_ai_polish`：App **10,680ms** / TG Android **6,338~7,582ms**，**42 次 stalled**（把 LLM 首字等待算进了 2.5s UI 看门狗）。
  - `creator_upload_cover`：App **2,528ms** / TG Android **1,530~3,015ms** / TG iOS **3,894ms**（5 stalled / 1 error）；后端 `POST /api/creator/covers` P95 **2,356ms**。
  - `creator_publish`：App **3,225~4,949ms** / TG Android **747~2,088ms** / TG iOS **3,844ms**；后端 `PATCH /api/creator/characters/:id` P95 **1,400ms**。
  - `creation_new_character`：TG Android **603ms**（超 300ms 预算 2 倍）。
  - `create_conversation`（`/creation`「图片与视频」）：App **963ms** / TG Android **3,666ms** / TG iOS **2,344ms**。

**一期目标**：在不修改任何对外 API 契约、不做数据库迁移、**零影响项目首开（`st_page_launch`）与其他模块**的前提下，一次性解决最高 ROI 的前后端串行瓶颈、拆包、直连 DB、埋点缺陷与隐藏 Bug。

## 2. 需求范围（一期）

### 前端（严格隔离在创作板块内）

1. **消除 `/creation/characters/new` 对全量角色列表的伪依赖**：
   - 新建页不再为获取 `owner_user_id` 而阻塞请求 `GET /api/creator/characters`；直接复用已登录会话的 DB userId（未就绪时安全回退）。
   - `/creation` 点击「开始创作角色」时直接携带 `?draft=<uuid>` 跳转，消除进入 `/new` 后的二次 `router.replace`。
   - 对全新生成的 `draftId` 跳过首次 IndexedDB 阻塞等待。
2. **消除 `/creation/characters/:id/edit` 串行瀑布**：
   - `useCreatorCharacterQuery(characterId)` 与 IndexedDB 本地草稿读取（`loadCharacterDraft`）并行执行。
   - `CreatedCharacters` 卡片「编辑」链接在 `onPointerEnter` / `onTouchStart` / `onFocus` 时按需 `router.prefetch` + `prefetchQuery(detail)`。
3. **创作路由内部拆包与按需交互预取**：
   - `CreationHub` 将非默认 Tab 与弹窗（`CreatedCharacters`、`LikedNovels`、`CharacterDetailSheet`、`CreationBenefitsSheet`）改为 `dynamic(..., { ssr: false })` 懒加载。
   - `CharacterEditor` 将低频弹层宿主（`CharacterEditorDialogHost`）改为 `dynamic(..., { ssr: false })` 懒加载。
   - 仅在创作页内部按钮交互时预取下一跳：
     - 「开始创作角色」：`router.prefetch('/creation/characters/new')`；
     - 「图片与视频」：`ImageStudioEntry.warm()` 补齐 Studio 路由预取；
     - 「创作数据」（仅 `tab === 'created'`）：`router.prefetch('/creation/data')` + `prefetchQuery(overview)`。
4. **补齐 `/chat/:id/test` 页面就绪埋点**：
   - 在 `CreatorTestChatPage` / `useCreatorTestChat` 补齐 `usePageReady('/chat/:id/test', m.ready, false, Boolean(m.session.error))`，消除 100% 误报 `st_page_stall`。
5. **按钮体验与口径治理**：
   - `creator_ai_polish`：润色弹窗打开并绘制出 `loading` 进度态后即收口 UI 交互反馈（不再把 3~8s LLM 推理等待计入 2.5s UI 卡顿看门狗）；保留原有 `creator.polish.headers / first_text / full` 模型级指标不变。
   - `creator_upload_cover`：本地 Canvas 压缩后立即展示 `ObjectURL` 本地预览 + 上传中态；起始 JPEG 画质调为 `0.85`（超 600KB 降 `0.80`）。
   - `creator_publish`：发布成功后 `local.clear()` 不阻塞 `action.feedback()` 与路由返回。

### 后端（严格隔离在 `features/creator*` 与 `features/creator-test`）

6. **`CreatorCharacterRepository` 迁直连 DB + 列表批量封面签名**：
   - `list()` / `get()` / `getReviewMaterial()` / `remove()` / `mutate()` 从 `getDomainDb('app_core')` 迁至 `packages/backend/src/lib/db.ts`（`queryRestShapedRows` / `callDbFunction`），保持原有 SQLSTATE 映射与超时。
   - `list()` 改为批量查询封面路径 + 批量签名（消除 N+1 签名）。
   - 直接发布路径去掉多余的 `repo.get` 前置查库（保留 SQL 函数原子校验与 REVISION CAS 语义）。
7. **`covers.ts` 并发上传 + 直连写库 + 修复隐藏 Bug**：
   - 先内存 `generateCoverThumbnail(bytes)`，再 `Promise.all` 并行上传原图与缩略图（不占 DB 连接）。
   - `character_cover_assets` `INSERT` 迁直连 Postgres；成功后直接签已知路径返回，省掉重复 `findAsset`。
   - 修复 `storeCreatorCoverBytes` 中 `input.id` 未定义 Bug（应为参数 `id`）。
8. **`creator-test/repository.ts` 迁直连 DB**：
   - `openCreatorTestSession` 迁直连 Postgres 并合并 `card_format` 检查，省去 2 次 Supabase REST 往返。
9. **`creator/analytics` 升级 SWR + 去掉冗余物化**：
   - `analytics-repository.ts` 缓存策略升级为 SWR（30s 内直出；30s~5min 命中立即返回 stale 并后台静默单飞刷新）。
   - `analytics-query.ts` 移除冗余 `period_turns AS MATERIALIZED`，`summary.rounds` 改为从 `player_card` 求和 `COALESCE((SELECT sum(rounds) FROM player_card), 0)`。

## 3. 硬性约束（不做什么）

- **绝不触碰项目首开与公共外壳**：不修改 `app/layout.tsx`、`providers.tsx`、`ProductAuthGate`、全局底部 TabBar 预取逻辑，不在 `/`、`/characters`、`/chats`、`/profile` 上预加载任何创作代码或接口。
- **绝不改动数据库 Schema / 不新增迁移 / 不破坏现有 API 契约**（向后兼容所有在线 Android APK / OTA）。
- **绝不在 DB 事务或连接内夹带 Storage 上传/签名等外部网络 IO**，不调大共享池参数，严守 Supavisor `:6543` 事务池规范。
- **不做二期跨契约改动**（合并保存并发布单请求、`test-session` 返回首屏消息、Studio 乐观跳转、`multipart` 上传均留待二期 `12-30-creation-fluency-p95-phase2`）。

## 4. 验收标准

- [ ] **页面 P95（上线后 24~48h 三端看板同口径对比）**：
  - `/creation/characters/new`：App ≤ 300ms、TG Android/iOS ≤ 800ms，App 卡死次数显著归零；
  - `/creation/characters/:id/edit`：App ≤ 800ms、TG Android/iOS ≤ 1,500ms；
  - `/creation/data`：三端 P95 ≤ 1,500ms（SWR 命中路径 ≤ 400ms），6s 超时报错归零；
  - `/creation`：TG Android/iOS ≤ 600ms，App 维持 ≤ 150ms；
  - `/chat/:id/test`：正常上报 `st_page_navigation` ready 样本，假卡死清零。
- [ ] **按钮 P95（上线后 24~48h）**：
  - `creator_ai_polish`：UI 交互反馈 ≤ 150ms，假 `stalled` 归零，且 `st-creator-polish` 模型首字指标无丢失/偏移；
  - `creator_upload_cover`：服务端 `POST /api/creator/covers` P95 ≤ 900ms，前端选图后即时预览；
  - `creator_publish`：后端 `PATCH`/`publish` 直连提速，端到端 P95 显著下降；
  - `creation_new_character`：TG Android ≤ 250ms。
- [ ] **非回归与连接池护栏**：
  - 非创作核心路由（`/characters`、`/chats`、`/chat/:id`、`/profile`）的 `st_page_launch` P95 与 `st_page_navigation` P95 无劣化；
  - Prometheus `st_prisma_operation_duration_seconds_count{outcome="pool_timeout"}` 保持 0；
  - 所有受影响单测、typecheck、`lint:raw-sql`、`lint:backend-logging`、`lint:complexity`、真实 PG 验证与 Playwright UI 场景通过。
