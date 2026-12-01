# 小说阅读（第一期）技术设计

交互定稿：同目录 `mockup-v3.html`（2026-11-30，用户确认：榜单在上全部在下、收藏分角色 / 小说、喜欢 = 收藏单按钮、两种阅读方式默认上下滚动）。入口后改为底栏原「剧场」位「小说」（用户 11-30 定，短剧暂停），稿中的顶栏并列不再采用。

## 1. 复用调研

| 检索对象                                                                                                                               | 结论                                                                                                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 短剧互动 `routes/drama-interactions.ts`、`features/drama/interactions.ts`、`20261027_drama_interactions.sql`                           | **复用写法**：路由 `handle()` 包装（requestLogger、耗时、错误码映射、`Cache-Control: private, no-store`）、显式布尔点赞（upsert ignoreDuplicates / delete，可重试）、迁移的 REVOKE/GRANT/RLS 写法。不复用表：实体不同。 |
| 角色收藏 `features.character_favorites` + `MiniappCharacterFavoriteRepository`、前端 `lib/api/favorites.ts`、`creation-hub.tsx` 收藏栏 | **扩展 UI**：收藏栏加「角色 / 小说」小栏，角色部分原样不动。不复用表：收藏对象不同，CONTRACT 要求按功能前缀分表。                                                                                                       |
| 大厅推荐 `features/lobby/*`（catalog-read、recommendation、ranking_scores、exposures）                                                 | **不复用**：它为角色卡设计（曝光、批次、撤回、离线评分 job），对 2300 本固定书库过重。只借鉴「目录快照常驻内存 + 读超时不阻塞」思路。                                                                                   |
| 图片广场离线种子 `scripts/import-image-plaza-seed.ts`、`ops/image-plaza-seed-migration.md`                                             | **复用模式**：仓库内离线脚本 + 服务端 RPC 写入、幂等、`railway run` 注入凭据、先 TEST 后生产。                                                                                                                          |
| `RoleplayHeader`、`bottom-nav-shell.tsx#matchesNavItem`                                                                                | **扩展**：顶栏改为「发现 / 小说」两个链接；`/novels` 也高亮秘境。                                                                                                                                                       |
| `platform/runtime-config.ts` + `free_zone_config` 托管 key 套路                                                                        | **复用**：新增一个 `novel_feed_config` 托管 key（CONTRACT §3.4）。                                                                                                                                                      |
| `packages/ui-tests` 固定场景                                                                                                           | **扩展**：新增 `@novels` 场景（虚构数据）。                                                                                                                                                                             |

## 2. 数据落位（CONTRACT §3.2）

现有生产库 8.1GB；首批正文约 150MB，全库约 1 万部约 650MB（TOAST 压缩后更小），仍直接存库。不新建 schema。

