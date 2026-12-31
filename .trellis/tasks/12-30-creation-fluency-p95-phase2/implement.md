# 实施与验证计划：创作板块页面与按钮 P95 优化（二期）

## 1. 启动前门禁（必须先完成）

1. 确认一期（`12-30-creation-fluency-p95-phase1`）已上线生产并稳定运行 24~48h；
2. 采集一期后的三端生产数据（Loki `st-fluency-android` / `st-fluency-web` / `st-fluency-telegram` + Prometheus），回填至本任务 `task.json` 的 `meta.mobile_performance`；
3. 根据一期后的实际瓶颈裁剪二期子项，与用户确认启用范围及是否涉及默认周期/手册变更，再执行 `task.py start`。

## 2. 实施顺序（按确认后的子项执行）

1. **契约先行（`packages/shared`）**：
   - 扩展 `packages/shared/src/api/creator-characters.ts` 与 `creator-test.ts`（全部保持向后兼容）；
   - 跑通 `pnpm --filter @miniapp/shared test` 及 `frontend` / `backend` / `admin` 消费者 typecheck。
2. **后端实现（`packages/backend`）**：
   - 落地单次原子「保存并发布」；
   - `openCreatorTestSession` 附带首屏消息快照；
   - （按需）`POST /api/creator/covers` 兼容 `multipart/form-data`；
   - （按需）`/creation/data` 只读 `EXPLAIN ANALYZE` 与索引迁移评估。
3. **前端实现（`packages/frontend`）**：
   - `use-character-editor-submit.ts` 接入单次「保存并发布」；
   - `use-creator-test-session.ts` / `creator-test.ts` 写入 `conversationKeys.detail` 缓存；
   - `image-studio-entry.tsx` + Studio 路由实现乐观跳转（Next.js 与 Vite Web/Android 双入口一致）；
   - （按需）`use-character-editor-cover.ts` 切换 `FormData` 二进制上传。

## 3. 验证清单

- **契约与跨包检查**：`pnpm --filter @miniapp/shared test` + 全部消费者 typecheck + `pnpm lint:raw-sql` + `pnpm lint:backend-logging` + `pnpm lint:complexity`。
- **兼容与失败路径验证**：
  - 验证旧版请求形态（拆分 save+publish、JSON base64 封面上传）仍 100% 正常；
  - 验证 409 版本冲突、422 审核拒绝、悬赏关联失败降级、Studio 后台建会话失败重试。
- **真实数据库与 E2E**：
  - 真实 PostgreSQL 上验证合并保存发布、试聊首屏消息查询及（如有）索引迁移与回滚；
  - `packages/ui-tests` 跑通发布、试聊、图片 Studio 入口与封面上传主链路和失败恢复。
- **上线后 24~48h 验收**：核对三端看板 `creator_publish`、`create_conversation`、`/chat/:id/test`、`/creation/data` 达标，且首开（`st_page_launch`）、非创作页面与 Prisma `pool_timeout` 零劣化。
