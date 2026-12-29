# 执行计划

1. shared：`free-zone-admin.ts` 加 extend 请求/响应；`free-zone.ts` 的 VIA 加 manual。
2. 迁移 `20261203_free_chat_grants.sql` + 本地 PG17 验证脚本 + README + registry.yaml。
3. 后端：access.ts 加 manual 段与 facts；access-facts 并行读；`manual-extend.ts`；路由；community/free-chat 的起点把手动段算进去；safe-log 字段；测试。
4. admin-client `extendFreeChat`；admin-cli 命令 + coverage + README；测试。
5. 前端：`via==='manual'` 的状态文字「运营赠送 · 剩 N」。
6. 验证：typecheck、各包测试、lint、complexity、backend-logging、db-contract、build。
7. 发布：dev → TEST 迁移 → 生产迁移 → main → 核对 → 对 8995231257 先 dry-run 给用户看差异，同意后 `--yes`。
