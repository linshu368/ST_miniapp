# Task Breakdown

| ID  | Status | Task                                                   | Files / Scope                                                                          | Depends On | Verification                                             |
| --- | ------ | ------------------------------------------------------ | -------------------------------------------------------------------------------------- | ---------- | -------------------------------------------------------- |
| T1  | Done   | 迁移：放宽约束、签发上限 30 天、续期函数               | packages/shared/migrations/20261204_product_session_renewal.sql、README、registry note | -          | `bash scripts/test-product-session-renewal-migration.sh` |
| T2  | Done   | 后端：30 天签发、会话检查时续期、Cookie 按库里到期时间 | product-auth settings/repository、routes/product-auth.ts                               | T1         | backend typecheck + 现有 product-auth 测试 + 补续期用例  |
| T3  | Todo   | 迁移 TEST → 生产                                       | GitHub Actions db-migrate                                                              | T1         | inspect 前后结构；旧后端登录正常                         |
| T4  | Todo   | 随第一步发布后端，线上核对                             | release PR                                                                             | T2,T3      | 生产登录后 Cookie Max-Age 30 天；续期日志                |

## Execution Log

- 2026-12-04 规划完成（用户确认：常用自动续期，30 天不用才过期）。
- 2026-12-04 T1：本地 PG17 验证通过（写测试时发现空到期时间会被 LEAST 忽略、直接顺延到一年封顶，已在函数里显式拒绝并加断言）。
- 2026-12-04 T2：后端 2366 个测试通过、typecheck、logging guard、complexity、prettier 通过。
