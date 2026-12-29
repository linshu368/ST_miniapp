# Task Breakdown: 三端流畅度埋点补齐、Web上报修复与Grafana三看板

- [x] **T1** 修复 Web 上报构建推导与根级初始化（`vite.web.config.ts`, `src/web/main.tsx`）
- [x] **T2** 修复 Web/Android 编程式跳转计时、补充 `/chat/:id/test` 白名单与全路由分段拆解（`src/web/navigation.ts`, `src/lib/perf/route-template.ts`, `page-tracker.ts`, `page-navigation-breakdown.ts`）
- [x] **T3** 升级 `grafana-schema.ts` 与 `action-tracker.ts` 支持统一低基数 `ui.interaction` / `ui.interaction_terminal`（带真实 `route` + `interaction_kind` + `fail()` + `trackInstantInteraction()` + `trackAsyncAction()`，并完成低开销性能加固）
- [x] **T4** 补齐五大入口 L1 → L2 → L3 核心按钮埋点：
  - [x] T4.1 入口一：秘境（`/characters`, `/creators/:id`, `/wishes*`）
  - [x] T4.2 入口二：对话（`/chats`, `/chat/:id`, `/chat/:id/voice/:id`）
  - [x] T4.3 入口三：小说与影像（`/novels`, `/novels/:id/read`, `/create*`）
  - [x] T4.4 入口四：创作（`/creation*`, `/chat/:id/test`）
  - [x] T4.5 入口五：我的（`/profile*`, `/vip`）
- [x] **T5** 更新既有 perf 单测并运行 `typecheck` / `test` / `lint` / `lint:complexity` / `build:web`
- [x] **T6** 生成 3 份 Grafana 看板 JSON（`st-fluency-android.json`, `st-fluency-web.json`, `st-fluency-telegram.json`），更新 `docs/grafana/README.md`，导入 Grafana Cloud「主要页面耗时」目录并实测线上 LogQL 出数
- [x] **T7** 完成全套性能影响审查与门禁核验（待用户审核确认后进入 git commit / 发布）
