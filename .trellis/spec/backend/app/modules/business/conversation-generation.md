---
module_id: backend.business.conversation-generation
title: 会话与生成
scope: backend
category: business
status: active
owners: [backend]
last_verified_task: .trellis/tasks/11-19-mobile-performance-round2/
last_verified_at: 2026-11-19
---

# 会话与生成

## 职责与边界

## 当前状态

2026-11-27本地候选（Sentry HC）：MiniappUserSettingsRepository的config-only读取不再委托完整生成上下文读取资料名字；GET/PATCH配置返回保留偏好/规则读取及原错误语义，实际生成仍各读一次偏好与persona且任一失败即拒绝。无DTO/数据库/计费改动，未部署，原数据库等待原因和P95未确认。证据见`.trellis/tasks/11-27-sentry-1127-report-remediation/repair-evidence.md`。

2026-11-25 本地候选（详情与恢复拆分）：会话详情 GET 的有限 history 依赖只读取分页，过期流式写入由既有后台任务处理。发送前的恢复与原子开轮守卫仍按原状态工作。详情诊断不再输出 recover_ms。 未发布，详情见 `docs/chat-history-first-entry.md`。

2026-11-23 本地候选：原详情接口最小必要并行读取，保留owner/角色权限和GET同步恢复；Backend总等待8秒，Frontend逻辑GET 10秒，首屏10轮。stale streaming单批50行并按created_at/id推进，取消该来源24小时下限；其他结算扫描不变。真实stdout补固定失败原因/阶段，用户停止需有明确归属，PT409具体拒绝条件仍未知。未部署，容量及移动端P95待验证；见`docs/chat-history-first-entry.md`。

2026-11-19 源码复核：HEAD 989cad2c 包含9b0a0ee4退役提交，旧features/image与routes/images已经删除；下文关于该旧聊天附图链路的供应商、开关和额度描述只代表历史。当前影像创作位于features/image-plaza和routes/image-plaza，本轮不恢复旧链路。

2026-11-11 本地候选：历史展示使用 `list_chat_message_page(user_id,session_id,before_turn_index,turn_limit)`，最多 K+1 轮，owner 校验后读取；Repository facade 保持生成/计费签名，专用 reads/mapping/billing 文件各自有界。context/cancel 读取 `session_chat_display`，recover/require/finalize 不返回无 consumer 的整份 history。读页仅对明确传输中断有限重试，SQL 超时不重试；日志按 identity/owner/settings/recover/opening/page 分段。部署前必须执行两份 20261111 扩展迁移、回填并核验全覆盖，见 `docs/chat-history-read-performance.md`。未上线，不以本地测试替代实际准备/首字 P95。

本地候选（2026-11-10）：会话长期记忆。窗口按正文字数双水位在 Backend 决定（`features/story-memory/`），超过高水位先由进程内 worker 压缩将要移出的轮次（默认取生产兜底模型参数，平台成本、不走用户计费），记忆落地后的下一轮窗口与记忆同时切换（先压缩后截断）；生成时与准备阶段并行读取最新版本（用到时最多再等 50ms，失败不注入），作为紧跟角色卡的独立 system 消息；压缩不输入角色卡与开场白。参数与 prompt 为运营 managed config。离线回放 `pnpm --filter @miniapp/backend story-memory:replay -- --session <id>`。

本地候选（尚未发布）：PATCH /api/v1/conversations/:id/messages/:messageId 通过Telegram身份、共享契约和受限RPC修改最近十轮的单条消息。角色编辑请求只包含正文，repository按用户/会话/消息读取有效原文并保留附加内容，RPC在会话锁内校验expected_version，避免并发覆盖。上下文不再读取已删除文本；不调用模型，不生成额外扣费。

文字回复新增基于数据库标记的显式取消；生成计费前抢占没有取消标记的 streaming 终态。取消确认 interrupted；上下文/上游异常统一恢复，详情读取回收过期生成。执行副本未确认时取消返回可重试待确认。无需 migration，真实 TEST/Preview SSE、钱包/额度及真机验收仍未执行。

AI 回复后处理版本由数据库 current-postprocess RPC 在开轮事务内读取正式指针、校验不可变快照并绑定；成功必返回非空版本。配置/RPC/快照异常在 LLM、计费和 SSE 之前拒绝开轮，不再由 Backend 冷启动缓存降级成永久 `NULL` 消息。

自研会话链路已上线。图片生成代码已落地但 runtime 开关默认关闭：当前只保留单一普通图片路径，由 DeepSeek 写中文分镜或保留用户中文稿，在 worker 中直译英文后优先调用 Grok/Liaobots，主通道失败时以相同内容降级到 Replicate Z。普通图片继续使用 `basic_image` 免费次数，耗尽后按普通价格结算；高级图片入口、provider 分流、VIP 门禁与高级价格已退场。图片 telemetry 与结算未知语义保持不变。

## 入口与调用者

## 涉及文件

