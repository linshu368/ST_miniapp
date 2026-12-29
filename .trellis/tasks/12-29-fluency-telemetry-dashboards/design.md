# 技术设计：三端流畅度埋点补齐、Web上报修复与Grafana三看板

## 1. 复用调研（禁止另起炉灶）

| 现有模块 / 文件                                                                       | 能力                                                                                                                     | 本次决策                 | 理由                                                                                                                       |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `packages/frontend/src/lib/perf/grafana.ts`                                           | 有界队列（128）+ `afterFirstScreen` 延后加载 Faro SDK + 严格 `beforeSend` 白名单 + 3s 单次发送                           | **直接复用**             | 已在线上稳定承载 TG 与 Android App 日均数万条日志，隔离了 CORS 与队列溢出的业务风险                                        |
| `packages/frontend/src/lib/perf/grafana-schema.ts`                                    | 有限测量/事件名与枚举白名单（`MEASUREMENTS`, `EVENTS`, `ENUMS`）                                                         | **最小扩展**             | 增加 `ui.interaction` / `ui.interaction_terminal` 及 `interaction_kind`、`action` 有限白名单                               |
| `packages/frontend/src/lib/perf/action-tracker.ts`                                    | 前台可见时钟（自动扣除切后台冻结时长）、2.5s 卡顿看门狗、`startAction` / `startPendingAction` / `feedbackAfterPaint`     | **直接扩展**             | 复用已验证的切后台冻结扣除逻辑，支持传入 `route` 与 `interactionKind`，统一镜像到 Loki                                     |
| `packages/frontend/src/lib/perf/page-tracker.ts` & `page-navigation-breakdown.ts`     | `markPageNavigationStart`、`usePageReady`、`st_page_navigation`、`navigation_to_mount_ms` / `mount_to_ready_ms`          | **最小扩展**             | 放开 `page-navigation-breakdown` 到全部已登记页面；增加当前活跃 route 读取 helper 供 `action-tracker` 自动获取当前页面模板 |
| `packages/frontend/src/lib/perf/env-tags.ts`                                          | 统一输出 `surface`（`android`/`web`/`telegram`）、`os`（`android`/`ios`/`desktop`/`unknown`）、`tg_platform`、`net_type` | **直接复用**             | 已经通过 `detectRuntimeClientSurface()` 统一三端标识，无需新增维度采集                                                     |
| `packages/frontend/src/web/navigation.ts` & `src/web/main.tsx` & `vite.web.config.ts` | Web 与 Android App 的 Vite SPA 路由、入口挂载与构建注入                                                                  | **修复缺口**             | 补 `markPageNavigationStart`、根级初始化遥测、完善 `NEXT_PUBLIC_GRAFANA_*` 推导                                            |
| `docs/grafana/st-five-route-navigation-ready.json` & `st-engineering-pages.json`      | 既有 Loki LogQL 写法、变量模板与防幸存者偏差口径                                                                         | **复用口径，独立新看板** | 保留旧看板不动；新建 3 张按端拆分的流畅度看板放入「主要页面耗时」目录                                                      |

## 2. 核心设计细节

### 2.1 Web 端上报修复（为什么线上 Web 当前为 0 及修复方案）

1. **入口初始化位置**（`packages/frontend/src/web/main.tsx`）：
   - 现状：`initializeEngineeringTelemetry()` 写在 `<BusinessEffects />` 内，挂载于 `<ProductAuthGate>` 子树中；若鉴权门禁挂起或路由在登录页，初始化时机晚于预期。
   - 修复：在 `App()` 顶层 `useEffect` 中挂载 `afterFirstScreen().then(() => void initializeEngineeringTelemetry())`（与 `providers.tsx` 对齐），确保无论是游客、登录页还是已登录用户，首屏后立即初始化并冲洗启动期缓冲队列。
