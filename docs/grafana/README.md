# 轻量经营与真实首字体验

页面体验和角色扮演工程性能的独立遥测实施见 [工程性能验收](engineering-performance.md)。

## 三端流畅度与按钮交互耗时（2026-12-29）

按三端拆分放入 Grafana 文件夹 **「主要页面耗时」**（`folderUid: fpbtm7`，数据源 `grafanacloud-logs`），顶部互配跳转链接：

| 文件 / UID                                          | 覆盖端与 OS 区分                                                                      |
| --------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `st-fluency-android.json`（`st-fluency-android`）   | Android App 原生壳（`surface="android"`，纳管全部样本含平板 UA）                      |
| `st-fluency-web.json`（`st-fluency-web`）           | Web `stmini.new.tg`（`surface="web"`，默认按 `context_os` 并列区分 Android / iOS）    |
| `st-fluency-telegram.json`（`st-fluency-telegram`） | Telegram Mini App（`surface="telegram"`，默认按 `context_os` 并列区分 Android / iOS） |

**口径与结构**

- **明确排除首开**：页面打开主看 `st_page_navigation`（天然仅 `spa`），兜底看 `st_page_ready{context_navigation_type!="document"}`，终态/卡死同样过滤 `navigation_type!="document"`；不包含 `st_page_launch` 冷启动首开。
- **五大入口折叠结构（防 Loki 限流）**：Row 0 默认展开全站总览与最慢页面/按钮排行；Row 1~5 按当前 5 个底部入口（秘境 `/characters`、对话 `/chats`、小说与影像 `/novels`、创作 `/creation`、我的 `/profile`）及下属 L2/L3 页面与各页按钮折叠下钻；Row 6 为全站切页拆解（`st_page_navigation_breakdown`）、前端 API 耗时（`st_api_total`）与采集健康（`st_telemetry_health`）。
- **按钮点击反馈**：读取 `st_ui_interaction` / `st_ui_interaction_terminal`（`action-tracker.ts` 统一上报，扣除切后台冻结时间），按 `interaction_kind` 分三档：`instant`（≤150ms）、`navigate`（≤300ms）、`async`（≤800ms，>2500ms 记 `stalled`）。原有 `st_roleplay_action` 保留兼容。
- **Web 端线上启用核对**：代码侧已在 `vite.web.config.ts` / `src/web/main.tsx` / `src/web/navigation.ts` 补齐根级初始化、环境变量推导与编程式跳转起点；线上出数前需确认 Vercel `st-miniapp-web` 项目已配置 `NEXT_PUBLIC_GRAFANA_COLLECTOR_URL`，且 Grafana Cloud Faro `st-miniapp` 应用的 CORS Allowed Origins 包含 `https://stmini.new.tg`。
- **回滚**：前端设 `NEXT_PUBLIC_GRAFANA_ENABLED=false` 重新构建即关闭上报；Grafana 删除上述 3 张看板不影响既有看板与业务。

运营入口是 `st-model-overview`（经营核心）；首字与兜底监控在 `st-engineering-roleplay`。`chat-first-token-manual` 只剩迁移指引，原 4 个"已合并"看板和 TextBot 系列已于 2026-11-04 删除。旧表和历史缓存保留，11个旧全历史cron退出。不要再整体启用旧缓存任务。

## 支付｜失败 / pending 与建单耗时（2026-12-14）

`st-payment-ops.json`（uid `st-payment-ops`，生产只读 PG `fg1oltvmm56v4b`）。读 `analytics.payment_order_ops` 与 `analytics.payment_event_latency`（迁移 `20261214_analytics_payment_ops.sql`）。

**用途**：看每天支付提交、成功、正常失败、pending，并带注册来源端 / TG ID / 邮箱，方便分析和回访；同时看建单与支付相关耗时。

**口径**

