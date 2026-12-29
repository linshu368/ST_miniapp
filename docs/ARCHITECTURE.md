# ST_miniapp 架构说明

> 本文只写现状：铁律、包边界、对话主链路、数据归属、路由、工程约定和部署。各业务的细节在 [`docs/architecture/`](architecture/)，改到那块再读（索引见 §4.6）；Android 应用壳与自托管 OTA 见 [`packages/android/README.md`](../packages/android/README.md)。
> **数据库落位（schema 归属、数据性质、新表新列、外部读者）以 [`docs/db/CONTRACT.md`](db/CONTRACT.md) 与 [`docs/db/registry.yaml`](db/registry.yaml) 为准**，本文只留概要。
> 做法变迁、发布过程和已下线功能不写在这里，查 git 历史；短剧的恢复方法见 [短剧归档](archive/drama.md)。

---

## 1. 架构铁律（违反即拦截）

1. **对外数据形状先定义在 `packages/shared/`**，再写 handler。backend 不在包内私定对外类型。
2. **数据库访问：新代码直连，supabase-js 只管 Storage。** 新写的查询和函数调用走 `backend/src/lib/db.ts`：有 Prisma model 的用 `prisma`，其余用 `queryRestShapedRows`（返回与 PostgREST 同形的行）或 `callDbFunction`（返回与 `.rpc()` 同形的 `{ data, error }`，SQLSTATE 原样带回）。`*.supabase.co` 的 REST 经过 Cloudflare，Railway 到 Cloudflare 链路劣化时每次往返多约 0.3 秒；Prisma 连的 Supavisor 不经过它。存量 `getDomainDb(域)` 调用改到哪迁到哪，不做专项大迁移；Storage（上传、签名 URL）继续用 supabase-js。
3. **应用包互不 import**：`frontend` / `backend` / `admin` 之间跨进程一律 HTTP。根目录 `.eslintrc.json` 拦包名与相对路径；已退场包由 `pnpm lint:legacy` 拦截。
4. **DB 类型不进前端**：前端、运营台只消费 `shared/api/*` 契约，不接触数据库行类型。
5. **前端不在组件里 fetch**：服务端数据统一走 `frontend/src/lib/api/` 的 React Query hooks；跨组件状态用 Zustand，局部状态用 `useState`。
6. **生成与计费只有一个出口**：调聊天 LLM 的路径都走 `backend/src/features/generation/`（含 `billing/settle.ts`、`billing/sync-job.ts` 两条结算路径）。刻意例外：语音写稿（`features/voice/`，理由在 `voice-draft.ts` 与 `voice/billing.ts` 头注释）、图片广场提示词翻译与打标（`generation/tasks/image-plaza-prompt-translate.ts`、`generation/tasks/image-plaza-tagging.ts`，不碰聊天历史与聊天计费）、对话页画图的判断与写画面词（`features/chat-image/`，只读聊天内容，计费走自己的 `billing.*_chat_image`）。
   同类单一路径由 legacy guard 拦（§7.5）：`experience.chat_history` 只由 `ConversationHistoryRepository` 读写；支付到账只由 `PaymentSettlement.settlePaidOrder` 入账；OpenRouter 用量统计只由 `generation/providers/openrouter-metadata.ts` 读取。
   **星尘发放只发生在数据库 `SECURITY DEFINER` RPC 内**，钱包加值与记账统一收口在 **`billing.grant_bonus_credits`**；业务判定（配置、去重、上限、通知）留在各发奖 RPC，应用层只调 RPC、不手动加减余额。CI 规则 `wallet-bonus-grant` 拦新迁移里再出现 `bonus_credits = bonus_credits + …`。充值入账是另一条已收口的路径。
7. **`runtime_config` 只有一个读取入口**：`backend/src/platform/runtime-config.ts`（表 `app_core.runtime_config`）。模型目录、定价、平台规则模板都从这里取。
8. **数据库按业务域 × 数据性质落位**，规则见 `docs/db/CONTRACT.md`，每张表登记在 `docs/db/registry.yaml`；新表在迁移文件头声明 `-- domain: xxx`；**跨域访问只走 RPC / repository / API**，不直接 SELECT/JOIN 另一个域的表。允许的惯例：指向根实体（`users` / `characters`）的 FK；`analytics` 只读其他域，任何域不反向读它。存量豁免（收口前不再新增同类）：
   - `experience.user_chat_stats`（用户累计轮次）由 experience 链路回写；
   - `features.lobby_ranking_scores` 由大厅定时任务直接聚合 `experience.chat_history`；
   - `experience.chat_history.llm_charge_id` 软引用 `billing.usage_charges`，按编号回查走非空部分索引 `idx_chat_history_llm_charge_id`，计费门禁不扫整张历史表；
   - `notifications.created_by` FK → `admin.admin_users`。
