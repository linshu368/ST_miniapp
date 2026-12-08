# Android 应用壳与自托管 OTA / 云打包技术设计（Design）

> 本文档对应任务 `.trellis/tasks/12-08-android-capacitor-app`，满足 ST_miniapp 复杂任务 8 项规划门禁与 `docs/db/CONTRACT.md` 落位要求。

---

## 1. 复用调研与最小充分方案（规划门禁 1 & 3）

### 1.1 已检索并决定复用/扩展的现有资产

| 资产类型               | 现有位置                                                                                                                                                                                                                        | 决策                | 理由                                                                                                                                                                                      |
| :--------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 前端 SPA 构建          | `packages/frontend/vite.web.config.ts`                                                                                                                                                                                          | **扩展**            | 已剥离 Next.js 与 Telegram SDK 依赖并带 `webBoundary` 守卫；扩展构建模式支持输出 `dist-android`，实现零页面复制                                                                           |
| 多端策略契约与装配     | `packages/shared/src/api/client-policy.ts`、`packages/backend/src/features/client-policy/*`、`packages/frontend/src/lib/policy/*`                                                                                               | **扩展**            | 已有单一端注册源 `CLIENT_SURFACES`、编译期 `Record<ClientSurface, ...>` 约束、`resolveClientPolicy` 插件管线与 `useEffectivePolicy` / `RoutePolicyGuard` / `BottomNavShell`               |
| 身份与会话鉴权         | `packages/backend/src/middleware/product-auth.ts`、`packages/backend/src/lib/cors.ts`、`packages/frontend/src/lib/auth/*`、`packages/frontend/src/lib/api/guest-guard.ts`                                                       | **复用 + 小幅扩展** | 通过 Capacitor 同站 `server.hostname` 直接复用 `__Host-st_session`（`SameSite=Lax; Secure; HttpOnly`）、`product_realm='web'`、游客 5 轮与邮箱验证码登录                                  |
| 支付建单与对账         | `packages/backend/src/routes/payment.ts`、`payment-callbacks.ts`、`packages/backend/src/platform/web-config-validation.ts`、`packages/frontend/src/lib/payment/open-created-payment.ts`                                         | **扩展**            | 复用既有 `EpayPaymentGateway`、订单主动查单对账与 `/profile/recharge/:orderId` 订单页；仅补充 `android` 建单分流、`/api/payment/return/android` 安全跳转页与 Chrome Custom Tabs 拉起      |
| 运行时配置与 Admin/CLI | `packages/backend/src/platform/runtime-config.ts`、`app_core.runtime_config`、`admin.managed_config_keys`、`packages/admin-client/src/{configSchemas,configMetadata,menu}.ts`                                                   | **复用**            | 新增 1 个托管配置 key `android_client_update_config` 即可自动获得 Admin 表单、`pnpm admin` 草稿/差异确认/发布/一键回滚，不自建 OTA 管理后台                                               |
| 全链路观测与成本归因   | `packages/backend/src/platform/observability/{http,http-business}.ts`、`packages/frontend/src/lib/perf/{env-tags,grafana-schema}.ts`、`packages/frontend/src/lib/sentry/initialize.ts`、`20261207_llm_calls_client_surface.sql` | **复用**            | 后端 `ops.llm_calls.client_surface` CHECK 约束（`^[a-z][a-z0-9_]{1,31}$`）与 `analytics.llm_call_costs` 已放行 `'android'`（免 DDL 迁移）；前端 Faro/Sentry 随 `CLIENT_SURFACES` 自动同步 |
| 连接预热与后台调度     | `packages/frontend/src/lib/api/connection-warmth.ts`、`afterEntryBackground()`                                                                                                                                                  | **复用**            | 预热后端 TLS/HTTP2 连接，并将 OTA 检查/下载严格延后到首屏可交互之后                                                                                                                       |
| Trellis 多端门禁       | `.trellis/scripts/surface_policy_gate.py`                                                                                                                                                                                       | **扩展**            | `ACTIVE_SURFACES` 追加 `'android'` 并补齐单测                                                                                                                                             |

### 1.2 明确拒绝的过度设计

