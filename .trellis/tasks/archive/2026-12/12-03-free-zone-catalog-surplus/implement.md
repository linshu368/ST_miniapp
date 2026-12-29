# 实施计划

1. shared：改 `CatalogFreeZoneModelSchema`；`pnpm --filter @miniapp/shared test`。
2. backend：改 `resolved-model.ts`；在 `catalog-free-models.test.ts` 补两条回归用例（Surplus 目录模型：无 `freeZone`、兜底取目录；`config.fallback` 已配置时目录来源仍取目录兜底，候选池来源仍取 `config.fallback`），并把原「拒绝 Surplus」用例改成接受。
3. admin：改 `ModelCatalogFreeZoneSection.tsx`。
4. 验证：`pnpm -r typecheck`、受影响包的现有测试、`pnpm lint:complexity`、`pnpm run lint:backend-logging`、两个 Trellis 门禁脚本。
5. 提 PR（base main），合并并确认 Railway 部署成功后，才发布生产配置：
   - 用 origin/main 的临时 worktree 里的 admin CLI；
   - `config draft set` → `diff` 给用户看 → 得到明确同意再 `--yes` 发布 → `get` 复核；先放 gemini-3.1-flash-lite，核对后再放 glm-5、glm-5.3；
   - 发布前重新取线上值（运营账号共用，别人可能刚改过）。
6. 上线核对：`ops.llm_calls` 里 `lane='free_zone'`、`candidate_id` 为这 3 个 id 的行，关联 `chat_generation_attempts`，核对兜底模型、首发等待、总时限。

失败路径：配置发布后目录解析失败（后端未部署）→ 立刻回滚配置；Surplus 目录模型被拒单率高 → 不会自动下架，需要人工停用（和付费一致）。