| 路径                                                                                | 职责                                  |
| ----------------------------------------------------------------------------------- | ------------------------------------- |
| `packages/backend/src/routes/conversations.ts`                                      | HTTP/SSE 入口                         |
| `packages/backend/src/features/conversations/`                                      | 轮次编排                              |
| `packages/backend/src/features/generation/`                                         | 生成与计费出口                        |
| `packages/backend/src/features/text-postprocess/config.ts`                          | Admin 正式版本指针严格读取            |
| `packages/backend/src/infrastructure/repositories/ConversationHistoryRepository.ts` | current-postprocess 开轮 RPC          |
| `packages/backend/src/features/image-plaza/`                                        | 当前影像任务编排与 telemetry observer |
| `packages/backend/src/routes/image-plaza.ts`                                        | 当前影像创作 HTTP 入口                |

## 关键实现链路

图片链路为“ownership/回复资格 → 普通图片免费名额预留或付费预检 → 中文稿 → pending attempt → DB 租约 → DeepSeek 直译 → Grok（失败则 Z 降级）→ Storage → `settle_image_generation` 原子消费免费次数或扣费并置 current ready”。旧客户端的 tier 输入被兼容忽略，新 attempt 固定为 basic。

## 数据、契约与外部依赖

OpenRouter mapper、计费读取和回捞仓储统一使用专表的厂商原名字段；`llm_generation_id`、`llm_generation_data` 为明确保留的例外。主表 `recordBillingOutcome` 显式接收金额、结算时间和业务结束原因，禁止复用并修改 OpenRouter 元数据对象承载计费列。`usage_cache` 可缺失，不作为元数据完整性的必需条件。Venice 的 mapper/repository 不参与本次命名调整。原名代码需先执行 `20261016_openrouter_original_metadata_fields.sql`；远端未执行前不能部署。

消费 shared conversations/images/telemetry 契约、experience 会话与图片 attempt、OpenRouter、DeepSeek、Grok/Liaobots、Replicate Z、Supabase Storage。

## 关键节点与约束

流前错误使用 HTTP；响应头发出后使用流内 error。聊天与图片上游适配不得旁路 `features/generation`。图片 provider 前租约可恢复；Grok 失败只允许切换一次 Z，Z dispatch 后结果未知必须失败关闭。结算明确余额不足删除对象，结算响应未知则保留对象和 storing 状态待幂等对账。日志不得包含 prompt 正文、图片 URL、Storage path、provider request id 或错误 body。

## 验证方式

`pnpm --filter @miniapp/backend typecheck && pnpm --filter @miniapp/backend test`；真实上游和 SSE 缓冲使用可重复人工回归，已删除的 `mvp:regression` 不再使用。

## 已知缺口与待核验项

本地已实现主表调用字段清退：正常读写为显式业务投影，finalizeTurn 不接收调用 ID，上游前 await 快照/专表占位、首次 ID 持久化；已接收 SSE/非流式正文在 metadata 失败时仍保留。五路恢复消费对应专表身份/已存事实，业务取消/超时与计费归属保持。未部署，真实环境验收见任务 T8 报告。

角色卡更多人设字段和自建预设格式仍待后续任务；图片真实 DeepSeek/Grok、Storage、重启/并发与发布观测仍待 test 环境验收。

## 关联模块

`frontend.business.conversation-ui`、`backend.infrastructure.runtime-data-security`、`shared.business.conversation-contracts`、`database.business.conversation-storage`。

## 图片创作广场 V2（2026-10-12）

`features/image-plaza` 是图片创作广场的独立任务域，不复用聊天 `features/image` attempt。链路为报价快照 → 幂等受理 → worker 租约 → Venice 单次写调用（明确超时、不自动重试）→ 私有 Storage → 原子结算；上游结果不确定时进入 `failed_unknown` 且不扣费。

Venice 单图编辑按报价快照的 `sizingMode` 组装尺寸字段：所有编辑请求保留 `aspect_ratio`，仅 `resolution` 模式且档位为 `1K`/`2K` 时发送 `resolution`；`aspect_ratio`/`pixels` 模式的内部 `fixed` 占位不得改写为上游 `1K`。明确非 2xx 仍单次失败且不进入图片结算。

审核后的 Civitai 初始数据通过独立离线导入器进入公开作品，不伪造用户、会话或生成 attempt。导入保留最多 2000 字原始提示词与模型映射，超限行隔离且不截断；apply 必须同时提供逐条审核清单、明确 test/production 目标、原图存储确认和有限批次，生产还需额外确认。

Feed/config 始终返回图片与视频共用的启用标签目录及分组元数据；单标签、多标签和计数都按标签中文 label 在 `snapshot.prompt_zh` 做转义后的字面包含匹配，多标签为 OR，再与 search/media 取交集，不按作品 `tags` 数组筛选。「全部」不限制标签。分享时空 tags 恒自动打标，沿用上游退役 `image_plaza_tags_feature_enabled` 的行为。

