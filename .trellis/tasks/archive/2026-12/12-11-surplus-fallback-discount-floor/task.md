# Task Breakdown

| ID  | Status | Task                                      | Files / Scope                                                                            | Depends On | Verification                            |
| --- | ------ | ----------------------------------------- | ---------------------------------------------------------------------------------------- | ---------- | --------------------------------------- |
| T1  | Done   | 配置加 min_discount_pct / backup_provider | shared free-zone.ts、admin FreeZoneFallbackEditor.tsx                                    | -          | shared 测试、admin typecheck            |
| T2  | Done   | 拒单去底线重发，接入各兜底和记忆栏首发    | surplus-route.ts、generation-dispatch.ts、status-bar-model.ts、creator-assistant/chat.ts | T1         | status-bar-model / execute 测试         |
| T3  | Todo   | 发布配置并在涨价时段验收                  | free_zone_config（需用户确认差异后发布）                                                 | T2 上线    | Surplus 账单、llm.surplus_floor.relaxed |
