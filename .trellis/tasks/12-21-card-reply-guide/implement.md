# 执行计划：作者回复要求与偏好

## 顺序

1. 迁移 `20261221_card_reply_guide.sql`（TEST 先跑，确认函数改写生效）→ registry.yaml。
2. shared：`CharacterDraftSchema.replyGuide`（≤1200）、`CARD_REPLY_GUIDE_MAX_LENGTH`；my-settings GET `reply_guide`、PUT `reply_guide_off`。
3. backend：`creatorRuntime` 带 `reply_guide`；`CharacterCardRow` / `EngineCharacter` / `EngineUserSettings` 加字段；`renderPlatformInstructions` 同一次替换 `{{USER_CUSTOM_INSTRUCTIONS}}` 与 `{{CARD_REPLY_GUIDE}}`；每轮日志 `cardReplyGuide` + 字数；my-settings 路由与仓库；safe-log 白名单。
4. frontend：建卡页栏目（甲）、草稿序列化；工具箱卡片（只读+开关，作者没写不出现）；`--guide` 色调。
5. ui-tests：creator 与 chat 工具箱 fixture 补字段，跑改到的 spec，截图给用户看。
6. 发 dev → TEST 真实验证（建卡写要求→发布→新对话看 prompt 日志/回复；关掉开关再看）。
7. 合 main 上生产（先跑生产迁移）→ admin CLI 主体模板 v30 差异给用户确认后发布。

## 验证

- 失败路径：作者没写（卡片不出现、渲染「暂无」）；关掉开关（渲染「暂无」）；卡不可用（GET reply_guide=null）；开关保存失败（回滚+提示）；回复要求里带 `</card_reply_guide>` 与 `{{USER_CUSTOM_INSTRUCTIONS}}` 字样（不被展开、闭合标签中和）；旧模板无占位（不注入）。
- consumer：shared 测试 + backend/frontend/ui-tests typecheck。
- 命令：
  - `pnpm --filter @miniapp/shared test`
  - `pnpm --filter @miniapp/backend exec vitest run src/features/engine src/routes/character-persona.test.ts src/routes/creator-characters.test.ts`
  - `pnpm lint:backend-logging && pnpm lint:raw-sql && pnpm lint:complexity && pnpm lint:db-contract`
  - `ST_UI_TEST_APP_PORT=<空闲端口> pnpm exec playwright test tests/creator.spec.ts tests/<工具箱所在 spec>`
- 人工：TEST 上一张写了要求的卡、一张没写的卡，各聊 2 轮；作者本人试聊看草稿要求是否生效。