- **提交次数**：按 `created_at` 落入时间窗的建单行数（每单一计，不把各终态再叠加）。
- **支付成功订单数**：当前 `status = completed`。
- **正常失败订单数**：当前 `status IN (failed, expired)`（含过期未付）。
- **恒等式**：`支付成功 + 正常失败 + pending + creating = 提交次数`；无在途单时即 `成功 + 正常失败 = 提交`。
- **pending**：按订单**当前** `status` 统计；按建单北京日分组时，历史日的 pending 会随完结变少。另有「当前 pending 存量」表不限时间窗。
- **失败用户数**：`status IN (failed, expired)` 的 `count(distinct user_id)`。
- **来源端**：`app_core.users.origin_surface`（注册来源，跨端登录不覆盖）。
- **联系方式**：`tg_id`；邮箱经 `email_identities → auth.users.email`。仅运维反馈用，勿外传。
- **建单耗时**：
  - 本地预占单：`order_creation.duration_ms`（2026-12-14 起写入；历史为空）。
  - 上游网关：`gateway_create_ms`（已有 `ops.payment_events.gateway_create`）。
- **支付完成耗时**：`pay_latency_ms = paid_at − created_at`（仅 completed）。
- **pending 滞留**：看板用 `now() − created_at`。
- **查单/对账耗时**：`payment_event_latency` 中 `payment_query` / `fast_reconcile` / `expiry_reconcile`。

**发布**：TEST → 生产执行迁移 → Grafana 导入本 JSON（数据源绑定现有生产只读 PG）。回滚：看板先下线，再 `DROP VIEW analytics.payment_order_ops, analytics.payment_event_latency`。

## 聊天｜01 成功率与首发失败（2026-11-24）· 聊天｜02 兜底成功率与失败原因（2026-11-26）

`st-chat-success.json`（uid `st-chat-success`，Prometheus `grafanacloud-prom`）。按模型的视图（视图 1、视图 2/3、按小时总览、每模型小图）都按「栏目 · 平台 · 模型」分行，同一模型在付费和畅聊都在架时（如 Surplus deepseek-v4.1-flash-1017，2026-11-27 起）分两行；栏目值在查询里改名为 付费 / 畅聊，「模型」变量的取值带原始 lane 供小图选择器用。数据是后端每轮聊天结束时上报的 `st_chat_turns_total{platform, model, lane, outcome, primary_outcome, rescue, reason}`，口径实现在 `packages/backend/src/features/generation/turn-outcome.ts`，不经 Supabase，没有 2026-11-24 发布前的历史。

