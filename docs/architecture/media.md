# 语音与影像广场

> 本文只写现状，是 [架构说明](../ARCHITECTURE.md) 的业务细节部分；改到这块时再读。历史做法查 git 历史。

## 语音消息（`features/voice`）

> 2026-12-24 起对用户下线：`chat.voice` 为 hidden，入口全部隐藏、生成接口返回 503；以前生成的语音照常能播。恢复时把 `client-policy/config/base.ts` 与前端 `lib/policy/defaults.ts` 改回 enabled。

| 方法 / 路径                                                       | 职责                                                          |
| ----------------------------------------------------------------- | ------------------------------------------------------------- |
| `GET` · `PATCH /api/v1/voice/config`                              | 用户语音偏好（音色 `pref_voice_id`、倍速）                    |
| `GET /api/v1/conversations/:sessionId/voice`                      | 会话内语音状态批量查询（前端轮询）                            |
| `POST /api/v1/conversations/:sessionId/messages/:messageId/voice` | 生成语音（202 受理，异步执行；可带 `custom_text` 自定义台词） |

流水线：受理落 `experience.chat_message_audio` pending 行 → DeepSeek 写台词稿（有 `custom_text` 则跳过）→ MiniMax TTS 合成 → 音频落 Storage `miniapp-chat-voice` 桶 → markReady。前端在气泡底部提供生成 / 播放 / 再生成，另有自定义台词页 `/chat/[characterId]/voice/[messageId]`。

**计费**：`billing.charge_voice_usage` RPC 在 Storage 已有可播 URL 之后、`markReady` 之前原子扣费，幂等键 `charge_key = audio_id`，结果写回 `chat_message_audio.credits_charged / debit_ledger_id / charged_at`。应用侧入口是 `features/voice/billing.ts`（`precheckVoiceCredits` / `settleVoiceGeneration`），与聊天 LLM 计费刻意平行、不共用 `applyLlmCharge`。**是否真扣**由 `runtime_config.voice_billing_enabled` 决定（`voice-billing-config.ts` 读七个 `voice_*` key，默认 `enabled: false`、15 星尘/次）；这些 key **不在 admin 的 managed key 清单里**，目前只能走迁移改。语音成功免费次数另由已发布 `feature_free_trial_limits.voice` 控制，和初级图片分开计数；失败释放预留，不计成功次数。超过上限后只扣充值钱包。 历史迁移 `104_rollback_voice_billing.sql` 只用于 test，**不要在生产跑**。

## 对话页画图（`features/chat-image`）

角色回复下面的图标，点一下在后台画，不影响继续聊天；画好后加在那条回复下面。

| 接口                                                                     | 说明                                                                            |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| `GET /api/v1/chat-image/config`                                          | 能不能画、下一张怎么收                                                          |
| `GET /api/v1/conversations/:sessionId/reply-images`                      | 每条回复的状态；有在画的时前端 2.5 秒轮询。功能关了也返回已画好的图             |
| `POST /api/v1/conversations/:sessionId/messages/:messageId/reply-images` | 202 受理；可带 `custom_text`（「改画面」，≤40 字）、`base_image_id`（从哪张改） |
| `GET /api/v1/conversations/:sessionId/messages/:messageId/reply-images`  | 这条回复画好过的全部图，打开大图才取                                            |
| `PUT /api/v1/conversations/:sessionId/messages/:messageId/shown-image`   | 换回复下面显示的那张                                                            |

**流程**：受理（`billing.open_chat_image`：每人最多同时 3 张、占免费次数或预检余额、冻结报价）→ DeepSeek 判断是否涉及未成年，只有明确 `minor=false` 才往下走 → DeepSeek 写画面词 → Venice 出图 → 存私有桶 → `billing.settle_chat_image`（同一事务扣费或用掉免费次数、置 ready）。没画出来就重写词再画一次，两次都不行走 `billing.fail_chat_image`，不扣费并退回免费次数。最坏约 200 秒，超过 260 秒仍在画的按丢失处理。

**已经判为不能画的回复**直接返回 422，不能靠反复点过关；只因「改画面」那句话被拒的可以换一句再试一次。

**改画面**以玩家正在看的那张图（`base_image_id`，不传就是最新一张）为底，仍是文生图：DeepSeek 只交「加什么、拿掉什么」，由代码合并进上一张 `prompt_snapshot` 的画面词，没提到的词逐字保留，并沿用上一张的种子，所以连续改会累加。改过之后不写字直接重画，是同样的内容换种子再画一张；从没改过的，从回复重新写。画之前的判断会读到一路改到这张图写过的全部要求。

**翻回旧图**：旧图都留着，大图页能翻到任意一张，从那张接着改会另开一支，只带这一支写过的要求（沿 `base_image_id` 往回收；2026-12-23 前的图没记来源，按先后接上）。关掉大图时停在哪张，回复下面就显示哪张：显示的是「画好时间与 `shown_at`」最晚的一张，所以之后又画了新的会换成新的。

**运营平台**（「图片 › 对话生图」一页四个页签）：`chat_image_config`（开关、价格、出图参数）、`chat_image_gate_prompt`、`chat_image_writer_prompt`、`chat_image_redraw_prompt`（只在玩家写了画面要求时用）。前三项没发布时功能等于关着，最后一项没发布只是退回普通写法。输出格式、屏蔽词和防未成年负面词固定在代码里，运营改不掉。