1. **不另起 React Native / Flutter 端**：避免双份 UI 与业务逻辑长期漂移，单 WebView 壳 + 本地静态包即可满足性能与包体目标（APK 5–8 MB）。
2. **不另建 Bearer Token 鉴权体系**：通过 `server.hostname` 与后端共享 eTLD+1，零改造复用 `__Host-st_session` 同站安全 Cookie 与既有 CSRF/Origin 校验。
3. **不自建 OTA 管理服务或独立版本表**：热更新包与 APK 托管于 Cloudflare R2，版本元数据复用 `app_core.runtime_config` 单条托管配置 key，避免新增表与维护成本。
4. **不在前端无条件引入原生插件包**：通过 `isAndroidNativeHost()` 与运行时安全桥接（`window.Capacitor?.Plugins` 或按需隔离），确保 Telegram Mini App 与 Web 产物体积零膨胀。

### 1.3 文档与现有代码的核对差异记录（先核实再落笔）

核对仓库实际实现发现一处关键注意点（原实施稿 §3.3 未明示）：

- [packages/frontend/vite.web.config.ts](../../../packages/frontend/vite.web.config.ts) 第 60 行为 `NODE_ENV: mode === 'production' ? 'production' : 'development'`。
- 若直接运行 `vite build --config vite.web.config.ts --mode android`，`mode === 'production'` 将为 `false`，导致 Android 正式包被打入 React 开发模式（体积翻倍且性能退化）。
- **设计修正**：改造 `vite.web.config.ts` 时，`NODE_ENV` 应改为按 Vite `command === 'build'` 判定（`command === 'build' && mode !== 'development' ? 'production' : 'development'`），或统一使用 `APP_SURFACE=android` 配合 `--mode production`，并在构建校验脚本中检查产物不含开发态特征。

---

## 2. 总体架构与 Monorepo 边界

### 2.1 系统拓扑

```text
Android App (com.mijing.app / 秘境, Capacitor 7，统一正式包)
  Origin: https://android.themijing.com  →  API: https://api.themijing.com
  ├── 本地/OTA 静态包 (dist-android，复用 packages/frontend；日常业务变更先在 Web 端测试)
  └── 原生插件 (@capgo/capacitor-updater, @capacitor/{app,browser,filesystem,keyboard,splash-screen,status-bar})
        │
        ├──① 同站 HTTPS (Cookie __Host-st_session + Header X-Client-Surface: android)
        ▼
packages/backend (Fastify 5 on Railway production)
  ├── GET  /api/client-policy?surface=android&schema_version=2
  ├── GET  /api/client-update/android (读 app_core.runtime_config，ETag + 60s 缓存)
  ├── POST /api/payment/orders (surface=android 分流到 android returnUrl)
  ├── GET  /api/payment/return/android (静态跳转页 → mijing://payment-return)
  └── Pino ALS → ops.llm_calls.client_surface='android' (免迁移)
        │
        ├──② 返回多源 HTTPS 下载地址 + SHA-256
        ▼
Cloudflare R2 (桶 mijing-android-dist，自定义域 https://dl.themijing.com，APAC)
  ├── /android/ota/prod/{bundleVersion}.zip   (immutable, 1 年)
  └── /android/apk/prod/mijing-{shellVer}.apk (immutable, 1 年)
        ▲
        └──③ GitHub Actions (android-cert-init / android-ota-publish / android-apk-build)
```

### 2.2 仓库边界约束

1. 新增 workspace 包 `packages/android`（`@miniapp/android`，`private: true`），由根 `pnpm-workspace.yaml` 的 `packages/*` 自动纳入。
2. **禁止跨应用源码 import**：`packages/android` 仅在构建/同步期读取 `packages/frontend/dist-android` 静态产物；在根 `.eslintrc.json` 为 `packages/android/**/*.{ts,tsx}` 补充 `no-restricted-imports`，同时在 `frontend / backend / admin / shared` 禁止引用 `@miniapp/android`。
3. **Vercel 构建隔离**：`scripts/vercel-ignore-build.sh` 的 `WATCH` 数组**不加入** `packages/android`，避免改动原生壳触发 frontend/admin/web 的 Vercel 构建。
4. **复杂度与类型安全**：全部新增 `.ts` 文件满足 TypeScript strict（无 `any`）及 `pnpm lint:complexity`（单文件 ≤ 500 行、单函数 ≤ 120 行）。

---

## 3. 契约、多端策略与跨层改造设计

