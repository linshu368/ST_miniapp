# 执行计划

## 顺序

1. 迁移 `packages/shared/migrations/20261202_narrative_person.sql` + `scripts/test-narrative-person-migration.sh`（一次性 PG17 容器，生产同构的偏好表/users 表/校验函数锚点；跑两遍验证可重跑）。
2. shared：`api/narrative-person.ts`；`conversations.ts` / `settings.ts` 契约；`index.ts` 导出。
3. backend：`engine/narrative-person.ts`（读取/降级/选择/渲染）；`platform-instructions.ts` 并入快照；`render-instructions.ts` 渲染；`effective-display-name.ts` 加 `resolveStoryName`；仓库读写两列 + `getStoryName`；路由透传；`generate.ts` 日志字段。
4. frontend：`chat-narrative-person-picker.tsx`；`use-chat-reply-preferences.ts` 写入；`chat-markdown.tsx` 故事名字。
5. admin：`configMetadata.ts`、`configSchemas.ts`、`menu.ts`、`NarrativePersonEditor.tsx`、`dedicatedConfigEditors.tsx`。
6. 文档：`docs/db/registry.yaml`（keep 两列）、`docs/ARCHITECTURE.md`（人称段落）。

## 失败路径与验证

- 配置损坏 → 不注入 + degraded 日志（单测）。
- 模板缺槽 → 规则追加末尾 + slot_missing（单测）。
- 停用 / 删除的人称 id → 视为未选（单测 resolve）。
- PATCH 非法 id / 配置缺失写非 null / 名字 17 字 → 400（仓库 normalizePatch 路径，单测或人工 curl TEST）。
- 名字为空串 → 存 null，回落 TG 名（单测 resolveStoryName）。
- 旧前端 + 新后端：新增字段全部可选，旧前端忽略。
- 新前端 + 旧后端：`narrative_persons` 缺省 → 栏目不渲染。

## 命令

```bash
pnpm --filter @miniapp/shared test
pnpm --filter @miniapp/backend test -- render-instructions platform-instructions effective-display-name
pnpm -r typecheck
pnpm lint:complexity && pnpm lint:db-contract && pnpm lint:backend-logging && pnpm logging:validate
bash scripts/test-narrative-person-migration.sh
pnpm test:ui --grep @chat
```

## 人工

- TEST 环境发布配置后：抽屉出现「人称」「名字」；点选/取消/改名后发一轮，Railway 日志 `instruction_slots.resolved.narrativePerson` 正确；名字出现在回复与会话列表预览。
