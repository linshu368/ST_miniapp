# 设计：各板块使用时长

## 1. 复用调研

| 检索对象                                                                                                       | 结论                                                                                                   |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| Faro（`frontend/src/lib/perf/grafana.ts`）                                                                     | `instrumentations: []`、`sessionTracking.enabled=false`，没有页面浏览/会话数据，不能复用，也补不出历史 |
| PostHog                                                                                                        | 11-04 整套删除（`11-04-complexity-p2-telemetry-cleanup`），用户确认不重新接                            |
| `/api/telemetry/drama-timing`（`backend/src/routes/telemetry.ts`）                                             | 复用同一路由文件、`requireTelegramAuth`、进程内每用户/全局上报窗口限流写法                             |
| `frontend/src/lib/api/telemetry.ts` `uploadDramaTiming`                                                        | 复用写法：shared schema 校验、`apiClient` + `queuePriority: 'background'` + `keepalive` + 明确超时     |
| `app/deferred-entry-effects.tsx`                                                                               | 挂载点：入口后台阶段之后才渲染的可选后台 effects，所有路由共用                                         |
| `components/nav/bottom-nav-shell.tsx` `isCreationRoute`                                                        | 板块划分参考底部导航五个主路由；映射写在新 hook 里（纯函数，可测）                                     |
| `lib/user.ts` `getOrCreateDbUser`                                                                              | 取 `app_core.users.id`（带进程缓存），不新增查询                                                       |
| `ops.chat_prompt_snapshots` + `experience.record_chat_prompt_snapshot` + `ops.cleanup_*` + pg_cron（20261123） | 复用"ops 表 + SECURITY DEFINER 写入 RPC（只授 service_role）+ 保留期清理函数 + pg_cron"整套写法        |
| `analytics.experiment_user_outcomes` 等                                                                        | 复用"analytics 视图 + 授 `first_token_metrics_reader`"让 Grafana 只读                                  |
| ui-tests `fixtures/server.ts`                                                                                  | 在已有 `/api/telemetry/*` 分支旁补一条，避免预览返回 501                                               |

## 2. 数据落位（CONTRACT §3.2）

### `ops.usage_time_observations`（O 观测）

- 含义：某用户在某个 2 小时格（北京偶数点对齐，UTC 偶数点即北京偶数点）里在某个板块的有效使用秒数。
- 列：`user_id uuid`（软引用 `app_core.users.id`，不建外键）、`bucket_start timestamptz`、`area text`、`seconds integer`（0–7200）、`updated_at`；主键 `(user_id, bucket_start, area)`；索引 `bucket_start`。
- 权威写入：`rpc:app_core.record_usage_time`（后端 `UsageTimeRepository` 经 PostgREST 调用）。读者：`analytics.usage_time_buckets` 视图（Grafana）。产品请求路径不读。
- 保留 400 天（看跨季度趋势）；`ops.cleanup_usage_time_observations` + 生产 pg_cron `usage_time_observations_retention` 每天北京 04:37 清理。
- 体量：老用户约 100 多人/天，每人每天约 3–6 格 × 1–3 板块，全体每天约 2–5 千行；一年约 200 万行以内。
- 已有表是否维护同一事实：没有（查过 `ops`、`analytics`、`experience.user_chat_stats`、`traffic.*`）。
- area 用格式约束 `^[a-z][a-z_]{0,31}$`，不写死枚举：加板块只改 shared + 前端映射，不用迁移；看板中文名在视图里映射，未知 id 原样显示。

### `app_core.record_usage_time(p_user_id uuid, p_items jsonb)`

- SECURITY DEFINER，`search_path = pg_catalog`，只授 `service_role`（ops 不暴露给 PostgREST，沿用 record_chat_prompt_snapshot 写法；放 app_core 因为时长是用户级、跨板块的事实）。
- 校验：数组 1–16 项；area 格式；seconds 整数 1–900；同一请求 area 不重复。
- 格：`date_bin('2 hours', now(), '2000-01-01 00:00:00+00')`；按服务端收到时间归格（前端每分钟报一次，跨格误差 ≤ 1 分钟）。
- 写：`INSERT … ON CONFLICT DO UPDATE SET seconds = least(seconds + excluded.seconds, 7200)`，行锁内原子累加，并发安全。

### `analytics.usage_time_buckets`（D 视图）

- 每行 = 用户 × 2 小时格 × 板块：`bucket_start`、`day`（北京日期）、`user_id`、`area`、`area_label`、`seconds`、`user_created_at`、`first_paid_at`（`billing.payment_orders` 中 `status='completed' AND paid_at IS NOT NULL` 的最早 `paid_at`，星尘和 VIP 订单都算；12-03 生产：completed 订单全部带 paid_at，星尘 149 人、VIP 57 人）。
- 人群判定放看板 SQL（定义要能随时改、对历史整体重算），只看老用户两层（用户 12-03；新用户另有视图、内部号不处理）：
  - 老用户：`day - user_created_at::date >= 14` 且该日往前 7 天（含当天）有使用的天数 ≥ 2；
  - 付费老用户：老用户且 `first_paid_at < 该日次日 0 点`。