### 3.1 `packages/shared` 契约

1. **`packages/shared/src/api/client-policy.ts`**：
   - 将 `CLIENT_SURFACES` 扩展为 `['telegram', 'web', 'android'] as const`。
   - `ClientSurface`、`OBSERVABLE_SURFACES`、`parseClientSurface`、Faro `ENUMS.surface`、后端 `resolveRequestClientSurface` 自动支持 `'android'`。
2. **`packages/shared/src/api/client-update.ts`**（并从 `packages/shared/src/index.ts` 导出）：
   - 常量 `ANDROID_CLIENT_UPDATE_CONFIG_KEY = 'android_client_update_config'`。
   - Zod 严格契约（`.strict()`）：
     - `AndroidOtaReleaseSchema`：`bundle_version`（`^[0-9A-Za-z._-]{1,64}$`）、`min_shell_version`（semver）、`sha256`（64 位小写 hex）、`size_bytes`（正整数 ≤ 50 MB）、`urls`（1–4 个无凭据 HTTPS URL）、`mandatory`（boolean）、`release_notes`（≤ 500 字）。
     - `AndroidShellReleaseSchema`：`latest_version`（semver）、`min_supported_version`（semver）、`sha256`（64 位小写 hex）、`size_bytes`（正整数 ≤ 150 MB）、`urls`（1–4 个无凭据 HTTPS URL）、`release_notes`（≤ 500 字）。
     - `AndroidClientUpdateConfigSchema`：`{ enabled, ota: nullable, shell: nullable }`。
     - `AndroidClientUpdateResponseSchema`：带 `schema_version: z.literal(1)` 封装。

### 3.2 `packages/backend` 策略与路由

1. **端策略配置**：
   - 新增 `packages/backend/src/features/client-policy/config/android.ts`（最终取值以 PRD §4 拍板结果为准；默认 `auth.email: enabled`、`auth.telegram: hidden`、`payment.checkout: enabled`、`profile.account_switch: enabled`）。
   - 在 `config/index.ts` 注册 `android: androidSurfacePolicy`。
   - 改造 `plugins/env-capabilities.ts`：
     - `isStandalone = ctx.surface === 'web' || ctx.surface === 'android'`，使 Android 与 Web 共享 `auth.emailEnabled` 门控；
     - `androidCheckoutReady = Boolean(getAndroidPaymentConfig())`，独立受 `config.payment.enabled && androidCheckoutReady` 叠加控制；
     - `auth.telegram` 在 `android` 端仅当静态策略 `enabled` 且 OIDC 已配置时开放。
2. **版本更新公开路由 `packages/backend/src/routes/client-update.ts`**：
   - `GET /api/client-update/android`（保留 `// @frontend-ready: true`）。
   - 公开只读接口，不读取 Cookie/initData；返回 `ETag` 与 `Cache-Control: public, max-age=60, must-revalidate`（命中 `If-None-Match` 返回 `304`）。
   - 通过 `platform/runtime-config.ts` 的 `fetchRuntimeConfigEntry(ANDROID_CLIENT_UPDATE_CONFIG_KEY)` 读取并经 `AndroidClientUpdateConfigSchema` 校验；读取异常、未配置或校验失败时记录 `{ err }` warn，并降级返回 `{ schema_version: 1, enabled: false, ota: null, shell: null }`，绝不阻断 App 启动。
3. **支付分流与 Android 回跳**：
   - `packages/backend/src/platform/web-config-validation.ts`：新增 `androidPaymentPreset(...)`，严格校验 `ANDROID_PAYMENT_ENABLED === 'true'` 且 `ANDROID_PAYMENT_RETURN_URL` 为 `https:` 且路径精确等于 `/api/payment/return/android`。
   - `packages/backend/src/routes/payment.ts`：在 `POST /api/payment/orders` 按 `resolveRequestClientSurface(request)` 分流；`surface === 'android'` 时要求 `getAndroidPaymentConfig()` 就绪（否则返回 `503 PAYMENT_DISABLED`），并使用 `android.returnUrl` 创建支付订单。
   - `packages/backend/src/routes/payment-callbacks.ts`：新增 `GET /api/payment/return/android`（保留 `// @frontend-ready: true`）：
     - 仅校验 `order_id` / `out_trade_no` 是否满足 `isSafePaymentOrderId`，不在此处做订单结算；
     - 设置 `Cache-Control: no-store`、`Referrer-Policy: no-referrer`、严格 CSP；
     - 返回轻量 HTML 自动唤起 `mijing://payment-return?order_id=...`，并渲染手动「返回秘境」兜底按钮（不拼接任何未校验输入）。

