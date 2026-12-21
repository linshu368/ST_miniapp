# 技术设计：独立 Web 与 Android 壳遥测及 Sentry 观测盲区补齐

## 1. 复用调研

| 现有能力                                            | 位置                                         | 决策             | 理由                                                                            |
| --------------------------------------------------- | -------------------------------------------- | ---------------- | ------------------------------------------------------------------------------- |
| `createEngineeringExporter` / `beforeSend`          | `packages/frontend/src/lib/perf/grafana.ts`  | **复用**         | 已具备有界队列、超时丢弃、脱敏与 `afterFirstScreen()` 延迟初始化。              |
| `vite.web.config.ts` release 回退                   | `packages/frontend/vite.web.config.ts:34-41` | **复用**         | 已对齐 `next.config.mjs` 的 `release` 回退逻辑。                                |
| `android-apk-build.yml` / `android-ota-publish.yml` | `.github/workflows/`                         | **核查并配变量** | 构建脚本已支持注入 `NEXT_PUBLIC_GRAFANA_*`，只需核对仓库变量与 collector CORS。 |

## 2. 排查清单与实施步骤

1. **环境变量核查（无代码更改优先）**：
   - Vercel Web 生产项目：`NEXT_PUBLIC_GRAFANA_ENABLED`、`NEXT_PUBLIC_GRAFANA_ENVIRONMENT`、`NEXT_PUBLIC_GRAFANA_COLLECTOR_URL`、`NEXT_PUBLIC_GRAFANA_RELEASE`（回退 `VERCEL_GIT_COMMIT_SHA`）。
   - GitHub Repo Variables：`NEXT_PUBLIC_GRAFANA_COLLECTOR_URL`（影响 `android-apk-build.yml:90` 与 `android-ota-publish.yml:101`）。
2. **Faro Collector CORS 白名单核查**：
   - 确认 Grafana Cloud Faro App 后台 Allowed Origins 包含：Telegram MiniApp 域名、独立 Web 生产域名、`https://android.themijing.com`。
3. **初始化调用链核查**：
   - 检查 `packages/frontend/src/web/main.tsx` 是否在首屏后正确触发 `initializeEngineeringTelemetry()`（与 `app/providers.tsx` 对齐），并确认未因 `deferInit: true` 而从未显式初始化导致队列丢弃。
4. **Sentry 会话鉴权与基线回填**：
   - 完成 Sentry 登录，拉取 48h `ui.long-animation-frame`、`ui.interaction.click`、`slow_request`、`action_stall`、`reply.postprocess_fallback`、`next_script_fetch_union` 与支付客户端异常。

## 3. 安全、可靠性与回滚

- **安全约束**：Faro collector URL 属于公开配置（与 TG 端一致），严禁写入任何 Cloud API Key/Token。
- **业务零影响**：遥测失败静默丢弃、3s 超时、无重试风暴；如需关闭仅需将 `NEXT_PUBLIC_GRAFANA_ENABLED` 置 `false`。