| 对象                              | 性质          | 业务含义 / 写入方 / 读者 / 生命周期                                                                                                                                                                                         |
| --------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app_core.novels`                 | E             | 一部上架小说的元数据。写：仅导入 RPC。读：`features/novels` 目录缓存、详情。永久；下架改 `status='hidden'`。第二期世界观 / 角色会引用它，属跨功能根数据，故放 `app_core`。                                                  |
| `app_core.novel_chapters`         | E（子表）     | 正文按章存，`(novel_id, chapter_no)` 主键，`body` ≤ 10000 字（CHECK）。写：导入 RPC。读：章节接口按主键。随小说级联删除。                                                                                                   |
| `features.novel_likes`            | S             | 用户喜欢（= 收藏）关系，`(novel_id, user_id)` 主键 + `(user_id, created_at desc)` 索引。写：喜欢接口。读：喜欢状态、收藏列表、计数聚合。随功能下线。                                                                        |
| `features.novel_reading_progress` | S             | 每人每书最新进度 `(user_id, novel_id)` 主键，`chapter_no`、`position`（0–1）、`updated_at`。写：进度接口（最后写入为准）。读：继续阅读、推荐降权、详情按钮。                                                                |
| `app_core.import_novel(...)`      | 函数          | SECURITY DEFINER，仅 service_role。单部小说在一个事务里 upsert 元数据并替换正文（`content_sha256` 相同则只更新元数据）。幂等键 `source_key`（catalog job_id）。                                                             |
| `novel_feed_config`               | C（托管 key） | `{alpha:3, platform_like_weight:30, base_weight:50, seen_factor:0.3, hot_min_stars:999, hot_size:20, hot_rotation_days:3}`；登记 `admin.managed_config_keys` + `validate_managed_config_value` 加分支 + admin-client 注册。 |

`app_core.novels` 列：`id uuid pk`、`source_key text unique`、`source_title text`（原始书名，留档不展示）、`title`、`summary`、`tags text[]`（CHECK ≤12）、`source_star_count int`（0–999）、`chapter_count int`、`char_count int`、`content_sha256 text`、`status text CHECK in ('listed','hidden')`、`created_at`、`updated_at`。
跨域：`features.novel_*` → `app_core.novels(id)`、`app_core.users(id)` 的 FK，与 `character_favorites → characters` 同一惯例（指向根实体）。全部开 RLS，收回 PUBLIC / anon / authenticated，service_role 只读；后端经 Prisma（postgres）读写，浏览器无直连。registry.yaml 同 PR 登记。
喜欢数不建计数列：目录缓存每 10 分钟聚合一次（DAU≈50，聚合成本可忽略），避免触发器。

## 3. 接口（`packages/shared/src/api/novels.ts`，全部 Telegram 鉴权）

| 接口                                                    | 说明                                                                                                                                                                                       |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/novels/feed?cursor&tag&q`                     | 首页（无 cursor）额外带 `hot[]`（20）与 `continue_reading`（最近一条进度）；`items[]` 每页 30；`next_cursor` 为偏移量编码（同人同天顺序稳定，偏移即可）。`q` 在内存目录里匹配书名 / 标签。 |
| `GET /api/novels/:id`                                   | 详情：标题、标签、简介、喜欢数 / 状态、章数、进度。                                                                                                                                        |
| `GET /api/novels/:id/chapters/:no`                      | 正文一章：`{chapter_no, chapter_count, title:"第 N 章", paragraphs[]}`；`Cache-Control: private, max-age=86400`（正文不变；下架后最长缓存一天，可接受）。                                  |
| `PUT /api/novels/:id/like` `{liked:boolean}`            | 显式目标、可重试；返回 `{liked, like_count}`。                                                                                                                                             |
| `PUT /api/novels/:id/progress` `{chapter_no, position}` | 最后写入为准；前端节流。                                                                                                                                                                   |
| `GET /api/novels/liked?cursor`                          | 收藏 › 小说列表，按喜欢时间倒序，每页 30。                                                                                                                                                 |

DTO 只含展示字段：`NovelSummary {id,title,summary,tags,like_count,liked}`。`like_count` 为原始数，前端负责 999+。所有路由带 `@frontend-ready` 注释。

## 4. 推荐（`features/novels/ranking.ts`，纯函数）

- **目录快照**（`features/novels/catalog.ts`）：进程内常驻 `{id,title,summary,tags,stars,chapterCount,platformLikes,weight}`，首批约 2300 行 < 1MB，全库 1 万行约 4MB。首个请求加载（PostgREST 分页每次 1000 行），之后每 10 分钟后台刷新；刷新失败保留旧快照并 warn；本进程内的喜欢写入立即修正计数。
- **个人顺序**：`seed = hash32(userId + 北京时间日期)`；对每本 `u = hash32(seed ⊕ index)` 归一化，`key = ln(u) / w'`，按 key 降序（等价 Efraimidis–Spirakis 加权无放回抽样）。`w = (stars + likes×30 + 50)^α`，在快照刷新时预算；读过或已喜欢的 `w' = w × 0.3`。实测单次排序 2300 本 0.4ms、1 万本 2ms。
- **热门榜**：全站同一份；`period = floor(北京时间自 epoch 天数 / 3)` 作 seed，从 `stars = 999` 的小说里等概率抽 20（不加权、不个性化）；每进程每个周期算一次缓存。热门榜行不显示喜欢数（保留喜欢按钮）。
- **标签筛选 / 搜索**：先按同一顺序排，再过滤，顺序与全部一致。
- **模拟**（首批 2298 部真实星标）：α=2 前 20 星标中位 801、隔天重合 0.3 本；α=3 中位 958、隔天重合 0.7 本。全库高星书有几千部，默认取 α=3。
- **分批导入**：新批次进来只需目录刷新，无需重算任何表。

## 5. 导入（`packages/backend/src/scripts/import-novels.ts`）

输入：**原始导入格式**（JSON Lines，一行一部，上游脚本负责生成；定义见 `features/novels/import-file.ts`）：
`{"source_key","title","tags","stars","text","source_title"?}`——source_key 唯一稳定（job_id）；title 1–60 字；tags 只取标签库、≤12、不重复；stars 非负整数；text 全文；source_title 可选留档。