9. **迁移不随部署自动执行**：`packages/shared/migrations/*.sql` 由 GitHub Actions `Database Migration` 手动逐个触发（§7.4）。改库只有这一条路，禁止 Management API / Studio 直改。
10. **TypeScript 严格模式，禁止 `any`**。

---

## 2. 架构总览

```
 Telegram Mini App (Next.js) ┐                          运营后台 admin (Vite) ┐
 Web stmini.new.tg   (Vite)  ┴─ packages/frontend         运营命令行 admin-cli ┴─ admin-client
                │ ① REST + SSE                                     │ ④
                ▼                                                  ▼
   packages/backend（Fastify 5，Railway 服务 stminiapp）
     对话：routes/conversation*.ts → features/conversations → engine（组 prompt）→ generation
     平台业务：角色/创作/大厅、钱包/支付/VIP、畅聊、语音、影像、小说、消息、客服代理、增长、运营台
     进程内任务：计费回捞、长期记忆压缩、影像生成、大厅排序等（§6）
        │ ③                    │ ②                     │ ⑥                       │ ⑤
        ▼                      ▼                       ▼                         ▼
   Supabase              模型平台               语音与影像上游             Telegram / 客服服务
   PG（十个业务域）      OpenRouter / Surplus   MiniMax、DeepSeek、        / TTZF 支付
   Storage / Auth        / Venice / …          Venice、Cloudflare Stream
```

- ① **frontend → backend**：全部业务 REST；发消息与重生成是 `text/event-stream`。Mini App 带 `X-Init-Data`，Web 用产品会话 Cookie
- ② **backend → 模型平台**：统一走 `features/generation`；平台密钥只在 backend 进程内
- ③ **backend ⇆ Supabase**：Prisma 与 `lib/db.ts` 直连（新代码），supabase-js 按域客户端（存量）与 Storage（§5.4）
- ④ **admin / admin-cli → backend**：运营台 REST 与 Supabase 代理；admin 走 Supabase 会话，CLI 走白名单邮箱换来的会话
- ⑤ **backend ⇆ 外部服务**：Telegram Bot webhook 与 Bot API；私聊消息转发给独立客服服务 `ST_cs_platform`（`CS_SERVICE_URL`）；TTZF 建单、回调、查单
- ⑥ **backend → 语音与影像上游**：DeepSeek 写台词稿、MiniMax 合成音频；Venice 出图/出视频；视频交付走 Cloudflare Stream

---

## 3. 包清单

- `shared`（随消费者构建）：对外契约（`src/api/*` 的 Zod schema 与 DTO）、富回复协议、文本后处理编译/执行纯工具，以及全部 SQL 迁移。`main` 直接指向 `src/index.ts`
- `frontend`（Vercel，Mini App 与 Web 各一个项目；dev 3000）：Telegram Mini App（Next.js 14 App Router）与 Web（`vite.web.config.ts`），共用页面；React Query + Zustand
- `backend`（Railway，容器内 :8080；dev 3001）：Fastify 5，对话 REST + SSE、prompt 引擎、生成与计费出口、平台业务 REST、客服代理、Bot webhook、运营台接口
- `admin`（Vercel；dev 3003）：运营后台网页，运营配置、角色卡与上架布局、公告、邀请、发布历史。Vite + React + AntD + Refine
- `admin-client`（随消费者构建）：运营后台网页与 CLI 共用的纯 TS 库：managed config 注册表与 zod 校验、菜单分组 `ADMIN_MENU_GROUPS`、Admin RPC / `/api/admin/*` 调用
- `admin-cli`（本地运行）：生产运营平台命令行（`pnpm admin`），写操作需 `--yes`，`--json` 稳定输出供 AI 使用，见 `packages/admin-cli/README.md`
- `reply-renderer`（随消费者构建）：Frontend/Admin 共用的安全回复渲染：Markdown、受限 HTML/CSS、状态折叠与可信 choice；不读 API/数据库
- `ui-tests`（不部署；dev 3120+）：本地页面验收，虚构公开 DTO 提供 HTTP/SSE 场景，浏览器跑真实 Frontend，见 `packages/ui-tests/README.md`

依赖方向（强制）：

```
shared ◄── frontend, backend, admin, admin-client, admin-cli, reply-renderer, ui-tests
frontend/admin ──► reply-renderer ──► shared
admin, admin-cli ──► admin-client ──► shared
backend ──► prisma-client, supabase-js

禁止：应用包 → 应用包；shared → 应用包；前端/运营台 → 数据库行类型；任何 import 环
```

---

## 4. 对话链路（核心）

角色会话、消息生成、计费全部发生在 backend 进程里。

### 4.1 分层

