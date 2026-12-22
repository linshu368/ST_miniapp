# 执行计划

1. **迁移**：表 + RLS + 桶；`usage_charges` 的 kind；流水沿用 `image_generation`；`billing.open_chat_image / settle_chat_image / fail_chat_image`；3 个配置 key 登记（只加行）；registry 登记。
2. **契约与配置**：`shared/api/chat-image.ts`、`admin-client` 登记 3 个 key。
3. **后端**：`features/chat-image/`（配置、判断、写词、拼装、出图、编排、结算）+ 仓库 + 路由。
4. **前端**：API hooks、按钮、图片卡、看大图、改画面。形态按交互稿甲。

## 测试文件（规划里已列给用户，用户确认开工）

- 迁移场景脚本：重复结算、余额不足、免费次数、并发、权限。碰钱，必须有。
- 单测：判断结果解析（只有明确 false 放行）、拼装与删词、两次重来与终态。
- `packages/ui-tests` 加 `@chat` 场景：在画、出图、失败重试、不能画、余额不足。

## 验证

- `pnpm --filter shared test`；shared / backend / frontend / admin / admin-cli typecheck
- `pnpm lint:raw-sql`、`lint:db-contract`、`lint:complexity`、`lint:backend-logging`
- TEST 真实出一张图，核对流水、免费次数、签名地址；真机看按钮和看图。