视频创作复用该模块的会话与公开作品投影，但走独立 `video-repository`、`video-upstream`、`video-job`：提交只预扣并返回 202，queue 超时记 `failed_unknown` 且不自动重投；retrieve/download/complete 仅做有限安全重试。视频不调用 LLM 提示词优化。列表 DTO 不含 MP4，详情/工作室签名 URL 复用 `storage.ts` 的有界 LRU。

### 影像合并边界（2026-11-17，本地验证）

1. **范围**：视频分支整合上游 repository 拆分、集中日志和 `admin-client` 迁移；不改变数据库、计费协议或远程发布状态。
2. **入口**：`ImagePlazaRepository` 保留原公开方法，feed、作品签名、会话 hydration 分别位于 `repository-feed.ts`、`repository-work.ts`、`repository-conversation.ts`；视频 worker 写操作由 `video-worker-repository.ts` 承接。路由按 `image-plaza-feed.ts`、`video-plaza.ts` 分组，仍在原 plugin 上注册。
3. **契约**：图片与视频共用会话和作品投影；读取会话必须同时保留 `video_attempt` 和视频快照。视频目录在 `admin-client/configSchemas.ts` 与 `menu.ts` 同时登记，网页和 CLI 共用。保留上游首次分享记录读取与自动打标恒开启行为，不恢复已退役开关或 PostHog。
4. **失败矩阵**：并发超限保持 429；报价失效、越权参考图、幂等冲突和 queue 未知结果沿用原协议；原始数据库错误保留 cause。视频纯文本模型禁用参考图按钮，图片模式仍允许点击查看不支持提示，不能因复用选择组件互相覆盖。
5. **正反场景**：正常为图片产物映射首帧后进入视频创作、切模型后保留参考图并按能力禁用；旧视频表不存在时图片会话仍可读取。错误为仅选择上游图片 mapper，导致视频快照或任务丢失。
6. **验证**：复用 shared 契约、Backend 影像与观测、Frontend、Admin、CLI 与 UI fixture 测试；全仓 typecheck、日志/复杂度门禁及构建。`@image` 和封面回流覆盖模拟链路；真实供应商、账务、Telegram 下载和双端 P95 另验，不由本地成功推定。
7. **合并方法**：应把分支能力接到上游新边界，并保留既有入口和错误语义；不得整文件选择旧 repository 或旧 Admin 配置路径，绕开上游拆分、日志与 CLI 消费者。

## 变更记录

- 2026-10-28：任务 `10-16-creation-plaza-video-planning` 统一图片/视频标签目录，并将多标签与计数收口到 `prompt_zh` ILIKE。

- 2026-10-30：任务 `10-30-image-plaza-edit-400-compat` 修复固定尺寸 Venice 编辑请求的 `resolution` 兼容，并保持 resolution 模型原有档位语义。
- 2026-10-15：任务 `10-15-image-plaza-tag-prompt-filter` 解耦标签展示与自动打标，feed 标签筛选改为 `prompt_zh` 中文包含匹配。
- 2026-10-13：任务 `10-10-image-plaza-v2` 增加经审核初始作品的离线导入路径与 apply 门禁。

- 2026-09-18：任务 `图片生成 PostHog 接入规划`（`.trellis/tasks/archive/2026-09/09-17-image-generation-posthog-plan/`）写入图片描述/受理/worker 终态 PostHog observer；commit：`7ab4a18ac4924d9a23d35dfc6f4f75be0401c9fe`。
- 2026-10-20：任务 `Remove confirmed repository noise`（`.trellis/tasks/archive/2026-10/10-20-remove-confirmed-repository-noise/`）删除无法恢复的乱码变更记录；commit：`63eee1e847f678f4b2c434f872425a40fc7f891a`。

## Scenario: 两平台思考参数与流解析（2026-10-23）

### 1. Scope / Trigger

新增默认开启的对话思考开关，仍只有generation一条生成/计费出口。

### 2. Signatures

`GenerationRequest.thinkingEnabled?:boolean`、`GenerationHooks.onReasoningDelta`、`createSseTap.onReasoningDelta`；route传递本轮值，HTTP缺字段按false兼容旧客户端，新UI默认显式true。

### 3. Contracts

OpenRouter：`reasoning:{enabled,exclude:!enabled}`；Venice：`reasoning:{enabled}`与`venice_parameters:{include_venice_system_prompt:false,disable_thinking:!enabled,strip_thinking_response:!enabled}`，stream继续请求usage。不开新模型目录/特殊重试。SSE读取reasoning_content/reasoning或可读details，忽略encrypted/signature及官方加密占位；同轮出现结构化思考后不重复转发旧标签内容。只识别正文前导think区，跨chunk标签/UTF8可拆分，正文中的后续字面标签保留。

### 4. Validation & Error Matrix