### 3.3 `packages/frontend` 端识别、硬编码清理与构建

1. **统一运行时端识别 `packages/frontend/src/lib/policy/runtime-surface.ts`**：
   - 导出 `isAndroidNativeHost()`、`detectRuntimeClientSurface()`、`isStandaloneSpaSurface()`。
   - 识别顺序：`isTelegramHost()` → `isAndroidNativeHost()` → `NEXT_PUBLIC_APP_SURFACE` → `document.documentElement.dataset.surface` → `'telegram'`。
2. **清理 6 处 `'web'` 硬编码**：
   - `src/lib/policy/defaults.ts`：`currentClientSurface()` 改调 `detectRuntimeClientSurface()`，补齐 `SURFACE_DEFAULT_POLICIES.android`（Fail-Closed 保守兜底）。
   - `src/lib/auth/session.ts`：`isWebGuestSurface()` 兼容 `'android'` 及 `isAndroidNativeHost()`，使安卓端支持游客先逛 + 5 轮体验。
   - `src/lib/telegram/auth.ts`：`canUseTelegramSessionCache()` 排除 `'web'` 与 `'android'`。
   - `src/lib/api/characters.ts`：改用 `isStandaloneSpaSurface()` 判定直连 `${API_URL}/api/characters`。
   - `src/web/main.tsx`、`src/lib/perf/env-tags.ts`、`src/app/providers.tsx`：统一通过 `detectRuntimeClientSurface()` 写入 `dataset.surface` 与 Faro/Sentry 维度。
   - `src/lib/api/guest-guard.ts`：`PUBLIC_READS` 追加 `/^\/api\/client-update\/android$/`，确保未登录游客也能检查 OTA 与强更。
3. **Vite 构建改造 `packages/frontend/vite.web.config.ts`**：
   - 支持 `APP_SURFACE=android` / `--mode android` 输出到 `dist-android`，注入 `NEXT_PUBLIC_APP_SURFACE=android` 与 `NEXT_PUBLIC_APP_BUNDLE_VERSION`。
   - 修正 `NODE_ENV` 判定逻辑，确保 `build:android` 产出生产模式 React 代码。
   - Android 产物开启 `sourcemap: 'hidden'`，打 OTA zip 时排除 `.map` 文件（保留 `.map` 供 Sentry 归档上传）。
   - `packages/frontend/package.json` 新增 `"build:android"` 脚本。
4. **支付拉起改造 `packages/frontend/src/lib/payment/open-created-payment.ts`**：
   - Web 端行为不变；
   - Android 壳（`isAndroidNativeHost()`）：先路由跳转 `/profile/recharge/:orderId` 保持主 WebView 存活，再通过 `@capacitor/browser` 打开外部收银台（失败降级系统浏览器）；依赖 `mijing://payment-return` 与 `appStateChange({ isActive: true })` 双通道触发订单页轮询对账。
5. **前端原生桥接与更新引擎 `packages/frontend/src/lib/native/`**：
   - `android-shell.ts`：首屏挂载（或 2500ms 兜底）后收起 SplashScreen；物理返回键导航回退与根 Tab 2 秒双击退出；`appUrlOpen` 严格校验 `order_id` 跳转订单页；`appStateChange` 切回前台刷新待支付订单与签到状态；图片保存走 `@capacitor/filesystem` 写入 `Downloads/秘境`。
   - `ota-updater.ts`：启动立即调用 `CapacitorUpdater.notifyAppReady()` → 延后至 `afterEntryBackground()` 请求 `/api/client-update/android`（超时 8s）→ 校验壳版本（强更不可关闭 / 弱更 24h 限频一次）→ 校验 `min_shell_version` 后顺序尝试 `ota.urls`（每源 15s 超时、无无限重试、`checksum: sha256` 强校验）→ 非强制静默 `set` 下次冷启生效，强制则提示重启或切后台重载。

---

## 4. Capacitor 原生壳设计（`packages/android`）

