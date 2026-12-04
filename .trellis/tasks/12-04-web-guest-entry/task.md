# Task Breakdown

| ID  | Status | Task                                                     | Files / Scope                                                                                      | Depends On | Verification                                            |
| --- | ------ | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------- |
| T1  | Todo   | 共享契约：发码 purpose 加 signin；校验登录、设密码请求体 | packages/shared/src/api/auth.ts                                                                    | -          | shared test + 全量 typecheck                            |
| T2  | Todo   | 后端验证码登录 + 设密码接口                              | features/product-auth/email-signin.ts、routes/product-auth.ts                                      | T1         | 后端单测（新邮箱/老邮箱/未确认/找回中/错码/设密码重签） |
| T3  | Todo   | 后端游客可读接口（optional + 匿名观察者）                | routes: character-social, novels, image-plaza-feed, video-plaza, character-wishes；features/novels | -          | 后端单测 + 现有测试                                     |
| T4  | Todo   | 前端会话状态、游客守卫、登录抽屉、整页登录               | lib/auth、lib/api、components/auth                                                                 | T1         | 前端单测 + Web 预览                                     |
| T5  | Todo   | 游客版页面与入口拦截、设密码、退出留在我的               | profile、chats、creation、角色预览、私人子页                                                       | T4         | ui-tests 游客场景                                       |
| T6  | Todo   | 邮件模板文案（注册码/登录码）与生产粘贴稿                | ops/auth-email                                                                                     | -          | sync --preview                                          |
| T7  | Todo   | ui-tests：更新 web-auth，新增游客场景；全量验证          | packages/ui-tests                                                                                  | T4,T5      | test:ui:web、Telegram 回归分组                          |

## Execution Log

- 2026-12-04 规划完成（用户确认：游客看所有想看的、实际使用要注册；邮箱 + 验证码，密码进 App 再设；三步走）。