1. 整份校验：任何一行格式不对整体中止，报告列行号与原因（不含正文）。标签带「涉未成年」「萝莉」或在 `--exclude-jobs` 清单里的整部跳过。**简介取正文前 100 字**（折叠空白，跳过开头与书名相同或形如「第…章 / 序章 / 楔子」的标题行）。
2. 分章：`n = ceil(字数 / 10000)`，目标长度 `字数 / n`，在目标附近最近的段落边界切；单段超长在句末（。！？…”）切；仍超长硬切。保证每章 ≤ 10000 字、无空章、拼回原文字数守恒（脚本自检）。
3. 写入：每部调一次 `app_core.import_novel`，并发 4、单次超时 30s、失败重试 2 次（幂等）；结束输出计数报告（导入 / 跳过 / 失败，只有数字和 job_id）。
4. 凭据：`railway run` 注入；先 development（TEST 库），验收后再 production。

## 6. 前端

- 路由：`/novels`（底栏「小说」，含详情面板，自有顶栏与启动骨架）、`/novels/[id]/read`（阅读，在 (main) 外，不画底栏）。底栏 `NAV_ITEMS` 首位改 `/novels`，`PRIMARY_ROUTES`、各平台 `routeWarmupOrder`、增长弹窗页、性能路由模板同步把 `/dramas` 换成 `/novels`；短剧代码与 `/dramas` 占位页不动。
- 标签横条：`/api/novels/feed` 首页给 `top_tags`（目录快照按上架小说数统计，标签库内），前端不写死。
- `lib/api/novels.ts`：`useNovelFeed`（infinite）、`useNovelDetail`、`useNovelChapter`（预取下一章：读到 70%）、`useNovelLike`（按书 pending、乐观更新、失败回滚、连点合并）、`useNovelProgress`（换章立即存、阅读中 15s 节流、`visibilitychange/pagehide` 用 keepalive 补存）、`useLikedNovels`。
- `components/novels/`：列表行、热门榜轮播、标签栏 / 全部标签面板、详情面板、阅读器（滚动 / 翻页两个视图共用工具栏、设置、目录、进度条）、通用下拉收起面板 hook。
- 阅读设置：Zustand persist 到 localStorage（字号、背景、行距、模式）；存储不可用降级为默认值。
- 翻页模式用 CSS 多栏 + transform（只动 transform / opacity，不用 backdrop-blur）。
- 返回键：复用 Telegram BackButton 现有接线，阅读页 / 面板入栈顺序见 PRD。

## 7. 可靠性

| 项   | 方案                                                                               |
| ---- | ---------------------------------------------------------------------------------- |
| 超时 | DB 读 5s（与短剧一致）；目录加载 12s；导入 RPC 30s。                               |
| 重试 | 后端不重试；前端 React Query 默认 1 次（GET）；喜欢 / 进度为幂等 PUT，可安全重试。 |
| 并发 | 喜欢：主键 + upsert/delete，重复请求无副作用；进度：主键 upsert，最后写入为准。    |
| 降级 | 目录刷新失败用旧快照；首次加载失败返回 503，前端可重试；热门榜算不出只返回全部。   |
| 事务 | 只有导入 RPC 需要（元数据 + 正文同事务）。                                         |
| 容量 | 正文首批约 150MB、全库约 650MB；章节响应 ≤ 30KB；目录快照全库约 4MB / 进程。       |
| 限流 | 不加：接口只读或幂等，均需登录。                                                   |
| 观测 | 见 task.json `logging_integration`。                                               |

## 8. 最小充分 / 拒绝的设计

拒绝：Storage 存正文 + 签名链接（多一层依赖）；推荐表 + 定时任务 + 曝光埋点（DAU≈50 无数据支撑）；计数触发器；阅读设置云同步；正文全文搜索；Redis。

## 9. 发布与恢复

顺序：迁移（TEST）→ 导入（TEST）→ 后端 + 前端合 dev 验收 → 迁移（生产）→ 导入（生产）→ 发布后端 → 发布前端。
回滚：前端去掉「小说」栏目即对用户不可见；后端路由保留无害；数据保留。删表需另行确认。单本下架：`status='hidden'`（目录 10 分钟内生效）。
迁移回滚说明写在迁移文件头部（DROP 函数 / 表，需数据处置授权）。
