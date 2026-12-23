# Task Breakdown

## Status Legend

- Todo: not started
- Doing: currently in progress
- Done: completed and verified
- Blocked: waiting on external input
- Skipped: intentionally skipped with a recorded reason

## Tasks

| ID  | Status | Task                                                          | Files / Scope                                                          | Depends On | Verification                                       |
| --- | ------ | ------------------------------------------------------------- | ---------------------------------------------------------------------- | ---------- | -------------------------------------------------- |
| T1  | Done   | 迁移：表、私有桶、三个原子函数、配置 key                      | `20261222_chat_reply_images.sql`                                       | -          | `bash scripts/test-chat-reply-images-migration.sh` |
| T2  | Done   | 契约、配置登记、各端开关                                      | shared / admin-client / client-policy                                  | T1         | typecheck                                          |
| T3  | Done   | 后端：判断、写词、出图、结算、路由                            | `features/chat-image/`、`routes/chat-image.ts`                         | T1 T2      | 单测 + 真实 PG 仓库核对                            |
| T4  | Doing  | 前端：图标、图片、看大图与改画面                              | `chat-message-image.tsx`、`chat-image-viewer.tsx`、`use-chat-image.ts` | T2         | `pnpm test:ui --grep @chat-image`                  |
| T5  | Todo   | TEST 迁移与真实出图（非成人场景）核对流水、免费次数、签名地址 | TEST                                                                   | T3 T4      | 人工                                               |
| T6  | Todo   | 生产迁移、部署、运营平台发布提示词与配置                      | 生产                                                                   | T5         | 差异先给用户确认                                   |

## Execution Log

- TBD