- 用户失败（`outcome`）：首发 + 首字兜底 + 出字后重写之后，用户最终仍是报错 / 中断 / 拒答 / 超时。
- 首发失败（`primary_outcome`）：报错＝出字前失败（含由兜底交付）；中断＝出字后卡住、流内错误、断开、被截断；拒答＝正文开头命中运营词池（`chat_recovery_config`，开关关着也判）或供应商内容过滤；超时＝首字兜底真正替它交付，或谁都没出字。
- 首发拒答的原因（`reason`，首发没拒答为 none）：`minor`＝模型在拒答文字里自己提到未成年、低龄或学生身份；`other`＝其余文字拒答，包括没说原因的；`content_filter`＝供应商内容过滤，Surplus 只回传这一个词、看不到原因，所以单列不猜。`minor` 是下限。规则在 `refusal-kind.ts`，只认拒答原文：看用户输入几乎都漏，看角色卡会把大量无关轮次算进来。命中词池时用户那边立刻掐断重写，后台最多再旁听 3 秒 / 300 字用来判断原因，原文不落库、不进日志。词池没认出来的未成年拒答也记成拒答（用户结果和首发结果一起改）；这些句式不要加进词池，加了会被换模型重写。
- 余额/VIP 拒绝、用户停止不计。`rescue`：none / fallback（首字兜底交付）/ rewrite（出字后重写成功）。
- 只看在架模型（2026-11-26）：后端每次导出（15 秒）上报 `st_chat_model_listed{platform, model, lane}=1`，名单 = 模型目录里启用的（lane=chat）+ 畅聊快照在架的（lane=free_zone，上游按 `freeModelUpstream`），实现在 `features/generation/listed-chat-models.ts`，标签与 `st_chat_turns_total` 同走 `identity()`。看板每个计数子式（含「模型」变量）在聚合前 `and on (platform, model, lane) (… @ end())`，按时间范围终点那一刻的名单过滤；下架模型的历史不再显示。名单指标 2026-11-26 发版后才有，时间范围终点早于发版时看板为空。后端没上报名单（进程刚起、遥测关闭）时整张看板为空，属预期。
- 计数用「区间末值 − 区间起点值（区间内新出现的组合按 0）」，不用 `increase`：每个标签组合第一次出现时起始值已是 1，`increase` 会丢这一条，发版后标签带新版本号也会重新出现，少见的失败类型会被系统性少算。
- 布局：大盘卡片与走势；视图 1 每个模型的用户失败率 + 救回表；视图 2（横条，`失败类型` 下拉）与视图 3（明细表，调用数 + 四类 + 总失败率）同一行。其下一行按小时看：首发失败率热力表（总览，平台 · 模型 × 小时），下面每个平台 · 模型一张小图（按「模型」变量重复，3 个一行）：每小时首发失败率按四类堆叠，柱高 = 当小时总失败率，红虚线 10%，纵轴固定 0–60% 便于横比（小图太矮时自动刻度会撑到 100%），悬停另显示总失败率和调用数。都跟随「失败类型」「栏目」；「模型」可多选，只决定出哪些小图。「模型」变量用 `query_result` + 正则取值，值是可直接拼进选择器的 `model="…",platform="…"`（依赖 Prometheus 返回标签按字母序），全部 = `platform=~".+"`。按小时的桶用 `offset -$__interval` 往后取，格子画在哪个整点就是那一小时的数，最右一格是当前未满的一小时。
- 兜底模型（2026-11-26）：后端另报 `st_chat_fallbacks_total{platform, model, lane, kind, trigger, outcome, reason}`，platform/model 是**兜底那一路**（付费 lane=chat 走模型目录兜底，畅聊 lane=free*zone 走 `free_zone_config.fallback`）。只记兜底真正决定用户结果的调用：首字兜底（kind=first_token）只在首发没交付时记，兜底发出后首发先出字（没用上）不记；出字后重写（kind=rewrite）每次真正发出都记。trigger：首字兜底 primary_timeout / primary_error，重写 interrupted / refused。outcome 同四类 + success；reason：报错为 `http*<4xx 原码>`/`http_5xx`/`network`/`stream_error`（200 后流内报错）/ `content_filter`/`length`/`empty`/`delivery_failed`，中断为流结束方式（stalled / stream_error / disconnected / provider_error / length / output_cap），超时 `first_token_deadline`，拒答 `content_filter`/`refusal_words`，成功 `none`。兜底成功率 = success ÷ 全部记录。口径实现 `turn-outcome.ts`的`classifyFallbacks`，没有发版前的历史。不按在架名单过滤（兜底模型不在候选/目录名单里）。看板独立一页 `st-chat-fallback.json`（uid `st-chat-fallback`，「聊天｜02 兜底成功率与失败原因」，2026-11-26 从 01 拆出）：付费 / 畅聊 × 首字兜底 / 出字后重写 4 张成功率卡片（带次数）、兜底明细表（栏目 · 种类 · 启动原因 · 兜底模型：次数 / 成功率 / 失败次数）、付费与畅聊各一张失败原因表（种类 · 失败类型 · 原因：次数 / 占同种兜底比例）、近 1 小时滚动成功率走势。两页顶部互有跳转链接，本页标题改为「聊天｜01 成功率与首发失败」。

## 创作｜润色成功率与失败原因（2026-12-15）

`st-creator-polish.json`（uid `st-creator-polish`，文件夹「正文对话模型情况」）。后端指标 `st_creator_polish_turns_total{kind, platform, model, outcome, reason, rescue}`（每次润色一条，platform/model 是首发）与 `st_creator_polish_calls_total{kind, role, trigger, platform, model, outcome, reason}`（首发 / 兜底 / 重写每一路一条，platform/model 是这一路），实现在 `packages/backend/src/features/generation/tasks/creator-polish-outcome.ts`；前端部分读 Faro 已有的 `st_creator_polish_full`（Loki）。

