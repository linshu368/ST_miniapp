# ST_miniapp 架构说明

> 写整体结构、边界和为什么这样分。目录、接口、字段和默认值看代码与运营配置，这里不记。
> 代码注释和已执行的迁移按编号引用这里的铁律和章节，删节后编号不重排，所以会有跳号。
> 业务设计在 [`docs/architecture/`](architecture/)（索引见 §4.6），数据库落位以 [`docs/db/CONTRACT.md`](db/CONTRACT.md) 与 [`registry.yaml`](db/registry.yaml) 为准。

---

## 1. 架构铁律

1. **对外数据形状先定义在 `packages/shared/`。**
2. **新代码直连数据库，supabase-js 只管 Storage。** 走 `backend/src/lib/db.ts`：有 Prisma model 的用 `prisma`，其余用 `queryRestShapedRows` 或 `callDbFunction`。原因：`*.supabase.co` 的 REST 经过 Cloudflare，Railway 到 Cloudflare 的链路变差时每次往返都会明显变慢；Prisma 连的 Supavisor 不经过它。存量 `getDomainDb(域)` 改到哪迁到哪，不做专项大迁移。
3. **应用包互不 import**：`frontend` / `backend` / `admin` 之间一律 HTTP。
4. **数据库行类型不进前端。**
5. **前端不在组件里 fetch。**
6. **生成与计费只有一个出口**：`backend/src/features/generation/`。刻意例外是不碰聊天历史和聊天计费的辅助调用：语音写稿、图片广场的翻译与打标、对话页画图的判断与写画面词，理由写在各自文件头。
   同类的单一路径由 legacy guard 拦（§7.5）：`chat_history` 只由 `ConversationHistoryRepository` 读写，支付到账只由 `PaymentSettlement` 入账。
   **星尘发放只发生在数据库函数里**，加值和记账收口在 `billing.grant_bonus_credits`；应用层只调函数，不手动加减余额。
7. **`runtime_config` 只有一个读取入口**：`backend/src/platform/runtime-config.ts`。
8. **数据库按业务域 × 数据性质落位**，规则见 `docs/db/CONTRACT.md`；新表在迁移文件头声明 `-- domain: xxx`；**跨域访问走 RPC / repository / API**，不直接 JOIN 另一个域的表。允许指向根实体（`users` / `characters`）的外键；`analytics` 只读其他域，任何域不反向读它。存量豁免，不再新增同类：
   - `experience.user_chat_stats` 由 experience 链路回写；
   - `features.lobby_ranking_scores` 由大厅定时任务直接聚合 `experience.chat_history`；
   - `experience.chat_history.llm_charge_id` 软引用 `billing.usage_charges`；
   - `notifications.created_by` 外键到 `admin.admin_users`。
9. **迁移不随部署执行**：由 GitHub Actions `Database Migration` 手动逐个触发（§7.4），不用 Management API / Studio 直改。
10. **TypeScript 严格模式，不加 `any`**。

---

## 2. 架构总览

```
 Telegram Mini App (Next.js) ┐                          运营后台 admin (Vite) ┐
 Web stmini.new.tg   (Vite)  ┼─ packages/frontend         运营命令行 admin-cli ┴─ admin-client
 Android 应用壳  (Capacitor) ┘
                │ ① REST + SSE                                     │ ④
                ▼                                                  ▼
   packages/backend（Fastify 5，Railway 服务 stminiapp）
     对话：routes/conversation*.ts → features/conversations → engine（组 prompt）→ generation
     平台业务：角色/创作/大厅、钱包/支付/VIP、畅聊、影像、小说、消息、客服代理、增长、运营台
     进程内任务：计费回捞、长期记忆压缩、影像生成、大厅排序等
        │ ③                    │ ②                     │ ⑥                       │ ⑤
        ▼                      ▼                       ▼                         ▼
   Supabase              模型平台               语音与影像上游             Telegram / 客服服务
   PG / Storage / Auth                          Cloudflare Stream          / 支付网关
```