- **依赖版本**：锁定 Capacitor 7.x（`@capacitor/{core,cli,android,app,browser,filesystem,keyboard,splash-screen,status-bar}`）及兼容大版本的 `@capgo/capacitor-updater`，匹配 GitHub Actions `ubuntu-latest` 内置 JDK 21 + Android SDK。
- **同站 Cookie 配置（`capacitor.config.ts`）**：
  - `androidScheme: 'https'`、`cleartext: false`、`allowMixedContent: false`、`backgroundColor: '#1d181c'`。
  - `hostname` 固定默认 `android.themijing.com`（支持 `ANDROID_WEBVIEW_HOSTNAME` 覆写），统一对接生产 `https://api.themijing.com`（不拆 TEST 壳环境）。
  - `webContentsDebuggingEnabled`: 默认 `false`（仅显式传 `ANDROID_WEBVIEW_DEBUG=true` 时开启）。
  - `CapacitorUpdater`: `autoUpdate: false`、`appReadyTimeout: 10000`、`resetWhenUpdate: true`。
- **原生安全与体验配置**：
  - `AndroidManifest.xml`：`usesCleartextTraffic="false"`、`hardwareAccelerated="true"`、`windowSoftInputMode="adjustResize"`、`launchMode="singleTask"`；声明 `mijing://payment-return` Deep Link、`<queries>`（支付宝/微信包可见性）与 `REQUEST_INSTALL_PACKAGES`（壳自更新）。
  - `MainActivity.java`：开启 DOM Storage、允许手势外媒体播放、禁用混合内容、允许 Cookie 与第三方 Cookie，并在 `onPause()` 调用 `CookieManager.getInstance().flush()` 防止杀进程丢登录态。
  - `app/build.gradle`：`versionCode`/`versionName` 与 release 签名参数全部来自环境变量，启用 `minifyEnabled true` 与 `shrinkResources true`。

---

## 5. 数据库落位与 Admin/CLI 同步（遵守 `docs/db/CONTRACT.md` §3.4）

> 2026-12-08 已确认首期锁定完整版，按以下落位完整实施。

### 5.1 数据库落位声明

1. **坐标与性质**：复用 `app_core.runtime_config`（性质 **C 配置**，不新建表）+ `admin.managed_config_keys` 登记单条托管 key `android_client_update_config`。
2. **权威写入模块与读者**：
   - 权威写入：Admin 平台 / `pnpm admin` CLI 经现有 `admin` 配置发布 RPC 写入 `app_core.runtime_config`；
   - 读者：仅 `packages/backend/src/platform/runtime-config.ts` 读取并由 `routes/client-update.ts` 消费。
3. **生命周期与保留期**：随 Android 客户端长期存在；发布历史由现有 `admin` 配置审计表保留；下线时按 CONTRACT §3.4 设置 `retired_at = now()` 并删除 `runtime_config` 行。
4. **跨域引用**：无新增跨域 FK 或新表。
5. **校验函数设计（禁止包装链）**：
   - 在 `packages/shared/migrations/YYYYMMDD_android_client_update_config.sql`（头部标注 `-- domain: admin + app_core`）：
     - `INSERT INTO admin.managed_config_keys` 登记 `android_client_update_config`；
     - 新增具名校验函数 `admin.validate_android_client_update_config(p_value jsonb)`（校验 `enabled`、`ota`、`shell` 结构、HTTPS URL 与 64 位小写 hex `sha256`）；
     - 使用 `CREATE OR REPLACE FUNCTION admin.validate_managed_config_value(...)` 原地追加 `WHEN 'android_client_update_config' THEN PERFORM admin.validate_android_client_update_config(p_value);`，不创建 `*_before_*` 包装链；
     - 文件头附带前置条件、单文件执行验证 SQL 与完整回滚 SQL。
   - 同 PR 更新 `docs/db/registry.yaml`（如涉及注册键或注释同步）并通过 `pnpm lint:db-contract`。

### 5.2 Admin 与 `pnpm admin` CLI 同步（遵守 `AGENTS.md` §5）