非法bool开轮前400；上游非2xx保留既有拒绝/释放预留，不传原始错误正文给hook；首次provider ID仍先持久化再转发。关闭不发送思考；每轮思考最多64Ki字符，不保存到snapshot.content/DB/日志。普通模式保留4秒单次兜底，深度思考模式不启动快速兜底；两种模式的6秒阈值都只记录首字SLA超时，不主动取消或中断上游，并受110/120秒绝对期限和显式取消约束。只读准备使用独立20秒有限预算。取消、绝对超时与身份写失败不重放生成；只有思考不得触发完成结算或消费免费额度；首字选择/放行独立于最终有效正文判定。

### 5. Good / Base / Bad Cases

Good：思考→正文→DONE/stop，按原正文交付结算。Base：只正文。Bad：将reasoning_tokens再加到completion_tokens重复计费；把reasoning-only认定成功；流后自动重试。

### 6. Tests Required

现有upstream/execute/lifecycle与route回归：双平台on/off、默认、非法值、UTF8字节拆分、前导think拆分/正文标签保留、结构化+标签去重、密文、思考上限、ID-await销毁、只有思考无正文不扣费。

### 7. Wrong vs Correct

Wrong：`replyChunks.push(reasoning)`。Correct：思考只进`onReasoningDelta`，`content/deltaCount`只统计正文，原`[DONE]+可见正文+stop`计费条件保持。

首字统一口径：开启深度思考时，真实思考文本首字与正文首字等效并完成首字观测；静默思考跨过快速SLA时只记超时事实，不触发fallback或取消。关闭只算正文并保留4秒单次fallback，但6秒同样只观测、不终止。等待提示、thinking标题、密文占位不计；只有思考无有效正文仍不得扣费。

## 2026-10-23 可运营回复风格

展示feature reply-style-options仅从runtime-config读取已发布目录，GET/PATCH严格投影id/name/description。用户pref_reply_styles默认{}，部分map只走service_role invoker RPC原子合并；公开HTTP/SSE、日志与Engine不接收marker/rules。该功能只负责UI目录与用户选择。

## 主动停止原价与权益结算（2026-10-26）

取消请求显式区分user_stop与first_token_timeout。新业务标记user_cancelled在已冻结报价的生成中按原型号原价格/VIP/免费权益一次结算；免费轮消费免费次数，前端不增加扣费通知。系统超时、上游失败、历史cancelled和未报价取消保持免扣；新请求服务端策略位默认生效，取消CAS RPC按截止与已见观测裁决，不以调用方省略原因选价。免费权益先收口再解锁，钱包按原charge_id后台结算，缺generationId也不重发上游；回捞保留新业务原因及同账单幂等。契约/后端/数据库/前端联动，具体执行证据见本任务release-review。

## 历史：可恢复交付协议 v3（2026-10-27）

本节取代旧版“当前未可见→自动取消/免单”的运行规则。后端4秒首发、2秒兜底、10秒总首字预算仍由正式配置决定；模型在预算内选中有效首字后立即放行，意图/身份持久化与传输并行，结算前必须确认。断连写入返回false，不冒充客户端已收到；断连不终止生成。

客户端v3记录真实接收/显示时间，收到后视口未显示不触发取消；hidden/page_left是观测中断，返回实际显示可更新记录且保留后台标记。前台超过预算未收到的事实锁存，不因后续可恢复而抹除。新策略拒绝旧页面的first_token_timeout取消指令；真实截止由生成服务控制，明确user_stop仍走原价一次结算。

回复恢复复用有权限的会话详情与原活动轮询。活动快照最多128轮、125秒，每轮正文256Ki字符/公开思考64Ki字符，按user/session/revision隔离；一次first_token_preview检查点最多2048字符，最终正文仍由chat_history持久化。跨实例/进程重启读取检查点和最终结果，不宣称进程内快照持久。公开思考不写入正文或后续prompt。

recoverable_delivery仅新Backend显式启用；旧请求/终结账单不回填、不追扣。离页/后台已完整保存且可取回的正常回复不免单；真实系统截止免费（2026-11-02 起前台无接收不再影响计费），主动停止原报价原权益一次。缺回报继续pending，预算+15秒仍缺报按保守免单处理，避免服务端完成先扣费而客户端随后报告失败。只有思考无完整正文不自动收费。内部billing gate复用visible返回值表示已满足该轮交付策略，并非声称用户当时正在看。

唯一新增迁移20261027_recoverable_chat_delivery.sql：experience拥有策略/首字检查点，billing资格函数读取事实；analytics只追加无正文的策略/时刻/失败锁存字段。无新cron、逐token数据库写、业务回填或公开权限。先TEST、后生产迁移、后Backend/Frontend。回退保留新增对象和终账，必要时forward-fix。

验证：本任务release-review记录自动化、真实PG、TEST流/浏览器和生产版本证据；测试通过不等于线上1%目标已达成。看板v3区分前台等待超时与系统无首字截断，显示分布只用浏览器业务侧实际时长，后台/缺报不填0。

## 首发明确失败立即兜底（2026-10-27）

