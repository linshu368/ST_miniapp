# PRD：独立 Web 与 Android 壳遥测及 Sentry 观测盲区补齐

## 1. 背景与线上实证（2026-12-21 Grafana 48h）

- **多端观测盲区持续存在**：
  - 近 48h Grafana Cloud Loki `st_page_navigation` 共 **3,720** 条样本，其中 **`context_surface=telegram` 占 100%**（`android`: 3,064、`ios`: 592、`tdesktop`: 54、`web`: 10 为 TG Web 端）；**独立 `web` 端与 `android` 独立 APK 壳仍为 0 样本**。
  - 无法验证上周与后续性能/支付优化在 Web 与 Android 独立壳上的真实收益。
- **源码排查发现**：
  - [grafana.ts](../../../packages/frontend/src/lib/perf/grafana.ts#L54-L77)：只要 `NEXT_PUBLIC_GRAFANA_ENABLED !== 'true'` 或缺 `NEXT_PUBLIC_GRAFANA_ENVIRONMENT` / `NEXT_PUBLIC_GRAFANA_RELEASE` / `NEXT_PUBLIC_GRAFANA_COLLECTOR_URL` 任一变量，就会静默返回 `null` 不上报。
  - [vite.web.config.ts](../../../packages/frontend/vite.web.config.ts#L34-L41)：已补 `NEXT_PUBLIC_GRAFANA_RELEASE` 自动回退。
  - [android-apk-build.yml](../../../.github/workflows/android-apk-build.yml#L90-L93) 与 `android-ota-publish.yml`：依赖 GitHub Actions Repo Variable **`vars.NEXT_PUBLIC_GRAFANA_COLLECTOR_URL`**；若为空则构建时直接把 `NEXT_PUBLIC_GRAFANA_ENABLED` 置为 `'false'`！
  - Vercel Web 项目同样需核查是否配置了 `NEXT_PUBLIC_GRAFANA_ENABLED=true`、`NEXT_PUBLIC_GRAFANA_ENVIRONMENT=production` 与 `NEXT_PUBLIC_GRAFANA_COLLECTOR_URL`。
- **Sentry 鉴权盲区**：
  - 当前分析会话无法拉取 Sentry 数据（`ui.long-animation-frame`、`ui.interaction.click`、`slow_request`、`action_stall`、`reply.postprocess_fallback`、`next_script_fetch_union` 与支付客户端报错）。

## 2. 需求目标与范围

- **在范围内**：
  - 核查并补齐 Vercel Web 项目与 GitHub Actions（Android APK/OTA）中的公开环境变量配置（仅公开 collector URL，**绝不写入 Cloud 写入 token**）。
  - 在 `packages/frontend/src/web/main.tsx` 与 `grafana.ts` 验证独立 Web / Android 壳是否正常调用 `initializeEngineeringTelemetry()` 并发送 `telemetry.health` 与 `st_page_navigation`。
  - 确认托管 Faro collector CORS 白名单允许独立 Web 域名与 Android WebView Origin（如 `https://android.themijing.com`）。
  - 完成 Sentry 插件鉴权并补充本轮性能优化的 Sentry 基线快照。
- **不在范围内**：
  - 不改动现有上报字段白名单与脱敏逻辑（`beforeSend`）。
  - 不把任何 secret/token 写入源码、日志或文档。

## 3. 验收标准

1. **三端可见性验收**：
   - 核查后 24–48h，Grafana Cloud Loki 中 `context_surface="web"` 与 `context_surface="android"` 均出现稳定的 `telemetry.health`、`st_page_launch`、`st_page_navigation` 样本（并记录首轮基线）。
   - 若某端当前无真实用户流量，需在预发/测试包人工打开一次验证端到端入库且无 CORS 拦截。
2. **Sentry 接入验收**：
   - 完成 Sentry 鉴权并补齐 [perf-analysis-2026-12-21.md](file:///C:/Users/PRO6/.gemini/antigravity/brain/2cec4ff5-ebfd-4e9c-a6f1-d5f768b32036/perf-analysis-2026-12-21.md) 第五节待补指标。
3. **安全与质量门禁**：
   - 确认构建产物中不包含任何私有 token，仅含公开 `NEXT_PUBLIC_GRAFANA_*`。
   - `pnpm --filter @miniapp/frontend build:web` & `pnpm --filter @miniapp/frontend build:android`（或 CI Dry-run）通过。