- 按模块分区：两个后端指标都带 `kind`（`opening` 开场白 / `background` 背景），前端记录带 `target`（2026-12-15 起放行，之前的分不开）。状态栏是 `kind=status_bar`。看板每个模块一组面板，不出合计。
- 状态栏（建卡页）：实现在 `creator-status-bar-outcome.ts`，玩家工具箱与运营批量不计。不是流式，没有首字窗口：`role=primary` 是首发、`fallback` 是首发失败后直接换的兜底，各一次，每次最多 120 秒（2026-12-17 起；之前首发失败会先用同一个模型重试一次，历史数据里是 `role=retry`）；多一类失败 `invalid`（`not_json` 不是合法 JSON，`schema` 结构不符，`rules` 没通过状态栏规则校验；具体是哪几条只进 Railway 日志 `creator_status_bar.ai.finished` 的 `primaryIssues` / `fallbackIssues`，不进指标）。首发成功率只算第 1 次。「实际看到的」读 `st_http_server_requests_total` 里 `/api/creator/status-bar/*` 的 4xx / 5xx。等待时长是 `st_creator_polish_duration{kind="status_bar"}`，每次调用的模型、结局与耗时在 Railway `creator_status_bar.ai.finished`。
- 失败四类与对话同口径：报错（出字前失败）/ 中断（出字后没写完，含截断，`reason=length`）/ 拒答（词池命中或供应商内容过滤）/ 超时（首发 8 秒、兜底 15 秒没出字，或撞 180 秒总时限 `total_deadline`）。竞速前就失败（读预设、没配 key）只记 turns，`reason=setup_failed`。
- 两个用户失败率并列：后端分不清用户停止和掉线，两种都不计，限流（4xx）也不经过润色，所以「模型原因」偏低；前端「实际看到的」=（error + timeout）÷ 非 aborted，包含全部，但有少量用户上报不到。
- 起了兜底但首发先出字的，那次兜底不计。与对话不同：用户中途离开前首发已有结局的，首发那一条照记。
- 拒答按 `reason` 分三种，互斥，加起来就是 `outcome="refused"`：`refusal_minor`（模型的拒答原话明确提到未成年、低龄或学生身份）、`refusal_words`（其余文字拒答，含没说原因的）、`content_filter`（供应商拦截、不给原因，不猜是否涉及未成年）。只有背景润色分 `refusal_minor`；开场白首发 Grok 只有供应商拦截，没有原话可判。不按用户草稿的关键词判：正常写完的草稿里也常有年龄、校园词。Google 的 403 内容拦截不在拒答里，出字前记报错、出字后记中断。
- 为了判原话，背景润色命中词池后会在后台再读一段（最多 200 字或 3 秒），兜底照样立刻启动。拒答命中的词、原话（最多 200 字）和分类只进 Railway 日志 `creator.polish.finished`（`primaryRefusalKeyword` / `primaryRefusalOpening` / `primaryRefusedMinor`，兜底同名换前缀），不进指标；开场白命中即掐断，原话会很短。
- 计数公式用 `increase(… anchored)` + 新序列首值，进程重启不会少算。走势是 24 小时滚动比例，润色每天只有一两百次，按小时看没有意义。
- 背景首发分桶实验（2026-12-18 起）：背景润色每次随机 1:1 分两个首发模型，兜底相同。12-18 起 `x-ai/grok-4.20` 对 `google/gemini-4-argon`，12-21 起 grok 对 `google/gemini-4-hydrogen`，12-23 起 hydrogen 对 `google/gemini-helium`（grok 退出背景，开场白、状态栏仍是 grok）；看新实验时，时间范围从换模型的部署时间起选。hydrogen 关不掉思考：8 秒内开始思考就先不起兜底，正文最迟等 23 秒；grok、helium 是 8 秒内要出正文。背景组的「用户失败率 · 模型原因」「首发成功率」和两张失败原因表按 `model`（首发模型）分开；「实际看到的」按前端标签 `polish_bucket`（hydrogen / helium，旧实验为 grok、argon，来自后端响应头 `X-Creator-Polish-Bucket`）分开，发版前的记录这个标签为空。兜底那一路两桶是同一个模型，兜底成功率不分桶。每一路的 OpenRouter generation id 在 Railway `creator.polish.finished` 的 `primaryGenerationId` / `fallbackGenerationId` / `rewriteGenerationId`，日志里还有 `bucket`。
- 每次成本（2026-12-18 起）：润色每一路调用记进 `ops.llm_calls`（lane `polish_opening` / `polish_background`，同一次润色共用 `task_run_id`，等于日志里的 `runId`），现有补成本任务按 generation id 补实际花费。面板「润色：每次成本」读 `analytics.creator_polish_run_costs`（每次润色一行，Postgres 数据源），按模块 · 首发模型分行；每次成本只算各路都已补齐的润色，约 20 分钟后才有。