首个可见 token 前，HTTP 非 2xx、连接/读取异常、空 EOF/DONE、流内 error、refusal 或无输出 finish_reason 立即进入同一条单次兜底流程，不等首发阈值，也不等结束帧后的连接关闭。先看到公开思考或正文则保留该模型，不混入另一模型；显式取消、全局截止和观察期限终止不触发重试。首发型号等于兜底时，明确失败允许一次顺序重试，静默等待仍不并发重发相同型号。切换清掉旧首发计时器，兜底仍受自身2秒和原总10秒预算约束。失败观测复用原 attempt；报价/权益/charge_id 沿用用户选择，成功一次结算、两次失败免扣，不新增表、统计任务或 API。验证由 first-token-fallback.test.ts 和 execute.test.ts 覆盖双平台、付费/免费及取消/期限竞态。

## 准备阶段直连数据库（2026-12-04，第一批）

链路劣化（Railway 新加坡 ↔ Cloudflare）时 Supabase REST 每次往返多约 0.3s，准备阶段约 7–8 波 REST 读取叠加成 1.6–3s。第一批把 settings 阶段与 dispatch_gate 等待的只读读取改为 Prisma 直连：运行时配置、用户偏好、昵称、角色设定 RPC、残留回复检查（只改候选查询）、VIP 会员与用户标记、钱包余额、角色卡作者。行形状、5s 上限与失败文案不变。会话读取、开轮/观测 RPC、上下文与角色卡读取、畅聊资格与剧情记忆读取仍走 REST（第二批）。

第二批（2026-12-07，任务 `12-07-chat-prep-direct-db-2`）：会话读取（`getSession`，补 5s 上限）、开轮/重新生成 RPC、上下文窗口读取（`session_chat_display`，排序移到应用层）、角色卡 RPC、`begin_chat_generation_observation` 改为直连。函数调用统一走 `lib/db.ts callDbFunction`，返回与 supabase-js `.rpc()` 同形的 `{ data, error }`：Prisma P2010 里的 SQLSTATE 原样带回、去掉 `ERROR: ` 前缀，`session_busy`、`character_not_found`、余额不足等判定不变；返回 void 的函数走 `$executeRaw`。仍走 REST：畅聊资格读取（只影响免费模型且失败放行）、Surplus `prepare_surplusintelligence_call`、取消/收尾等写入。

## 聊天准备阶段减负（2026-10-27）

取消轮询只取 status,llm_finish_reason；新轮身份写入与历史上下文读取并行，prompt 快照保存与独立定价/权益准备并行，真正派发前仍 await 身份、快照、报价。首字观测/检查点/供应商补录不阻塞显示，结算继续等待必要的交付事实。4/2/10 秒与计费语义不变。

## 客户端首字交付 v4（2026-10-28）

新客户端用 `client_committed_v4` 替换屏幕可见检测：提交动作 → 本轮正文或已开启的公开思考首次提交到 React 消息界面状态。它是业务侧交付口径，不是像素/阅读证明。滚动位置、气泡是否在视口、思考是否折叠均不参与；received 仅供分段排查，不能取消截止。提交时间达到当轮 deadline 即归超时，计时器延迟不能变成超时后的成功。

send/regenerate 携带可选 `first_token_measurement`；后端通过既有 begin RPC 的同一次 INSERT 写入现有 measurement_method，缺报请求仍属于 v4。每轮首次结果不可改写；离页/后台独立终态，生成仍可继续并在返回时恢复。迟到回复可展示但不改写已超时记录。旧 v1-v3 保留兼容，历史独立筛选。

统计复用现有 first_token_visible_ms 列承载按版本定义的时长，不增加表、cron、轮询或逐 token 写入。主指标为前台已知结果的无字时间截断率；成功分布只取截止前已交付样本，离页/缺报及覆盖率同时显示。后台和缺报不能当成功，不用服务端或供应商 latency 填补客户端数据。v4只改变观测口径；最新竞争策略见后文，总首字上限10秒与1%目标保留。

系统超时免费、免费预留释放；主动停止沿原报价/权益一次结算。计费继续用一次交付结果和服务端持久化终态保障正确性，不依赖滚动/阅读。已结算记录只补调用元数据，不重进计费；归档明细依永久去重返回显式 archived 终态，不重扣、不伪造账单；failed 进入已有有界退避。缺报沿用原预算+15秒保守收口，不增加新计费任务。

迁移为 `20261028_client_committed_first_token.sql`、`20261028_llm_archived_charge_result.sql`，均仅替换既有函数，保留 ACL 和历史数据。先 TEST 验证、合 dev，再生产迁移 → Backend → Frontend/看板。发布证据见任务 release-review；1%是否达成须由上线后的 v4 样本判断。

## 首发与兜底竞争交付（2026-10-28）

首发实际派发后达到型号阈值（默认4秒）启动兜底，首发继续；两路共用原10秒首字截止，任一路先出现有效正文或已开启公开思考即锁定唯一赢家，立即中止败方。`fallback_timeout_ms`字段保留兼容，默认2000仅作为前置过慢时提前启动兜底的预留时间，不再是兜底自身硬截止。同型号在阈值后以相反供应商顺序启动第二路；首发明确失败只允许一次顺序兜底。历史阶段预算不回填，新旧策略按实际发布时刻分窗；客户端仍用v4，总耗时不相加两路并行等待。

