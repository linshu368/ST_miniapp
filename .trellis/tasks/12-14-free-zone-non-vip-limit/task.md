# 任务分解

- [ ] shared：`FreeZoneCandidateSchema.non_vip_turns_per_24h`；`freeZoneTurnLimit(config, model, { vipActive })`
- [ ] backend：`createFreeZoneUsageLoader(userId, { vipActive }, now?)`、`listedTurnLimits(snapshot, viewer)`；4 个调用点传身份（models.ts ×2、resolve-model.ts ×2，游客按非会员）；zone-view `limited` 任一上限设了即算
- [ ] backend 日志：`free_zone.selection_replaced`、`models.select.free_zone_limit_reached` 加 `vipActive`
- [ ] admin：`FreeZoneNonVipTurnLimitInput`；线上状态、候选池加列；freeZoneForm 默认值与字段名
- [ ] 测试：usage-limit.test.ts 补会员 / 非会员 / 非会员留空沿用三例
- [ ] 验证：`pnpm --filter @miniapp/shared test`、`pnpm -r typecheck`、backend free-zone 测试、`pnpm lint:complexity`、`pnpm lint:backend-logging`
- [ ] 看板拆 VIP：迁移 20261214_chat_turn_costs_vip_active.sql（本地 PG 造数验证 + 幂等重跑）、st-chat-cost.json 两格、README 与 registry
- [ ] 迁移：TEST 单文件 → 生产单文件（生产执行前给用户确认）→ 导入看板
- [ ] 上线后：CLI 草稿把两个候选的非VIP上限设 50 → diff 给用户确认 → publish
