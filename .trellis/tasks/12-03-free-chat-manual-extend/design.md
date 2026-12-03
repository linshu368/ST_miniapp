# 设计

## 复用调研

- `features/free-zone/access.ts`：`freeZoneCoveredUntil` 已能算「此刻起畅聊连续开放到哪」，进群发奖在用；`coveredUntil` 工具；时段结构 `Segment`。扩展出 `manual` 段即可。
- `features/community/free-chat.ts`：同样的「读事实 → 算起点 → 落库」流程，照搬。
- 运营接口：`routes/admin-free-zone.ts`（`authorizeAdminOperator`）+ `admin-client/freeZoneApi.ts` + `admin-cli/commands/free-zone.ts` + `coverage.ts` + README，照 `pin` 的写法。
- 不复用 `community_reward_claims`：只有进群的人才有行，且一人一行，不能表达多次延长与来源。

## 方案

- 新表 `features.free_chat_grants`（坐标：features × E 实体/S 状态；权威写入：后端 `features/free-zone/manual-extend.ts`，经 service_role 的 RPC；保留：永久，行数极小）。列：`id uuid pk`、`user_id uuid not null`（引 app_core.users）、`starts_at`、`ends_at`、`hours int`、`granted_at`、`operator text`、`reason text`。索引 `(user_id, ends_at)`。RLS 开、只给 service_role。
- 函数 `features.grant_free_chat_manual(p_user_id, p_hours, p_extend_from, p_operator, p_reason)`：校验 1–720 小时与用户存在；`starts = greatest(now(), coalesce(p_extend_from, now()))`；写一行；返回起止。起点由后端用 `freeZoneCoveredUntil`（含已有手动段）算好传入，和进群发奖一致。
- access 判定：facts 加 `manualFreeChat: TimeWindow[]`（读该用户 `ends_at > now() - 7 天` 的行，limit 20）；`personalSegments` 加 `via='manual'` 段；`FREE_ZONE_ACCESS_VIA` 加 `manual`；`inFreeGrant` 含它；刚结束原因加 `manual`（不弹 VIP 专用场景，归到 `community_ended` 同类的「个人福利结束」，不新增弹窗文案）。进群发奖和开通礼的起点计算也把手动段算进 `coveredUntil`。
- 接口 `POST /api/admin/free-zone/extend {user_ref, hours, reason?, dry_run?}`：`user_ref` 是 UUID 或 Telegram ID（`app_core.users.tg_id`）；`dry_run` 只返回当前到期与延长后到期；返回用户 UUID、前后到期时间。
- CLI：`free-zone extend`，写命令走 `ctx.confirm`，预览同 dry_run。

## 可靠性

- 读失败（用户/会员/已有畅聊）→ 500，不落库。写入单语句 RPC，原子；每次调用都新增一行，不做幂等（避免把「再加 2 天」吞掉）；CLI 确认步骤防误触。
- 并发：同一用户并发延长可能起点相同导致重叠（浪费而不错）；运营单人手动操作，不加锁，文档注明。
- 超时：RPC 与点查 5 秒。

## 发布顺序与恢复

- 迁移（建表+函数）→ TEST → 生产 → 后端 → CLI 使用。旧后端不认识新表，无影响。回滚：停用命令；表可保留，判定里 `manual` 段读不到时忽略。
- 拒绝的过度设计：通用「权益发放」框架、网页入口、撤销命令（需要时手工改行）。
