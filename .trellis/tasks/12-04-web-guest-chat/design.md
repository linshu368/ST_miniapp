# 设计：游客先聊 5 轮

## 方案选择

给游客一个**临时身份**（无邮箱的 `app_core.users` 行 + `method='guest'` 的产品会话 Cookie），整条聊天链路原样复用；注册时把邮箱挂到这个身份上（新邮箱），或把游客的对话搬到已有账号（老邮箱）。

拒绝的方案：游客聊天只存浏览器、后端另开无状态聊天接口。聊天页的流式、续传、取消、首字上报、后台回复都绑在服务端会话上，另写一套工作量翻倍，以后改聊天要两边同步。

## 复用调研

| 检索对象                                                                                        | 结论                                                                                                                                |
| ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `app_core.auth_sessions` + `read_product_session` / `issue_email_session`（20261129、20261204） | 复用：加 `method='guest'`；`issue_email_session` 加可选参数 `p_guest_digest` 完成认领/搬迁                                          |
| `app_core.email_identities`（邮箱 subject → 业务 UUID）                                         | 复用：新邮箱认领时直接把 subject 映射到游客的业务 UUID                                                                              |
| `billing.grant_wallet_on_user_insert`                                                           | 复用：`tg_id IS NULL` 只建空钱包、不送星尘，游客与邮箱用户一致                                                                      |
| `middleware/product-auth.ts` `requireProductAuth` / `optionalProductAuth`                       | 扩展：游客会话默认拒绝，只有路由声明 `config.guestChat: true` 才放行；可选认证的公开读把游客当匿名                                  |
| 聊天路由（建对话/列表/详情/发送/重新生成/取消/首字上报）                                        | 复用，只声明 `guestChat`，发送与重新生成前加游客额度检查                                                                            |
| `features/generation/resolve-model.ts` `resolveFreeZoneTurn`                                    | 扩展：游客走固定默认免费模型，访问判定用"游客恒开"的事实，不读实验、不写选择；不可用时报 `GUEST_CHAT_UNAVAILABLE`，绝不落到付费模型 |
| `free-zone/default-experiment.ts`、`trial-hours-experiment.ts`                                  | 不复用：游客不进实验，避免污染 12-03 两个实验                                                                                       |
| `ConversationHistoryRepository`                                                                 | 扩展：加 `countUserTurns(userId)`（轮 = 不同 (session, turn_index)，生成 = 行数）                                                   |
| 前端 `guest-guard.ts`、`login-sheet.ts`、`LoginSheetHost`、`useChatEntry`、`session.ts`         | 扩展：有游客会话时放行聊天接口；登录抽屉加「先以游客身份聊聊」与「聊满 5 轮」两种状态                                               |
| `finishAuthNavigation`（登录后整页刷新）                                                        | 复用：刷新前把被拦的那句写进 sessionStorage，刷新后在原对话自动发出                                                                 |

## 数据库（migration `20261205_web_guest_chat.sql`，domain app_core，另附 experience 搬迁函数）

按 CONTRACT §3.2：

- `app_core.guest_identities`：游客临时身份。性质 **E**（身份实体，同 `email_identities`）。
  - 列：`user_id uuid PK FK app_core.users ON DELETE CASCADE`、`created_at`、`claimed_at`（认领或搬迁时刻）、`claimed_by uuid FK app_core.users ON DELETE SET NULL`（新邮箱认领 = 自己，老账号 = 目标账号）。
  - 权威写入：`backend/src/features/product-auth`（只经 RPC）；读者：`read_product_session`、`issue_email_session`、每日名额计数。
  - 生命周期：随用户保留；未认领的暂不清理（用户确认量小以后再加）。
  - 同一事实无已有表（`users.tg_id IS NULL` 无法区分邮箱用户与游客）。
  - 索引 `created_at`（每日名额计数）。RLS 开，只授 service_role（经 SECURITY DEFINER RPC）。