- 在 `packages/admin-client/src/configSchemas.ts` 注册 `ANDROID_CLIENT_UPDATE_CONFIG_KEY` 与 `AndroidClientUpdateConfigSchema`；
- 在 `packages/admin-client/src/configMetadata.ts` 补齐中文名称与字段说明；
- 在 `packages/admin-client/src/menu.ts` 挂入运营配置菜单分组；
- 运行 `pnpm --filter @miniapp/admin-cli test` 验证 CLI coverage 与配置命令自动生效。

---

## 6. 云端基础设施与 GitHub Actions 流水线

1. **Cloudflare R2**：
   - 桶 `mijing-android-dist`（APAC），关闭 `*.r2.dev`，绑定自定义域 `dl.themijing.com`；
   - 静态对象设置 `Cache-Control: public, max-age=31536000, immutable`；
   - 最小权限 API Token 写入 GitHub Secrets（`R2_ACCOUNT_ID`、`R2_ACCESS_KEY_ID`、`R2_SECRET_ACCESS_KEY`、`R2_BUCKET_NAME`）。
2. **Backend Railway 生产环境变量**（统一经 `runtime-config.ts` 读取，同步 `.railway/railway.ts` 与 `ops/env/backend.env.production.example`）：
   - `FRONTEND_ALLOWED_ORIGINS` 追加 `https://android.themijing.com`
   - `WEB_AUTH_ORIGINS` 追加 `https://android.themijing.com`
   - `ANDROID_PAYMENT_ENABLED`（默认 `false`，真机支付验通后开启）
   - `ANDROID_PAYMENT_RETURN_URL`（`https://api.themijing.com/api/payment/return/android`）
3. **3 条 GitHub Actions 工作流（面向正式包，保留手动触发门禁）**：
   - `.github/workflows/android-cert-init.yml`：`workflow_dispatch` + 显式输入口令校验 `GENERATE_NEW_KEYSTORE`，云端生成 RSA 4096 PKCS12 证书，AES-256 加密为 1 天 Artifact 冷备，日志仅输出 SHA-256 指纹，人工写入受保护 `android-release` Environment Secrets（`ANDROID_KEYSTORE_BASE64` / `ANDROID_KEYSTORE_PASSWORD` / `ANDROID_KEY_ALIAS` / `ANDROID_KEY_PASSWORD`）。
   - `.github/workflows/android-ota-publish.yml`：手动 `workflow_dispatch`，构建 `dist-android`（`NEXT_PUBLIC_API_URL=https://api.themijing.com`，校验无 `.map`）→ 打包 `${BUNDLE_VERSION}.zip` → 计算 `sha256` 与 `size_bytes` → 上传 R2 `/android/ota/prod/${BUNDLE_VERSION}.zip` → 输出可供 `pnpm admin` 发布的 JSON 片段。
   - `.github/workflows/android-apk-build.yml`：手动 `workflow_dispatch` 或 `android-v*` tag，绑定 `android-release` Environment → 构建 `dist-android` → `cap:sync` → 解码临时 keystore（`chmod 600`）→ `./gradlew assembleRelease --no-daemon` → `apksigner verify --verbose --print-certs` 校验指纹 → 上传 R2 `/android/apk/prod/mijing-${VERSION_NAME}.apk` 与 Artifact → `if: always()` 清理临时 keystore。

---

## 7. 可靠性设计、日志规划与演进恢复（规划门禁 2、4、6、7）

### 7.1 故障模型与防护矩阵

| 维度           | 评估与落位                                                                                                                                                               |
| :------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **超时**       | 更新清单请求 8s 超时；OTA 单下载源 15s 超时；SplashScreen 收起 2500ms 兜底超时；后端读取 `runtime_config` 复用现有 DB 超时                                               |
| **有限重试**   | 更新清单失败不重试（下次冷启再查）；OTA 仅按 `urls` 数组（最多 4 源）每源至多尝试 1 次，无无限重试；支付回跳依赖订单页既有受控轮询                                       |
| **幂等与并发** | `GET /api/client-update/android` 与 `GET /api/payment/return/android` 为幂等只读；OTA 切换前由插件校验 `bundle_version` 避免重复下载；支付结算完全由既有后端对账幂等保障 |
| **事务与补偿** | 不新增跨表写入事务；坏 OTA 包由原生 `appReadyTimeout: 10000` 自动回滚至上一健康版本或内置保底包；运营端可通过 `pnpm admin` 一键回滚配置                                  |
| **降级**       | 更新接口异常/未配置时返回 `enabled: false`，客户端静默继续；网络断开时本地静态壳正常渲染并提示离线；Chrome Custom Tabs 拉起失败降级系统浏览器                            |
| **限流与容量** | 更新接口加 `ETag` + `Cache-Control: public, max-age=60, must-revalidate`；R2 静态资源 1 年 `immutable` 缓存（\$0 出口流量费）；单 zip 限制 ≤ 50 MB、APK ≤ 150 MB         |
| **不适用项**   | 本次不引入消息队列、定时后台任务、分布式锁或新的支付结算状态机                                                                                                           |