- **路由与鉴权**：`routes/conversations.ts` 及 `conversation-*.ts`（会话、详情、生成、互动、分组）——鉴权中间件取身份；归属校验在仓库层
- **编排**：`features/conversations/`——一轮生成、历史、SSE、错误；记忆与字数水位在 `features/story-memory/`
- **Prompt 组装**：`features/engine/`——纯函数，唯一有 IO 的是读平台规则的 `platform-instructions.ts`
- **生成与计费出口**：`features/generation/`——定档报价 → 余额预检 → 上游转发 + SSE tap → 终态落库与实扣
- **持久化**：`ChatSessionRepository` / `ConversationHistoryRepository`——`experience` 域；开轮等原子操作在数据库函数里

### 4.2 接口清单（`/api/v1`）

- `POST /api/v1/conversations`：建会话，返回 session + 虚拟 turn 0 开场白，不写 chat_history
- `GET /api/v1/conversations` · `/groups`：会话列表（跨角色、置顶优先、分页）与按角色分组；`POST /api/v1/conversations/batch` 批量操作
- `GET` · `PATCH` · `DELETE /api/v1/conversations/:id`：详情 + 消息分页（`before_turn_index`）；重命名与置顶；软删
- `POST /api/v1/conversations/:id/messages`：**发消息 + SSE 流式回复**
- `POST /api/v1/conversations/:id/regenerate`：重生成最后一轮，同样 SSE
- `POST /api/v1/conversations/:id/cancel`：绑定具体 assistant_message_id 取消回复，返回服务端实际终态
- `POST /api/v1/conversations/:id/first-token`：客户端回报首字交付结果（计费与看数用）
- `POST /api/v1/conversations/:id/branch`：以某条完成回复为锚点开分支
- `PATCH /api/v1/conversations/:id/messages/:messageId`：最近十轮内单条编辑/删除
- `…/messages/:messageId/like` · `/feedback`：点赞、点踩
- `GET` · `PATCH /api/v1/generation-config`：用户生成配置；改模型走 `/api/v1/models/select`
- `/api/v1/custom-reply-styles*`、`/api/v1/conversation-folders*`：用户自定义回复风格；会话分组

SSE 事件契约在 `shared/src/api/conversations.ts`：`start`（message id / turn_index / revision / 冻结的首字预算）→ `delta`（增量片段）→ `reset`（出字后兜底重写前清空）→ `done`（终态 + finish_reason）；流开始后才发生的错误走 `error` 事件。

### 4.3 一轮生成的执行序列

```
1. 鉴权 → userId；校验 session 归属
2. 并行取数：模型解析 / 角色卡 / 用户生成配置 / 故事名字 / 平台规则 / 记忆配置；
   最新会话记忆另行并行读取（用到时最多再等 50ms，失败即不注入）
3. 开轮 RPC（start_chat_history_turn 或 *_regeneration 的 *_with_current_postprocess 版本）
   → 会话行锁内分配 turn_index、插入 status='streaming' 的 chat_history 行、绑定回复后处理版本
4. 按正文字数双水位与记忆覆盖决定上下文窗口（先压缩后截断），不等待地推进记忆窗口
5. features/engine 组 messages，把完整 prompt 快照写回本轮 history 字段
6. features/generation execute()：定档报价 → 余额预检
   · 预检不过 → insufficient_balance，路由返回 HTTP 402 JSON
   · 上游非 2xx / 连不上 → HTTP 502 JSON
   · 上游 2xx → onStreamOpen 回调，此时才写 SSE 响应头并下发 start
   · 首字前首发与兜底竞争，出字后中断/拒答可擦掉重写一次（见 architecture/conversation.md）
7. 边转发 delta 边累积；客户端断开不终止后端，继续 drain；显式取消通过持久化标记停止上游
8. 终态：数据库条件更新竞争取消/正常完成；实扣与上游元数据由 settle.ts 即时写、
   sync-job.ts 30 秒轮询回捞 24h 内未结算或元数据不全的行
```

**硬约束**：SSE 首字节写出之前不能有任何可能失败的判定。402（余额不足）、409（会话忙 / 不可重生成）、404 都以 HTTP 状态码 + JSON 返回；响应头一旦发出就只能降级成流内 `error`。所以响应头推迟到上游已 2xx 的 `onStreamOpen` 才写，而不是等第一个 token，否则客户端要白等一整个上游首字延迟才能挂上占位气泡。