## 聊天｜03 每次调用成本（2026-11-27）

`st-chat-cost.json`（uid `st-chat-cost`，生产只读 PG `fg1oltvmm56v4b`）。单位是**一次用户调用**（发一次消息或重新生成，即一条回复），不是一次模型调用。

**口径**

- **成本** = 这一轮全部上游调用之和：首发（含并发其余几路）、竞速落败或被取消的、首字兜底、出字后重写。
- **模型**按用户选的：付费是目录模型，畅聊是候选。
- **平台**是这一轮首发那一路的上游平台（`analytics.chat_turn_costs.platform`，20261127_chat_cost_platform.sql 起），按模型的表和两张走势图都按「平台 · 模型」分开，付费同名模型（如 Surplus 与 OpenRouter 的 1017）不再混在一起；顶部原「平台」筛选实为付费 / 畅聊，已改名「栏目」。
- 金额一律美元；人民币来源按固定汇率 1 美元 = 7.2 元，目前聊天没有人民币来源。
- **畅聊·VIP / 非VIP**（2026-12-14 起，「调用次数」「总成本」两格）：按这一轮发生时用户是不是有效会员拆（`analytics.chat_turn_costs.vip_active`，20261214_chat_turn_costs_vip_active.sql），会员状态由 `billing.vip_purchase_grants` 履约区间并上 `billing.vip_memberships` 还原，回填了最近 30 天；找不到用户的极少数轮次算非VIP，两者相加等于畅聊。用来看非会员每日上限（畅聊候选的「非VIP每天上限」）的成本效果。

**数据来源**

- 读 `analytics.chat_turn_costs`（每轮一行），由 `analytics.refresh_chat_costs` 从 `analytics.llm_call_costs` 物化。
- 刷新：pg_cron `chat_costs_recent_15m` 每 15 分钟刷最近 26 小时，`chat_costs_week_daily` 北京 04:23 刷最近 8 天。
- 迁移 `20261127_chat_cost_rollups.sql` → `20261127_chat_cost_drop_prices.sql`，任务 `11-27-chat-call-cost`。直接查视图 14 天会超过 15 秒语句上限，所以物化。
- 历史从北京 11-20 起。

**面板**

- 第一行：调用次数、总成本、每千次调用成本、成本已知的模型调用占比，都按付费 / 畅聊拆开；另有最近刷新时间。
- 模型明细：次数、总成本、每千次、单次 p50/p90、每次几路模型调用、成本结构（首发交付 / 首发落败与取消 / 首字兜底 / 出字后重写）、成本未知的模型调用数。
- 每千次调用成本走势：付费、畅聊各一张，桶默认 1 小时。
- 成本结构按北京日界堆叠。
- 不看上游模型的单价（用户 11-27：模型标价参考性不大，成本取决于兜底率、缓存命中等，只看业务调用维度）。上线当天的两张「上游单价」图与 `analytics.chat_model_prices_hourly` 已删。

**注意**