只消费赢家的replay与原charge_id结算，原报价/权益、超时免扣、主动停止和离页恢复规则不变。败方立即取消，不为排查drain；只把已接收的正文/公开思考有界片段和race_lost原因并入原attempt一次异步终态写，不发给用户、不进上下文、不另计费。正常attempt最多派发/终态两次observe；删除旧首发额外元数据补读，无新cron/轮询。diagnostic保存不阻塞首字，赢家身份仍须持久化才能结算。

新迁移`20261028_first_token_race.sql`扩展现有attempt诊断列并解除禁止首发回赢的守卫，保留数据库单赢家CAS/PT409；Grafana仅获原指标列权限，不能读诊断正文。先本地与TEST验证、合dev，再生产迁移和应用/Admin/看板。回退应用保留诊断列与原账务，不扩权限，不改历史数据。

## 从历史回复开启分支（2026-10-29，本地实现）

`POST /api/v1/conversations/:id/branch` 接受严格 UUID `{message_id, request_id}`，身份来自认证，不接收客户端用户 ID 或上下文轮数。后端读取现有 `fetchContextWindowLimits().retainTurns`（A），调用 `experience.fork_chat_session`，原子验证本人会话、当前可见的已完成回复及请求幂等性。分支截至所选回复保留 `min(A, 可用轮数)`，轮次归一化为 1…N；后续新轮继续使用原 A/B 窗口规则。没有独立记忆抽取：各轮正文中的记忆随该轮继承，所选回复之后的内容不得进入分支。

分支通过 `experience.chat_branch_turns` 固定引用真实 `chat_history` 行，不复制生成、计费或统计记录；再次分支直接展开固定引用。新 `session_chat_history` 只用于消息分页和入模上下文，显式投影业务列；本会话新 revision 覆盖同轮继承引用。`current_chat_history` 仍是实际生成与媒体写入的来源，`findCurrentTurnById` 不改用叠加视图。

响应沿用 `GetConversationData`，初始最多最近 25 轮，更多内容由原分页读取；普通开场白和后处理版本语义保持。`ChatSession.branch` 提供来源轮次和继承数量，`ChatMessage.inherited` 标记继承消息，继承消息不暴露来源请求 ID，也不开放来源消息的生图/语音写入。创建不调用模型、不扣费、不消耗免费额度；历史正文及原请求内容不进入分支事件日志。

RPC 与列表读取设 5 秒请求预算；UUID 校验失败返回 400，源不存在或非本人统一 404，不可分支/请求冲突返回 409，创建频率限制返回 429。返回使用 `Cache-Control: no-store`。同一请求 ID 重试恢复已创建的分支，即使首次响应丢失或来源随后被软删；前端只手动重试，不自动创建循环。

验证扩展既有上下文、后处理与错误码测试，并补充分支路由边界和本地 SQL 回归；本节不表示已发布。发布必须先执行新增 migration，再发布 Backend/Frontend；回退应用时保留新增对象和用户分支数据。

## 回复点赞（2026-10-29，本地实现）

`PUT /api/v1/conversations/:id/messages/:messageId/like` 接受严格 `{liked:boolean}`，认证用户由后端传入 `experience.set_chat_message_like`。RPC 以会话归属及当前可见回复版本为边界，包含分支继承回复；显式目标值使重复提交幂等。不存在或非本人会话统一 404，失效或未完成回复返回 `reply_like_not_allowed`（409）。响应只含 `session_id/message_id/liked`，设置 `no-store`，仓库调用有 5 秒预算，日志不包含正文或 prompt。

反馈存储于 `experience.chat_message_likes`，按会话和实际 history ID 隔离。消息列表从既有叠加视图一次读取 `liked`，只投影到 assistant 消息；上下文查询不选该字段，不影响模型输入、会话排序、角色卡热度或钱包。重生成新版本不继承旧赞，创建分支不复制来源会话的赞。迁移顺序为分支迁移 → 点赞迁移 → Backend → Frontend；新增点赞迁移执行后不得再重跑会删去其末列的旧分支视图定义。应用回退可忽略新增字段，保留反馈事实。

## 调用前准备与兜底路由契约（2026-11-02，本地候选）

### 1. Scope / Trigger

压缩业务自身调用前串行等待，区分派发、连接可写、发送完成、响应头与有效token。线上发布和效果须另验，不从供应商latency推定用户体验。

### 2. Signatures

`prepareGeneration({model, characterId, useFallback, payer?: {userId, chargeId, log, signal}})`返回原配置快照及可选paidAdmission（原始报价、一次余额预检Promise）。`fallback_provider_routes`属于既有ModelCatalog；`firstTokenPolicy.fallbackProviders`冻结本轮两供应商。`upstream-timing.ts`仅内部内存诊断，未增加HTTP/SSE公共字段。

### 3. Contracts