- ① 全部业务 REST；发消息与重生成是 SSE。Mini App 带 `X-Init-Data`，Web 用产品会话 Cookie
- ② 统一走 `features/generation`，平台密钥只在 backend
- ③ 新代码经 `lib/db.ts` 直连，存量走 supabase-js 按域客户端
- ④ admin 走 Supabase 会话，CLI 用白名单邮箱换会话
- ⑤ Bot 私聊消息转发给独立的客服服务 `ST_cs_platform`
- ⑥ 出图、出视频、语音合成；视频交付走 Cloudflare Stream

---

## 3. 包清单

各包做什么看包名和各自的 README。不明显的两点：`frontend` 一套页面有 Next.js 和 Vite 两种装配，`admin-client` 由运营后台网页和 CLI 共用。

```
shared ◄── 所有包
frontend/admin ──► reply-renderer ──► shared
admin, admin-cli ──► admin-client ──► shared
禁止：应用包 → 应用包；shared → 应用包；前端/运营台 → 数据库行类型；import 环
```

---

## 4. 对话链路（核心）

### 4.2 接口

SSE 依次是 `start` → `delta` → `done`；`reset` 表示出字后要擦掉重写，旧前端会忽略它，等 `done` 之后按落库内容恢复；流开始后的错误走 `error` 事件。

### 4.3 一轮生成的顺序

1. 鉴权与会话归属；能并行的读取全部并行。
2. 开轮：在会话行锁内分配轮次、插入生成中的记录、绑定回复后处理版本。
3. 决定上下文窗口，组 prompt，把完整 prompt 快照写回本轮。
4. 报价与余额准入，然后才请求上游。
5. 上游返回 2xx 后才写 SSE 响应头。
6. 边转发边累积；客户端断开不终止后端。
7. 终态用条件更新竞争，取消和自然完成只有一个能赢；随后结算，漏结的由后台回捞。

**硬约束**：SSE 响应头写出之前不能有任何还可能失败的判定。余额不足、会话忙、找不到都用 HTTP 状态码返回；头一旦发出，就只能降级成流内 `error`。响应头在上游 2xx 时就写，不等第一个字，否则客户端要白等一整个首字延迟才能挂上占位气泡。

### 4.4 Prompt 组装

```
[角色卡 system_prompt] + [会话长期记忆] + 历史（含虚拟开场白） + [平台规则 + 本轮输入]
```

平台规则都是运营配置，缺失或损坏时逐项降级到内置兜底。不支持酒馆的预设、宏、世界书和正则；大世界卡走另一套拼装。设计见 [对话链路](architecture/conversation.md)。

### 4.5 生成与计费出口

- 定档扣费，幂等键是 `charge_id`；报价快照和结算结果在 `billing.usage_charges`，轮次表只存编号。
- 只为自然写完、有正文的回复收费；空回复、截断、系统中断、上游错误、首字超时都免扣；用户主动停止按原报价结算。
- 每次上游调用都记 `ops.llm_calls`，只观测，不参与扣费。

设计见 [生成与计费](architecture/generation-billing.md)。

### 4.6 业务文档索引

- 对话、记忆、回复展示、续章、首字兜底：[conversation.md](architecture/conversation.md)
- 生成、计费、星尘、创作者收益：[generation-billing.md](architecture/generation-billing.md)
- VIP 与畅聊：[vip-free-zone.md](architecture/vip-free-zone.md)
- 语音、对话页画图、影像广场：[media.md](architecture/media.md)
- 创作、心愿悬赏、大厅推荐、增长：[creator-lobby-growth.md](architecture/creator-lobby-growth.md)
- 支付：[payment.md](architecture/payment.md)
- Web 版登录、游客与部署：[web.md](architecture/web.md)
- 日志、告警与看板：[后端日志运行说明](backend-observability-runtime.md)、[Grafana](grafana/README.md)

---

## 5. 数据模型与真相归属

### 5.1 数据库分区

各 schema 管什么、新功能怎么落，见 [CONTRACT.md](db/CONTRACT.md) §1–§2；有哪些表见 [精简版](db/registry-digest.md)，单张表的完整登记见 [registry.yaml](db/registry.yaml)。

钱的口径：**支付金额以订单为准，星尘变动以流水为准，钱包余额只是可重建的当前状态；每次可计费动作的报价与实扣在 `billing.usage_charges`。**

### 5.2 会话存储

