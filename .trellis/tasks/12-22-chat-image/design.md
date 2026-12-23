# 技术设计

## 1. 流程

```
POST 受理：校验归属 → 算好 VIP 价 → open_chat_image（同一事务：并发上限、占免费次数或余额预检、记报价、建 pending 行）→ 202
后台：判断（gate）→ [写词 → 拼装 → Venice 出图] 最多两次 → 存图 → settle_chat_image（同一事务：扣费或用掉免费次数、置 ready）
      失败 → fail_chat_image（同一事务：置 failed、退免费次数）
前端：轮询 GET 会话图片，拿到终态
```

受理和轮询照语音（`routes/voice.ts`、`features/voice/generate.ts`）。

## 2. 复用

| 已有                                                        | 用法                                                                                                                   |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `quoteVipMediaPrice`、`VipStatusService`、`readVipStrategy` | 直接用                                                                                                                 |
| `FeatureFreeTrialRepository`（`basic_image`）               | 直接用。生产 4 个免费次数函数仍支持 `basic_image`（12-22 只读核对）                                                    |
| `billing.apply_wallet_debit`                                | 直接用，流水类型沿用 `image_generation`（钱包里显示「图片消费」），不改函数                                            |
| `billing.charge_status_refresh`                             | 新扣费函数照它的幂等写法                                                                                               |
| `veniceFetch`，`image-plaza/upstream.ts` 的响应头与小图判定 | 判定函数导出共用。`generateImagePlazaImage` 不带负面词、CFG、步数、seed，不往里加分支，另写薄的 `chat-image/venice.ts` |
| `image-plaza/storage.ts` 的图片校验与签名地址缓存           | 共用                                                                                                                   |
| 语音那张表 `chat_message_audio`                             | 不复用。registry 标 `moving`，计费列待搬走                                                                             |

## 3. 数据落位（CONTRACT §3.2）

**`experience.chat_reply_images`**，性质 E。owner：`ChatReplyImageRepository.ts`；读者：聊天页。随会话删除，永久保留。
`id, message_id, session_id, user_id, status(pending/ready/failed), custom_text, prompt_snapshot jsonb, draw_count, storage_path, width, height, error_code, created_at, updated_at`

- `id` 同时是 `billing.usage_charges.id`（一次画图 = 一笔计费记录），不另存 charge_id。
- 部分唯一索引 `(message_id) where status='pending'` 防连点；索引 `(session_id)`。
- `prompt_snapshot` 存画面词、最终提示词和配置版本，排查「为什么画成这样」用。
- 每次重画插新行，旧图不删，回复下显示最新一张 ready。

**`billing.usage_charges`** 加 `kind='chat_image'`：受理时写 `quoted`（冻结价格、折扣、免费序号），终态 `charged / free / failed`。扣费金额只读这里冻结的报价，后端结算时不再传金额。
**`billing.wallet_ledger`** 不改：流水沿用 `entry_type='image_generation'`，`reference_id` 是图片 id。
**`ops.llm_calls`** 第一版不写：两次 DeepSeek 合计约 0.0005 美元一张，和语音写稿一样只记 pino（token 数、耗时）。要做成本看板时再加 lane。
**存储桶 `chat-reply-images`**，私有，只发签名地址。不照语音用公开桶：图是私密内容。

## 4. 运营平台配置

| key                        | 类型 | 内容                                                                                               |
| -------------------------- | ---- | -------------------------------------------------------------------------------------------------- |
| `chat_image_gate_prompt`   | 文本 | 未成年判断提示词                                                                                   |
| `chat_image_writer_prompt` | 文本 | 写画面词提示词                                                                                     |
| `chat_image_config`        | JSON | 开关、价格、DeepSeek 模型与温度、画面尺寸、步数、CFG、自动优化、质量词、负面词、最多几次、各步超时 |

- 用 `defineManagedConfig` 登记，后台编辑器和 CLI 自动支持；数据库校验只在 `admin.managed_config_keys` 加行（JSON 用 `validate_json_object_config`，文本限 12000 字），不改分发函数。
- 改不掉的（固定在代码里）：两份提示词的输出格式、屏蔽词、负面词 `loli, shota, child, underage`、超时、画 2 次、每人同时 3 张。
- 判断读：角色卡 8000 字、开场 1500、玩家补充设定 2000、玩家人设 2000、前 5 轮各 800、这条回复 3000、「改画面」那句话。
- 判为不能画的回复之后一直不能画（422），只因「改画面」那句话被拒的可再试一次，防止反复点到通过。
- 两份提示词末尾的「输出」段（JSON 字段和示例）由代码固定拼接，运营改不到，避免改坏格式后全部画不出来。初稿见 `prompts/`，拼起来与离线 v3 逐字相同。
- **任一提示词缺失或为空：功能视为关闭，按钮不出现。** 判断提示词不能靠清空来跳过。

## 5. 判断与出图规则

