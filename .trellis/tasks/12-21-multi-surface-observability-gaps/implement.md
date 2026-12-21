# 执行计划：独立 Web 与 Android 壳遥测及 Sentry 观测盲区补齐

1. **核查配置项**：
   - 核对 Vercel Web 项目与 GitHub Repo Variables 中的 `NEXT_PUBLIC_GRAFANA_*` 是否完整。
   - 核对 Grafana Cloud Faro App Allowed Origins 是否覆盖 Web 域名与 `https://android.themijing.com`。
2. **核查前端初始化时机**：
   - 检查 `packages/frontend/src/web/main.tsx` 是否显式调用 `initializeEngineeringTelemetry()`；如漏调则补齐。
3. **端到端验证**：
   - 用 Web 生产/预览与 Android 包各访问一次主要入口，在 Loki 查询 `{service_name="st-miniapp"} | logfmt | context_surface=~"web|android"` 确认入库。
4. **Sentry 鉴权与基线补齐**：
   - 在聊天界面完成 Sentry 登录后补齐 `perf-analysis-2026-12-21.md` 第五节全部指标，并与 `ios-chat-launch-tail-latency` 联动。
5. **收尾**：
   - 同步记录 Web / Android 首轮 48h 性能基线。
