# Task Breakdown

| ID  | Status | Task                                                     | Files / Scope                                                                                      | Depends On | Verification                                            |
| --- | ------ | -------------------------------------------------------- | -------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------- |
| T1  | Done   | 共享契约：发码 purpose 加 signin；校验登录、设密码请求体 | packages/shared/src/api/auth.ts                                                                    | -          | shared test + 全量 typecheck                            |
| T2  | Done   | 后端验证码登录 + 设密码接口                              | features/product-auth/email-signin.ts、routes/product-auth.ts                                      | T1         | 后端单测（新邮箱/老邮箱/未确认/找回中/错码/设密码重签） |
| T3  | Done   | 后端游客可读接口（optional + 匿名观察者）                | routes: character-social, novels, image-plaza-feed, video-plaza, character-wishes；features/novels | -          | 后端单测 + 现有测试                                     |
| T4  | Done   | 前端会话状态、游客守卫、登录抽屉、整页登录               | lib/auth、lib/api、components/auth                                                                 | T1         | 前端单测 + Web 预览                                     |
| T5  | Done   | 游客版页面与入口拦截、设密码、退出留在我的               | profile、chats、creation、角色预览、私人子页                                                       | T4         | ui-tests 游客场景                                       |
| T6  | Done   | 邮件模板文案（注册码/登录码）与生产粘贴稿                | ops/auth-email                                                                                     | -          | sync --preview                                          |
| T7  | Done   | ui-tests：更新 web-auth，新增游客场景；全量验证          | packages/ui-tests                                                                                  | T4,T5      | test:ui:web、Telegram 回归分组                          |

## Execution Log

- 2026-12-04 规划完成（用户确认：游客看所有想看的、实际使用要注册；邮箱 + 验证码，密码进 App 再设；三步走）。
- 2026-12-04 密码规则按用户定：至少 6 位、字母和数字都要有，别的不限制；登录只校验长度。
- 2026-12-04 T1–T7 本地完成（提交 906d7fb7、3261fb17、0d8aacf6、ead440f5、c8375b5e、b822fbc3，并带上续期 bd075867、2b689f44）。旧的填密码注册/找回接口已删除。
- 验证：后端 2389、shared 423、前端 1081 单测通过；全仓 typecheck、复杂度、日志检查通过；Web build 通过；test:ui:web 30/30；Web 全量回归（web-android）121 通过 2 失败：creator「润色截断」重跑通过（偶发），「润色收起和刷新…明确放弃才删除」在基线 29a16ad5 同样失败，属既有问题，非本次引入；Mini App roleplay/chat/onboarding 108 通过，1 条聊天编辑偶发失败重跑通过。
- 未做：未开 PR/未推送；生产 Supabase 邮件模板、OTP 长度 6、密码策略需用户在控制台改，改完再发前端。
