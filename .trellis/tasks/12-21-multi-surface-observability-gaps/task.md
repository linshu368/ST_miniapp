# 任务分解：独立 Web 与 Android 壳遥测及 Sentry 观测盲区补齐

- [ ] 核查 Vercel Web 与 GitHub Repo Variables 中 `NEXT_PUBLIC_GRAFANA_*` 配置
- [ ] 核查 Grafana Cloud Faro Allowed Origins 是否放行 Web 域名与 `https://android.themijing.com`
- [ ] 核查 `packages/frontend/src/web/main.tsx` 是否正确触发 `initializeEngineeringTelemetry()`
- [ ] 实测 Web / Android 独立壳上报并在 Loki 验证 `context_surface="web"/"android"` 非零入库
- [ ] 完成 Sentry 鉴权并回填 `ui.long-animation-frame` / INP / `reply.postprocess_fallback` 等指标