2. **构建环境变量推导**（`packages/frontend/vite.web.config.ts`）：
   - 现状：仅对 `NEXT_PUBLIC_GRAFANA_RELEASE` 做了回退，未处理 `NEXT_PUBLIC_GRAFANA_ENABLED` / `NEXT_PUBLIC_GRAFANA_ENVIRONMENT`；若 Vercel Web 项目只配置了 `NEXT_PUBLIC_GRAFANA_COLLECTOR_URL` 或未配齐 3 个变量，`grafana.ts` 会静默返回 `null`。
   - 修复：
     - 当存在合法 `NEXT_PUBLIC_GRAFANA_COLLECTOR_URL` 且未显式设置 `NEXT_PUBLIC_GRAFANA_ENABLED="false"` 时，自动推导 `NEXT_PUBLIC_GRAFANA_ENABLED = "true"`（显式 `"false"` 仍可一键关闭回滚）；
     - `NEXT_PUBLIC_GRAFANA_ENVIRONMENT` 未设置时，若 `process.env.VERCEL_ENV === 'production'` 或 `nodeEnv === 'production'` 回退为 `'production'`，否则 `'test'`；
     - `NEXT_PUBLIC_GRAFANA_RELEASE` 在无 SHA/bundle 版本时回退为 `'web-unknown'` / `'android-unknown'`（仅用于兜底不阻断，实际 Vercel / GitHub Actions 都会注入真实 SHA 或 OTA 版本号）。
3. **编程式跳转起点修复**（`packages/frontend/src/web/navigation.ts`）：
   - 在 `navigate(href, replace, options)` 变更 history 之前调用 `markPageNavigationStart(path)`（仅当目标 `path !== window.location.pathname` 且同源时），使 Web 与 Android App 中所有 `router.push(...)` 与 `<Link>` 一样准确记录 `st_page_navigation`。
4. **线上配置核对清单（非代码项，写入 `docs/grafana/README.md`）**：
   - Vercel `st-miniapp-web` 项目：确认 Production 环境变量含 `NEXT_PUBLIC_GRAFANA_COLLECTOR_URL`（与 Mini App / Android 共用同一托管 Faro intake URL）；
   - Grafana Cloud Frontend Observability（`st-miniapp`）：确认 CORS Allowed Origins 包含 `https://stmini.new.tg`。

### 2.2 路由与分段拆解补齐

- `packages/frontend/src/lib/perf/route-template.ts`：
  - 新增 `/chat/:id/test` 到 `ENGINEERING_PAGE_ROUTES`；
  - `page-tracker.ts` 的 `routeOf(pathname)` 补充 `/^\/chat\/[^/]+\/test\/?$/` → `'/chat/:id/test'`，并导出 `getActivePageRoute(): string`（返回当前活动页面的规范化模板，缺失时根据 `window.location.pathname` 归一）。
- `packages/frontend/src/lib/perf/page-navigation-breakdown.ts`：
  - 移除仅限 `['/chat/:id', '/chats']` 的硬编码限制，只要 `WATCHED_PAGES.has(current.route)` 且 `outcome === 'ready'`、`navigationType === 'spa'`，均成对上报 `navigation_to_mount_ms` 与 `mount_to_ready_ms`。

### 2.3 统一按钮点击反馈埋点（`ui.interaction`）

#### 数据契约（`grafana-schema.ts`）

- 新增 Measurement：`ui.interaction`（Loki `type="st_ui_interaction"`，`values.duration_ms` 为扣除切后台后的点击到反馈耗时）
- 新增 Event：`ui.interaction_terminal`（Loki `event_name="st_ui_interaction_terminal"`，终态 `feedback` / `stalled` / `error` / `discarded`）
- 新增 Enum `interaction_kind`：`['instant', 'navigate', 'async']`
- 新增 `source_measurement_version`：`'ui_interaction_v1'`
- 扩展 `ENUMS.action` 白名单（约 50 个稳定语义名，覆盖 5 大入口 L1/L2/L3 核心按钮）：
  - **秘境**：`select_character`, `lobby_open_detail`, `lobby_filter_change`, `lobby_search`, `character_favorite`, `creator_select_character`, `wish_filter_change`, `wish_upvote`, `wish_create`, `wish_submit_work`, `wish_allocate_submit`
  - **对话**：`chat_list_open`, `chat_folder_switch`, `chat_session_manage`, `send_message`, `regenerate_reply`, `cancel_reply`, `chat_model_switch`, `chat_status_bar_refresh`, `chat_message_action`, `chat_image_generate`, `chat_pure_mode_toggle`, `voice_generate`
  - **小说与影像**：`novels_section_switch`, `novel_filter_change`, `novel_open_detail`, `novel_like`, `novel_start_read`, `novel_chapter_switch`, `novel_reader_setting`, `plaza_filter_change`, `create_conversation`, `plaza_open_work`, `plaza_work_like`, `plaza_remake`, `image_generate`, `video_generate`, `plaza_publish`
  - **创作**：`creation_tab_switch`, `creation_filter_change`, `creation_new_character`, `creation_card_manage`, `creator_upload_cover`, `creator_ai_polish`, `creator_ai_status_bar`, `creator_save_draft`, `creator_publish`, `creator_data_filter`, `creator_test_send`, `creator_test_reset`
  - **我的**：`daily_checkin`, `theme_toggle`, `profile_open_community`, `account_switch`, `recharge_select_plan`, `recharge_create_order`, `vip_create_order`, `spending_retry`, `order_continue_pay`, `messages_mark_all_read`, `invite_copy_link`, `support_send_message`, `order_reopen_pay`, `order_switch_channel`, `order_refresh_status`, `message_action_jump`

