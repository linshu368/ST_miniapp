# Task Breakdown

## Status Legend

- Todo: not started
- Doing: currently in progress
- Done: completed and verified
- Blocked: waiting on external input
- Skipped: intentionally skipped with a recorded reason

## Tasks

| ID  | Status | Task                                                                                            | Files / Scope                                                                                                                                                                                                                                          | Depends On | Verification                                                  |
| --- | ------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------- | ------------------------------------------------------------- |
| T1  | Todo   | 迁移：`app_core.user_reply_styles` 表与 `create_user_reply_style` 函数，registry 与 README 登记 | `packages/shared/migrations/20261209_user_reply_styles.sql`、`docs/db/registry.yaml`、`packages/shared/migrations/README.md`、`scripts/test-user-reply-styles-migration.sh`                                                                            | -          | 本地 PG17 脚本；`pnpm lint:db-contract`；TEST 与生产只读核对  |
| T2  | Todo   | 共享契约：自己加的回复风格，config 加字段                                                       | `packages/shared/src/api/custom-reply-styles.ts`、`generation-config.ts`、`conversations.ts`                                                                                                                                                           | -          | shared test；`pnpm -r typecheck`                              |
| T3  | Todo   | 后端：仓库、路由、每轮读取、拼进 prompt、日志                                                   | `backend/src/infrastructure/repositories/UserReplyStylesRepository.ts`、`MiniappUserSettingsRepository.ts`、`routes/custom-reply-styles.ts`、`routes/conversations.ts`、`features/engine/render-instructions.ts`、`features/conversations/generate.ts` | T1、T2     | backend typecheck 与 test；`pnpm lint:backend-logging`        |
| T4  | Todo   | 前端：拆组件，改成「丙」布局并重排，「自定义」改为金色                                          | `frontend/src/components/chat/chat-reply-*.tsx`、`chat-drive-mode-picker.tsx`、`chat-narrative-person-picker.tsx`                                                                                                                                      | -          | frontend typecheck、test、lint、build；`pnpm lint:complexity` |
| T5  | Todo   | 前端：自己加的标签（「＋」、编辑框、开关、修改、删除、问号说明）                                | `chat-reply-style-picker.tsx`、`chat-custom-reply-style-editor.tsx`、`lib/api/custom-reply-styles.ts`、`use-custom-reply-styles.ts`                                                                                                                    | T2、T4     | 同 T4                                                         |
| T6  | Todo   | 前端：新设备前两次打开时自动展开说明                                                            | `reply-preference-display.ts`（及其测试）、`use-chat-reply-preferences.ts`                                                                                                                                                                             | T4         | frontend test                                                 |
| T7  | Todo   | ui-tests：`@chat` fixture、mock 路由与断言                                                      | `packages/ui-tests/fixtures/*`、`@chat` spec                                                                                                                                                                                                           | T4、T5     | `pnpm test:ui --grep @chat`                                   |
| T8  | Todo   | 发布：迁移先 TEST 后生产 → PR 合入 dev → release 合入 main → 同步回 dev → 线上核对              | -                                                                                                                                                                                                                                                      | T1–T7      | Railway 日志、Vercel 部署、生产手动走一遍                     |

## Execution Log

- 2026-12-09：规划完成，等待用户审核。
- 2026-12-09：用户审核通过，喂入层选 A；开始执行。