- `chat_sessions` 一行一个会话；`chat_history` 一行是某一轮的一个生成版本，是上下文与审计的事实来源。
- `turn_index` 重生成不增加，`revision` 加一，**最大 revision 是当前版本**。
- 开场白不落行，由 API 返回虚拟的第 0 轮。
- 显示与入模都读 `experience.session_chat_history`，它叠加了分支继承和消息修订；计费和统计读原始的 `chat_history`。
- 开轮以 `chat_sessions` 行锁为串行点。

### 5.3 容易搞错的真相归属

- 角色卡版本不可变，会话在第一个真实轮次绑定版本；之后展示和入模都用绑定的那一版。
- 回复后处理版本不可变，旧消息按自己绑定的版本展示。
- VIP、折扣、续费等已受理的快照不随后来的配置改写。
- `ops.*` 只观测，任何业务判断都不读它。

---

## 6. 鉴权

Mini App 校验 `X-Init-Data`，Web 读产品会话 Cookie，运营台用 Supabase 会话，客服、Bot、Telegram webhook 各用共享密钥。只认 Telegram 身份的接口用 `requireTelegramIdentity`。开发旁路 `MOCK_AUTH` / `DEV_AUTH_BYPASS` 不能在生产打开。

---

## 7. 工程约定

### 7.2 后端目录

**带业务决策的代码一律进 `features/`**，尤其是花钱、扣费、落业务表的。`lib/` 只放跨业务的技术设施，`scripts/` 是独立进程。

### 7.3 测试

- `*.integration.test.ts` 缺凭证时会跳过，跳过不算通过。
- `scripts/test-*.sh` 在一次性 PostgreSQL 里用生产表结构与函数原文跑迁移前后对照。

### 7.4 迁移

- `packages/shared/migrations/` 是唯一来源，命名 `YYYYMMDD_描述.sql`。三位编号的历史文件已冻结且有重号，**不要按序号推断内容**。
- 走 GitHub Actions `Database Migration`：先 `inspect` 再 `apply`，先 TEST 后生产。workflow 会校验连接串指向的项目。
- 账本记录每个环境执行过的文件与 checksum，已执行的文件不能再改。生产不要跑 `104_rollback_voice_billing.sql`。
- 写法见 [迁移目录说明](../packages/shared/migrations/README.md)。

### 7.5 legacy guard（禁止旧链路的新引用）

`pnpm lint:legacy`，CI 强制。每条规则对应一个已经收口完成的决定：要么是单一出口，要么是已搬走或删除的东西，清单以脚本为准。**往某条规则的 `allow` 里加文件等于又开了一个出口**，要在 PR 里写清业务理由。

---

## 8. 部署

- 前端三个 Vercel 项目：Mini App、Web（`stmini.new.tg`）、运营后台。
- 后端 Railway 服务 `stminiapp` 是唯一对外 HTTP；支付对账、告警、过期、探测和 VIP 提醒是同一镜像的独立服务。
- `main` 自动部署生产，`dev` 部署连 test 库的开发环境。数据库迁移不随部署执行。
- 浏览器直接请求 backend 域名，中间没有反代，所以前端构建时固化的 `NEXT_PUBLIC_API_URL` 和后端的 CORS 来源必须成对配。
- Railway 用 IaC 声明，渲染 production 必须显式 `RAILWAY_CONFIG_ENV=production`，见 [Railway 运维](../ops/railway/README.md)。对 `dev` 的 PR 打 `preview` 标签会拉起临时环境。
- Vercel 预览按需构建，规则见 `AGENTS.md` §7。

---

## 9. 边界与例外

- **SillyTavern 链路已全部退场**，不支持它的预设、宏、世界书与正则。
- **`analytics`** 只给看数用，产品请求路径不依赖它；外部系统只读 `cs_feed` / `analytics` 视图。
- **客服**是独立仓库 `ST_cs_platform`，这里只做 Bot 转发、身份映射和 `/api/support/*` 代理。
- 短剧已下线，恢复方法见 [归档](archive/drama.md)。

---

## 10. 环境变量

清单见 [环境变量](environment.md)，以 `packages/backend/src/platform/config.ts` 等读取点为准。
