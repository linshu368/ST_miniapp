# 设计

## 复用调研

| 检索对象                                                      | 结论                                                                                                                               |
| ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `first-token-fallback.ts` `forwardWithFirstTokenFallback`     | 不复用：依赖聊天轮次 attempt store、台账、影子续跑，并上报 `observeChatFirstToken` 等畅聊指标，润色套用会混进 st-chat-success 看板 |
| `stream-pass.ts` `runStreamPass` / `createRefusalDetector`    | 复用：卡顿看门狗、上游报错当场掐断、结局分类（StreamEnd）与畅聊同口径                                                              |
| `stream-recovery.ts` 可重写结局集合                           | 复用口径（stalled / stream_error / content_filter / provider_error / disconnected），润色单独列常量，不引入聊天依赖                |
| `chat-recovery-config.ts` `readChatRecoveryConfig`            | 复用：拒答词池与检查字数，带 30s 缓存，读不到视为不判拒答                                                                          |
| `upstream.ts` `forwardToUpstream` / `resolveProviderUpstream` | 复用：唯一上游出口                                                                                                                 |
| `CreatorPolishEventSchema`                                    | 扩展：加 `{ type: 'reset' }`                                                                                                       |

## 结构

- 新增 `features/generation/creator-polish-race.ts`：竞速与重写，输入两路 `PolishLeg`（role / model / open），输出交付文本回调、`reset` 回调与诊断摘要。
- `creator-polish.ts`：拼请求体、构造两路、读拒答配置、把结果映射为 `done` / `error` 事件。
- 路由 `creator-tools.ts`：`creator.polish.finished` 增加诊断字段。
- shared `creator-tools.ts`：事件契约加 `reset`；前端 `streamCreatorPolish` 收到后清空已累积文本。

## 可靠性

- 超时：首发出字总时限 28s（8s 起兜底 + 20s），兜底出字时限 20s，出字后卡顿 5s；路由已有 180s 总时限。
- 重试：只兜底一次，不重试同一路。
- 并发：两路竞速，先过拒答检查的那一路胜出，另一路立即 abort（report 记 race_lost）。
- 降级：拒答配置读不到 → 不判拒答，仍有超时/报错兜底。
- 输出上限：单路 10 万字后掐断，防上游异常无限写。

## 发布

前后端同 PR 合并、各自自动部署。旧前端收到未知 `reset` 会按解析错误报错（只在首发出字后断流时发生，旧行为本来也是报错），可接受。回滚：revert PR。
