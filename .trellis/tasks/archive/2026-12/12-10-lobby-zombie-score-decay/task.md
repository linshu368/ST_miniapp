# Tasks：大厅推荐评分修复“僵尸高分卡吃老本”

- [ ] 在 `packages/backend/src/features/lobby/recommendation-ranking.ts` 实现并导出 `effectiveCardQuality` 部分样本单向衰减逻辑
- [ ] 在 `packages/backend/src/features/lobby/recommendation-ranking.test.ts` 补充僵尸高分衰减、差卡防虚抬与静默保分回归用例
- [ ] 运行 `pnpm -r typecheck`、`lint`、`lint:complexity`、`lint:backend-logging`、`logging:validate` 与单测校验
- [ ] 更新 `.trellis/spec/backend/app/modules/business/character-lobby.md` 模块说明并走 `dev -> main` 发布核验
