# 执行与验证计划

1. 数据库：`packages/shared/migrations/20261211_bio_link_vault.sql`、`docs/db/registry.yaml`、`packages/shared/migrations/README.md`、`scripts/test-bio-link-vault-migration.sh`。
2. 共享契约：`packages/shared/src/api/bio-link.ts`、`packages/shared/src/api/growth-prompts.ts`（增加可选 `daily_credits`）。
3. 后端：`features/bio-link/{repository,service,prompt,daily-scan,daily-scan-job}.ts`、`routes/bio-link.ts`、`app.ts` + 对应单测。
4. 前端：`lib/api/bio-link.ts`、`lib/bio-link/sheet-store.ts`、`components/bio-link/{bio-link-row,bio-link-sheet,bio-link-host}.tsx`、`components/growth/growth-prompt-card.tsx`、`components/payment/insufficient-credits-dialog.tsx`。
5. 运营台：`packages/admin-client/src/configDefaults.ts`、`packages/admin/src/components/{config-value-helpers,BioLinkConfigEditor}.tsx` + 单测。
6. 本地验收：`packages/ui-tests/fixtures/server.ts`、`packages/ui-tests/tests/profile.spec.ts`、`packages/ui-tests/tests/web-auth.spec.ts`。
7. 验证命令：
   - `bash scripts/test-bio-link-vault-migration.sh`
   - `pnpm typecheck && pnpm lint && pnpm lint:complexity && pnpm lint:backend-logging && pnpm lint:migrations && pnpm lint:legacy`
   - `pnpm --filter @miniapp/shared test`
   - `pnpm --filter @miniapp/backend test`（带 CI env）
   - `pnpm --filter @miniapp/frontend test && pnpm --filter @miniapp/frontend build:web`
   - `pnpm --filter @miniapp/admin test && pnpm --filter @miniapp/admin-client test && pnpm --filter @miniapp/admin-cli test`
   - `pnpm --filter @miniapp/ui-tests test:fixtures` + `@profile` 回归