useFallback时路由配置提前同批读取；直接Venice消费者仍不读OpenRouter配置。付费预检不预留/扣款/创建钱包，execute核对user/charge/model/character并复用；免费轮仍由预留决定。报价/prompt持久化先于调用，不能fire-and-forget。默认1017的旧配置兼容Together/Crusoe；新型号保存端要求两个独立slug。配置写入纯校验迁移保留函数OID/ACL及既有预算判断，无用户请求DB负担。新监控只经已有OTLP，不新增DB操作。

### 4. Validation & Error Matrix

重复/缺失/非法供应商→拒绝保存；更换型号不沿用旧名单。发布UI拒绝与现有屏蔽规则冲突；运行时屏蔽仍优先。身份不符/余额不足/余额读取失败→不发上游。提前只读Promise拒绝已挂handler，最终由execute按原逻辑处理。系统超时免扣；主动stop与原政策一致。诊断异常不能影响fetch；取消/竞败未收到的阶段保持缺失。

### 5. Good / Base / Bad Cases

Good：一次钱包读与上下文重叠、路由同批、冻结原报价。Base：非对话execute仍在既有门禁读取。Bad：为了首字提前扣费、免费轮多查钱包、改6秒截止、每token写库或相加并行阶段P95。

### 6. Tests Required

既有execute/upstream/first-token测试覆盖两赢家、免费/付费、真实请求体优先对、报错接管、共同截止、身份错配、余额不足和复用；真实本地HTTP隔离并发和abort阶段。既有SQL harness重放新迁移、非法配对拒绝和OID/ACL不变，并回归交付/扣费。Alloy真实往返验证白名单。全消费者typecheck、Admin/Frontend build、@chat与Admin改型号/重复项回归。模拟200ms收益不作为线上改善证据。

### 7. Wrong vs Correct

Wrong：`await context; await wallet; dispatch`，或把派发至首字减供应商latency称为确定网络耗时。Correct：付费轮提前只读预检并复用，再等待既有持久化门禁；用同一请求已知阶段定位剩余时间，业务结果由客户端数据裁决。

## 服务端交付计费与责任归因（2026-11-02）

本节取代此前“客户端超时免扣”的规则。计费只看服务端事实：总预算内选出首字且回复完整落库即结算；服务端超时或晚于预算才免扣。客户端计时只是观测，`client_delivery_failed` 只表示转述的服务端失败。无回报仍保守免扣。

兜底模型被选为首发时也有第二路：首发用优先供应商顺序，第二路用相反顺序。start 事件的 `server_elapsed_ms` 供客户端分离网络时间。

Wrong：把客户端 6 秒超时当成投递失败而免扣，或把建连耗时算成用户网络。Correct：只有已建立连接上的传输算用户，证据不全算我方，排除量与主指标并列展示。

## 聊天接口派发前准备（2026-11-06，本地候选）

发送和重生成复用同一入口。身份确认后即可开始会话归属查询，与模型目录读取重叠；两份结果就绪才进入开轮。准备中止时，晚到的身份结果不得发起归属查询。配置预算、身份检查、开轮锁和计费快照仍按既有顺序生效。

诊断使用 Fastify 请求入口单调时钟。SSE `server_elapsed_ms` 和准备分段包含鉴权、参数校验；模型预算仍使用原业务时钟。未完成派发门禁时，通过原 OTLP `generation.pre_dispatch` 最多发送一次 `outcome=incomplete`，携带停留阶段、该段耗时及总耗时；已完成门禁的请求继续写原直方图。通过慢目录并发、迟到身份、SSE 起始时间及日志与直方图隔离回归。线上比较时按 release 区分新旧分段起点。

## Scenario: 对话页分组、按角色归拢与批量整理（2026-11-13，本地实现，迁移未远端执行）

### 1. Scope / Trigger

对话页（`/chats`）成为有对话记录用户的落地页，重度用户需要分组、按角色归拢、搜索、批量清理与翻页。只改会话组织方式，不改生成、计费或会话内容。

### 2. Signatures

