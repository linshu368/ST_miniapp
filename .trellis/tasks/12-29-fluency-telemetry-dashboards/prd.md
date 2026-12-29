# 三端流畅度埋点补齐、Web上报修复与Grafana三看板上线

## Goal

补齐 Telegram Mini App、Web（`stmini.new.tg`）与 Android App 三端的页面打开与核心按钮交互反馈埋点，修复 Web 端遥测上报链路的构建与初始化缺口，随后产出并导入 3 张按端划分、排除首开、以 5 个入口页面为主结构（L1 → L2 → L3 + 页面按钮）的 Grafana 流畅度监控看板，供后续持续分析系统运行流畅度。

## Requirements

1. **Web 端遥测上报修复（代码侧闭环 + 部署配置清单）**
   - `packages/frontend/src/web/main.tsx`：确保 `initializeEngineeringTelemetry()` 在应用根级 `afterFirstScreen()` 阶段稳定初始化，不被登录门禁（`ProductAuthGate`）阻塞或延迟丢弃。
   - `packages/frontend/vite.web.config.ts`：与 `android-apk-build.yml` / `next.config.mjs` 对齐：
     - 当 `NEXT_PUBLIC_GRAFANA_COLLECTOR_URL` 有效配置且未显式设 `NEXT_PUBLIC_GRAFANA_ENABLED="false"` 时，允许默认推导开启（避免 Vercel Web 只配 URL 漏配开关而静默关闭）；
     - `NEXT_PUBLIC_GRAFANA_ENVIRONMENT` 未显式填写时按 `VERCEL_ENV` / 构建模式安全回退（production 构建回退 `production`，非生产回退 `test`）；
     - 保留现有 `NEXT_PUBLIC_GRAFANA_RELEASE` 对 `VERCEL_GIT_COMMIT_SHA` / `SENTRY_RELEASE` / `NEXT_PUBLIC_APP_BUNDLE_VERSION` 的回退，并在全部缺省时提供受控静态回退（不阻断上报）。
   - `packages/frontend/src/web/navigation.ts`：`navigate()` 在 `pushState` / `replaceState` 之前调用 `markPageNavigationStart(path)`，补齐 Web 与 Android App 端编程式 `router.push` 跳转的 `st_page_navigation` 真实点击计时。
   - 在文档明确列出 Vercel Web 项目（`st-miniapp-web`）及 Grafana Cloud Faro Allowed Origins（`https://stmini.new.tg`）所需的生产环境变量核对清单。

2. **页面覆盖与分段拆解补齐（排除首开场景）**
   - `packages/frontend/src/lib/perf/route-template.ts`：将创作者试聊页 `/chat/:id/test` 加入 `ENGINEERING_PAGE_ROUTES` 白名单，避免落入 `other`。
   - `packages/frontend/src/lib/perf/page-navigation-breakdown.ts`：将 `page.navigation_breakdown`（`navigation_to_mount_ms` + `mount_to_ready_ms`）从仅限 `/chat/:id`、`/chats` 扩展至全部已登记 `ENGINEERING_PAGE_ROUTES` 的成功 SPA 切页，支持全站定位“路由拆包慢 vs 数据加载慢”。

3. **统一按钮点击反馈埋点（`ui.interaction`）**
   - 复用现有 Faro 通道（`grafana.ts` + `grafana-schema.ts`）与前台可见时钟（`action-tracker.ts`，自动扣除切后台冻结时间），新增低基数统一指标：
     - measurement：`ui.interaction`（Loki `type="st_ui_interaction"`）
     - event：`ui.interaction_terminal`（Loki `event_name="st_ui_interaction_terminal"`）
   - 维度严格受控白名单：`surface`、`os`、`route`（真实所在页面模板）、`action`（有限核心动作枚举）、`interaction_kind`（`instant` / `navigate` / `async`）、`outcome`（`feedback` / `stalled` / `error` / `discarded`），禁止任何用户 ID、文案或动态参数进入标签。
   - 保留现有 `roleplay.action` 兼容镜像（不破坏旧 `st-engineering-roleplay` 看板），同时把现有 10 个 `TrackedAction` 全部统一输出到 `ui.interaction`（修复原有 `route` 写死 `/chat/:id` 及 5 个动作未进 Loki 的问题）。
   - 按 5 个底部入口及 L1 → L2 → L3 子页补齐高价值核心按钮埋点（覆盖秘境、对话、小说与影像、创作、我的五大入口核心操作，包括发消息/重生成/停止/换模型/状态栏/画图、角色选卡/收藏/筛选/搜索、小说切章/切换小说影像/收藏/阅读、影像筛选/生成图视频/发布、创作切换/润色/保存/发布/试聊、签到/主题切换/充值与VIP建单/续付/客服发送/消息已读/邀请复制等）。

