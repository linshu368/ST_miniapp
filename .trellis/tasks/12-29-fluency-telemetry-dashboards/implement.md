# 执行计划：三端流畅度埋点补齐、Web上报修复与Grafana三看板

## 执行顺序

### 步骤 1：Web 上报链路与页面导航基础设施修复

1. `packages/frontend/vite.web.config.ts`：完善 `NEXT_PUBLIC_GRAFANA_ENABLED` / `ENVIRONMENT` / `RELEASE` 的安全推导，确保 Web 构建不会因缺省非敏感开关静默关闭上报（保留显式 `false` 关停能力）。
2. `packages/frontend/src/web/main.tsx`：将 `afterFirstScreen().then(() => void initializeEngineeringTelemetry())` 提升至 `App()` 根级，避免受 `ProductAuthGate` 阻塞。
3. `packages/frontend/src/web/navigation.ts`：在 `navigate()` 切换路由前调用 `markPageNavigationStart(path)`，补齐 Web/Android 编程式跳转的 `st_page_navigation`。
4. `packages/frontend/src/lib/perf/route-template.ts`、`page-tracker.ts`、`page-navigation-breakdown.ts`：
   - 注册 `/chat/:id/test`；
   - 导出 `getActivePageRoute()`；
   - 将 `page.navigation_breakdown` 放开至全部已登记 `WATCHED_PAGES`；
   - 在 `beginPage()` 中补充跨页 `navigate` 动作的自动收口映射。

### 步骤 2：统一按钮交互埋点（`ui.interaction`）核心改造

1. `packages/frontend/src/lib/perf/grafana-schema.ts`：新增 `ui.interaction`、`ui.interaction_terminal`、`interaction_kind`、`ui_interaction_v1` 及有限 `action` 枚举白名单。
2. `packages/frontend/src/lib/perf/action-tracker.ts`：
   - 扩展 `TrackedAction`、新增 `InteractionKind` 与 `ACTION_DEFAULT_KIND`；
   - `startAction` / `startPendingAction` 支持 `route` 与 `kind`，缺省自动读取 `getActivePageRoute()`；
   - 统一镜像全部动作到 `ui.interaction` + `ui.interaction_terminal`（同时保留既有 5 个动作的 `roleplay.action` 兼容输出）；
   - 新增 `handle.fail()` 与 `trackInstantInteraction()`；保持单文件 ≤ 500 行、单函数 ≤ 120 行。

### 步骤 3：按五大入口 L1 → L2 → L3 补齐核心按钮埋点

1. **入口一（秘境）**：`character-gallery.tsx`、`character-detail-sheet.tsx`、`lobby-header-controls.tsx`、`creators/[id]/page.tsx`、`character-wishes-list.tsx`、`character-wish-detail.tsx`、`character-wish-allocate.tsx`。
2. **入口二（对话）**：`conversation-list-page.tsx`、`conversation-row.tsx`、`folder-tabs.tsx`、`use-conversation-turn.ts`、聊天控制栏/模型切换/状态栏/消息操作/画图/纯净模式组件。
3. **入口三（小说与影像）**：`novels-section-tabs.tsx`、`novel-library.tsx`、`novel-row.tsx`、`novel-reader.tsx`、`use-plaza-gallery.ts`、`create/work/[workId]/page.tsx`、`create/studio/[conversationId]/page.tsx`。
4. **入口四（创作）**：`creation-hub.tsx`、`created-characters.tsx`、`character-editor.tsx`（及润色/保存/发布/封面 hooks）、`creator-analytics.tsx`、`chat/[characterId]/test/page.tsx`。
5. **入口五（我的）**：`profile/page.tsx`、`profile-header.tsx`、`profile-services-section.tsx`、`account-actions.tsx`、`recharge/page.tsx`、`recharge/[orderId]/page.tsx`、`vip/page.tsx`、`spending/page.tsx`、`orders/page.tsx`、`messages/page.tsx`、`messages/[id]/page.tsx`、`invite/page.tsx`、`support/page.tsx`。

### 步骤 4：产出并导入 3 张 Grafana 看板

1. 编写可复用生成器脚本（放 `scratch` 或直接生成标准格式化 JSON），生成 3 份看板落盘：
   - `docs/grafana/st-fluency-android.json`（UID `st-fluency-android`）
   - `docs/grafana/st-fluency-web.json`（UID `st-fluency-web`）
   - `docs/grafana/st-fluency-telegram.json`（UID `st-fluency-telegram`）
2. 更新 `docs/grafana/README.md` 记录 3 张看板的口径、Web 端环境变量核对项与回滚方法。
3. 使用 Grafana MCP `update_dashboard` 将 3 张看板导入文件夹 `主要页面耗时`（`folderUid: fpbtm7`），并用 `query_loki_logs` 对看板核心 LogQL 在生产 Loki 做实测验证（验证无语法错误、Android App 与 TG 正常出数）。

## 验证计划

1. **单测与类型/静态检查**：
   - `pnpm --filter @miniapp/frontend typecheck`
   - `pnpm --filter @miniapp/frontend test -- src/lib/perf/`（覆盖 `action-tracker.test.ts`、`grafana.test.ts`、`page-tracker.test.ts`、`route-template.test.ts`）
   - `pnpm --filter @miniapp/frontend lint`
   - `pnpm lint:complexity`
2. **构建验证（Mini App + Web + Android 静态包）**：
   - `pnpm --filter @miniapp/frontend build:web`
   - `pnpm --filter @miniapp/frontend build`（如本机 Next 构建可用；否则说明范围）
3. **失败路径与边界核验**：
   - 按钮报错走 `fail()` 记 `outcome="error"` 且停止 2.5s 卡顿定时器；
   - 切后台冻结时长不计入按钮耗时；
   - 重复点击 `startPendingAction` 丢弃旧动作不误报 `stalled`；
   - 非法/未知动作名或带敏感字段的属性被 `grafana.ts` 白名单过滤；
   - `NEXT_PUBLIC_GRAFANA_ENABLED=false` 仍能强制关闭上报。
4. **Grafana 线上验收**：
   - 确认 3 张看板在 Grafana Cloud 中可打开、跨端链接正常、Android App 与 TG 页面打开面板直接出数。
5. **规划门禁自检**：
   - 运行 `mobile_performance_gate.py`、`logging_planning_gate.py`、`surface_policy_gate.py`、`player_assistant_docs_gate.py` 与 `module_knowledge.py`。

## 回滚方案

- 埋点侧：任一端设置 `NEXT_PUBLIC_GRAFANA_ENABLED=false` 重新构建即关闭上报；或直接 revert 本 PR。
- 看板侧：在 Grafana「主要页面耗时」目录删除 3 张新看板即可，不影响任何既有看板与数据表。
