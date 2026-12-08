# 润色首发切换为 apipaths gemini-4-hydrogen-low

## 背景

#1451 把润色首发切到 Surplus `gemini-4-hydrogen`（effort low、优先 venice/openrouter）。用户的目标是：先保证首发可用、稳定，再尽量提速。

12-08 19:51 用润色真实提示词对比了两边。输入是 4 张成年设定的真实草稿，开场白、背景各测 2 次，两边同时发：

|                                    | apipaths `gemini-4-hydrogen-low`（稳定快速 key） | Surplus `gemini-4-hydrogen`（线上参数）                                        |
| ---------------------------------- | ------------------------------------------------ | ------------------------------------------------------------------------------ |
| 完整写完                           | 16/16                                            | 7/16                                                                           |
| 正文首字 P50（本机测，只算写完的） | 13.5s（最慢 22s）                                | 14.7s（最慢 61s）                                                              |
| 失败                               | 无                                               | Google 报 503 high demand 5 次；venice 写到一半报错 2 次；Google 安全拒答 2 次 |
| 每次花费                           | ¥0.021–0.041                                     | 中位 $0.0049                                                                   |

- 思考关不掉：apipaths 会静默忽略 `reasoning_effort` none/minimal、`reasoning.enabled=false`、`thinking_budget` 0 或 128、`thinking_level=minimal` 等参数，推理 token 仍在 850–1970，和不加参数一样。档位只能靠模型名后缀选，`-low` 已经是最低档。
- 渠道：稳定快速、听话两个分组都派到渠道 140；官转分组只有 plain hydrogen 能用，平台首字约 12s。
- 渠道 140 每次会多出约 13.6k 隐藏输入 token（平台注入），计费已经算在上面的花费里，没看出影响文风。

## 需求（用户 12-08 拍板）

- 首发：apipaths `gemini-4-hydrogen-low`，用 `secondary` 槽位的 key（`APIPATHS_API_KEY_2`，稳定快速分组，生产已配置）。请求体不带思考参数和 Surplus 派单参数。
- 首发等待 20 秒、兜底 15 秒，维持不变；上线后看超时比例再调。
- 兜底（OpenRouter `deepseek-v4-flash`）、出字后重写、拒答规则沿用 #1439。
- 审核与润色共用的 `MODEL_ID` 暂不拆：审核走 OpenRouter，目前没启用，重新启用前必须先拆开。

## 本次不做

- 换不思考的模型、改兜底模型、改时限；按平台熔断；润色调用写进 `ops.llm_calls`。

## 验收标准

- backend typecheck、creator-polish 测试、lint:complexity、lint:backend-logging 通过。
- 上线 24h 后看 Railway `creator.polish.finished`：首发胜出（`winner=primary`）的比例、首字超时（`fallbackTrigger=first_token_timeout`）的比例，和 Surplus 首发时期对比。