- 最近 30 分钟不显示（成本约 10–30 分钟补齐；用户 11-27 定：不求马上补齐，最终补齐就行）。每天北京 04:23 全量刷最近 8 天，接住补成本任务 7 天窗口内晚到的成本。
- 被取消的 Surplus 调用即使按请求号查，也几乎查不到计费记录（近 3 天 1893 次里 5 次），多半没有收费，看板计入「补不到」。
- 待补、补不到不当成本凑数，只计数。补不到的多是被取消、超时的调用。出字前被上游 4xx 拒绝的（如 Surplus 404 派不出单）不收费，算成本已知 0，状态码取自 `ops.llm_calls.http_status`。
- 2026-11-27 起 Surplus 重写按 `x-request-id` 也能补到成本；之前完成的 Surplus 重写成本全缺，畅聊重写那一块偏低。

## 状态栏与记忆栏质量漏斗（2026-11-24）

`st-panel-quality.json`（uid `st-panel-quality`，Prometheus `grafanacloud-prom`）。数据是后端每次调状态/记忆模型、每次更新结束时上报的 `st_panel_attempts_total`、`st_panel_updates_total`、`st_status_items_total`，归因实现在 `packages/backend/src/features/status-bar/panel-quality.ts`，没有发布前的历史（补算基线见任务 `11-24-panel-quality-monitor` 的 design.md §7）。

- 看板按两个阶段排，状态栏与记忆栏各自一套：总览（整体成功率、样本量、每小时结果分解）→ 第一阶段（能不能从模型拿到原材料：整体不可用率、首发不可用率、兜底不可用率，按错误码的原因占比与明细）→ 第二阶段（拿到原材料到最终展示）。
- 状态栏整体成功率 = 完美更新 ÷ 全部更新；完美 = 落库且每一项本次写对、面板按样式组件显示。沿用旧值算失败，"暂无"不算失败、单列。记忆栏整体成功率 =（记下 + 没进展）÷ 全部检查。
- 第二阶段四步的分母都是全部更新（检查）次数，`整体成功率 + 第一阶段整体不可用率 + 四步 = 100%`。状态栏四步：① 认不出是状态栏 ② 和模板对不上（有项沿用）③ 写库失败 ④ 显示错位；记忆栏四步：① JSON 解析失败 ② 内容检查不过（含合并超限）③ 写库报错 ④ 写库冲突。每次只归一个原因（模型 > 格式 > 写库 > 对账 > 显示），跨首发 / 兜底按走得最远的一层归因。
- 记忆栏降级（2026-11-26）：首发 / 兜底输出只是长度或漏写的问题时不再重试，部分更新、不过的沿用旧项（压短项沿用原文、前情概要沿用旧概要并丢掉最老一条远档记录、新记录截到上限内最后一个完整句子）；老会话第一次并入旧记忆区写不出概要不能降级，仍算内容检查不过。降级算「记下」，埋点是 `st_panel_attempts_total{stage="ok", problem!="none"}`（problem 为被降级的项），看板「降级率」「降级明细」读它；因此 ② 内容检查不过、兜底使用率会随之下降，真正的质量信号看降级率。实现见 `shared/src/memory-bar/apply.ts`。
- 各步下方的明细按尝试统计（首发、兜底分开），包含被兜底救回的问题，用来指导提示词和规则修改。
- 触发层（2026-11-25）：`st_panel_triggers_total{panel, outcome}`，回复成功后自动更新的判断结果（not_due / not_applicable / started / busy / aborted / check_failed）。应触发未触发率 =（撞上进行中 + 没跑到模型 + 判断时读库失败 + 进程重启丢失）÷ 应触发次数；进程重启丢失 = started − 有结果的自动更新。只统计自动触发，不受「触发」筛选影响；这部分不进入两个阶段的统计。
- 模型错误码（2026-11-25 起）：原来的 incomplete 细分为 truncated 截断、content_filtered 被内容审核拦截、stream_interrupted 流中断、stream_error 上游中途报错、missing_done 结束了但没收到结束标记、unfinished_other 其他；归类规则见 `features/generation/status-bar-model.ts` 的 `unfinishedCode`。`*.primary.failed` 日志另带 finish_reason / native_finish_reason / stream_error 原始值用于核对。
- 计数沿用本目录"区间末值 − 区间起点值"的写法，不用 `increase`。不做告警。