### 7.2 日志与可观测性规划

- **复用链路**：所有 Android 请求自动携带 `X-Client-Surface: android` → 后端 `http-business.ts` 与 `product-auth.ts` 绑定 `client_surface='android'` 至 ALS / Pino / 后端 Sentry / `ops.llm_calls`。
- **新增路由日志**：
  - `routes/client-update.ts`：复用 `platform/observability/http.ts` 终态 + 业务事件 `client_update.read`（输出 `outcome`、`stage: 'android'`、`has_ota`、`has_shell`）；配置读取/校验失败记录 `{ err }` warn，不打印完整配置正文。
  - `routes/payment-callbacks.ts`（`/api/payment/return/android`）：复用 HTTP 终态 + `payment.return.android`（仅记录校验通过的 `order_id` 与 `outcome`，禁止输出原始查询串）。
- **前端观测**：Faro 与 Sentry 写入 `surface=android`、`client_surface=android`、`os=android`；Sentry 额外附带低基数 tag `app_shell_version`、`ota_bundle_version`，并在 OTA 失败/校验失败/回滚时上报受控事件（`android.ota.download_failed`、`android.ota.checksum_mismatch`、`android.ota.rollback`）。
- **告警与脱敏**：不新增独立日志存储与新告警规则（维持默认关闭）；严禁采集/输出 IMEI、Android ID、手机号、Cookie、token、initData、证书口令或完整支付 URL。

### 7.3 兼容、发布顺序与回滚策略

1. **向后兼容**：`GET /api/client-policy` 继续兼容 `schema_version=1` 与 `2`；现有 `telegram` 与 `web` 端行为不变；旧壳通过 `ota.min_shell_version` 防止拉取不兼容新原生桥的 OTA 包。
2. **严格发布顺序（业务功能 Web 先测，App 统一出正式包）**：
   1. ✅ 基础设施已完成：Cloudflare R2 `mijing-android-dist` + `https://dl.themijing.com`、Railway 生产 `https://api.themijing.com` 均已就绪；
   2. 单文件执行 SQL 迁移（按仓库迁移规范先在测试库验证脚本与回滚，再执行生产库）；
   3. 生产 Railway 更新 `FRONTEND_ALLOWED_ORIGINS` / `WEB_AUTH_ORIGINS` / `ANDROID_PAYMENT_*` 并部署 Backend，验收 CORS 预检与 `/api/client-policy?surface=android&schema_version=2`、`/api/client-update/android`；
   4. 合并并部署 Frontend / Admin（新业务内容在 Web 端完成功能测试）；
   5. 执行 `android-cert-init.yml` 并录入 `android-release` Secrets → 执行 `android-apk-build.yml` 打正式 Release APK 上传至 `https://dl.themijing.com/android/apk/prod/...` → 内部真机安装验收全流程（对外放量前先内部下载验证）；
   6. 内部真机演练 OTA（正常静默更新 + 错误 `sha256` 拒绝 + 坏包 10s 自动回滚 + 壳强更覆盖安装），确认无误后通过 `pnpm admin` 发布正式配置并对外放开官网下载链接。
3. **停止条件与回滚**：
   - 若出现同站 Cookie 丢失、OTA 大面积回滚、支付无法回跳或线上错误率异常，立即停止放量；
   - 配置/OTA 问题通过 `pnpm admin` 将 `android_client_update_config.enabled` 置 `false` 或回滚历史版本（60 秒内生效）；
   - 支付异常通过将 `ANDROID_PAYMENT_ENABLED` 设为 `false` 即刻降级；
   - 数据库迁移回滚通过执行迁移文件头附带的退役 SQL 恢复（不修改已执行迁移文件）。