活跃生成整体截止 110 秒；详情查询与开轮前按 120 秒回收残留生成并释放额度预留。取消契约、`request_id` 与前端提示见 [对话链路细节](architecture/conversation.md#取消与请求关联)。

### 4.4 Prompt 组装（`features/engine`）

```
[system: 角色卡 system_prompt] + [system: 会话长期记忆] + 历史（含虚拟 turn 0 开场白） + [user: 平台规则 + 本轮输入]
```

- **上下文**按正文字数计量：超过高水位先请求压缩、记忆覆盖后窗口前移（先压缩后截断），最近至少 11 轮永不移除。压缩由进程内 worker 分块交给压缩模型，参数与 prompt 是运营配置 `story_memory_config` / `story_memory_prompt`。
- **平台规则**来自 `app_core.runtime_config`（5 分钟 TTL、按 `version` 判活，缺失或损坏逐 key 降级到内置兜底）：主体模板 `system_instructions`，富回复槽位 `choice_rules`，字数档位 `pref_word_count_tiers`，回复风格 `reply_style_options`，剧情模式 `drive_mode_options`，叙述人称 `narrative_person_config`；用户自己加的回复风格在 `app_core.user_reply_styles`。
- 故事里的 `{{user}}` 按「回复偏好里的名字 > TG first_name > TG username > 你」解析。
- 不消费 ST 酒馆预设、不注入 `first_mes`（开场白由编排层放进 history）、不支持宏/世界书/正则；角色卡只取 `system_prompt`。

占位符替换顺序、各目录的字段与降级、分支继承、回复后处理（富回复协议、版本快照）见 [对话链路细节](architecture/conversation.md)。

### 4.5 生成与计费出口（`features/generation`）

- 模型解析 `resolve-model.ts` → 定档报价与余额预检 `billing/precheck.ts` → 上游转发 `upstream.ts`（唯一打 `/chat/completions` 的地方）→ 编排 `execute.ts`；结算 `billing/settle.ts`（fire-and-forget）与回捞 `billing/sync-job.ts` 共用 `billing/apply-charge.ts`。子目录按职责分为 `billing/`（预检/扣费/回捞）、`providers/`（上游传输与元数据）、`costs/`（`ops.llm_calls` 台账与成本补查）、`alerts/`（供应商余额告警）、`tasks/`（写卡润色/审核/状态栏/记忆压缩/广场翻译打标等辅助调用）。
- **定档扣费**（`runtime_config.llm_pricing_config`），实扣走 `billing.charge_llm_usage`，幂等键 `charge_id`；报价快照与结算结果在 `billing.usage_charges`，轮次表只存 `llm_charge_id`。
- **只为自然收尾付费**：`finish_reason='stop'` 且有可见正文才扣；空回复、截断、系统中断、上游错误、首字超时都免扣；用户主动停止按原报价结算一次。
- VIP 折扣在受理时写进计费快照；作者在自己公开卡上聊天打 6 折（与 VIP 取更优惠者）。
- 每次上游调用（首发、兜底、重写、记忆压缩等）记一行 `ops.llm_calls`，成本统一美元，只观测、不进扣费。

文件分工、各平台调用明细表、回捞规则、星尘发放和创作者收益见 [生成与计费](architecture/generation-billing.md)。

### 4.6 业务文档索引

- 对话细节：取消、prompt 槽位、回复后处理、消息修订、首字兜底与重写：[architecture/conversation.md](architecture/conversation.md)
- 生成与计费：上游平台、调用明细、计费、星尘发放、创作者收益：[architecture/generation-billing.md](architecture/generation-billing.md)
- VIP 会员、签到、畅聊（免费模型）开放规则与派单：[architecture/vip-free-zone.md](architecture/vip-free-zone.md)
- 语音消息、图片与视频创作广场：[architecture/media.md](architecture/media.md)
- 角色创作与审核、创作者数据、心愿墙、大厅推荐、拉新与增长：[architecture/creator-lobby-growth.md](architecture/creator-lobby-growth.md)
- 支付入账、对账、过期与探测：[architecture/payment.md](architecture/payment.md)
- Web 版（stmini.new.tg）登录、游客与部署：[web-h5-release.md](web-h5-release.md)
- 日志、告警与看板：[后端日志运行说明](backend-observability-runtime.md)、[日志模块](../packages/backend/src/platform/observability/README.md)、[Grafana](grafana/README.md)

---

## 5. 数据模型与真相归属

### 5.1 数据库分区

本仓库管理 10 个 schema：`app_core` / `experience` / `media_plaza` / `billing` / `features` / `traffic` / `admin` / `ops` / `analytics` / `cs_feed`。各管什么、新功能先挂哪些表、常见需求怎么落，见 [`docs/db/CONTRACT.md`](db/CONTRACT.md) §1–§2；每张表的现状见 [`docs/db/registry.yaml`](db/registry.yaml)。本文不维护表清单。

钱的口径：**支付金额以订单为准，星尘变动以流水为准，钱包余额只是可重建的当前状态；每次可计费动作的报价与实扣在 `billing.usage_charges`。**

短剧归档 schema `drama_archive` 与问卷表 `analytics.drama_survey_responses` 仍在库里，代码已删，恢复见 [短剧归档](archive/drama.md)。旧 `miniapp` schema 已拆到各业务域，legacy guard 拦对它的新引用。

### 5.2 会话存储

```
experience.chat_sessions  1 ─── N  experience.chat_history
```

- `chat_sessions`：一行一个会话，同一用户 × 同一角色可多会话。标题默认角色名；`pinned_at` 置顶；`context_window_start_turn` 窗口起点（只增不减）；消息数、最后消息时间与预览由触发器维护；软删用 `deleted_at`。
- `chat_history`：一行 = 某会话内一个逻辑轮次的一个生成版本，是**上下文与审计的事实来源**；和钱的关系只有 `llm_charge_id`。发给模型的完整 messages 不另存。
- `turn_index` 从 1 递增，重生成不增加；`revision` 首次 0、重生成 +1，**最大 revision 即当前版本**；唯一索引 `(session_id, turn_index, revision)`。
- 开场白不单独落行：新会话由 API 返回虚拟 turn 0，首轮生成时进入 prompt 快照。
- 显示与入模读 `experience.session_chat_history`（含分支继承与最近十轮的修订覆盖）；消息分页走 `experience.list_chat_message_page` 与展示投影。
- 开轮 RPC 以 `chat_sessions FOR UPDATE` 为串行点，清单见 [对话链路细节](architecture/conversation.md#开轮-rpcexperience-域)。

### 5.3 数据真相归属

- **用户身份**：`app_core.users`（TG 身份与资料；Web 邮箱身份映射到同一 UUID；归因在 `traffic`）
- **角色卡**：`app_core.characters`、`character_versions`、`character_creations`（版本不可变，会话在首个真实轮次绑定版本）
- **角色卡资源**：Storage `character-assets` / `character-covers`（前端只读签名或公开 URL）
- **会话**：**`experience.chat_sessions`**（置顶 / 标题 / 窗口起点 / 统计缓存）
- **对话内容与轮次**：**`experience.chat_history`**（上下文 / 计费关联 / 审计）
- **会话长期记忆**：`experience.story_memories`（版本全保留）+ `story_memory_jobs`（压缩任务租约与退避在 jobs 表）
- **回复后处理版本快照**：`app_core.text_postprocess_versions` + `runtime_config` 正式指针（不可变；旧消息按自身版本展示）
- **语音消息**：`experience.chat_message_audio` + Storage `miniapp-chat-voice`（每条回复的 TTS 产物元数据）
- **对话页画图**：`experience.chat_reply_images` + 私有 Storage `chat-reply-images`（每画一次一行，只发签名地址；扣费在 `billing.usage_charges`，同一个 id）
- **图片/视频广场**：`media_plaza.*` + Storage `image-plaza` / `media-plaza-video` + Cloudflare Stream（公开投影与私有 artifact 分开）
- **用户生成配置**：`app_core.user_preferences`（每用户一行，无行 = 默认值）
- **钱包 / 订单 / 流水**：`billing.user_wallets` / `payment_orders` / `wallet_ledger`（`payment_orders.settled_by` 记录入账路径）
- **VIP 资格与免费体验**：`billing.vip_memberships` / `vip_purchase_grants` / `feature_free_trials`（权益配置在 `runtime_config`；已受理的快照不随配置改写）
- **计费记录**：`billing.usage_charges`（每次可计费动作一行，永久保留）
- **签到、收藏、排序分、一次性标记**：`features.daily_checkins` / `character_favorites` / `lobby_ranking_scores` / `user_marks`（一次性 UI 标记写 `user_marks`，不加列）
- **消息中心**：`features.notifications` / `notification_reads`
- **定向反馈问卷**：`features.feedback_campaigns` / `feedback_campaign_deliveries` / `feedback_campaign_responses`（发奖走 `billing.grant_bonus_credits`，`entry_type=survey_reward`）
- **平台运行时配置**：`app_core.runtime_config`（托管 key 经运营台草稿/发布/回滚）
- **渠道归因**：`traffic.*`（Bot `/start` 与 Mini App 进入上报）
- **模型调用与成本**：`ops.llm_calls`（每次上游调用一行，只观测、不进扣费）

### 5.4 访问方式

- **Prisma**（`schema.prisma`）声明 `app_core` / `features` / `billing` 中的 10 个 model：用户、偏好、角色卡、上架、运行时配置、签到、订单、钱包、流水、角色创作。
- **`lib/db.ts`**：`prisma` 客户端、`queryRestShapedRows`、`callDbFunction`。新代码的查询与函数调用都走这里（铁律 2），表名写全限定名。对话准备阶段与开轮已经全部直连。
- **`lib/supabase.ts`**：`getDomainDb(域)` 按域取 supabase-js 客户端，每次必须说出访问哪个域；存量写入（取消、收尾等）还在用，改到时迁走。Storage 只用 supabase-js。

---

## 6. 路由清单（backend，dev :3001 / prod :8080）

`src/app.ts` 注册全部路由插件，均使用完整路径字面量（不用 Fastify prefix）。CORS 允许 `FRONTEND_URL` / `ADMIN_PLATFORM_URL` / `FRONTEND_ALLOWED_ORIGINS` 与 Web 产品来源。

- **对话**：`/api/v1/conversations*`、`/api/v1/generation-config`、`/api/v1/text-postprocess/versions`（§4.2）。文件：`conversations.ts`、`conversation-*.ts`、`custom-reply-styles.ts`、`chat-feedback.ts`、`status-bar.ts`、`text-postprocess.ts`
- **模型**：`/api/v1/models/*`、`/api/platform/*/models`、`/api/admin/model-providers/*`。文件：`models.ts`、`admin-model-providers.ts`
- **语音与影像**：`/api/v1/voice/*`、`/api/v1/chat-image/config`、`/api/v1/conversations/:id/reply-images`、`/api/image-plaza/*`。文件：`voice.ts`、`chat-image.ts`、`image-plaza*.ts`、`video-plaza*.ts`
- **角色与大厅**：`/api/characters*`、`/api/favorites*`、`/api/personas*`、`/api/creators/:id/characters`。文件：`characters.ts`、`lobby-recommendation.ts`、`character-social.ts`、`character-persona.ts`、`character-report*.ts`、`favorites.ts`、`public-creators.ts`
- **创作**：`/api/creator/*`、`/api/advanced-cards*`、`/api/character-wishes*`。文件：`creator-characters.ts`、`advanced-cards.ts`、`advanced-card-assist.ts`、`creator-tools.ts`、`creator-assistant.ts`、`creator-status-bar.ts`、`creator-analytics.ts`、`character-wishes.ts`
- **小说**：`/api/novels*`。文件：`novels.ts`
- **钱包与支付**：`/api/wallet/*`、`/api/payment/*`（含 `/notify/ttzf`）、`/api/vip/*`。文件：`wallet.ts`、`payment.ts`、`payment-callbacks.ts`、`vip.ts`
- **用户**：`/api/users/*`、`/api/telemetry/usage-time`、`/api/client-policy`。文件：`settings.ts`、`user-onboarding.ts`、`age-gate.ts`、`usage-time.ts`、`client-policy.ts`
- **登录（Web）**：`/api/auth/*`（邮箱验证码、游客、Telegram 登录、会话）。文件：`product-auth*.ts`、`product-telegram-auth.ts`
- **增长与归因**：`/api/growth/*`、`/api/invite/*`、`/api/bio-link/*`、`/api/community/*`、`/api/telegram/community-webhook`。文件：`growth.ts`、`growth-prompts.ts`、`invite.ts`、`bio-link.ts`、`community.ts`
- **消息与客服**：`/api/notifications*`（含 `entry-digest` 并行返回待弹问卷）、`/api/feedback-campaigns/*`、`/api/support/*`。文件：`notifications.ts`、`feedback-campaigns.ts`、`support.ts`
- **Bot 与内部**：`/api/telegram/webhook`、`/api/internal/*`、`/api/alerts/sentry`。文件：`bot.ts`、`alerts.ts`、`character-report-takedown.ts`
- **运营台**：`/api/admin/*`。文件：`admin-supabase-proxy.ts`、`admin-cli-session.ts`、`admin-free-zone.ts`、`admin-feedback-campaigns.ts`、`admin-status-bar.ts`、`text-postprocess.ts`
- **健康检查**：`GET /health`。文件：`app.ts`

**鉴权**：Mini App 请求由 `middleware/auth.ts` 的 `requireTelegramAuth` 校验 `X-Init-Data`（HMAC-SHA256）；Web 请求由 `middleware/product-auth.ts` 读产品会话 Cookie，只认 Telegram 身份的接口用 `requireTelegramIdentity`。非生产可用 `MOCK_AUTH=1` / `DEV_AUTH_BYPASS=1` 旁路。运营台用 Supabase 会话；客服服务、Bot 与 Telegram webhook 各用共享密钥。

**进程内定时任务**（`app.ts` 启动）：计费回捞 `generation/sync-job.ts`（`CHAT_HISTORY_SYNC_ENABLED`）、生成后台任务、长期记忆压缩 `story-memory/worker.ts`、图片与视频广场 worker、大厅排序重算（`LOBBY_RANKING_REFRESH_ENABLED`）、Bot 沉默召回、VIP 临期续费私信（`vip/renewal-dm-job.ts`）、简介挂链接每日扫描、Web 会话清理、日志告警。支付对账、过期、探测与 VIP 提醒是独立 Railway 服务（§8）。

---

## 7. 工程约定

### 7.1 前端

- Mini App 用 Next.js 14 App Router：`src/app/(main)` 是带底部导航的主区（角色 `/characters`、对话 `/chats`、小说与影像 `/novels`·`/create`、创作 `/creation`、我的 `/profile`），会话页 `/chat/[characterId]?session=...` 不在分组内；Web 用同一套页面的 Vite 装配（`vite.web.config.ts`）。
- 聊天 UI 在 `components/chat/`；SSE 客户端是 `lib/api/conversation-stream.ts` 的 `streamConversationTurn()`；会话页编排在 `hooks/use-chat-session.ts`（创建、`?session=`、失效重建）与 `hooks/use-conversation-turn.ts`（发送、重生成、中止、失败分流）。余额不足跳充值统一走 `lib/recharge-redirect.ts`。
- 服务端数据一律 React Query，封装在 `src/lib/api/`，`client.ts` 是唯一 REST 客户端；跨组件状态用 `src/stores/` 下的 Zustand store。
- 回复展示：流式阶段用安全 Markdown，终态交给 `@miniapp/reply-renderer` 按消息绑定的后处理版本渲染；版本缺失或 artifact 非法时显示完整原文，前端不编译 source。
- UI 用 Tailwind + shadcn/ui。开屏与启动性能见 [开屏说明](miniapp-startup-performance.md)。

### 7.2 后端目录

```
packages/backend/src/
├── app.ts / server.ts   # Fastify 组装与启动（路由注册、进程内任务）
├── middleware/          # Telegram initData 鉴权、Web 产品会话鉴权
├── routes/              # 路由（§6）
├── features/            # 业务：conversations / engine / generation / story-memory / free-zone /
│                        #       vip / payment / image-plaza / voice / creator / lobby / growth …
├── infrastructure/      # repositories、支付网关、中转平台客户端
├── platform/            # config、runtime-config、模型目录与供应商、实验、observability
├── lib/                 # db（Prisma 与直连）、supabase、日志、Sentry、存储签名、用户身份等技术设施
└── scripts/             # 独立进程脚本（支付对账/过期/探测、VIP 提醒、离线运维）
```

**`lib/` 只放跨 feature 的技术设施**（DB 客户端、日志、存储、用户身份）。**带业务决策的代码一律进 `features/`**，尤其是花钱、扣费、落业务表的。

### 7.3 测试与回归

- 单元测试：Vitest，无凭证。CI `Quality Gate` 跑各包适用的 `pnpm test`；backend 默认排除 `*.integration.test.ts`。
- 真库集成：`pnpm --filter @miniapp/backend test:integration`，缺凭证时 skip，skip 不算真库通过。
- 迁移验证：`scripts/test-*.sh` 在一次性 PG17 里用生产表结构与函数原文跑迁移前后对照，用法见各脚本头部。
- 页面验收：`pnpm preview:ui` / `pnpm test:ui --grep @chat`（及 `@profile`、`@creator` 等分组），见 `packages/ui-tests/README.md`。真实上游流式时序、SSE 缓冲、系统键盘仍要真机验。

### 7.4 迁移

- 位置 `packages/shared/migrations/`，是唯一 schema 变更源；命名 `YYYYMMDD_描述.sql`（`pnpm lint:migrations` 拦旧式三位编号）。历史三位编号文件已冻结且有重号，**不要按序号推断内容**。
- 执行：GitHub Actions → `Database Migration` → `mode`（`inspect` 只读 / `apply` 执行）→ 环境 → 文件路径；生产需在 `confirm_production` 填 `RUN_PRODUCTION_MIGRATION`。workflow 校验连接串 project ref（test = `zoqelpfhurwehlvypryl`，production = `wbtsfzozlmurljvglhpn`）。顺序先 TEST 后生产。
- 账本 `supabase_migrations.repo_migrations` 记每个环境执行过的文件与 checksum：已执行且 checksum 一致拒绝重跑；checksum 不一致报 `MIGRATION_CHECKSUM_DRIFT`（不要改旧文件，写新迁移）；`force_rerun` 只允许文件未改时重跑，历史在 `repo_migration_events`。生产禁止跑 `104_rollback_voice_billing.sql`。
- 写法、文件头格式与执行方法见 [迁移目录说明](../packages/shared/migrations/README.md)。

### 7.5 legacy guard（禁止旧链路的新引用）

`scripts/check-legacy-references.mjs`，本地 `pnpm lint:legacy`，CI 强制执行。每条规则对应一个**已经收口完成**的决定，命中说明有人又开了第二条路。主要两类：

- **单一出口**：`chat-history-writer`（只有 `ConversationHistoryRepository` 读写 `chat_history`）、`llm-chat-upstream`（只有 `upstream.ts` 打 `/chat/completions`）、`openrouter-generation-api`、`payment-settlement`（只有 `PaymentSettlement` 调 `complete_payment_order`）、`llm-usage-charge`（只有 `apply-charge.ts` 调 `chargeLlmUsage`）、`wallet-bonus-grant`。
- **已搬走或已删除的东西**：旧 `miniapp` schema 与已删 schema、已删包与标识符、已搬进 `ops` / `user_marks` / `user_preferences` / `character_listings` 的表与列、已下线的聊天配图等。完整清单以脚本为准。

扫描范围只含活代码（`packages/*/src`、`scripts/`、日期命名的新迁移）；三位编号的历史迁移与 `docs/` 刻意不扫。**往某条规则的 `allow` 清单加文件等于宣布又多了一个出口**，必须在 PR 描述里写清业务理由。

---

## 8. 部署

- **Mini App 前端**（Vercel，`packages/frontend`（Next.js））：Vercel 项目 `st-miniapp-frontend`
- **Web 前端**（Vercel，`packages/frontend`（Vite，`vercel.web.json`））：独立 Vercel 项目，域名 `stmini.new.tg`，API 走 `api.stmini.new.tg`
- **运营后台**（Vercel，`packages/admin`）：Vercel 项目 `st-admin-platform`
- **后端**（Railway，`ops/docker/Dockerfile.backend`）：Railway 服务 **`stminiapp`**（唯一对外 HTTP），容器内 :8080
- **支付对账**（Railway，同一镜像）：`stminiapp-payment-reconcile-cron`：常驻，逐轮领取 8 小时内未履约订单查单
- **支付告警**（Railway，同一镜像）：`stminiapp-payment-alert-monitor`：常驻，投递支付告警
- **支付过期**（Railway，同一镜像）：`stminiapp-payment-cron`：`*/5 * * * *`，过期前回溯对账 + 判过期
- **支付探测**（Railway，同一镜像）：`stminiapp-payment-availability-probe`：`*/30 * * * *`，`PAYMENT_PROBE_ENABLED` 才真跑
- **VIP 到期提醒**（Railway，同一镜像）：`stminiapp-vip-reminder-cron`：`20 * * * *`，真实写入受 `vip_reminders_enabled` 控制
- **数据与存储**（Supabase Cloud，托管）：PostgreSQL + Storage + Auth；test 与 production 两个项目

- **发布**：`main` 自动部署生产（Railway 各服务 trigger 为 `branch=main`，Vercel 生产跟 `main`）；`dev` 部署 Railway development（连 test 库）。数据库迁移不随部署执行，需要的话在合并前后按 §7.4 单独跑。
- **流量路径**：浏览器直接把 `/api/*` 发往 backend 公网域名，中间没有反代。前端的 `NEXT_PUBLIC_API_URL`（build 期固化）与后端的 CORS 来源必须成对配好。
- **Railway IaC**：`.railway/railway.ts` 声明 `development`（跟 `dev`）与 `production`（跟 `main`）；改动走 `railway config plan/apply`，渲染 production 必须显式 `RAILWAY_CONFIG_ENV=production`，见 [Railway 运维](../ops/railway/README.md)。对 `dev` 的 PR 打 `preview` 标签后由 `railway-pr-env.yml` 拉起 `pr-{N}` 临时环境（连 test 库，删掉 VIP 提醒 Cron）。
- **Vercel 预览按需构建**：三个项目共用 `scripts/vercel-ignore-build.sh`，`main` 只在本项目依赖目录变化时构建，其他分支（包括 `dev`）默认不构建（规则见 `AGENTS.md`）。
- **CI**（`.github/workflows/`）：`ci.yml`（PR 触发：typecheck / lint / import guard / legacy guard / 测试；前端与 admin build 只在进 `main` 的 PR 上跑；`sync/*` PR 跳过）、`docker-build.yml`（改到镜像相关文件才构建）、`db-migrate.yml`（手动迁移）、`railway-pr-env.yml`（PR 临时环境）、`trellis-archive.yml`（每天归档旧任务）。
- **可观测性**：后端 Pino 日志进 Railway；Sentry（project `st-miniapp`，前后端共用，`service` 标签区分）收异常、性能指标与 Replay；Grafana 看板读 `analytics` 视图与 `ops` 表。见 [后端日志运行说明](backend-observability-runtime.md)、[Grafana](grafana/README.md)、[Sentry](observability/sentry/README.md)。

---

## 9. 边界与例外

- **ST（SillyTavern）链路已全部退场**：代码、schema、部署单元都已删除，不支持酒馆格式预设、宏、世界书与正则。旧 bot 体系的 `public.*` 数据已迁出本库，残留的 `public` 函数只改了限定名。
- **`analytics`** 是看数专用，任何产品请求路径不得依赖它；外部系统只读 `cs_feed` / `analytics` 视图。
- **客服**是独立仓库 `ST_cs_platform`，本仓库只做 Bot 转发、用户身份映射和 `/api/support/*` 代理。

---

## 10. 环境变量

变量清单与说明见 [环境变量](environment.md)；以代码读取点（`packages/backend/src/platform/config.ts` 等）为准。

---

## 11. 相关文档

- [`docs/architecture/`](architecture/)：各业务细节（索引见 §4.6）
- [`docs/db/CONTRACT.md`](db/CONTRACT.md) / [`registry.yaml`](db/registry.yaml)：数据库落位规则与每张表的现状
- [`packages/shared/migrations/README.md`](../packages/shared/migrations/README.md)：迁移写法与执行方法
- [`ops/railway/README.md`](../ops/railway/README.md)：Railway 部署拓扑与运维
- [`packages/admin-cli/README.md`](../packages/admin-cli/README.md)：运营平台命令行
- [`.trellis/spec/`](../.trellis/spec/)：各包编码规范与模块说明
