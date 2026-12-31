# 实施顺序

1. shared：内容格式、取舍规则、拼提示词和模型参数加 MOD 层、接口契约、单测。
2. 迁移 `20261231_card_mods.sql`，pglite 场景 `packages/shared/scripts/test-card-mods-migration.mjs`；登记表。
3. 后端：仓库、公开检查、路由；对话每轮读取、显示接口、记忆整理接上。
4. 前端：编辑组件收窄接口、保存会话泛型化 → MOD 编辑页 → 对话页弹层 → 创作页入口和市场页。
5. 页面测试（两套外壳）、TEST 真模型走完整流程、上线后按路由核对。

## 验证命令

- `node packages/shared/scripts/test-card-mods-migration.mjs`
- `pnpm --filter @miniapp/shared test`、`pnpm --filter @miniapp/backend test`
- `pnpm lint:complexity lint:legacy lint:db-contract lint:raw-sql`
- `packages/ui-tests` 的 `card-mods.spec.ts`

## 要小心的

- 没启用 MOD 的对话，提示词和显示必须逐字不变。
- 新前端可能先于新后端上线几分钟：显示接口缺 MOD 字段时按没有处理。
- 每批上线核对能开对话、能收到回复，按路由看 4xx。
