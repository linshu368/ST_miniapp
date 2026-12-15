# Tasks

- [x] 更新 `packages/shared/src/status-bar/schema.ts`（items=25, definitionMaxChars=5000）与 `parse.ts`（STATUS_MAX_LINES=160）
- [x] 新增 `packages/shared/src/status-bar/creator-prompt.ts`（彻底纯虚构创作声明 + 建议 5–12 项 + 意愿优先 + 硬上限 25 项/5000 字）并导出
- [x] 同步更新创作手册与 `creator-assistant.ts` 中的旧状态栏上限文案
- [x] 在 `packages/admin-client/src/managedConfigs.charactersAndGrowth.ts` 登记 `creator_status_bar_prompt`
- [x] 新增数据库迁移 `packages/shared/migrations/20261215_creator_status_bar_prompt.sql`
- [x] 在 `creator-status-bar-prompts.ts` 与 `creator-status-bar.ts` 接入运营平台动态提示词读取与降级回退
- [x] 更新既有单元测试覆盖 25 项/5000 字上限、托管提示词命中与降级回退路径
- [x] 执行全量 typecheck、单测、admin build、lint 及 Trellis 门禁验证
