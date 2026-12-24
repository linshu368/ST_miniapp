# Task Breakdown

| ID  | Status | Task                                       | Files / Scope                                                                             | Verification                        |
| --- | ------ | ------------------------------------------ | ----------------------------------------------------------------------------------------- | ----------------------------------- |
| T1  | Done   | 契约：引导状态、`chat.voice` 开关          | `shared/src/api/{chat-image,client-policy}.ts`                                            | shared 测试、三端 typecheck         |
| T2  | Done   | 后端：引导读写、语音停止受理、旧版策略剔除 | `features/chat-image/intro.ts`、`routes/{chat-image,voice,client-policy}.ts`              | routes 测试、`lint:backend-logging` |
| T3  | Done   | 前端：带字按钮、卡片、计数与退场           | `hooks/use-chat-image-intro.ts`、`components/chat/chat-{message-image,page-footer}.tsx`   | `pnpm test:ui --grep @chat-image`   |
| T4  | Done   | 前端：隐藏语音入口，旧语音可播             | `hooks/use-chat-voice.ts`、`chat-{voice-bar,message-voice,tools-panel}.tsx`、自定义语音页 | `pnpm test:ui --grep 语音下线`      |

## 设计要点

- 状态复用 `features.user_marks`（`chat_image_intro.seen` / `chat_image_intro.dismissed`），不建表、不迁移。「画成过」直接看免费次数，不另存。
- 「正在带引导的回复」放在前端小 store，只有这条的 footer 订阅，历史气泡不重渲染。
- 读标记失败按不引导处理，不影响报价；记录失败不重试，最多多引导一次。
- 停止条件与恢复：引导有问题就回滚前端；`chat.voice` 改回 enabled 即恢复语音。无数据迁移，回滚不留半成品。