### 成本与收入（2026-11-26）

同一页面顶部一节（面板 id 70–80），数据源是生产只读 PG `fg1oltvmm56v4b`，读 `analytics.panel_call_costs` 与 `analytics.panel_refresh_revenue`（迁移 `20261126_panel_llm_calls.sql`，任务 `11-26-panel-cost-revenue`）。时间窗写在标题里、SQL 按北京日界取（`timeFrom: 14d` 只管横轴），不跟页面右上角的时间范围。

- 成本：状态栏 / 记忆栏每次模型调用都在 `ops.llm_calls` 记一行（`lane = status_bar | memory_bar`，`panel_trigger = auto | manual`，首发 / 兜底、报错 / 超时 / 返回后被丢弃的都记），由 `call-costs` 任务每 10 分钟补成本（OpenRouter 按 generation id、Surplus 按请求号），约 10–30 分钟到位。待补、缺失（`unavailable`）不当 0，单独计数。缺失基本是 4 秒首字超时被掐掉、还没拿到 Surplus 请求号的首发（上线首日约占面板调用 15%，按同模型平均花费估算约占成本 4%，偏高估）；「成本补齐率（按金额）」= 已补到成本 ÷（已补到 + 缺失按同面板 · 供应商 · 模型平均花费估算），只看 30 分钟前发出的调用，绿线 95%。建卡「AI 帮写状态栏」与会话长期记忆压缩不计入。
- 收入：`billing.usage_charges` 里 `kind = 'status_refresh'` 且 charged 的星尘（含专项），不折算现金；余额不足（failed）只计次数。
- 「每 1 美元成本换回星尘」= 星尘收入 ÷ 全部面板成本（含自动更新）；「每次收费成本」= 手动触发调用的成本 ÷ 收费次数。
- 每天成本（堆叠柱）与每天星尘收入分两张图上下对齐，不做双纵轴。
- 2026-11-26 发布前没有成本数据，表里成本列为空；面板行 `chat_history_id` 为空，不进经营核心与每轮成本视图。
- 线上曾在 UI 里改过本页（面板比本文件多），新增这一节时线上用补丁插入，本文件同样插入；两边其余部分的差异未对齐。

## 口径与开销

- 请求按每条生成history记录计，包含重试/重新生成；不是筛掉旧revision后的故事轮数。余额拒绝不计。
- 用户是当日发起聊天的不同用户；全局单独COUNT DISTINCT，不能把型号人数或每日人数相加当作周期独立用户。
- 成本只展示已记录美元成本（计费真实成本优先，再按已保存供应商标量补充）。缺报不填0，真实0计已记录；未交付的其他上游尝试可能另有成本，因而是下界。原始样本与记录率并列，不自动按小样本排名。
- 星尘取已终态扣费记录，充值实收取completed支付订单的paid_at/amount_cents。不同币种与确认时点不直接计算毛利。
- 一个聚合缓存，明确overall与model两种grain，保存近14天；默认看7个自然日。每30分钟只重算今天/昨天，先按created_at日范围过滤，再关联唯一charge/provider键；不扫描全历史账本或用户生命周期。极晚回报和更旧时段不自动重算，需明确目的后单日补算。
- cron每条SQL执行最多5秒、锁1秒、禁并行；事务advisory锁防止竞争。任何异常回滚保留上一份快照，刷新时间与记录率对用户可见。旧日报冻结、新表未采集的日期不补0。

## 交付与恢复

源：`20261026_grafana_light_core.sql`、本目录JSON。JSON数据源`${DS_POSTGRES}`发布时绑定现有生产只读数据源`fg1oltvmm56v4b`。

真实本地PG测试：`bash scripts/test-grafana-light-core-local.sh`（迁移已在生产执行，脚本 2026-11-30 删除，需要时按 Git 历史取回）。验证聚合、北京日界、原型号、缺报/0、支付和星尘分离、失败原子性、权限和同批SQL超时。