**计费**：免费次数用 `basic_image`，用完扣充值星尘，VIP 折扣同语音；流水类型沿用 `image_generation`。游客与作者试聊没有这个功能，各端入口由 `chat.image` 控制。

**入口引导**：免费张还没用掉的人，写完第 3 轮及以后的回复时递一张卡（只一次），最新回复的按钮带字；画成过、关掉卡片或写完 30 条后变回小图标。状态在 `features.user_marks`（`features/chat-image/intro.ts`），随 `chat-image/config` 返回。

## 图片与视频创作广场

共享契约在 `shared/src/api/image-plaza.ts`，Backend 在 `features/image-plaza/` 与 `routes/image-plaza.ts`，Frontend 使用 `/create`、`/create/work/[workId]` 和 `/create/studio/[conversationId]`。报价、异步 Venice 生成、Storage、结算、分享返利、feed/详情/点赞/用同款都走这套独立链路；提示词在 textarea、shared schema、作品快照、attempt/message、数据库和上游调用中统一最多 2,000 字，不静默截断。Feed/config 始终返回图片与视频共用的启用标签目录，目录支持运营分组、顺序与 chip/grid 布局；单/多标签和计数都按配置 label 对 `snapshot.prompt_zh` 做转义后的字面包含匹配，「全部」不限制，不按作品 `tags` 数组筛选。分享时客户端未传标签即自动打标，不再读取已退役开关。

8 张图片表和 3 个图片 RPC 位于 `media_plaza`；Backend 不再探测或回退旧 schema。图片与视频共用会话、作品投影、点赞及首次分享奖励；视频使用 10 分钟权威报价、预扣/失败退款、租约 worker、私有 `media-plaza-video` bucket 和 `ffmpeg +faststart`。列表只返回并签名 poster，详情/工作室才返回可直接放入 `<video src>` 的 MP4 签名 URL；浏览器依赖 HTTP Range，不走 fetch→blob。视频提示词不设业务字符上限，也不发送图片链路的自动优化字段。
模型目录的可选 `pricing_factors` 与 USD `standard_prices` 一起经过运营草稿、发布和回滚；Admin 重新打开读回保存参数，实际报价与扣费继续读取已发布的各档位 `credits`，不随参数编辑自动重算。

`media_plaza.image_plaza_works` 是公开作品投影，`media_plaza.image_plaza_artifacts` 保存自有 Storage 元数据。`origin=generated` 必须关联真实用户和已结算 attempt；`origin=civitai_seed` 不得伪造用户、会话、attempt 或账务，只在内部保存 Civitai source ID/URL/heat，公开 DTO 仅返回自有签名 URL、模型和作品快照。本地 `like_count` 始终只由 `media_plaza.image_plaza_likes` 重算，不能混入来源热度。分享返利仍只允许 generated artifact，并通过 `billing.grant_bonus_credits` 发放。

初始目录只允许用 `image-plaza:seed` 离线命令导入：默认 dry-run；真实 apply 必须有逐 ID 权利/内容/元数据审核清单、明确数据库目标、原图存储确认和 1–500 条显式批次。下载固定 HTTPS `image.civitai.com`，重定向仅允许 Civitai 精确主机白名单，并有有限超时/重试、普通图 20 MiB/seed 原图 50 MiB 上限和真实 MIME/尺寸校验；需要代理时显式使用 ProxyAgent，TLS 校验关闭则拒绝执行。图片转存私有 `image-plaza` bucket，并通过 `media_plaza.import_image_plaza_seed_work` 原子写 artifact/work。

**视频**：交付统一用 Cloudflare Stream，Supabase 只保留稳定 UID/链接、封面与业务事实；独立 `video_delivery_jobs` 负责 TUS 断点续传、租约/退避与结果未知隔离，发布和明确失败退款由 RPC 原子收敛。详情播放与下载按 artifact 鉴权签名，复用 Backend 的 `DRAMA_STREAM_*` 签名配置（短剧时期的变量名，未改）。视频提示词上限 5000 字（图片 2000）。视频预扣经 `billing.reserve_media_plaza_video → billing.apply_wallet_debit`，后者的白名单必须保留视频调用方类型。操作见 [视频 Stream 运行手册](../video-plaza-stream.md)。

**推荐排序**：feed 通过 `media_plaza.image_plaza_feed_scores` 派生排名和 revision 游标，图片/视频按模型均衡混排，本站点赞优先、零赞按模型内相对热度轮转；「最新」按分享时间。前端固定两列、向短列追加。见 [影像广场排序](../media-plaza-feed-ranking.md)。

**离线素材**：Civitai seed 导入与 TEST → 生产的 Storage 搬运只用离线工具，不自动执行生产 SQL，见 [seed 迁移说明](../../ops/image-plaza-seed-migration.md)。

## 角色回复图片（已下线）

9-29 关闭，11-19 下线（代码、接口、任务函数、扣费函数与 15 个配置 key 删除，`20261119_db_reorg_retire_chat_images.sql`），11-30 删除只读归档表 `experience.chat_message_images` 与存储桶 `miniapp-chat-images`（`20261130_db_reorg_cleanup.sql`）。当时的扣费记录仍在 `billing.wallet_ledger`。图片生成走图片广场；原设计按 Git 历史取回。
