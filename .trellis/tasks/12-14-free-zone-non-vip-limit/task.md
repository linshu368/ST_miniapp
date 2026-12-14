# 任务分解

- [ ] shared：`FreeZoneCandidateSchema.non_vip_turns_per_24h`；`freeZoneTurnLimit(config, model, { vipActive })`
- [ ] backend：`createFreeZoneUsageLoader(userId, { vipActive }, now?)`、`listedTurnLimits(snapshot, viewer)`；4 个调用点传身份（models.ts ×2、resolve-model.ts ×2，游客按非会员）；zone-view `limited` 任一上限设了即算
- [ ] backend 日志：`free_zone.selection_replaced`、`models.select.free_zone_limit_reached` 加 `vipActive`
- [ ] admin：`FreeZoneNonVipTurnLimitInput`；线上状态、候选池加列；freeZoneForm 默认值与字段名
- [ ] 测试：usage-limit.test.ts 补会员 / 非会员 / 非会员留空沿用三例
- [ ] 验证：`pnpm --filter @miniapp/shared test`、`pnpm -r typecheck`、backend free-zone 测试、`pnpm lint:complexity`、`pnpm lint:backend-logging`
- [ ] 上线后：CLI 草稿把两个候选的非VIP上限设 50 → diff 给用户确认 → publish