- `auth_sessions.method` 约束加 `guest`（`subject IS NULL`）。
- `app_core.issue_guest_session(p_digest, p_expires_at, p_daily_cap)`：当天（北京时间）已建游客数 ≥ 上限返回空；否则建 `users(tg_id NULL)` + `guest_identities` + 会话。
- `app_core.read_product_session`：加游客分支（会话 method=guest 且身份未认领）。
- `app_core.issue_email_session(..., p_guest_digest text DEFAULT NULL)`（DROP + CREATE，旧四参数调用照常命中）：
  - 新邮箱 + 有效游客：邮箱 subject 映射到游客 UUID，`users.created_at` 改为现在（新人畅聊、注册统计从注册起算），标记认领；
  - 老邮箱 + 有效游客：调用 `experience.move_guest_conversations(游客, 账号)`，标记认领；
  - 两种都撤销游客的全部会话，再签发邮箱会话；保留 30 天上限（20261204 已改的锚点）。
- `experience.move_guest_conversations(p_from, p_to)`：对话域拥有的搬迁函数，按 user_id 搬 `chat_sessions`、`chat_history`、`chat_memory_snapshots`、`chat_status_snapshots`。已核对生产：这些表上的唯一索引都以 session 为键（`chat_sessions` 的 `(user_id, branch_request_id)` 游客不会产生），`chat_history` 的 UPDATE 触发器只在模式/版本列变化或失败释放预留时动作，只改 user_id 不触发校验。`billing.usage_charges`、`user_chat_stats`、偏好留在游客行上（不碰钱）。

## 后端

- `ProductSession.method` 加 `'guest'`，游客会话带 `guestChat: { used, limit }`。
- `POST /api/auth/guest`：已有有效会话直接返回；否则签发游客会话（30 天，不续期）。名额满 → 429 `GUEST_CAPACITY`。
- `requireProductAuth`：读到游客会话时，路由未声明 `guestChat` → 403 `ACCOUNT_REQUIRED`（可选认证路由当匿名）。这样其余所有接口看不到游客身份，也不会把游客误判成 Telegram 身份。
- 发送：已用 ≥ 5 轮或生成 ≥ 10 次 → 403 `guest_turn_limit`；重新生成：生成 ≥ 10 → 同上。轮只数收到回复或正在生成的 (会话, 轮次)，上游失败不算轮（游客不因故障少一轮），但所有行都算生成，失败重试也封顶。游客强制 `thinking_enabled=false`。
- 生成链路：游客模型 = 默认免费模型（下架时允许换成别的免费模型，换成付费 = 不可用）；不可用 → 503 `GUEST_CHAT_UNAVAILABLE`。
- 邮箱验证码登录、密码登录：读当前 Cookie 的摘要传给 `issue_email_session`。

## 前端

- `session.ts`：`method==='guest'` 仍是游客（界面保持游客版），另暴露游客会话与已用轮数。
- `guest-guard.ts`：有游客会话时放行聊天白名单接口；其余规则不变。
- 登录抽屉：`chat` 原因下多「先以游客身份聊聊」（名额满时换成一句提示）；新增 `chat-limit`（标题「已经聊了 5 轮」，只有注册）。
- 开始对话入口：游客无会话 → 抽屉带游客选项；有会话且未满 → 直接进；已满 → `chat-limit`。
- 聊天页：游客已满时点发送不发请求，把这句存进 sessionStorage 并弹 `chat-limit`；后端返回 `guest_turn_limit` 同样处理；登录刷新后在同一角色对话里自动发出一次。游客隐藏思考开关、模型切换点了弹注册。

## 可靠性

- 超时：所有新 RPC 走 `authRpc`（5 秒）。
- 并发：额度是先查后发，前端同一时刻只有一轮在发，极端并发最多多出一轮，可接受；名额计数同理略超可接受。认领在事务里 `FOR UPDATE` 锁游客身份，重复认领只生效一次。
- 幂等：`POST /api/auth/guest` 已有会话直接返回；认领后游客会话全部撤销，重放旧 Cookie 得 401。
- 降级：畅聊关闭或游客模型不可用 → `GUEST_CHAT_UNAVAILABLE`，前端请他注册，不扣钱、不落付费。
- 成本上限：每日 600 个游客 × 最多 10 次生成。

## 演进与恢复

- 发布顺序：TEST 迁移 → 生产迁移（只加不删；旧后端照常调用四参数 `issue_email_session`）→ 后端 → 前端（同一 PR，合并即发）。
- 回滚：前后端回退本 PR 即可，游客会话随之失效（旧后端 `read_product_session` 不认识的会话按无效处理 → 401 清 Cookie）。迁移保留不回退；如需回退见 migration 头部说明。
- 停止条件：上线后游客生成出现付费扣费、或已登录用户聊天报错 → 立即回滚前后端。