#### API 设计（`action-tracker.ts`，向后兼容）

- 扩展 `ActionHandle`：新增 `fail: () => void`（记录 `outcome='error'` 并停止看门狗，不再把明确报错丢成无痕 `discard`）。
- `startAction(name: TrackedAction, options?: { route?: string; kind?: InteractionKind })`：
  - 若未传 `route`，自动调用 `getActivePageRoute()` 获取当前真实页面模板；
  - 若未传 `kind`，按动作默认映射表（`ACTION_DEFAULT_KIND`）自动判定 `instant` / `navigate` / `async`；
  - 对外同时输出：
    1. `ui.interaction`（measurement，仅 `feedback`）与 `ui.interaction_terminal`（event，`feedback`/`stalled`/`error`/`discarded`）；
    2. 保留既有 5 个动作的 `roleplay.action` 镜像，确保旧看板 `st-engineering-roleplay` 零破坏；
    3. 保留原有 Sentry `action.feedback.duration` 与 `action_stall` 上报。
- 新增轻量便捷 helper `trackInstantInteraction(name, route?)`：用于纯前端瞬时反馈按钮（如切换 Tab、打开弹层、切主题、复制链接），内部自动 `const h = startAction(name, { route, kind: 'instant' }); feedbackAfterPaint(h);`，单行接入，不侵入业务代码复杂度。
- 跨路由跳转按钮（`navigate`）通过 `startPendingAction(name, { route, kind: 'navigate' })` 发起，在目标页 `beginPage` 中按路由自动 `completePendingAction`（复用 `select_character` / `create_conversation` 既有机制，扩展到 `chat_list_open`、`novel_start_read`、`novels_section_switch`、`plaza_open_work`、`plaza_remake`、`creation_new_character`、`creator_select_character`、`message_action_jump`）。

## 3. 可靠性与最小充分性评估

- **故障隔离**：所有埋点逻辑包裹在 `safely()` 与 `grafana.ts` 有界队列中；单条 payload ≤ 2048B，未初始化前最多排队 128 条，SDK 加载超时 3s 自动停止，Faro 发送超时 3s 不重试。
- **性能开销**：不新增第三方依赖，不新增全局高频事件（不做 scroll/mousemove/任意 click 全采），只在用户实际点击核心按钮时执行 O(1) `performance.now()` + 入队，对页面 P95 与帧率影响可忽略。
- **拒绝的过度设计**：
  - 拒绝引入全局 DOM click 自动采集框架（会把大量无意义点按/空白点击灌入 Loki，拉高云日志成本且无法区分业务反馈终点）；
  - 拒绝新增数据库表或后端遥测中转接口（复用现有 Faro → Loki 链路即可满足分位数统计）。
- **Loki 查询成本控制**：
  - 3 张看板中 Row 1~5 默认折叠（`collapsed: true`），打开首屏仅执行 Row 0 总览查询；
  - 用 Table 面板一条 `by (context_route, context_os)` 聚合代替每页单张 Stat 面板，查询数压减 80%+；
  - 默认时间窗 `now-24h`，刷新 `5m`。

## 4. 演进、兼容与回滚

- **向前兼容**：旧 `st_roleplay_action`、`st_page_navigation`、`st_page_ready` 字段和语义保持 100% 兼容，既有工程看板零影响。
- **发布顺序**：前端代码发版（Telegram / Web / Android OTA）→ 验证三端 `st_ui_interaction` 与 Web `st_page_navigation` 进入 Loki → 看板自动点亮（3 张 Grafana 看板可提前或同步导入，Android App 与 TG 的页面指标立即可见）。
- **回滚**：前端可通过 `NEXT_PUBLIC_GRAFANA_ENABLED=false` 一键停用，或回退提交；Grafana 看板可随时删除/下线，不影响任何业务数据或既有看板。