- 授 `service_role`、`first_token_metrics_reader` SELECT。

## 3. 计时规则（前端）

- 每 5 秒走一拍：`dt = min(now - lastTick, 10s)`；页面可见且 `now - lastInteraction ≤ 120s` 才把 dt 记到当前板块。
- 操作：`pointerdown`、`keydown`、`wheel`、`touchstart`、`scroll`（capture、passive，只记时间戳）。回到前台、首次挂载都算一次操作。
- 路由变化：先按旧板块结算一拍再切换。
- 上报：每 60 秒、以及 `visibilitychange→hidden` / `pagehide` 时，把累计到整秒的部分报出去（余数留着）；单项封顶 900 秒。
- 失败不重试、不回填（避免超时后重报造成重复计数；丢失上限约 1 分钟/次）。
- 为什么 2 分钟：读一段回复、看一页小说一般 30–90 秒不点屏；2 分钟能覆盖正常阅读，又把挂机计入控制在 2 分钟以内。所有板块同一规则，占比才可比。

## 4. 板块映射

| area        | 中文       | 路由                         |
| ----------- | ---------- | ---------------------------- |
| chat        | 对话       | `/chat/*`                    |
| chat_list   | 对话列表   | `/chats`                     |
| lobby       | 角色大厅   | `/characters`、`/creators/*` |
| wishes      | 心愿墙     | `/wishes*`                   |
| novel_read  | 小说阅读   | `/novels/{id}/read`          |
| novel_store | 小说书城   | `/novels` 其余               |
| image       | 图片广场   | `/create*`                   |
| creation    | 角色卡创作 | `/creation*`                 |
| recharge    | 充值与 VIP | `/profile/recharge*`、`/vip` |
| profile     | 我的       | `/profile*` 其余             |
| other       | 其他       | 其余（含已下线的 `/dramas`） |

## 5. 噪音处理（看板）

用户 12-03：老用户约 100 多人/天，看板用来决定往哪里发力，要防止极端用户误导。

- 主图"每人一票"：每人先算自己的板块占比，再对人平均（一人一权重）。
- "主要用途"人数：每人时间最多的板块。
- 渗透率 + 使用者每日时长中位数（不用平均数）。
- 总时长占比作对照：每人每天封顶 4 小时后再加总。
- 区间占比 < 5% 的板块并入"其他"。
- 2 小时时间轴同时显示该格人数；一天中各时段热力图；占比趋势 7 天滑动。
- 内部/测试账号：用户 12-03 明确不处理。
- 粒度：用户 12-03 交由 Claude 定。存 2 小时一格；约 100 多名老用户时单个 2 小时格只有十几人，所以判断用按天（7 天滑动）的图，2 小时图用来看时段习惯并标人数。

## 6. 可靠性

- 超时：前端上报 5 秒；后端 RPC `AbortSignal.timeout(3000)`。
- 重试：无（非关键观测，重试有重复计数风险）。
- 幂等：无请求级幂等键；累加不是幂等的，靠"不重试"避免重复，代价是偶发少记。
- 并发：同用户多标签页/多请求各自累加，主键行锁保证不丢更新；同格上限 7200 秒兜住异常重复。
- 限流：进程内每用户每分钟 ≤ 10 次、全局每分钟 ≤ 3000 次，超限 429。
- 降级：DB 失败 → 记 warn、返回 503，前端吞掉；产品功能不受影响。
- 容量：峰值并发在线约百人 → 写入约每秒 1–2 次，单行 upsert。

## 7. 拒绝的方案

- 存 Prometheus/Loki：做不了按人统计和与注册/付费关联，口径不能事后重算（已与用户确认）。
- 前端本地持久化未发送秒数、请求级幂等键：增加状态源，收益只是少丢 1 分钟级数据。
- 实时在线人数：用户明确不需要。

## 8. 发布与回滚

- 顺序：迁移 TEST → 生产 → 后端+前端随一个 PR 发布（RPC 先于后端存在）。
- 旧数据：无。
- 停止条件：上报接口错误率 > 5% 或 P95 > 1s，或 DB 写入异常 → 前端关闭上报（回滚前端）。
- 回滚：回滚前端即停止上报；后端路由保留无害。数据库：`SELECT cron.unschedule('usage_time_observations_retention'); DROP VIEW analytics.usage_time_buckets; DROP FUNCTION app_core.record_usage_time(uuid, jsonb); DROP FUNCTION ops.cleanup_usage_time_observations(interval, integer, integer); DROP TABLE ops.usage_time_observations;`