- 判断输入：完整角色卡、开场白、玩家人设、最近 5 轮、这条回复、改画面要求。
- 只有返回明确的 `minor=false` 才往下走。超时、报错、格式不对都按没画出来处理，不放行；判断本身就地重试一次。
- 重来时不再判断，内容没有变。
- 代码词表只从提示词里删词，不拦图。
- 成人场景补 `adult`，沿用离线做法。

## 6. 可靠性

- 超时：判断 20 秒、写词 20 秒、出图 60 秒。最坏约 200 秒；pending 超过 260 秒视为失败，免费次数占用 300 秒。
- 部署重启丢掉在途任务：同语音，过期后显示重试，没扣过费。不建任务表，用户就在等，重试比补跑合适。
- 幂等：图片 id 受理时生成；结算函数重复调用只返回已有结果。
- 出图后结算失败：删图、标失败、不扣费。
- 并发：每人最多 3 个 pending，受理函数拿用户级 advisory lock 后计数，同时收掉这个人已过期的 pending。
- 边画边聊会花掉余额：受理时预检过，结算时仍不够就按没画出来处理，不扣费、不出图。不做余额预留，预留会挡住聊天。
- Venice 不在单次内重投，结果未知也算没画出来；两次的上游成本由平台承担。

## 7. 接口（契约在 `packages/shared/src/api/chat-image.ts`）

- `GET /api/v1/chat-image/config`：是否可用、价格、剩余免费次数
- `GET /api/v1/conversations/:sessionId/reply-images`
- `POST /api/v1/conversations/:sessionId/messages/:messageId/reply-images`，`{ custom_text? }`，最多 40 字

### 前端表现

- 状态只在这条回复的底栏：图标 → 小转圈 → 图。不弹层、不禁用输入框，聊天的发送、重试、翻看都不受影响。
- 图片行带宽高，占位高度固定，加载不再撑一次。
- 正在翻看历史时，读的那一段不动：图加在正在读的那条下面就往下撑，整条已滚过去才补偿位移。贴着底部时照列表原有规则跟到底，点完等图的人能直接看到。
- 每张图下面和语音一样写清这次怎么收的；看大图里写下一张怎么收。
- 「画好了」提示没和用户讨论过，这版不做。

## 8. 日志

`chat_image.accepted / gate / writer / provider / charge / done / failed`，带图片 id、各步耗时、第几次、错误码。不记对话、提示词和判断理由原文。

## 9. 发布与回滚

1. 迁移（表、计费类型约束、三个计费函数、配置 key、桶）先 TEST 后生产。只增不减，旧后端不受影响。
2. 发后端和前端，此时没有提示词，按钮不出现。
3. 用 CLI 发布两份提示词和配置（先给用户看差异），开关打开即上线。

- 停用：配置里关开关，30 秒内生效，已画的图仍能看。

## 10. 不做

游客使用、画好提示、选模型、长相一致、开场白、试聊、分享到大厅、图进长期记忆。

## TEST 联调后的修正（2026-12-23）

- **不用 Venice 自动优化**（用户 12-23 定）：每次另收 $0.04，碰到长词串会丢词、改词（同一画面送 35 个词，12 次里 7 次丢镜头），男性也更容易画成女生。关掉后同种子对比画质没有变差，代码里不再支持。
- **标签上限 35 个**：关掉优化后，排在最末尾的词 3 次都画得出来。
- **自建卡的设定在 `system_prompt`**：`description` 只是一句简介。判断未成年和写画面词都改为读完整设定，背景排在预设前面。
- **男性角色易被画成女生**：画面里只有男性时，负面词加排除女性特征的词；仍不能完全避免。
- **成本**：每次出图 $0.01（约 ¥0.07），重画一次再加 $0.01。
- **改画面单独一份提示词**（12-23，用户反馈改得不明显）：原来那句话混在剧情材料里，「在海边」一个海的词都没写进画面词。现在单独展开成 5–10 个词放 `request` 排最前，其他栏名额相应减少，原回复只作人物和情绪的参考。日常场景 10 句改法全部一眼可辨。
- 线上提示词以运营平台为准，`prompts/` 里的是首发时的底稿。
- **改画面以上一张为底**（12-23，用户要求；取代上面 `request` 排最前、整张重写的做法）：玩家会连着改好几次去磨一张图，每次重来就不愿意再花钱。DeepSeek 只交 `request` / `remove`，代码合并；种子沿用上一张（同一底稿对比过：沿用种子时人物和构图接得上，换种子会跳）。连改 3–4 次的 6 组日常场景都能累加。
  - 不做图生图：贴着原图走，换地点、换姿势、换镜头改不动。
  - 改动会累加，所以未成年判断读这条回复上写过的全部要求，不能分几句绕过。
- **文字模型换 v4.1 flash 1017**（12-23，DeepSeek 改走 OpenRouter 之后）：6 句改法各跑 3 遍，v4 flash 派给 Cohere / DeepInfra 时会丢掉 7 / 12 处没让改的内容，v4.1 一处没丢；未成年判断 14 次普通样例全对。供应商按首字速度挑（24 次最慢 1.3 秒；默认按价格挑时出现过 14–20 秒）。线上以运营平台 `chat_image_config.text_model` 为准。