4. **产出并导入 3 张 Grafana 看板**
   - 按三端拆分并落盘到 `docs/grafana/`，同时经 Grafana MCP 导入「主要页面耗时」目录（`folderUid: fpbtm7`）：
     1. `docs/grafana/st-fluency-android.json`（UID `st-fluency-android`）：Android App 全站流畅度与交互耗时
     2. `docs/grafana/st-fluency-web.json`（UID `st-fluency-web`）：Web 全站流畅度与交互耗时（区分 Android / iOS）
     3. `docs/grafana/st-fluency-telegram.json`（UID `st-fluency-telegram`）：Telegram 全站流畅度与交互耗时（区分 Android / iOS）
   - 三张看板均**排除首开**（主看 `st_page_navigation` 与 `st_page_ready{context_navigation_type!="document"}`），采用「Row 0 总览 + Row 1~5 五大入口折叠下钻（L1 → L2 → L3 页面 + 各页按钮）+ Row 6 根因拆解与采集健康」统一结构，并配置顶部跨端互跳链接。

## Constraints

- 严格遵守单文件 ≤ 500 行、单函数 ≤ 120 行（`pnpm lint:complexity`）与 TypeScript strict（无 `any`）。
- 遥测代码完全容错（try/catch 隔离、有界队列、3 秒超时、无重试），绝不阻塞业务交互、不改变任何业务状态或 UI 展示。
- 严格低基数白名单，严禁把用户 ID、会话 ID、角色名、搜索词、提示词、URL 原文或凭证写入任何 Faro/Sentry 属性。
- 不修改数据库 schema、不新增后端路由或新采集服务。
- 默认不随意创建冗余测试文件；更新既有 `perf/*.test.ts` 回归锁定新 schema、route 归属、Web 导航起点和脱敏约束。

## Acceptance Criteria

- [ ] `web/navigation.ts` 的 `router.push` / `router.replace` 触发 `markPageNavigationStart`，Web/Android 编程式切页产出 `st_page_navigation`。
- [ ] `web/main.tsx` 在根级初始化工程遥测，`vite.web.config.ts` 对 `NEXT_PUBLIC_GRAFANA_*` 具备安全回退且不暴露任何 secret。
- [ ] `route-template.ts` 包含 `/chat/:id/test`，`page-navigation-breakdown.ts` 覆盖全部已登记页面。
- [ ] `ui.interaction` / `ui.interaction_terminal` 进入 `grafana-schema.ts` 与 `action-tracker.ts`，现有 10 个动作与 5 大入口 L1/L2/L3 核心按钮均带准确 `route` 与 `interaction_kind` 上报，且不破坏既有 `roleplay.action` 兼容。
- [ ] 3 份 Grafana 看板 JSON 落盘 `docs/grafana/` 并成功导入 Grafana Cloud「主要页面耗时」目录，在生产 Loki 上直接验证 Android App 与 Telegram 看板页面面板可正常查询出数、无 LogQL 语法错误。
- [ ] `packages/frontend` typecheck、相关 perf 单元测试、lint、complexity、Mini App build 与 Web build 均通过。

## Android/iOS 性能 P95 门禁

- 受影响页面：全站已登记 5 大入口及下属 L2/L3 页面（纯非阻塞埋点观测，无新增网络阻塞或首屏脚本）
- 受影响接口：无业务 API 变更（前端 `st_api_total` 仅作既有观测参考）
- Android 页面加载 P95：基线 `android app: 1120 ms (N=996)` / `telegram android: 2184 ms (N=1655)` / `web android: null（无可见样本）`；目标：不劣化（保持与发版前同窗口波动 ≤ 5%，持续朝 ≤ 2000ms 演进）
- iOS 页面加载 P95：基线 `telegram ios: 2036 ms (N=749)` / `web ios: null（无可见样本）`；目标：不劣化（保持 ≤ 2000ms 演进）
- 接口 P95：基线 `android app: 1740 ms` / `telegram android: 2496 ms` / `telegram ios: 2734 ms` / `web: null`；目标：无变化（本次不改动任何后端接口）
- 数据来源与观测窗口：Grafana Cloud Loki `grafanacloud-logs`（`service_name="st-miniapp"`, `app_environment="production"`, `type="st_page_navigation"` / `st_api_total`），基线窗口 `2026-12-28T06:45Z ~ 2026-12-29T06:45Z`（近 24h）
- 发布后验证、无可见样本/低样本及不适用说明：本次上线后按同口径对比发布前后 24h 三端 Android/iOS 的 `st_page_navigation` P95、新增 `st_ui_interaction` 样本与 `st_telemetry_health` 丢弃率；Web 端当前无可见样本（`null`），待 Vercel Web 环境变量与 Faro Allowed Origins 核对启用后观察首个 24h 窗口（单路由 N < 100 标低样本）。