TEST与生产依次通过Database Migration workflow执行单文件。迁移只建轻量对象并退出旧job，不做全历史回填，新job首次关闭。以调用方5秒上限逐天引导近14天，生产当天必须通过实测后才能启用`grafana_core_recent_30m`。缓存和看板读取验证后发布。旧看板/cron定义保存在本次执行环境`/private/tmp/*-before-light.json`与`st-grafana-legacy-cron-backup.json`，不包含密钥/业务行。

恢复：关闭新cron即可停止维护，原始业务/钱包/历史对象不变；旧重查询不能因为恢复旧面板而自动重新启用。上线记录见Trellis任务10-26-grafana-light-core，不以源码声明代替远端验收。

数据源连接池每个Grafana实例最多1条连接、闲置连接0条、连接生命期60秒，沿用数据库角色3条连接上限；先排队而非通过扩容连接制造压力。页面验收需确认没有连接超限，SQL成功并不等于所有面板渲染成功。金额和含英文的列名使用明确别名，人民币使用显式¥前缀，避免单位回退为内部名称。

## 首字交付 v4（2026-10-28 修复候选）

`chat-first-token.json` 默认 `client_committed_v4`：点击到首个正文/已开启思考 token 进入 React 已提交消息界面，不检查滚动位置或像素，不称为实际阅读。网络接收时间只用于排查；收到但截止前未提交仍是超时。每轮首份终态固定，迟到恢复不改写成功分布，成功样本严格早于该轮总上限。

前台超时率分母为已知结果（成功交付、时间截断、其他上游错误）；离页/后台、手动停止、缺报单列。新客户端在请求受理时声明版本，沿用既有请求 INSERT 写入 measurement_method，缺报也计在 v4 请求总量中。历史 v1/v2/v3 保持旧数据和定义，用版本选择器独立查看；v4 的 150 样本门槛不借用历史屏幕观测样本。服务端无首字截断另列，不能代替客户端交付数据。

发布前置：`20261027_recoverable_chat_delivery.sql` 后执行 `20261028_client_committed_first_token.sql`，然后 Backend、Frontend、看板。新迁移只替换既有函数、复用既有字段与权限；无历史回填、新表、索引、cron、连接或客户端轮询。5分钟刷新、现有只读连接限制保持不变。数据库保留 first_token_visible_ms 字段名兼容旧版，其含义由 measurement_method 决定。

本地验证复用 `bash scripts/test-first-token-fallback-local.sh`：PG17 实跑重复迁移、一次终态/回执无UPDATE、早收晚提交免扣并释放预留（2026-11-02 起由服务端交付计费取代，见 first-token-fallback.md）、离页与主动停止计费、历史隔离、缺报统计及全部导出看板SQL。仓库修改不代表远端已发布；回退应用/旧版本筛选即可，保留已写v4事实，数据库问题使用forward-fix。

## 首发与兜底竞争策略（2026-10-28）

客户端观测继续使用v4。默认首发派发4秒无首字启动兜底，首发继续，两路共享原10秒总截止；先出有效首字者负责交付，败方立即停止。“首发等待”保留旧列名，现表示启动兜底阈值；“兜底预留时间”对应原 `fallback_timeout_ms`，默认2000ms只用于前置过慢时提前启动兜底，不再是兜底自身的2秒硬时限。

本次只调整看板文案、列名与单位匹配，不改变现有查询逻辑/数量、时间窗、5分钟刷新或只读连接限制。兜底触发率仍统计所有已启动兜底的请求，即使首发最终获胜；实际替代看“已交付样本中兜底占比”，不把两者混用。并发尝试的耗时不相加，业务总耗时仍取同一客户端请求的交付记录。

以实际生产上线时刻分开观察前后窗口。上线前 `fallback_timeout_ms` 仍是旧兜底硬时限，不能因字段值相同而与新预留策略合组；不重算历史、不升级测量版本。败方已收到的诊断片段仅在受控业务存储保留，不加入Grafana视图或指标列权限。源文件完成不代表在线版本已发布。
