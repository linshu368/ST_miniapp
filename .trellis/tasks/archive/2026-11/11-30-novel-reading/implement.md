# 执行计划

## 1. 数据库（一个迁移文件，`packages/shared/migrations/20261130_novels.sql`）

- 建 `app_core.novels`、`app_core.novel_chapters`、`features.novel_likes`、`features.novel_reading_progress`；COMMENT、RLS、只授 service_role。
- 函数 `app_core.import_novel`（喜欢计数由后端 Prisma 直接 GROUP BY，不另建函数）。
- 托管 key `novel_feed_config`：`admin.managed_config_keys` 登记 + `validate_managed_config_value` 加 WHEN 分支 + 默认值行。
- 头部写 domain、执行顺序、回滚说明。`docs/db/registry.yaml` 登记。
- 隔离验证：`scripts/test-novels-migration.sh`（本机 PG17，照现有 `test-*-migration.sh`）：重放、导入幂等（同 sha 只改元数据 / 新 sha 替换正文）、章长 CHECK、权限（anon/authenticated 无权）、级联删除。

## 2. shared

- `src/api/novels.ts`：DTO、zod 请求 schema、`NOVEL_TAG_GROUPS`（用户标签库五类）、`NovelFeedConfigSchema` 与默认值、`formatNovelLikeCount`（999+）。
- `src/index.ts` 导出；`pnpm --filter @miniapp/shared test`。

## 3. backend

- `features/novels/catalog.ts`（快照加载 / 刷新 / 本地计数修正）、`ranking.ts`（纯函数）、`repository.ts`（章节、喜欢、进度、收藏列表）。
- `routes/novels.ts`（复用短剧 `handle()` 写法）；`app.ts` 注册。
- `scripts/import-novels.ts`：只认原始导入格式（`features/novels/import-file.ts`）；整份校验、过滤、分章、自检、并发写入、计数报告。
- 测试（风险评估确认需要锁定的两处）：`ranking.test.ts`（同人同天稳定、隔天变化、降权生效、权重单调、空目录）；`import-novels` 分章单测（≤1 万字、字数守恒、无空章、超长单段）。

## 4. admin-client / admin-cli

- `configSchemas.ts` + `menu.ts` 登记 `novel_feed_config`；CLI 自动支持；`coverage.ts` 如需同步。

## 5. frontend

- `lib/api/novels.ts` hooks；`app/(main)/novels/page.tsx`、`app/novels/[id]/read/page.tsx`。
- `components/novels/*`；`RoleplayHeader` 改「发现 / 小说」；`matchesNavItem` 让 `/novels` 高亮秘境。
- `creation-hub.tsx` 收藏栏加「角色 / 小说」小栏（角色部分不动）。
- 阅读设置 store（persist）。

## 6. ui-tests

- 新增 `@novels` 固定场景（虚构 40 本、三章正文）：列表 / 热门轮播 / 标签 / 详情 / 喜欢回滚 / 收藏变暗 / 两种阅读 / 进度条 / 目录 / 返回键顺序 / 面板下拖 / 边缘右滑；390 与 320px。

## 7. 验证命令

```
pnpm --filter @miniapp/shared test
pnpm --filter @miniapp/backend test -- novels
bash scripts/test-novels-migration.sh
pnpm -r typecheck && pnpm lint && pnpm lint:complexity && pnpm lint:backend-logging && pnpm lint:db-contract
pnpm --filter @miniapp/frontend build
pnpm test:ui --grep @novels
python3 .trellis/scripts/logging_planning_gate.py --task .trellis/tasks/11-30-novel-reading
```

## 8. 失败路径与人工场景

- 目录首次加载超时 → 503 + 前端「重新加载」；刷新失败 → 旧快照继续服务。
- 小说不存在 / 已下架 → 404「这本书已下架」；章号越界 → 404。
- 喜欢失败 → 回滚并提示；连点只发最后状态；断网重试幂等。
- 进度写失败 → 静默（下次换章再存），不打断阅读。
- 导入：单部失败记 job_id 继续下一部；重跑只补失败的；「涉未成年」/ 无合格结果计入跳过。
- 存储不可用（隐私模式）→ 阅读设置用默认值。

## 9. 发布

TEST：Database Migration workflow（inspect → apply）→ `railway run`（development）导入 → dev 环境真机验收。
生产：用户授权后同样顺序；发布分支拉最新 main，只带本次改动；合 main 后确认 Railway / Vercel 部署，线上核对；同步回 dev。
