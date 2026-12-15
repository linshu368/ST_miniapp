# Tasks

- [x] 新增 `packages/shared/src/api/creator-polish-prompts.ts`（含强化纯虚构声明的背景/开场白完整默认提示词）并导出
- [x] 在 `packages/admin-client/src/managedConfigs.charactersAndGrowth.ts` 登记 `creator_polish_background_prompt` 与 `creator_polish_opening_prompt`
- [x] 新增数据库迁移 `packages/shared/migrations/20261215_creator_polish_prompts.sql`
- [x] 在 `creator-polish-prompts.ts` 与 `creator-polish.ts` 接入运营平台动态提示词读取与降级回退
- [x] 更新单元测试并执行全量 typecheck、单测、build、lint 与门禁检查