- `GET /api/v1/conversations` 新增 `folder=<uuid>|none`、`q`（对话名 ILIKE，≤30 字，转义 `%_\`、去掉 `*`）、`quick=short|idle`、`summary=1`（仅全量首页附 `folder_summary`，与列表并行读 `experience.chat_folder_summary`）。
- `GET /api/v1/conversations/groups?folder=&limit=&offset=&summary=1` → `{groups:[{session,session_count}], total}`（`experience.list_chat_session_groups`）。
- `PATCH /api/v1/conversations/:id` 增 `folder_id: uuid|null`，与 title/pinned 合并成一次 UPDATE。
- `POST /api/v1/conversations/batch` `{session_ids[1..100], action: move|pin|unpin|delete, folder_id?}` → `{updated}`。
- `POST/PATCH/DELETE /api/v1/conversation-folders[/:id]`。
- 文件：`routes/conversation-folders.ts`、`infrastructure/repositories/ChatFolderRepository.ts`；`ChatSessionRepository.listSessions/updateSession` 扩展。

### 3. Contracts

分组归属由复合 FK `(user_id, folder_id) → chat_folders(user_id, id)` 在数据库层保证；删分组 `ON DELETE SET NULL (folder_id)` 只清分组。批量写一条 UPDATE，按 `user_id`、未软删、`message_count>0` 过滤，`updated` 为实际生效条数；删除即软删，与单条同口径。分组名 trim 后 1–12 字、同用户不重名、上限 20（应用层计数 + 唯一约束）。错误码独立为 `ChatFolderErrorCode`，不进生成链路的 `ConversationErrorCode` 穷举。

### 4. Validation & Error Matrix

非法 folder/quick → 400；分组不存在或非本人（含 FK 23503）→ 404 `folder_not_found`；重名 23505 → 409 `folder_name_taken`；超限 → 409 `folder_limit`；迁移未执行（42P01/42703/PGRST202）→ 503 `folders_unavailable`。汇总读取失败只记 `conversation.folder.summary_failed` warn，列表照常返回不带汇总（前端隐藏分组入口）。

### 5. Good / Base / Bad Cases

Good：迁移后首页一次请求带列表与汇总。Base：迁移前默认列表照常（不引用新列），分组入口隐藏。Bad：大厅「聊过」标记的列表请求也带汇总（只有对话页首页带 `summary=1`）；批量删除绕过软删。

### 6. Tests Required

`scripts/test-chat-folders-migration.sh`（迁移已在生产执行，脚本 2026-11-30 删除，需要时按 Git 历史取回）（一次性 PG17：重复执行、跨用户 FK、列级置空、汇总/归拢/分页、ACL、用户级联）；后端既有单测全量；`pnpm test:ui --grep @chats` 覆盖新建→挑选放入→删分组、单条移动、按角色与整组操作、搜索翻页、快速筛选批量删除、少量对话不出工具。

## Content-path optimization (2026-11-16, local candidate)

Chats reads public character summaries through passive Query observers and existing validated persisted catalogue/head snapshots. It does not dispatch a cold full catalogue. Missing details wait for entry enrichment/navigation quiet and use normal priority, with 60-second row freshness in the existing viewer/session-scoped memory key. Version-bound sessions never use current public summaries as their authoritative character. Existing storage keys/24h TTL remain; invalid/expired/future snapshots are removed, denied storage uses memory. No private list/message/balance/permission/payment persistence was added.

Groups read deadlines and stable dependency timeout codes use existing 503/folders_unavailable; programming/permission errors retain failure semantics. Optional summary is capped at 250ms for groups and flat, with SDK cancellation and a bounded consumer race; no duplicate full list read. Groups transport retry is disabled so the agreed fallback is not delayed by another RPC. Cancellation does not prove PostgreSQL has stopped.

Automatic recommendation entry uses a 1500ms shared deadline; manual refresh/undo and manual fallback open remain 5000ms. Existing hedge, batch ownership, viewer guards and retry UUIDs remain. Request transport/manual mutation and conversation row data hooks are separated without new framework or dependencies.

User explicitly excludes launching local UI verification. Unit/contract/type/build/static checks and remaining production gates are recorded in `.trellis/tasks/11-16-miniapp-content-path-optimization/verification.md`; real Telegram interactions/P95 and conditional prewarming/CDN changes remain post-release work.

## 2026-11-18 影像广场本地候选

影像广场推荐通过有界RPC读取版本排名，最新继续按published_at和ID读取；服务端筛选发生在分页前，hydrate仍只为列表提供封面。生成、计费、分享返利不变，排名维护不进入用户请求路径。

实现和验证边界见 `docs/media-plaza-feed-ranking.md` 与 `.trellis/tasks/11-18-media-plaza-feed-ranking-masonry/verification.md`。

## Video cover source (2026-11-18 local candidate)

mapConversationRow projects existing source_work_id as UUID/null for authenticated conversation consumers; no new SQL read/write or migration. Default-cover client reuses existing authorized work lookup, reference upload and explicit-reference video submit; no billing substitution.

Evidence and release limitations: `docs/video-plaza-stream.md`, `.trellis/tasks/11-18-video-spending-records/verification.md`.

## 2026-11-19 local candidate

聊天与会话 / 只将本请求关闭连接触发的确切取消识别为interrupted；并发发生的真实数据库错误保留。共用身份singleflight及后台生成/计费行为继续沿用 / 真实关闭、SDK期限、权限/身份故障、并发共享、恢复与一次HTTP终态

影像创作 / 可见feed首页critical、分页normal、预取background，保持同key去重；视频同轮取源一次、最多4块、逐块fence；应用关闭等待收尾，保留未知创建/发布保护 / 源hash、HEAD恢复、丢PATCH响应、租约丢失、停止时的已知/未知状态

Implementation and verification: `docs/mobile-performance-round2.md`, `.trellis/tasks/11-19-mobile-performance-round2/verification.md`. Production P95 acceptance remains pending deployment and a new 48h window; no schema migration or public DTO change.
